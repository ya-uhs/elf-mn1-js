// 実機の CDC ポート（/dev/cu.*、/dev/ttyACM*）を、Web Serial の SerialPort と同じ形で Node から使う。
// ブラウザのポート選択を通さずに、src/serial.js をそのまま実機で動かして確かめるためのもの（test/device.mjs）。
import { execFileSync } from "node:child_process";
import { closeSync, constants, openSync, readdirSync, writeSync } from "node:fs";
import { ReadStream } from "node:tty";

export class NodePort {
  constructor(path) { this.path = path; this.writable = null; }
  getInfo() { return { usbVendorId: 0x054c, usbProductId: 0x1023 }; }

  async open({ baudRate }) {
    this.fd = openSync(this.path, constants.O_RDWR | constants.O_NOCTTY | constants.O_NONBLOCK);
    execFileSync("stty", ["raw", "-echo", "clocal", String(baudRate)], { stdio: [this.fd, "ignore", "inherit"] });
    this.tty = new ReadStream(this.fd);
    this.tty.on("data", (b) => this._ctrl?.enqueue(new Uint8Array(b)));
    this.tty.on("error", (e) => this._ctrl?.error(e));
    this.readable;   // 開いた時点から受信を溜める
    this.writable = new WritableStream({ write: (b) => { writeSync(this.fd, b); } });
  }

  /** 開いている間に cancel されたら、次に読むとき作り直す（本物の Web Serial と同じ） */
  get readable() {
    if (!this.tty) return null;
    return this._stream ||= new ReadableStream({
      start: (c) => { this._ctrl = c; }, cancel: () => { this._ctrl = this._stream = null; },
    });
  }

  async close() {
    this.tty.destroy();
    this.tty = this._ctrl = this._stream = null;
    try { closeSync(this.fd); } catch { /* destroy で閉じている */ }
  }
}

/** それらしいポートの一覧。どちらが IF1 かは src/serial.js が見分ける */
export function listPorts() {
  return readdirSync("/dev").filter((n) => /^(cu\.usbmodem|ttyACM)\d+$/.test(n)).sort().map((n) => `/dev/${n}`);
}
