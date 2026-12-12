import { t, language } from "../src/lang.js";
// MN1 プレーヤー: 動画・写真（2D、SBS、上下、色＋深度、VR180 / 360）とほかのウィンドウを、ELF-MN1 に立体で出す。
// 画は「窓の奥に置いた画面」として描くので、頭を動かすと画面との位置関係が変わる。
// URL: ?src=（http で開いたときの URL）、&layout= と &shape=（下の PARAMS の値）
import { APERTURE, PANEL_MM, ParamSet, WeavePass, compileProgram, createDriver, fullscreenVertex, mountUI } from "elf-mn1-js";
import { Demo } from "./demo.js";
import { LAYOUTS, Media, detectLayout, eyeAspect, layoutRect } from "./media.js";
import { KINDS, eyeFragment } from "./scene.js";

document.documentElement.lang = language;
document.title = "MN1 Driver";
const query = new URLSearchParams(location.search);
const driver = await createDriver();

// ---------------------------------------------------------------- 開いているもの
let media = null, files = [], index = 0, detected = { layout: "2d", shape: "flat" };
const pan = { x: 0, y: 0 }, look = { x: 0, y: 0 };
const layout = () => (params.get("layout") === "auto" ? detected.layout : params.get("layout"));
const shape = () => (params.get("shape") === "auto" ? detected.shape : params.get("shape"));
function kind() {
  if (!media) return "demo";
  return layout() === "rgbd" ? "relief" : shape() === "flat" ? "flat" : "dome";
}
const on = (...kinds) => () => kinds.includes(kind());
const mm = (v) => `${v > 0 ? "+" : ""}${v.toFixed(0)} mm`;

const params = new ParamSet([
  { key: "layout", label: t("左右の並び", "Layout"), type: "select", def: "auto", transient: true, options: Object.entries(LAYOUTS),
    hint: t("半分: 片目の画を縦横どちらかに縮めて 1 枚に収めたもの（16:9 の SBS 動画の多く）。自動はファイル名と縦横比から選ぶ", "Auto uses the file name and aspect ratio. Half indicates compressed stereo.") },
  { key: "shape", label: t("形", "Projection"), type: "select", def: "auto", transient: true,
    options: [["auto", t("自動", "Auto")], ["flat", t("平面", "Flat")], ["vr180", "180°"], ["vr360", "360°"]], when: () => layout() !== "rgbd", hint: t("180° と 360° は正距円筒の VR 映像", "Choose 180° or 360° for equirectangular video.") },
  { key: "flip", label: t("左右の画が逆", "Swap views"), type: "check", def: false, transient: true, when: () => media && !["2d", "rgbd"].includes(layout()),
    hint: t("交差法の SBS や、奥と手前が逆に見えるときに入れる", "Reverse the depth of stereo media.") },
  { key: "fit", label: t("収め方", "Fit"), type: "select", def: "contain", options: [["contain", t("全体", "Contain")], ["cover", t("窓いっぱい", "Fill")]], when: on("flat", "relief"),
    hint: t("窓いっぱいにすると横長の画は両端が隠れる。ドラッグか、頭を動かしてのぞく", "Fill crops the edges. Drag to pan.") },
  { key: "size", label: t("大きさ", "Scale"), min: 0.3, max: 5, step: 0.05, def: 1, format: (v) => `×${v.toFixed(2)}`, when: on("flat", "relief"), hint: t("ホイールでも変わる", "Use the wheel to zoom.") },
  { key: "z", label: t("置く奥行き", "Depth"), min: -300, max: 40, step: 2, def: -20, format: mm, when: on("flat", "relief"),
    hint: t("画面を窓の何 mm 奥（−）・手前（＋）に置くか。奥に置いて大きくすると、窓からのぞく映画館になる", "Negative moves the image behind the screen. Positive brings it forward.") },
  { key: "shift", label: t("視差のずれ", "Offset"), min: -6, max: 6, step: 0.1, def: 0, transient: true, format: (v) => `${v > 0 ? "+" : ""}${v.toFixed(1)}%`,
    when: () => media && !["2d", "rgbd"].includes(layout()), hint: t("左右の画をずらして、全体を奥（＋）か手前（−）へ動かす。二重に見えて合わないときに", "Align the left and right images to adjust depth.") },
  { key: "relief", label: t("凹凸の深さ", "Relief"), min: 0, max: 150, step: 2, def: 50, format: (v) => `${v} mm`, when: on("relief"), hint: t("色＋深度の、いちばん手前と奥の差", "Distance between the nearest and farthest points.") },
  { key: "farWhite", label: t("深度は白が奥", "White is far"), type: "check", def: false, transient: true, when: on("relief"), hint: t("凹凸が逆に見えるときに入れる", "Reverse the depth map.") },
  { key: "fov", label: t("視野の倍率", "Field of view"), min: 1, max: 12, step: 0.1, def: 5, format: (v) => `×${v.toFixed(1)}`, when: on("dome"),
    hint: t("窓は横 10° ほどしかないので広げて見せる。大きいほど引きの画になり、立体感は弱まる", "A wider field of view reduces the stereo effect.") },
  { key: "follow", label: t("頭で見回す", "Head motion"), min: 0, max: 1, step: 0.05, def: 0.3, format: (v) => `${Math.round(v * 100)}%`, when: on("dome"),
    hint: t("頭を動かしたときの回り方。視野を広げたぶん大きく回るので弱めてある。100% で窓の外の景色と同じ", "Adjust how far the view turns as you move.") },
  { key: "room", label: t("箱の背景", "Grid"), type: "check", def: true, when: on("flat", "relief"), hint: t("奥行きの手がかりになる格子の箱。なしは黒", "Show a grid behind the image for depth cues.") },
  { key: "volume", hint: t("再生音量", "Set media volume."), label: t("音量", "Volume"), min: 0, max: 1, step: 0.02, def: 0.8, format: (v) => `${Math.round(v * 100)}%`, when: () => !!media?.video && !media.video.srcObject },
], "mn1-player");
for (const key of ["layout", "shape"]) if (query.get(key)) params.set(key, query.get(key));
params.addEventListener("change", applyVolume);

// ---------------------------------------------------------------- 再生の操作
const dropHint = t("動画・画像をドロップ", "Drop a video or image here");
const controls = document.createElement("div");
controls.innerHTML = `
  <div><button type="button" data-ui="open">${t("ファイルを開く", "Open media")}</button><button type="button" data-ui="capture">${t("画面を共有", "Share screen")}</button><button type="button" data-ui="demo" hidden>${t("土星に戻る", "Back to Saturn")}</button>
    <input type="file" data-ui="file" multiple accept="video/*,image/*,.mkv" hidden></div>
  <div class="status" data-ui="name">${dropHint}</div>
  <div class="mn1-row" data-ui="transport" hidden>
    <button type="button" data-ui="prev">⏮</button><button type="button" data-ui="play">⏯</button><button type="button" data-ui="next">⏭</button>
    <input type="range" data-ui="seek" min="0" max="1" step="any" value="0"><output data-ui="time"></output></div>`;
const ui = mountUI({
  driver, title: "MN1 Driver",
  sections: [{ title: t("開く", "Media"), element: controls }, { title: t("映し方", "Media settings"), params, when: () => !!media }],
  keysHelp: t("スペース 再生・停止 / J L 5 秒戻る・進む / N B 次・前のファイル / R 位置を戻す\nドラッグで動かす、ホイールで大きさ", "Space Play/pause · J/L Seek · N/B Next/previous · R Reset · Drag to pan · Scroll to zoom"),
});
const $ = Object.fromEntries([...controls.querySelectorAll("[data-ui]")].map((e) => [e.dataset.ui, e]));

function applyVolume() { if (media?.video && !media.video.srcObject) media.video.volume = params.get("volume"); }
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

function use(next) {
  media?.close();
  media = next;
  const track = next.video?.srcObject?.getVideoTracks()[0];
  if (track) track.onended = () => { if (media === next) closeMedia(); };
  detected = detectLayout(media.name, media.width, media.height);
  // 並びはファイルごとに違うので、手で選んだ値は持ち越さない（URL で指定した最初の 1 つは除く）
  if (use.opened) for (const key of ["layout", "shape", "flip", "shift", "farWhite"]) params.set(key, params.byKey.get(key).def);
  use.opened = true;
  resetView();
  applyVolume();
  params.touch();
  ui.message("");
  updateControls();
}
let loadId = 0;
function closeMedia() {
  loadId++;
  media?.close();
  media = null; files = []; detected = { layout: "2d", shape: "flat" };
  $.name.textContent = dropHint;
  $.transport.hidden = true;
  $.demo.hidden = true;
  params.touch();
}
// 読み込みが成功してから一覧を切り替える。後から完了した古い要求は破棄する。
async function load(make, list = [], position = 0) {
  const id = ++loadId;
  ui.message("");
  try {
    const next = await make();
    if (id !== loadId) { next.close(); return; }
    // 縮小中に前の画像が残るのを防ぐ。巨大画像もテクスチャの上限に収める。
    const scale = maxSize / Math.max(next.width, next.height);
    if (scale < 1 && next.video) {
      next.close();
      throw new Error(videoSizeError());
    }
    if (scale < 1) {
      const size = (n) => Math.max(1, Math.floor(n * scale));
      const source = await createImageBitmap(next.source, { resizeWidth: size(next.width), resizeHeight: size(next.height), resizeQuality: "high" })
        .finally(() => next.source.close());
      if (id !== loadId) { source.close(); return; }
      Object.assign(next, { source, width: source.width, height: source.height });
    }
    files = list;
    index = position;
    use(next);
  } catch (e) {
    if (id === loadId && e.name !== "NotAllowedError" && e.name !== "AbortError") ui.message(e.message);
  }
}
function openFiles(list, position = 0) {
  if (!list.length) return;
  const file = list[position];
  return load(() => Media.fromBlob(file, file.name), [...list], position);
}
function step(n) {
  if (media && files.length > 1) return openFiles(files, (index + n + files.length) % files.length);
}
function seek(seconds) { const v = media?.video; if (v && Number.isFinite(v.duration)) v.currentTime = Math.min(v.duration - 0.05, Math.max(0, v.currentTime + seconds)); }
function togglePlay() { const v = media?.video; if (v) { if (v.paused) v.play(); else v.pause(); } }
function resetView() { Object.assign(pan, { x: 0, y: 0 }); Object.assign(look, { x: 0, y: 0 }); }

function updateControls() {
  $.demo.hidden = !media;
  if (!media) return;
  const v = media.video, timeline = !!v && Number.isFinite(v.duration);
  const auto = params.get("layout") === "auto" ? `${t("自動", "Auto")}: ${LAYOUTS[layout()]}` : LAYOUTS[layout()];
  $.name.textContent = `${media.name}  ${media.width}×${media.height}  ${auto}${files.length > 1 ? `  ${index + 1}/${files.length}` : ""}`;
  $.transport.hidden = !timeline && files.length < 2;
  $.prev.hidden = $.next.hidden = files.length < 2;
  $.play.hidden = $.seek.hidden = $.time.hidden = !timeline;
  if (!timeline) return;
  $.play.textContent = v.paused ? "▶" : "⏸";
  if (!$.seek.matches(":active")) $.seek.value = v.currentTime / v.duration;
  $.time.textContent = clock(v.currentTime);
}
setInterval(updateControls, 250);

$.open.onclick = () => $.file.click();
$.file.onchange = () => { openFiles($.file.files); $.file.value = ""; };
$.capture.hidden = !navigator.mediaDevices?.getDisplayMedia;
$.capture.onclick = () => load(Media.capture);
$.demo.onclick = closeMedia;
$.play.onclick = togglePlay;
$.prev.onclick = () => step(-1);
$.next.onclick = () => step(1);
$.seek.oninput = () => { media.video.currentTime = $.seek.value * media.video.duration; };
addEventListener("dragover", (e) => e.preventDefault());
addEventListener("drop", (e) => { e.preventDefault(); openFiles([...e.dataTransfer.files]); });
addEventListener("keydown", (e) => {
  if (ui.key(e) || e.metaKey || e.ctrlKey || e.altKey) return;
  const run = { " ": togglePlay, j: () => seek(-5), l: () => seek(5), n: () => step(1), b: () => step(-1), r: resetView }[e.key.toLowerCase()];
  if (run) { run(); e.preventDefault(); }
});

// ---------------------------------------------------------------- ドラッグとホイール
const canvas = document.getElementById("view");
let idle, pointer = null;
canvas.addEventListener("pointerdown", (e) => canvas.setPointerCapture(e.pointerId));
canvas.addEventListener("pointerleave", () => { pointer = null; });
canvas.addEventListener("pointermove", (e) => {
  const v = driver.last.viewport, limit = (a) => Math.max(-1, Math.min(1, a));
  pointer = { x: limit((e.clientX * devicePixelRatio - v.x) / v.width * 2 - 1), y: limit(1 - (e.clientY * devicePixelRatio - v.y) / v.height * 2) };
  canvas.classList.remove("idle");
  clearTimeout(idle);
  idle = setTimeout(() => canvas.classList.add("idle"), 2500);
  if (!media || !canvas.hasPointerCapture(e.pointerId)) return;
  const k = PANEL_MM.w / (driver.last.viewport.width / devicePixelRatio);   // パネル面での mm
  if (kind() === "dome") {
    const a = k * params.get("fov") / driver.last.view.head.z;   // つかんだところが指に付いてくる角度
    look.x -= e.movementX * a;
    look.y = Math.max(-1.5, Math.min(1.5, look.y + e.movementY * a));
  } else { pan.x += e.movementX * k; pan.y -= e.movementY * k; }
});
canvas.addEventListener("dblclick", resetView);
canvas.addEventListener("wheel", (e) => {
  e.preventDefault();
  if (!media) return;
  const key = kind() === "dome" ? "fov" : "size", s = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015));
  params.set(key, params.get(key) * (key === "fov" ? 1 / s : s));
}, { passive: false });

// ---------------------------------------------------------------- 描画
const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, powerPreference: "high-performance" });
if (!gl) {
  const message = t("WebGL 2 が必要です。ブラウザのグラフィック アクセラレーションを確認してください。", "WebGL 2 is required. Check browser graphics acceleration.");
  ui.message(message);
  ui.toggle(true);
  ui.parts.connect.disabled = ui.parts.show.disabled = true;
  throw new Error(message);
}
const weave = new WeavePass(gl);
const demo = new Demo(gl);
const program = compileProgram(gl, fullscreenVertex, eyeFragment);
const U = new Proxy({}, { get: (cache, name) => (cache[name] ??= gl.getUniformLocation(program, name)) });
const vao = gl.createVertexArray();

function makeTexture(minFilter) {
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, minFilter], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  return t;
}
const eyes = [0, 1].map(() => {
  const texture = makeTexture(gl.LINEAR), fbo = gl.createFramebuffer();
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, APERTURE.w, APERTURE.h);
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  return { texture, fbo };
});
const mediaTexture = makeTexture(gl.LINEAR_MIPMAP_LINEAR);
gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
gl.generateMipmap(gl.TEXTURE_2D);
const maxSize = gl.getParameter(gl.MAX_TEXTURE_SIZE);

const videoSizeError = () => t(`動画の縦横は ${maxSize} px 以下にしてください`, `Video dimensions must not exceed ${maxSize} px.`);

function upload() {
  if (!media?.fresh) return;
  media.fresh = false;
  const { source, width, height } = media;
  if (Math.max(width, height) > maxSize) {
    closeMedia();
    ui.message(videoSizeError());
    return;
  }
  gl.bindTexture(gl.TEXTURE_2D, mediaTexture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  gl.generateMipmap(gl.TEXTURE_2D);
}

/** 画面の中心と大きさ（mm）。固定の距離の正面から見て、窓に収まる（か、窓を覆う）大きさを ×1 とする */
function planeRect(z) {
  const D = driver.params.get("distance"), k = (D - z) / D, W = PANEL_MM.w * k, H = PANEL_MM.h * k;
  const a = eyeAspect(layout(), media.width, media.height);
  const w = params.get("size") * (params.get("fit") === "cover" ? Math.max(W, H * a) : Math.min(W, H * a));
  return [pan.x * k, pan.y * k, w, w / a];
}

function drawEyes(view) {
  const p = params.all(), what = kind(), mode = layout(), z = p.z, relief = what === "relief" ? p.relief : 0;
  gl.useProgram(program);
  gl.bindVertexArray(vao);
  gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, mediaTexture);
  gl.uniform1i(U.media, 0);
  gl.uniform1i(U.kind, KINDS[what]);
  gl.uniform2f(U.panel, PANEL_MM.w, PANEL_MM.h);
  gl.uniform4f(U.plane, ...planeRect(z));
  gl.uniform1f(U.planeZ, z);
  gl.uniform1f(U.relief, Math.max(relief, 0.01));
  gl.uniform1f(U.roomDepth, Math.max(110, 40 - z + relief));
  gl.uniform1i(U.room, +p.room);
  gl.uniform1i(U.farWhite, +p.farWhite);
  gl.uniform1f(U.span, shape() === "vr360" ? 2 * Math.PI : Math.PI);
  gl.uniform1f(U.fov, p.fov);
  gl.uniform2f(U.look, look.x, look.y);
  gl.uniform4f(U.depthRect, ...layoutRect(mode, 2));
  gl.viewport(0, 0, APERTURE.w, APERTURE.h);
  for (let i = 0; i < 2; i++) {
    const e = view.eyes[i];
    gl.uniform3f(U.eye, e.x, e.y, e.z);
    gl.uniform2f(U.domeEye, e.x - view.head.x * (1 - p.follow), e.y - view.head.y * (1 - p.follow));
    gl.uniform4f(U.rect, ...layoutRect(mode, p.flip ? 1 - i : i));
    gl.uniform1f(U.shift, (i ? -0.5 : 0.5) * p.shift / 100);
    gl.bindFramebuffer(gl.FRAMEBUFFER, eyes[i].fbo);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  gl.bindVertexArray(null);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
}

function loop() {
  const frame = driver.frame();
  if (canvas.width !== frame.raster.w || canvas.height !== frame.raster.h) { canvas.width = frame.raster.w; canvas.height = frame.raster.h; }
  upload();
  if (frame.mode === "stereo" || frame.mode === "left" || !frame.view.routing) {
    if (media) drawEyes(frame.view); else demo.draw(eyes.map((e) => e.fbo), APERTURE.w, APERTURE.h, frame, pointer, performance.now() / 1000);
  }
  weave.draw({ left: eyes[0].texture, right: eyes[1].texture, frame });
  requestAnimationFrame(loop);
}
loop();
if (query.get("src") && /^https?:$/.test(location.protocol)) load(() => Media.fromURL(query.get("src")));
