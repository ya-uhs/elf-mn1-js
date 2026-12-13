import { t as translate } from "./lang.js";
// Web Serial で ELF-MN1（USB 054c:1023、CDC-ACM が 2 つ）とつなぐ。
//   IF1: 要求と返事   IF3: 通知（目の位置 約 180 Hz）
// 手順は r1cebank/elf-mn1-sdk（Rust、MIT）の device.rs・tracking.rs・display/live.rs に合わせている。
//   機種名 → ファームウェア版数 → 映像入力の状態 → キャリブレーション 5 ページ → 温度 → カメラ開始（20, write ff）
//   動いている間は状態（30）を読み続ける。読まないと約 75 秒でカメラが止まる。切るときはカメラ停止（2f, write ff）
// 送る要求は core.js の CMD にあるものだけ（WASM 側の一覧で縛っている）。
// Web Serial はインタフェース番号を教えてくれないので、機種名の要求への返事で IF1 を見分ける。

import { CALIBRATION_PAGES, CMD, SUCCESS, TRACK } from "./core.js";

const FILTER = { usbVendorId: 0x054c, usbProductId: 0x1023 };
const SERIAL_OPTS = { baudRate: 115200, dataBits: 8, stopBits: 1, parity: "none", flowControl: "none", bufferSize: 4096 };

const MODEL = "ELF-MN1";
const REPLY_MS = 2000;       // 返事を待つ時間（SDK と同じ）
const PROBE_MS = 500;        // IF1 を見分けるときに待つ時間
const STATUS_S = 30;         // 状態を読む間隔。SDK は 60 秒だが、タブが裏に回って遅れても 75 秒に届かないようにする
const TEMPERATURE_S = 15;    // 温度を読む間隔（SDK と同じ）
const SILENT_S = 2;          // 通知がこれだけ途切れたら、次の予定を待たずに状態を確かめる
const LOCK_SAMPLES = 5;      // 使える位置がこれだけ続いたら追従を始める（SDK と同じ）
const LOCK_GAP_S = 0.05;     // 使える位置がこれ以上途切れたら数え直す（SDK と同じ）
const HOLD_S = 0.25;         // 最後の位置をこの時間だけ使い続け、過ぎたら固定の視点に戻す（SDK と同じ）

const now = () => performance.now() / 1000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const text = (b) => { const s = String.fromCharCode(...b), end = s.indexOf("\0"); return (end < 0 ? s : s.slice(0, end)).trim(); };

/** 使えるポート（許可済み）を 2 つ取る。足りなければ選択の画面を出す（ユーザー操作の中で呼ぶ） */
export async function findPorts(progress = () => {}) {
  const granted = async () => (await navigator.serial.getPorts()).filter((p) => {
    const i = p.getInfo(); return i.usbVendorId === FILTER.usbVendorId && i.usbProductId === FILTER.usbProductId;
  });
  let ports = await granted();
  while (ports.length < 2) {
    progress(ports.length);
    try {
      await navigator.serial.requestPort({ filters: [FILTER] });
    } catch (error) {
      if (error.name !== "NotFoundError") throw error;
      throw new Error(translate("選択を中止しました。接続ボタンで再開できます。", "Selection cancelled. Click Connect to resume."));
    }
    const next = await granted();
    if (next.length <= ports.length) throw new Error(translate("接続を押して、もう一方のポートを選んでください。", "Click Connect and select the other port."));
    ports = next;
  }
  if (ports.length > 2) throw new Error(translate("MN1 は1台だけ接続してください。", "Connect only one ELF-MN1 at a time."));
  return ports;
}

/** 1 つのポート。届いたバイト列をフレームに直して onFrames に渡す */
class Channel {
  constructor(core, index, port) { Object.assign(this, { core, index, port, onFrames: () => {}, onEnd: () => {} }); }

  async open() {
    await this.port.open(SERIAL_OPTS);
    this.opened = true;
    this.core.resetDecoder(this.index);
    this.reader = this.port.readable.getReader();
    this.done = this._read();
  }

  async _read() {
    let error = null;
    try {
      while (true) {
        const { value, done } = await this.reader.read();
        if (done) break;
        const frames = this.core.decode(this.index, value);
        if (frames.length) this.onFrames(frames);   // decode の直後に同期で呼ぶ（core.track が最後のフレームを見る）
      }
    } catch (e) { error = e; }
    this.reader.releaseLock();
    if (!this.closing) this.onEnd(error);
  }

  async write(bytes) {
    const w = this.port.writable.getWriter();
    try { await w.write(bytes); } finally { w.releaseLock(); }
  }

  async close() {
    this.closing = true;
    this.abort?.();   // 返事を待っている要求があれば、時間切れを待たずに終わらせる
    if (!this.opened) return;
    await this.reader?.cancel().catch(() => {});
    await this.done;
    await this.port.close().catch(() => {});
  }
}

export class MN1Tracker extends EventTarget {
  constructor(core) {
    super();
    this.core = core;
    this.state = { status: translate("未接続", "Disconnected"), model: "", firmware: "", note: "", rate: 0, updated: -Infinity, temperature: null, panel: null };
    this.running = false;
    this._queue = Promise.resolve();
  }

  _set(patch) {
    Object.assign(this.state, patch);
    this.dispatchEvent(new Event("change"));
  }

  /** 要求を 1 つ送って返事の中身を待つ。要求は常に 1 つずつ（プロトコルに通し番号がないため） */
  _command(code, page = 0, channel = this._control, ms = REPLY_MS) {
    const run = async () => {
      const bytes = this.core.encode(code, page), hex = `0x${code.toString(16)}`;
      let timer;
      const reply = new Promise((resolve, reject) => {
        timer = setTimeout(() => reject(new Error(translate(`要求 ${hex} に返事がない`, `No response to ${hex}`))), ms);
        channel.abort = () => reject(new Error(translate("ポートを閉じた", "Port closed")));
        channel.onFrames = (frames) => {
          const f = frames.find((x) => x.group === 1 && x.item === code);
          if (!f) return;
          if (f.action === SUCCESS) resolve(f.payload);
          else reject(new Error(translate(`要求 ${hex} が断られた（0x${f.action.toString(16)}）`, `Request ${hex} rejected (0x${f.action.toString(16)})`)));
        };
      });
      try {
        // 書き込み自体が終わらないときも、時間切れで抜ける
        return await Promise.race([reply, channel.write(bytes).then(() => reply)]);
      } finally {
        clearTimeout(timer);
        channel.onFrames = () => {};
        channel.abort = null;
      }
    };
    const result = this._queue.then(run);
    this._queue = result.catch(() => {});
    return result;
  }

  async _camera(code) {
    const ack = await this._command(code);
    if (ack.length !== 1 || ack[0] !== 0xff) throw new Error(translate("カメラの開始・停止への返事が想定と違う", "Unexpected camera response"));
  }

  /** つなぐ。カメラの開始まで済んだら戻り、つなげなければ後始末をして例外を投げる */
  async start(ports) {
    if (this._stopping) await this._stopping;
    if (this.running) return;
    this.running = true;
    const channels = this._channels = ports.map((p, i) => new Channel(this.core, i, p));
    this._set({ status: translate("接続中", "Connecting"), note: "" });
    try {
      for (const c of channels) {
        try { await c.open(); } catch (e) { throw new Error(translate(`開けない: ${e.message}（ほかのアプリが使っていないか）`, `Close other MN1 apps and check port access. ${e.message}`)); }
      }
      await this._setup();
    } catch (e) {
      // 途中で disconnect した（もう次の接続が始まっていることもある）
      if (!this.running || this._channels !== channels) throw new Error(translate("接続を中止しました", "Connection cancelled"));
      await this.stop();
      throw e;
    }
  }

  async _setup() {
    this._control = null;
    for (const c of this._channels) {
      const model = await this._command(CMD.MODEL, 0, c, PROBE_MS).then(text, () => null);
      if (model === null) continue;
      if (model !== MODEL) throw new Error(translate(`機種が違う: ${model}`, `Unexpected device: ${model}`));
      this._control = c;
      break;
    }
    if (!this._control) throw new Error(translate("IF1 が返事をしない", "No response from IF1"));
    const events = this._channels.find((c) => c !== this._control);
    this._set({ model: MODEL, firmware: text(await this._command(CMD.FIRMWARE)) });
    const [input] = await this._command(CMD.INPUT);
    this._set({ note: input === 0 ? "" : translate(`本体の映像入力がパソコンの映像になっていない（${input}）`, `Select the computer input on the display (${input})`) });

    this._set({ status: translate("キャリブレーションを読んでいる", "Reading calibration") });
    const data = new Uint8Array(CALIBRATION_PAGES * 128);
    for (let page = 0; page < CALIBRATION_PAGES; page++) {
      const part = await this._command(CMD.CALIBRATION, page);
      if (part.length !== 128) throw new Error(translate(`キャリブレーションの長さが違う（${part.length}）`, `Invalid calibration size (${part.length})`));
      data.set(part, page * 128);
    }
    const panel = this.core.setCalibration(data);   // 個体固有の値。保存も送信もしない
    await this._readTemperature();
    this._set({ panel });

    // 前の接続が閉じ損ねたカメラは動いたままになる（再読み込みなど）。そのときは開始を送らずそのまま使う
    const [streaming] = await this._command(CMD.STATUS);
    this._cameraOn = true;   // 開始の返事を取りこぼしても動いているかもしれないので、送る前に立てる
    if (streaming === 0) await this._camera(CMD.CAMERA_START);
    if (!this.running) throw new Error("stopped");   // カメラの返事を待つ間に切られた（start が中止として扱う）
    const t = now();
    Object.assign(this, { _nextStatus: t + STATUS_S, _nextTemperature: t + TEMPERATURE_S, _lastEvent: t,
                          _window: t, _count: 0, _lock: 0, _failures: 0, _busy: false });
    this.core.resetTracking();
    for (const c of this._channels) c.onEnd = (e) => this.stop(`${translate("切断", "Disconnected")}: ${e?.message || translate("ポートが閉じた", "Port closed")}`, { lost: true });
    events.onFrames = (frames) => this._onEvents(frames);
    this._timer = setInterval(() => this._maintain(), 500);
    this._set({ status: translate("カメラを起動中", "Starting camera") });
  }

  async _readTemperature() {
    const t = this.core.temperature(await this._command(CMD.TEMPERATURE));
    if (Number.isFinite(t)) this.state.temperature = t;
  }

  _onEvents(frames) {
    const t = now(), n = frames.filter((f) => f.group === 2 && f.item === 0x3a).length;
    if (!n) return;
    this._lastEvent = t;
    this._count += n;
    if (t - this._window >= 0.75) { this.state.rate = this._count / (t - this._window); this._count = 0; this._window = t; }
    const result = this.core.track(t);
    if (result === TRACK.OK) {
      this._lock = t - this.state.updated > LOCK_GAP_S ? 1 : this._lock + 1;
      this.state.updated = t;
    }
    if (result !== TRACK.OTHER) {
      this.state.status = result === TRACK.OK ? translate("追従中", "Tracking") : result === TRACK.NO_FACE ? translate("顔が見えない", "No face detected") : translate("位置が不正", "Invalid position");
    }
    this.dispatchEvent(new Event("change"));
    this._maintain();   // 裏のタブではタイマーが間引かれるので、通知が届いたときにも予定を確かめる
  }

  /** 状態の読み出し（カメラを止めないため）と温度の読み出しを、予定の時刻が来ていれば行う */
  async _maintain() {
    const t = now();
    if (!this.running || this._busy) return;
    const silent = t - this._lastEvent > SILENT_S;
    if (silent) this._set({ status: translate("センサーの出力が止まった", "Sensor stopped"), rate: 0 });
    const due = t >= this._nextStatus || (silent && t >= this._nextStatus - STATUS_S + SILENT_S);
    if (!due && t < this._nextTemperature) return;
    this._busy = true;
    try {
      if (due) {
        this._nextStatus = t + STATUS_S;
        const [streaming] = await this._command(CMD.STATUS);
        if (streaming === 0 && this.running) await this._camera(CMD.CAMERA_START);
      } else {
        this._nextTemperature = t + TEMPERATURE_S;
        await this._readTemperature();
      }
      this._failures = 0;
    } catch (e) {
      if (!this.running) return;
      // 遅れた返事を次の要求の返事と取り違えないよう、少し空けてやり直す。続くなら切る
      console.warn(e);
      this._nextStatus = now() + 1;
      if (++this._failures >= 3) this.stop(translate(`切断: ${e.message}`, `Disconnected: ${e.message}`), { lost: true });
      else await sleep(500);
    } finally {
      this._busy = false;
    }
  }

  /** 追従できているか。false なら呼ぶ側で固定の視点を使う */
  tracking() {
    return this.running && this._lock >= LOCK_SAMPLES && now() - this.state.updated <= HOLD_S;
  }

  async stop(status = translate("未接続", "Disconnected"), { lost = false } = {}) {
    if (this._stopping) return this._stopping;
    this._stopping = (async () => {
      clearInterval(this._timer);
      const started = this._cameraOn;
      this._cameraOn = false;
      this.running = false;
      this._lock = 0;
      // 切れたポートには送れない。送れなくても、状態を読まなければカメラは約 75 秒で止まる
      if (started && !lost) await this._camera(CMD.CAMERA_STOP).catch((e) => console.warn(e));
      for (const c of this._channels || []) await c.close();
      this._channels = null;
      this._control = null;
      this._set({ status, rate: 0, updated: -Infinity, model: "", firmware: "", panel: null, temperature: null, note: "" });
    })();
    try { await this._stopping; } finally { this._stopping = null; }
  }
}
