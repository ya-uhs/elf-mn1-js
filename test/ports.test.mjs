import test from "node:test";
import assert from "node:assert/strict";
import { findPorts } from "../src/serial.js";

const port = () => ({ getInfo: () => ({ usbVendorId: 0x054c, usbProductId: 0x1023 }) });

test("初回は別々の2ポートを選ぶ。再接続は選択不要", async () => {
  const ports = [], steps = [];
  navigator.serial = { getPorts: async () => ports, requestPort: async () => ports.push(port()) };
  assert.equal((await findPorts(true, n => steps.push(n))).length, 2);
  await findPorts(true, n => steps.push(n));
  assert.deepEqual(steps, [0, 1]);
});

test("途中で中止、同じポート、権限エラーを区別する", async () => {
  navigator.serial = { getPorts: async () => [port()], requestPort: async () => { throw new DOMException("", "NotFoundError"); } };
  await assert.rejects(findPorts(true), /中止/);
  navigator.serial.requestPort = async () => {};
  await assert.rejects(findPorts(true), /もう一方/);
  navigator.serial.requestPort = async () => { throw new DOMException("blocked", "SecurityError"); };
  await assert.rejects(findPorts(true), /blocked/);
});

test("2つ目が開かないとき、最初のポートを解放し原因を残す", async () => {
  const { MN1Tracker } = await import("../src/serial.js");
  const tracker = new MN1Tracker({ resetDecoder() {} });
  let closed = 0;
  const first = { async open() {}, async close() { closed++; }, readable: new ReadableStream(), writable: new WritableStream() };
  const second = { async open() { throw new Error("busy"); }, async close() {} };
  await tracker.start([first, second]);
  assert.equal(closed, 1);
  assert.equal(tracker.running, false);
  assert.match(tracker.state.status, /busy/);
});
