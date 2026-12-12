// 開いた動画・写真の、片目の画を描くシェーダ（何も開いていないときの見本は demo.js）。
// 目からパネルの各画素を通る光線を、窓の奥の世界に飛ばす。
// 座標はドライバと同じ（パネル中心からの mm、+Z が手前、パネルは z=0）。
export const KINDS = { flat: 1, dome: 2, relief: 3 };

export const eyeFragment = /* glsl */ `
precision highp float;
precision highp int;
uniform vec3 eye;          // 目の位置
uniform vec2 panel;        // パネルの大きさ（mm）
uniform int kind;
uniform sampler2D media;   // 上の行が先頭、sRGB のまま
uniform vec4 rect, depthRect;
uniform vec4 plane;        // 画面の中心 xy と大きさ（mm）
uniform float planeZ, shift, relief, span, fov, roomDepth;
uniform bool room, farWhite;
uniform vec2 look;         // 見回し（左右・上下、rad）
uniform vec2 domeEye;      // 180°・360° のときの目の位置 xy（頭の動きを弱めたもの）
out vec4 color;

vec4 pick(vec4 r, vec2 uv) {
  // 隣の目の画がにじまないように、半画素ぶん内側に留める
  vec2 half_ = 0.5 / vec2(textureSize(media, 0)) / r.zw;
  return vec4(r.xy + clamp(uv, half_, 1.0 - half_) * r.zw, 0.0, 0.0);
}

// 奥行きの手がかりになる箱（パネルが開口）。p はパネル上の点、d は光線の向き
vec3 roomColor(vec3 p, vec3 d) {
  if (!room) return vec3(0.0);
  vec3 size = vec3(panel * 0.5, roomDepth);
  vec2 side = (sign(d.xy) * size.xy - p.xy) / d.xy;
  float back = -size.z / d.z, t = min(min(side.x, side.y), back);
  vec3 q = p + d * t;
  vec2 g = t == back ? q.xy : t == side.x ? q.zy : q.xz;
  float cell = panel.x / 4.0;
  vec2 line = abs(fract(g / cell + 0.5) - 0.5) * cell;
  float k = 1.0 - smoothstep(0.08, 0.30, min(line.x, line.y));
  float fade = exp(q.z / size.z * 1.1);
  return mix(vec3(0.030, 0.042, 0.070), vec3(0.20, 0.33, 0.56), k) * fade;
}

vec3 flatScreen(vec3 p, vec3 d) {
  vec3 q = eye + d * ((planeZ - eye.z) / d.z);
  vec2 uv = vec2(q.x - plane.x, plane.y - q.y) / plane.zw + 0.5;
  // 微分は分岐の外で取る（端で縮小画像の段が乱れないように）
  vec2 dx = dFdx(uv) * rect.zw, dy = dFdy(uv) * rect.zw;
  if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) return roomColor(p, d);
  uv.x += shift;
  if (uv.x < 0.0 || uv.x > 1.0) return vec3(0.0);
  return textureGrad(media, pick(rect, uv).xy, dx, dy).rgb;
}

vec3 dome(vec3 p) {
  // 窓は狭い（横 10 度ほど）ので、fov 倍に広げて見せる
  vec3 v = normalize(vec3((p.xy - domeEye) / eye.z * fov, -1.0));
  float cp = cos(look.y), sp = sin(look.y), cy = cos(look.x), sy = sin(look.x);
  v = vec3(v.x, v.y * cp - v.z * sp, v.y * sp + v.z * cp);
  v = vec3(v.x * cy - v.z * sy, v.y, v.x * sy + v.z * cy);
  float lon = atan(v.x, -v.z), lat = asin(clamp(v.y, -1.0, 1.0));
  vec2 uv = vec2(lon / span + 0.5 + shift, 0.5 - lat / 3.14159265);
  if (span > 4.0) uv.x = fract(uv.x); else if (uv.x < 0.0 || uv.x > 1.0) return vec3(0.0);
  return textureLod(media, pick(rect, uv).xy, 0.0).rgb;
}

// 色＋深度: 深度を高さにした浮き彫りに光線を当てる。深度 1（白）が planeZ、0 が relief だけ奥
float heightAt(vec2 uv) {
  float v = textureLod(media, pick(depthRect, uv).xy, 0.0).r;
  return planeZ - relief * (farWhite ? v : 1.0 - v);
}
vec3 reliefScreen(vec3 p, vec3 d) {
  const int STEPS = 96;
  float a = (planeZ - eye.z) / d.z, b = (planeZ - relief - eye.z) / d.z, dt = (b - a) / float(STEPS), t = a;
  for (int i = 0; i <= STEPS; i++, t += dt) {
    vec3 q = eye + d * t;
    vec2 uv = vec2(q.x - plane.x, plane.y - q.y) / plane.zw + 0.5;
    if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) continue;
    if (q.z > heightAt(uv) + 1e-3 * relief) continue;
    float lo = i == 0 ? t : t - dt, hi = t;
    for (int k = 0; k < 6; k++) {
      float m = 0.5 * (lo + hi);
      vec3 r = eye + d * m;
      if (r.z > heightAt(vec2(r.x - plane.x, plane.y - r.y) / plane.zw + 0.5)) lo = m; else hi = m;
    }
    q = eye + d * hi;
    uv = vec2(q.x - plane.x, plane.y - q.y) / plane.zw + 0.5;
    return textureLod(media, pick(rect, uv).xy, 0.0).rgb;
  }
  return roomColor(p, d);
}

void main() {
  vec3 p = vec3((gl_FragCoord.xy / vec2(1080.0, 2160.0) - 0.5) * panel, 0.0), d = p - eye;
  color = vec4(kind == 1 ? flatScreen(p, d) : kind == 2 ? dome(p) : reliefScreen(p, d), 1.0);
}
`;
