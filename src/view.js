// 視点。センサーの状態と調整値（params.js）から、左右の目の位置・射影行列・並べ替えのパラメータを求める。
//   { tracked, head, eyes: [左, 右], projections: [左, 右]（列優先 16 要素）, routing（並べ替えのパラメータ。つなぐまでは null） }
import { EYE_SEPARATION_MM, PANEL_MM } from "./panel.js";

/** 左右位置と交換を合わせた位相（-0.5〜0.5） */
const phaseOf = ({ phase, swap }) => { const p = phase + (swap ? 0.5 : 0); return p - Math.round(p); };

/** near=1 の frustum [左, 右, 下, 上] から、WebGL（深度 -1..1）の射影行列を作る */
export function projectionFromFrustum([l, r, b, t], near, far) {
  const m = new Float32Array(16);
  m[0] = 2 / (r - l); m[5] = 2 / (t - b);
  m[8] = (r + l) / (r - l); m[9] = (t + b) / (t - b);
  m[10] = -(far + near) / (far - near); m[11] = -1;
  m[14] = -2 * near * far / (far - near);
  return m;
}

/** パネルの四辺を、目の位置から見た near=1 の frustum にする */
export function panelFrustum({ x, y, z }) {
  const w = PANEL_MM.w / 2, h = PANEL_MM.h / 2;
  return [(-w - x) / z, (w - x) / z, (-h - y) / z, (h - y) / z];
}

/** つなぐまでは本体の光学がわからない。固定の距離の正面から見た、公称の寸法での平面の画にする */
function flatView(o, near, far) {
  const half = (o.ipd ?? EYE_SEPARATION_MM) * o.strength / 2, head = { x: 0, y: 0, z: o.distance };
  const eyes = [-half, half].map((x) => ({ ...head, x }));
  return { tracked: false, head, eyes, projections: eyes.map((e) => projectionFromFrustum(panelFrustum(e), near, far)), routing: null };
}

/** core は MN1Core、tracker は MN1Tracker、o は DRIVER_PARAMS の値 */
export function currentView(core, tracker, o, near, far) {
  if (!tracker.running || !tracker.state.panel || !core.calibrated) return flatView(o, near, far);
  const tracked = tracker.tracking();
  const v = core.view({ ...o, tracked, temperature: tracker.state.temperature, phase: phaseOf(o), lead: o.lead / 1000 });
  return { tracked, head: v.head, eyes: v.eyes, projections: v.frusta.map((f) => projectionFromFrustum(f, near, far)), routing: v.lens };
}
