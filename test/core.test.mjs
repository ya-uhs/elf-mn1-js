// 通信・視点・並べ替え（src/core.js、serial.js、view.js）のテスト。偽の本体（mock_serial.js）とつなぐ。
//   npm test
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { MN1Core } from "../src/core.js";
import { CheckCore } from "./check_core.js";
import { MN1Driver } from "../src/driver.js";
import { MN1Tracker } from "../src/serial.js";
import { panelFrustum, projectionFromFrustum } from "../src/view.js";
import "./mock_serial.js";

const wasm = readFileSync(new URL("../src/mn1_core.wasm", import.meta.url));
const load = () => MN1Core.load(wasm);
const loadCheck = () => CheckCore.load(readFileSync(new URL("mn1_core_check.wasm", import.meta.url)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(check, ms = 4000) {
  for (const end = performance.now() + ms; performance.now() < end; await sleep(10)) if (check()) return;
  assert.fail(`時間切れ: ${check}`);
}
const still = (x = 10, y = 20, z = 420) => () => ({ left: { x: x - 30, y, z }, right: { x: x + 30, y, z } });
async function connect(options) {
  const dev = globalThis.makeFakeMN1(options), core = await load(), tracker = new MN1Tracker(core);
  await tracker.start(dev.ports);
  return { dev, core, tracker };
}
const requests = (dev) => dev.log.filter((l) => l.startsWith("IF1 <-")).map((l) => l.slice(7));
const VIEW = { distance: 380, temperature: 25 };

test("接続から停止まで: SDK と同じ要求を、決めた順に送る", async () => {
  const dev = globalThis.makeFakeMN1({ eyes: still() }), core = await load(), tracker = new MN1Tracker(core), read = [];
  core.setCalibration = (b) => { read.push([...b]); return MN1Core.prototype.setCalibration.call(core, b); };
  await tracker.start(dev.ports);
  await until(() => tracker.tracking());
  assert.equal(tracker.state.model, "ELF-MN1");
  assert.equal(tracker.state.firmware, "01.02.00");
  assert.equal(tracker.state.temperature, 25.5);
  assert.deepEqual(read, [[...dev.options.calibration]]);
  const v = core.view({ ...VIEW, tracked: true });
  for (const [eye, x] of [[v.eyes[0], -20], [v.eyes[1], 40]]) {
    assert.ok(Math.abs(eye.x - x) < 0.1 && Math.abs(eye.y - 20) < 0.1 && Math.abs(eye.z - 420) < 0.1, JSON.stringify(eye));
  }
  await tracker.stop();
  assert.deepEqual(requests(dev), [
    "59 07 01 00 04 00 01 ff 0c", "59 07 01 00 03 00 01 ff 0b", "59 07 01 00 40 00 01 ff 48",
    "59 08 01 00 3d 00 02 00 00 48", "59 08 01 00 3d 00 02 00 80 c8", "59 08 01 00 3d 00 02 01 00 49",
    "59 08 01 00 3d 00 02 01 80 c9", "59 08 01 00 3d 00 02 02 00 4a",
    "59 07 01 00 09 00 01 ff 11", "59 07 01 00 30 00 01 ff 38", "59 07 01 00 20 01 01 ff 29", "59 07 01 00 2f 01 01 ff 38",
  ]);
  // IF3 には、見分けるための機種名の要求が 1 回だけ届く
  assert.deepEqual(dev.log.filter((l) => l.startsWith("IF3 <-")), ["IF3 <- 59 07 01 00 04 00 01 ff 0c"]);
  assert.deepEqual([dev.unknown, dev.starts, dev.stops, dev.streaming], [[], 1, 1, false]);
  assert.equal(tracker.state.status, "未接続");
});

test("カメラがすでに動いていれば、開始を送らずそのまま使う", async () => {
  const { dev, tracker } = await connect({ streaming: true, eyes: still() });
  await until(() => tracker.tracking());
  assert.equal(dev.starts, 0);
  await tracker.stop();
  assert.equal(dev.stops, 1);
});

test("カメラが止まったら、状態を確かめて開始し直す", async () => {
  const { dev, tracker } = await connect({ eyes: still() });
  await until(() => tracker.tracking());
  dev.stream(false);
  await until(() => dev.starts === 2, 6000);
  await until(() => tracker.tracking());
  await tracker.stop();
});

test("キャリブレーションが使えなければ、カメラを動かさずに例外を投げる", async () => {
  for (const fill of [0xff, 0]) {
    const dev = globalThis.makeFakeMN1({ calibration: new Uint8Array(640).fill(fill) }), core = await load(), tracker = new MN1Tracker(core);
    await assert.rejects(tracker.start(dev.ports));
    assert.deepEqual([dev.starts, tracker.running, core.calibrated, tracker.state.status], [0, false, false, "未接続"]);
    assert.deepEqual(dev.log.slice(-2).sort(), ["IF1 closed", "IF3 closed"]);
  }
});

test("つなぐ途中で切ると、接続は例外で終わる", async () => {
  const dev = globalThis.makeFakeMN1(), tracker = new MN1Tracker(await load());
  const started = assert.rejects(tracker.start(dev.ports), /中止/);
  await until(() => requests(dev).length > 2);
  await tracker.stop();
  await started;
  assert.deepEqual([tracker.running, tracker.state.status, dev.streaming], [false, "未接続", false]);
});

test("ポートを選んでいる間に切ると、カメラを動かさずに例外で終わる", async () => {
  const dev = globalThis.makeFakeMN1(), driver = new MN1Driver(await load());
  let choose;
  navigator.serial = { getPorts: () => new Promise((resolve) => { choose = () => resolve(dev.ports); }) };
  const connecting = assert.rejects(driver.connect(), /中止/);
  await driver.disconnect();
  choose();
  await connecting;
  assert.deepEqual([driver.connected, dev.starts, dev.log], [false, 0, []]);
});

test("同時に 2 回つないでも、どちらも同じ結果になる", async () => {
  for (const [options, status] of [[{}, "fulfilled"], [{ calibration: new Uint8Array(640) }, "rejected"]]) {
    const dev = globalThis.makeFakeMN1(options), driver = new MN1Driver(await load());
    navigator.serial = { getPorts: async () => dev.ports };
    const results = await Promise.allSettled([driver.connect(), driver.connect()]);
    const good = status === "fulfilled";
    assert.deepEqual([results.map((r) => r.status), driver.connected, dev.starts], [[status, status], good, good ? 1 : 0]);
    await driver.disconnect();
  }
});

test("どの段階で切っても中止になり、すぐつなぎ直せる", async () => {
  const whole = await connect(), total = requests(whole.dev).length;
  await whole.tracker.stop();
  for (let n = 0; n <= total; n++) {
    const dev = globalThis.makeFakeMN1(), driver = new MN1Driver(await load());
    navigator.serial = { getPorts: async () => [...dev.ports].reverse() };   // IF1 を先にして、見分ける時間を省く
    const first = driver.connect().then(() => "接続", (e) => e.message);
    while (requests(dev).length < n) await new Promise((r) => setImmediate(r));
    const stopped = driver.disconnect(), second = driver.connect();
    await stopped;
    assert.equal(await first, "接続を中止しました", `${n} 個目の要求のあと`);
    await second;
    assert.deepEqual([driver.connected, dev.streaming], [true, true], `${n} 個目の要求のあと`);
    await driver.disconnect();
    assert.deepEqual([driver.connected, dev.streaming, dev.starts, dev.unknown], [false, false, dev.stops, []], `${n} 個目の要求のあと`);
  }
});

test("顔がない・両目の間隔がおかしいときは追従しない。見失ったら固定の視点に戻る", async () => {
  let eyes = { left: null, right: null };
  const { tracker } = await connect({ eyes: () => eyes });
  await until(() => tracker.state.status === "顔が見えない");
  assert.equal(tracker.tracking(), false);
  eyes = { left: { x: -5, y: 0, z: 400 }, right: { x: 5, y: 0, z: 400 } };
  await until(() => tracker.state.status === "位置が不正");
  assert.equal(tracker.tracking(), false);
  eyes = still()();
  await until(() => tracker.tracking());
  eyes = { left: null, right: null };
  await until(() => !tracker.tracking(), 1000);
  await tracker.stop();
});

test("確認済みでない要求は作れない", async () => {
  const core = await load();
  for (const code of [0x0f, 0x1b, 0x17, 0x29, 0x2c, 0x00, 0xff]) assert.throws(() => core.encode(code), /許可していない/);
  assert.throws(() => core.encode(0x3d, 5), /許可していない/);
});

test("視点: 両目ともパネルの角が画面の角に写る。つなぐ前の公称の寸法でも同じ", async () => {
  const core = await load();
  assert.throws(() => core.view({ ...VIEW, tracked: false }), /キャリブレーション/);
  assert.deepEqual(Object.values(core.setCalibration(globalThis.makeFakeMN1.calibration())).map((x) => +x.toFixed(2)), [68.04, 136.08]);
  const v = core.view({ ...VIEW, tracked: false });
  assert.deepEqual(v.head, { x: 0, y: 0, z: 380 });
  assert.deepEqual(v.eyes.map((e) => e.x), [-31.5, 31.5]);
  for (const [i, e] of v.eyes.entries()) for (const frustum of [v.frusta[i], panelFrustum(e)]) {
    const m = projectionFromFrustum(frustum, 10, 3000);
    for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const x = sx * 68.04 / 2 - e.x, y = sy * 136.08 / 2 - e.y, z = -e.z, w = m[11] * z;   // 目から見たパネルの角
      assert.ok(Math.abs((m[0] * x + m[8] * z) / w - sx) < 1e-4 && Math.abs((m[5] * y + m[9] * z) / w - sy) < 1e-4, `${i} ${sx},${sy}`);
      for (const [depth, ndc] of [[-10, -1], [-3000, 1]]) assert.ok(Math.abs((m[10] * depth + m[14]) / -depth - ndc) < 1e-4, "深度の範囲");
    }
  }
});

test("左右の割合: 半分ずつに分かれ、位相 +0.5 で入れ替わる", async () => {
  const core = await loadCheck();
  core.setCalibration(globalThis.makeFakeMN1.calibration());
  core.view({ ...VIEW, tracked: false });
  const a = core.weightsRow(700);
  core.view({ ...VIEW, tracked: false, phase: 0.5 });
  const b = core.weightsRow(700);
  const left = a.filter((w) => w > 0.5).length / a.length;
  assert.ok(left > 0.45 && left < 0.55, `left=${left}`);
  a.forEach((w, i) => assert.ok(Math.abs(w + b[i] - 1) < 0.01, `${i}: ${w} ${b[i]}`));
});

test("調整値: 立体感と目の間隔はカメラだけ、ガードと補正は光学だけを変える", async () => {
  const core = await load();
  core.setCalibration(globalThis.makeFakeMN1.calibration());
  const xs = (o) => core.view({ ...VIEW, tracked: false, ...o }).eyes.map((e) => +e.x.toFixed(3));
  assert.deepEqual(xs({}), [-31.5, 31.5]);
  assert.deepEqual(xs({ strength: 0.5 }), [-15.75, 15.75]);
  assert.deepEqual(xs({ strength: 0 }), [0, 0]);
  assert.deepEqual(xs({ ipd: 58 }), [-29, 29]);
  assert.deepEqual(xs({ ipd: 58, strength: 0.5 }), [-14.5, 14.5]);
  const lens = (o) => [...core.view({ ...VIEW, tracked: false, ...o }).lens];
  const base = lens({});
  assert.deepEqual(lens({ strength: 0.3, ipd: 70 }), base);
  const diff = (o) => lens(o).flatMap((v, i) => (v === base[i] ? [] : [i]));
  assert.deepEqual([diff({ phase: 0.1 }), diff({ gain: 0.05 }), diff({ guard: 0.045 })], [[9], [11], [22]]);
});

test("平滑化の入・切と先読み: 横に動いている間だけ先へずれる", async () => {
  const core = await load();
  core.setCalibration(globalThis.makeFakeMN1.calibration());
  const at = (i) => i * 0.0055, x = (i) => i * 1.1;   // 200 mm/s
  for (let i = 0; i < 6; i++) {
    core.decode(1, globalThis.makeFakeMN1.eyeFrame(still(x(i), 0, 400)(), i + 1, i));
    assert.equal(core.track(at(i)), 1);
  }
  const head = (o) => core.view({ ...VIEW, tracked: true, now: at(5), ...o }).head.x;
  assert.ok(Math.abs(head({ stabilize: false }) - x(5)) < 0.05);
  assert.ok(head({ stabilize: true }) < x(5) - 0.05);                           // 平滑化すると少し遅れる
  assert.ok(Math.abs(head({ stabilize: false, lead: 0.02 }) - x(5) - 0.02 * (200 - 12)) < 0.3);
  assert.ok(Math.abs(head({ stabilize: false, lead: 0.02, now: at(5) + 0.03 }) - x(5)) < 0.05);   // 古くなったら使わない
});
