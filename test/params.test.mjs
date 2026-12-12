// 調整値の入れ物（src/params.js）と、プレーヤーの並びの見分け（player/media.js）のテスト
import test from "node:test";
import assert from "node:assert/strict";
import { DRIVER_PARAMS, ParamSet } from "../src/params.js";
import { detectLayout, eyeAspect, layoutRect } from "../player/media.js";

function storage(initial = {}) {
  const map = new Map(Object.entries(initial));
  Object.defineProperty(globalThis, "localStorage", { configurable: true, writable: true,
    value: { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v) } });
  return map;
}
const driverParams = () => new ParamSet(DRIVER_PARAMS, "k");

test("項目の定義: 初期値が範囲に入り、説明がある", () => {
  for (const p of DRIVER_PARAMS) {
    assert.ok(p.label && p.hint, p.key);
    if (p.type === "select") assert.ok(p.options.some(([v]) => v === p.def), p.key);
    if (!p.type && p.def !== null) assert.ok(p.min <= p.def && p.def <= p.max, p.key);
  }
});

test("値を保存して読み戻す。表示テストは保存しない", () => {
  const map = storage(), a = driverParams(), seen = [];
  a.addEventListener("change", (e) => seen.push(e.detail.key));
  a.set("phase", 0.12); a.set("strength", 0.7); a.set("mode", "labels"); a.set("strength", 0.7);
  assert.deepEqual(seen, ["phase", "strength", "mode"], "変わったときだけ知らせる");
  assert.deepEqual(JSON.parse(map.get("k")), { phase: 0.12, strength: 0.7 });
  const b = driverParams();
  assert.deepEqual([b.get("mode"), b.get("phase"), b.get("strength")], ["stereo", 0.12, 0.7]);
  b.reset();
  assert.deepEqual([b.get("phase"), b.get("strength")], [0, 1]);
});

test("範囲外・壊れた保存値・知らない項目", () => {
  storage({ k: JSON.stringify({ strength: 9, guard: "x", ipd: null, gone: 1, phase: -7 }) });
  const s = driverParams();
  assert.deepEqual([s.get("strength"), s.get("guard"), s.get("ipd"), s.get("phase")], [1, 0, null, -0.5]);
  s.set("ipd", 200); assert.equal(s.get("ipd"), 80);
  s.set("ipd", null); assert.equal(s.get("ipd"), null);
  s.set("strength", null); assert.equal(s.get("strength"), 1);
  assert.throws(() => s.get("gone"));
  storage({ k: "{壊れた" }); assert.equal(driverParams().get("strength"), 1);
});

test("並びの見分け", () => {
  const cases = [
    ["movie.mp4", 1920, 1080, "2d", "flat"], ["movie_1080p.mp4", 1920, 1080, "2d", "flat"], ["clip 360p.mp4", 640, 360, "2d", "flat"],
    ["holiday.jpg", 3000, 4000, "2d", "flat"], ["wide.mp4", 3840, 1080, "sbs", "flat"],
    ["Movie.2012.3D.HSBS.1080p.mkv", 1920, 1080, "hsbs", "flat"], ["movie_half-sbs.mp4", 1920, 1080, "hsbs", "flat"], ["movie.sbs.mp4", 1920, 1080, "hsbs", "flat"],
    ["clip_fsbs.webm", 2560, 720, "sbs", "flat"], ["clip_sbs.mp4", 3840, 1080, "sbs", "flat"], ["a_LR.png", 4000, 1500, "sbs", "flat"], ["full-sbs square.png", 2000, 1000, "sbs", "flat"],
    ["movie.HOU.mkv", 1920, 1080, "htb", "flat"], ["photo_tb.png", 1280, 1440, "tb", "flat"], ["x over-under.mp4", 1920, 1080, "htb", "flat"],
    ["trip_180_LR.mp4", 5760, 2880, "sbs", "vr180"], ["trip_vr180.mp4", 5760, 2880, "sbs", "vr180"], ["trip_180x180_3dh.mp4", 5760, 2880, "sbs", "vr180"],
    ["park_360.jpg", 8192, 4096, "2d", "vr360"], ["park_360_tb.mp4", 4096, 4096, "tb", "vr360"], ["cat_rgbd.png", 2048, 1024, "rgbd", "flat"],
    ["colourful.png", 1000, 1000, "2d", "flat"], ["lrtest album.png", 1000, 1000, "2d", "flat"],
  ];
  for (const [name, w, h, layout, shape] of cases) assert.deepEqual(detectLayout(name, w, h), { layout, shape }, name);
});

test("片目の範囲と縦横比", () => {
  assert.deepEqual([layoutRect("sbs", 1), layoutRect("tb", 1), layoutRect("2d", 1), layoutRect("rgbd", 1), layoutRect("rgbd", 2)],
    [[0.5, 0, 0.5, 1], [0, 0.5, 1, 0.5], [0, 0, 1, 1], [0, 0, 0.5, 1], [0.5, 0, 0.5, 1]]);
  const a = 16 / 9;
  for (const [l, w, h] of [["2d", 1920, 1080], ["sbs", 3840, 1080], ["hsbs", 1920, 1080], ["tb", 1920, 2160], ["htb", 1920, 1080], ["rgbd", 3840, 1080]])
    assert.ok(Math.abs(eyeAspect(l, w, h) - a) < 1e-9, l);
});
