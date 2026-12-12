// 偽の ELF-MN1（Web Serial のモック）。CDC のポートが 2 つで、IF1 が要求に答え、IF3 が 40 バイトの通知を流す。
//   ブラウザ: ページより先に読み込ませる（Playwright の addInitScript）。navigator.serial を差し替え、window.fakeMN1 に置く
//   Node:     import すると globalThis.makeFakeMN1(options) が使える
// r1cebank の手順（読み出しは引数 ff、カメラは 20 / 2f の書き込み）と、aRySt0cat の手順（動作 'R' = 0x52）の両方に答える。
// 知らない要求には返事をせず unknown に残す。キャリブレーションは作り物（SDK の tests/display.rs の値をもとにした）。
(() => {
  const info = { usbVendorId: 0x054c, usbProductId: 0x1023 };
  const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, "0")).join(" ");

  function packet(group, item, action, payload) {
    const b = new Uint8Array(payload.length + 8);
    b.set([0x59, payload.length + 6, 1, group, item, action, payload.length]);
    b.set(payload, 7);
    let s = 0; for (let j = 1; j < b.length - 1; j++) s = (s + b[j]) & 255;
    b[b.length - 1] = s;
    return b;
  }

  function fakeCalibration() {
    const b = new Uint8Array(640), v = new DataView(b.buffer);
    const f32 = (at, ...xs) => xs.forEach((x, i) => v.setFloat32(at + i * 4, x, true));
    f32(0x80, 4.8, 2.7, 12, 25); f32(0x91, 4.8, 2.7, 12, 25);                   // nx, 傾き, 位相, 基準の温度
    f32(0x100, -1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1);               // センサー → パネル
    v.setInt32(0x180, 24, true);
    f32(0x199, 21, 63, 68.04, 136.08);                                          // ピッチ（µm）、パネル（mm）
    [400, 0.45, 0.5, 1.6, 0.06].forEach((x, i) => v.setFloat64(0x1a9 + i * 8, x, true));
    f32(0x200, ...Array.from({ length: 10 }, (_, i) => i * 0.06));
    return b;
  }

  /** パネル座標の両目（mm）を、センサーの通知のフレームにする */
  function eyeFrame({ left, right }, seq, ticks) {
    const p = new Uint8Array(32), v = new DataView(p.buffer);
    const put = (at, e) => { if (e) [e.y, -e.x, e.z].forEach((x, i) => v.setInt32(at + i * 4, Math.round(16 * x), true)); };
    put(0, right); put(12, left);
    v.setUint32(24, seq, true); v.setUint32(28, ticks, true);
    return packet(2, 0x3a, 1, p);
  }

  const swaying = (t) => {
    const x = 30 * Math.sin(t * 2);
    return { left: { x: x - 32, y: 40, z: 450 }, right: { x: x + 32, y: 40, z: 450 } };
  };

  /** options: eyes(t) → { left, right }、calibration、streaming（最初からカメラが動いている）、input（映像入力の状態） */
  globalThis.makeFakeMN1 = function makeFakeMN1(options = {}) {
    const o = { eyes: swaying, calibration: fakeCalibration(), streaming: false, input: 0, ...options };
    const dev = { options: o, log: [], unknown: [], starts: 0, stops: 0, streaming: false, timer: null };
    const t0 = performance.now();
    let seq = 0;

    function makePort(name) {
      // readable は、開いている間に cancel されたら次に読むとき作り直す（本物の Web Serial と同じ）
      let stream = null, opened = false;
      const port = { name, ctrl: null, writable: null, getInfo: () => info,
        get readable() {
          if (!opened) return null;
          return stream ||= new ReadableStream({ start(c) { port.ctrl = c; }, cancel() { port.ctrl = stream = null; } });
        } };
      port.send = (bytes) => {   // USB の受信のように、ばらばらの長さに切って届ける
        for (let i = 0; port.ctrl && i < bytes.length;) {
          const n = 1 + Math.floor(Math.random() * 30);
          port.ctrl.enqueue(bytes.slice(i, i + n)); i += n;
        }
      };
      port.open = async () => {
        if (opened) throw new Error("The port is already open.");
        opened = true;
        port.readable;   // 開いた時点から受信を溜める
        port.writable = new WritableStream({ write(b) { dev.log.push(`${name} <- ${hex(b)}`); if (name === "IF1") answer(b); } });
      };
      port.close = async () => {
        await stream?.cancel();   // 読み手が残っていると、本物と同じくここで失敗する
        dev.log.push(`${name} closed`); opened = false; port.ctrl = stream = null;
      };
      return port;
    }
    const IF1 = makePort("IF1"), IF3 = makePort("IF3");

    dev.stream = (on) => {
      dev.streaming = on;
      clearInterval(dev.timer);
      if (on) dev.timer = setInterval(() => {
        const t = (performance.now() - t0) / 1000;
        const two = [0, 1].flatMap(() => [...eyeFrame(o.eyes(t), ++seq, Math.round(t * 1000))]);
        if (IF3.ctrl) IF3.ctrl.enqueue(Uint8Array.from(two));
      }, 11);
    };

    function answer(b) {
      const item = b[4], action = b[5], arg = b.slice(7, b.length - 1);
      const reply = (payload) => setTimeout(() => IF1.send(packet(1, item, 0x41, payload)), 3);
      const ascii = (s, n) => Uint8Array.from({ length: n }, (_, i) => s.charCodeAt(i) || 0);
      if (action === 0x52) {   // aRySt0cat の手順
        if (item === 0x04) return reply(ascii("ELF-MN1", 13));
        if (item === 0x20) {   // 実機の返事そのまま（長さの欄より 1 バイト短い）
          setTimeout(() => IF1.send(Uint8Array.of(0x59, 7, 1, 1, 0x20, 0x41, 1, 0x6b)), 3);
          if (!dev.streaming) dev.stream(true);
          return;
        }
      } else if (action === 0 && item === 0x3d && arg.length === 2) {
        const at = arg[0] << 8 | arg[1];
        if (at % 128 === 0 && at < 640) return reply(o.calibration.slice(at, at + 128));
      } else if (arg.length === 1 && arg[0] === 0xff) {
        if (action === 0 && item === 0x03) return reply(ascii("01.02.00", 9));
        if (action === 0 && item === 0x04) return reply(ascii("ELF-MN1", 13));
        if (action === 0 && item === 0x09) return reply([0, 0x19, 0x80]);   // 25.5 ℃
        if (action === 0 && item === 0x30) return reply([dev.streaming ? 1 : 0]);
        if (action === 0 && item === 0x40) return reply([o.input]);
        if (action === 1 && item === 0x20) { reply([0xff]); dev.starts++; dev.stream(true); return; }
        if (action === 1 && item === 0x2f) { reply([0xff]); dev.stops++; dev.stream(false); return; }
      }
      dev.unknown.push(hex(b));
    }

    if (o.streaming) dev.stream(true);
    dev.ports = [IF3, IF1];   // IF3 を先に返し、ページ側が IF1 を返事で見分けられるかも確かめる
    dev.eyeFrame = eyeFrame;
    return dev;
  };
  globalThis.makeFakeMN1.eyeFrame = eyeFrame;
  globalThis.makeFakeMN1.calibration = fakeCalibration;

  if (typeof window !== "undefined" && !window.__keepSerial) {
    const dev = window.fakeMN1 = globalThis.makeFakeMN1();
    Object.defineProperty(navigator, "serial", { value: {
      getPorts: async () => dev.ports, requestPort: async () => dev.ports[0],
      addEventListener() {}, removeEventListener() {} } });
  }
})();
