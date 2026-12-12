// r1cebank/elf-mn1-sdk（Rust、MIT）を WASM にしたもの（core-rs/）の JS 側。
// 通信のフレームの符号化と解析、キャリブレーション、両目の位置の補正と平滑化、左右のカメラ、光学パラメータを受け持つ。
// 流れ（いつ何を送るか）は serial.js、並べ替えは shader.js。

/** 送ってよい要求。番号は SDK の docs/protocol.md の item。これ以外は WASM 側が作らない */
export const CMD = {
  FIRMWARE: 0x03, MODEL: 0x04, TEMPERATURE: 0x09, CAMERA_START: 0x20, CAMERA_STOP: 0x2f,
  STATUS: 0x30, CALIBRATION: 0x3d, INPUT: 0x40,
};
export const SUCCESS = 0x41;
export const CALIBRATION_PAGES = 5;
export const TRACK = { OTHER: 0, OK: 1, NO_FACE: 2, INVALID: 3 };

export class MN1Core {
  /** source: WASM のバイト列（ArrayBuffer / Uint8Array） */
  static async load(source) {
    const { instance } = await WebAssembly.instantiate(source, {});
    return new MN1Core(instance.exports);
  }

  constructor(wasm) {
    this.wasm = wasm;
    this.ptr = wasm.buffer();
    this.size = wasm.buffer_size();
    this.calibrated = false;
  }

  // メモリが伸びると前のビューは無効になるので、毎回取り直す
  _bytes(len = this.size, at = 0) { return new Uint8Array(this.wasm.memory.buffer, this.ptr + at, len); }
  _floats(n) {
    const view = new DataView(this.wasm.memory.buffer, this.ptr, n * 4), out = new Float32Array(n);
    for (let i = 0; i < n; i++) out[i] = view.getFloat32(i * 4, true);
    return out;
  }
  /** 戻り値が負なら、バッファにある説明で例外を投げる */
  _check(n) {
    if (n < 0) throw new Error(new TextDecoder().decode(this._bytes(-n)));
    return n;
  }

  /** 要求のフレーム（送るバイト列） */
  encode(code, page = 0) {
    const n = this.wasm.encode(code, page);
    if (!n) throw new Error(`許可していない要求: 0x${code.toString(16)}`);
    return this._bytes(n).slice();
  }

  resetDecoder(port) { this.wasm.decoder_reset(port); }

  /** 届いたバイト列を入れて、揃ったフレーム { group, item, action, payload } を順に返す */
  decode(port, data) {
    const frames = [];
    for (let at = 0; at < data.length; at += this.size) {
      const part = data.subarray(at, at + this.size);
      this._bytes(part.length).set(part);
      this.wasm.decoder_push(port, part.length);
      for (let n; (n = this.wasm.decoder_next(port)) > 0;) {
        const b = this._bytes(n);
        frames.push({ group: b[0], item: b[1], action: b[2], payload: b.slice(3) });
      }
    }
    return frames;
  }

  /** 直前に decode した最後のフレームを、時刻 now（秒）の両目の位置として取り込む。戻り値は TRACK */
  track(now) { return this.wasm.track(now); }
  resetTracking() { this.wasm.track_reset(); }

  temperature(payload) {
    this._bytes(payload.length).set(payload);
    return this.wasm.temperature(payload.length);
  }

  /** 640 バイトのキャリブレーションを読む。使えなければ例外。戻り値はパネルの大きさ（mm） */
  setCalibration(bytes) {
    this._bytes(bytes.length).set(bytes);
    this.calibrated = false;
    const [w, h] = this._floats(this._check(this.wasm.set_calibration(bytes.length)));
    this.calibrated = true;
    return { w, h };
  }

  /**
   * 今の視点の左右のカメラと光学パラメータ。tracked=false なら正面 distance mm の固定の視点。
   * ipd（目の間隔 mm）と gain（漏れの補正）は null なら実測・既定の値。lead（先読み）と now は秒。
   * frusta は near=1 での [左, 右, 下, 上]、lens はシェーダに渡す vec4 × 6。
   */
  view({ tracked, distance, temperature, phase = 0, guard = 0, strength = 1, ipd = null, gain = null,
         stabilize = true, lead = 0, now = performance.now() / 1000 }) {
    const f = this._floats(this._check(this.wasm.view(tracked ? (stabilize ? 1 : 2) : 0, distance, temperature, now, lead,
      phase, guard, strength, ipd ?? NaN, gain ?? NaN)));
    const xyz = (i) => ({ x: f[i], y: f[i + 1], z: f[i + 2] });
    return { head: xyz(0), eyes: [xyz(3), xyz(6)], frusta: [f.slice(9, 13), f.slice(13, 17)], lens: f.slice(17, 41) };
  }

  /** 検証用: 直前の view について、パネルの y 行目（上から）の左目の割合（RGB × 1080）。SDK の CPU 版 */
  weightsRow(y) { return this._floats(this.wasm.weights_row(y)); }

  /** 検証用: y 行目の左右の画（RGBA8 × 1080）を SDK の CPU 版で合成する */
  compositeRow(y, left, right) {
    const n = left.length;
    this._bytes(n).set(left);
    this._bytes(n, n).set(right);
    return this._bytes(this.wasm.composite_row(y), n * 2).slice();
  }
}
