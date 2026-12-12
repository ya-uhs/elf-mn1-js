// 2 枚の目の画像を、レンズに合わせて画素（サブピクセル）単位で交互に並べる全画面パスの GLSL ES 3.0。
// 左右の選び方 route() は r1cebank/elf-mn1-sdk の src/display/interleave.wgsl を移植したもの（本体のキャリブレーションを使う）。
// 使い口は weave.js（素の WebGL2）と three.js（three.js 用）の 2 つ。
// gl_FragCoord は左下が原点なので、パネルの画素（左上が原点）に直してから位相を計算する。

import { APERTURE } from "./panel.js";

/** 頂点番号だけで全画面を覆う三角形 1 枚 */
export const fullscreenVertex = /* glsl */ `
void main() { gl_Position = vec4(vec2[3](vec2(-1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0))[gl_VertexID], 0.0, 1.0); }
`;

// 戻り値は並べ替えた色。px はパネルの画素（左上が原点）、l と r は左右の目の色（sRGB の符号化後）。
// interleave.wgsl の refract_axis・boundaries・fragment。lens の並びは SDK の Optics::uniforms と同じ:
//   [0] 頭 xyz・レンズとの間隔  [1] 画素ピッチ xy・屈折率の 2 乗・傾きの逆数
//   [2] 周波数・位相の原点・境目の幅・漏れの補正  [3..5] 縦の補正 10 個・ガードの幅・0
const route = /* glsl */ `
uniform vec4 lens[6];
float rowOffset(int i) { return lens[3 + i / 4][i % 4]; }
vec3 refractAxis(vec3 d) {
  float n2 = lens[1].z, z = lens[0].z;
  return lens[0].w * d * inversesqrt(vec3(n2 * z * z) + (n2 - 1.0) * d * d);
}
vec3 boundaries(vec2 p) {
  vec2 head = lens[0].xy, pitch = lens[1].xy;
  vec3 emitter = vec3(3.0 * p.x) + vec3(2.0, 1.0, 0.0);
  vec3 across = emitter - refractAxis(emitter * pitch.x - head.x) / pitch.x;
  float down = p.y - refractAxis(vec3(p.y * pitch.y + head.y)).x / pitch.y;
  float sampleY = clamp((p.y + 1080.0) / 216.0 - 0.5, 0.0, 9.0);
  int i = int(sampleY);
  // 最後の段（i = 9）の次は lens[5].z（ガードの幅）だが、そこでは端数が 0 なので効かない
  float offset = lens[2].y + mix(rowOffset(i), rowOffset(i + 1), fract(sampleY));
  vec3 phase = (across - down * lens[1].w) * lens[2].x - offset;
  return 0.25 - abs(phase - round(phase));
}
vec3 route(ivec2 px, vec3 l, vec3 r) {
  vec3 leak = (l - r) * lens[2].w;
  vec3 left = clamp(l + leak, 0.0, 1.0), right = clamp(r - leak, 0.0, 1.0);
  vec3 d = boundaries(vec2(px - ivec2(540, 1080)));
  vec3 base = mix(right, left, clamp(0.5 + d / (2.0 * lens[2].z), 0.0, 1.0));
  float width = lens[5].z;
  if (width > 0.0) return mix(min(left, right), base, smoothstep(vec3(0.25 * width), vec3(1.5 * width), abs(d)));
  return base;
}
`;

const fragment = /* glsl */ `
precision highp float;
precision highp int;
uniform sampler2D tLeft, tRight;
uniform int panelLeft, panelWidth, rasterHeight;
uniform int mode;          // 0: 立体（並べ替え） 1: L/R の札 2: 縁と十字（位置確認） 3: プレビュー（左目だけ）
uniform bool exact;        // 目の画像がパネルと同じ画素数なら texelFetch で等倍に取る
uniform bool linearInput;  // 目の画像が線形の色なら sRGB に符号化する
out vec4 outColor;

vec3 toSRGB(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}

// 左目は赤地に「L」、右目は青地に「R」（色が見分けにくくても形でわかる）
vec3 labelImage(vec2 uv, bool right) {
  vec2 p = (uv - 0.5) * vec2(1.0, 2.0);
  bool stem = abs(p.x + 0.13) < 0.028 && abs(p.y) < 0.20;
  bool foot = abs(p.y - 0.17) < 0.028 && abs(p.x) < 0.15;
  vec2 q = (p - vec2(-0.08, -0.09)) / vec2(0.23, 0.105);
  bool loop = abs(length(q) - 1.0) < 0.16 && p.x > -0.13;
  bool leg = abs(p.x - (p.y * 0.95 - 0.04)) < 0.035 && p.y >= 0.0 && p.y < 0.20;
  vec3 color = right ? vec3(0.06, 0.24, 0.65) : vec3(0.63, 0.13, 0.07);
  return (stem || (right ? (loop || leg) : foot)) ? vec3(1.0) : color;
}

vec3 border(vec2 uv) {
  vec2 p = (uv - 0.5) * vec2(1.0, 2.0);
  vec2 edge = (0.5 - abs(uv - 0.5)) * vec2(1.0, 2.0);
  float d = min(edge.x, edge.y);
  if (d < 0.018) return vec3(0.12, 0.76, 0.49);
  if (d < 0.037) return vec3(0.92, 0.45, 0.08);
  if (abs(length(p) - 0.30) < 0.012) return vec3(1.0);
  if (abs(p.x) < 0.009 || abs(p.y) < 0.009) return vec3(0.40);
  return vec3(0.05, 0.12, 0.21);
}

vec3 fetchEye(sampler2D t, ivec2 px, vec2 uv) {
  return exact ? texelFetch(t, ivec2(px.x, rasterHeight - 1 - px.y), 0).rgb
               : texture(t, vec2(uv.x, 1.0 - uv.y)).rgb;
}

vec3 eye(bool right, ivec2 px, vec2 uv) {
  if (mode == 1) return labelImage(uv, right);
  // GLSL ES ではサンプラを三項演算子で選べないので分ける
  vec3 c = right ? fetchEye(tRight, px, uv) : fetchEye(tLeft, px, uv);
  return linearInput ? toSRGB(c) : c;
}

${route}
void main() {
  ivec2 frag = ivec2(gl_FragCoord.xy);
  ivec2 px = ivec2(frag.x - panelLeft, rasterHeight - 1 - frag.y);   // パネルの画素（左上が原点）
  if (px.x < 0 || px.x >= panelWidth) { outColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
  vec2 uv = (vec2(px) + 0.5) / vec2(float(panelWidth), float(rasterHeight));
  if (mode == 2) { outColor = vec4(border(uv), 1.0); return; }
  if (mode == 3) { outColor = vec4(eye(false, px, uv), 1.0); return; }
  outColor = vec4(route(px, eye(false, px, uv), eye(true, px, uv)), 1.0);
}
`;

/** 並べ替えのシェーダ（#version の行は含まない） */
export const weaveShader = { vertex: fullscreenVertex, fragment };

export const MODES = { stereo: 0, labels: 1, border: 2, left: 3 };
/** uniform の型。weave.js がそのまま使う（s: サンプラ、i・b: 整数・真偽、v4: vec4 の配列） */
export const UNIFORMS = {
  tLeft: "s", tRight: "s", panelLeft: "i", panelWidth: "i", rasterHeight: "i", mode: "i", exact: "b", linearInput: "b", lens: "v4",
};

/**
 * サンプラ以外の uniform の値。
 * view は driver.frame() の view、viewport はパネルの範囲（panelViewport）、mode は MODES の名前。
 * 並べ替えのパラメータがまだないときは、左目の画だけを出す（縁はパラメータがいらないのでそのまま）。
 */
export function weaveValues({ view, viewport, mode = "stereo", linear = false }) {
  const r = view.routing, shown = !r && mode !== "border" ? "left" : mode;
  return {
    panelLeft: viewport.x, panelWidth: viewport.width, rasterHeight: viewport.height,
    mode: MODES[shown], linearInput: linear,
    exact: viewport.width === APERTURE.w && viewport.height === APERTURE.h,
    ...(r && { lens: r }),
  };
}
