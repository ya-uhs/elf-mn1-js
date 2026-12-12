// test/browser.mjs がブラウザの中で動かす部分。本番と同じ WeavePass（素の WebGL2）と ThreeWeave（three.js）で
// 3840×2160 に描き、読み戻した画を SDK の CPU 版（WASM）と全画素で比べる。
import * as THREE from "three";
import { MN1Core } from "../src/core.js";
import { ThreeWeave } from "../src/three.js";
import { WeavePass } from "../src/weave.js";
import { APERTURE, panelViewport } from "../src/panel.js";
import wasmSource from "../src/wasm-source.js";

const W = 3840, H = 2160, PW = APERTURE.w, PH = APERTURE.h;
const vp = panelViewport(W, H);
const renderer = new THREE.WebGLRenderer({ antialias: false, alpha: false });
renderer.setPixelRatio(1);
renderer.setSize(W, H, false);
const three = new ThreeWeave(THREE, renderer);
const rawCanvas = Object.assign(document.createElement("canvas"), { width: W, height: H });
const rawGL = rawCanvas.getContext("webgl2", { antialias: false, alpha: false });
const raw = new WeavePass(rawGL);

const toLinear = Float32Array.from({ length: 256 }, (_, i) => { const c = i / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
/** 上から下の RGBA8 を、本番の描画先と同じ向き（下から上）のテクスチャにする。three は線形の浮動小数、素の WebGL2 は sRGB のまま */
function textures(image) {
  const linear = new Float32Array(PW * PH * 4), flipped = new Uint8Array(PW * PH * 4);
  for (let y = 0; y < PH; y++) {
    const a = y * PW * 4, b = (PH - 1 - y) * PW * 4;
    flipped.set(image.subarray(a, a + PW * 4), b);
    for (let i = 0; i < PW * 4; i++) linear[b + i] = i % 4 === 3 ? 1 : toLinear[image[a + i]];
  }
  const t = new THREE.DataTexture(linear, PW, PH, THREE.RGBAFormat, THREE.FloatType);
  t.needsUpdate = true;
  const gl = rawGL, g = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, g);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, PW, PH, 0, gl.RGBA, gl.UNSIGNED_BYTE, flipped);
  return { three: t, raw: g };
}
function image(kind) {
  const d = new Uint8Array(PW * PH * 4);
  let s = kind === "noise-left" ? 1 : 2;
  for (let i = 0; i < d.length; i++) {
    if (kind === "white") d[i] = 255;
    else if (kind !== "black") { s = (Math.imul(s, 1103515245) + 12345) >>> 0; d[i] = s >>> 24; }
    if (i % 4 === 3) d[i] = 255;
  }
  return d;
}
const IMAGES = Object.fromEntries(["white", "black", "noise-left", "noise-right"].map((k) => { const d = image(k); return [k, { d, ...textures(d) }]; }));

function render(how, view, left, right) {
  const frame = { view, viewport: vp, mode: "stereo" }, gl = how === "raw" ? rawGL : renderer.getContext();
  (how === "raw" ? raw : three).draw({ left: IMAGES[left][how], right: IMAGES[right][how], frame });
  const out = new Uint8Array(W * H * 4);
  gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, out);
  if (gl.getError()) throw new Error("WebGL のエラー");
  return out;
}

/** cpuRow(y) は RGBA8 の 1 行。selection なら 128 を境に左右の選択も比べる */
function compare(gpu, cpuRow, selection) {
  const r = { subpixels: 0, selection: 0, off1: 0, over1: 0, max: 0, outside: 0 };
  for (let y = 0; y < H; y++) {
    const cpu = cpuRow(y), line = (H - 1 - y) * W * 4;
    for (let x = 0; x < W; x++) for (let c = 0; c < 3; c++) {
      const g = gpu[line + x * 4 + c], px = x - vp.x;
      if (px < 0 || px >= PW) { if (g) r.outside++; continue; }
      const e = cpu[px * 4 + c], d = Math.abs(g - e);
      r.subpixels++;
      if (d === 1) r.off1++; else if (d > 1) r.over1++;
      if (d > r.max) r.max = d;
      if (selection && (g >= 128) !== (e >= 128)) r.selection++;
    }
  }
  return r;
}

window.gpuName = () => { const gl = rawGL, e = gl.getExtension("WEBGL_debug_renderer_info"); return gl.getParameter(e ? e.UNMASKED_RENDERER_WEBGL : gl.RENDERER); };

window.compareWithSDK = async ({ how, calibration, poses }) => {
  const core = await MN1Core.load(await wasmSource()), results = [];
  core.setCalibration(Uint8Array.from(calibration));
  for (const { frame, temperature, guard = 0, phase = 0 } of poses) {
    // 補正・平滑化を通した両目の位置にするため、通知のフレームとして入れる
    core.resetDecoder(1); core.resetTracking();
    core.decode(1, Uint8Array.from(frame));
    const ok = core.track(1);
    if (ok !== 1) throw new Error(`位置が使えない（${ok}）`);
    const v = core.view({ tracked: true, distance: 380, temperature, guard, phase });
    const view = { routing: v.lens };
    const row = (name, y) => IMAGES[name].d.subarray(y * PW * 4, (y + 1) * PW * 4);
    const cpu = (l, r) => (y) => core.compositeRow(y, row(l, y), row(r, y));
    results.push({ head: v.head, guard, phase,
      white: compare(render(how, view, "white", "black"), cpu("white", "black"), true),
      noise: compare(render(how, view, "noise-left", "noise-right"), cpu("noise-left", "noise-right"), false) });
  }
  return results;
};

window.ready = true;
