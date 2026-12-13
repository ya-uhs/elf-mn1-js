// ヘッドレス Chromium での確認。
//   1. 並べ替え: GLSL（WeavePass と ThreeWeave）と SDK の CPU 版（WASM）を、4K の全画素のサブピクセルで比べる
//   2. プレーヤー（dist/mn1-player.html）を file:// で開き、偽の本体（mock_serial.js）につないで、
//      SBS 動画の左右の画がそれぞれの目の画素に届くか、調整が効くかまで
// 使い方: npm run test:browser  /  node test/browser.mjs [swiftshader|metal|…（ANGLE の種類。既定 swiftshader）]
// ブラウザは MN1_CHROME、Playwright の Chromium、Google Chrome の順に探す。MN1_SHOTS=ディレクトリ で画を残す。
// local/calibration.bin（実機から読んだ値。コミットしない）があれば、それでも比べる。
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { bundleJS } from "../tools/bundle.mjs";
import { launch } from "./launch.mjs";
import { CheckCore } from "./check_core.js";
import "./mock_serial.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const angle = process.argv[2] || "swiftshader", shots = process.env.MN1_SHOTS;
const check = readFileSync(resolve(root, "test/mn1_core_check.wasm"));
const { calibration, eyeFrame } = globalThis.makeFakeMN1;
const browser = await launch(angle);
try {
  await weave();
  await player();
  console.log("すべて通った");
} finally { await browser.close(); }

async function weave() {
  const p = await browser.newPage();
  p.on("pageerror", (e) => console.error(e));
  await p.setContent("<!DOCTYPE html>");
  await p.addScriptTag({ content: await bundleJS(resolve(root, "test/weave_page.js")), type: "module" });
  await p.waitForFunction(() => window.ready);
  console.log(`Chromium ${browser.version()}  ${await p.evaluate(() => window.gpuName())}`);

  const pose = (x, y, z, extra = {}) => ({ temperature: 45, ...extra,
    frame: [...eyeFrame({ left: { x: x - 31, y, z }, right: { x: x + 31, y: y + 2, z: z + 5 } }, 1, 1)] });
  const poses = [pose(0, 0, 380), pose(57, -71, 274), pose(-120, 60, 520), pose(30, 110, 700), pose(0, 0, 380, { guard: 0.045 }), pose(-40, 20, 430, { phase: 0.5, temperature: 20 })];
  const sets = [["合成の値", [...calibration()]]];
  const real = resolve(root, "local/calibration.bin");
  if (existsSync(real)) sets.push(["実機の値", [...readFileSync(real)]]);
  for (const how of ["raw", "three"]) {
    for (const [name, data] of sets) {
      const worst = { selection: 0, off1: 0, over1: 0 };
      for (const { white: w, noise: n } of await p.evaluate((a) => window.compareWithSDK(a), { how, calibration: data, poses, wasm: [...check] })) {
        assert.equal(w.outside + n.outside, 0, "パネルの外が黒でない");
        assert.equal(w.subpixels, 1080 * 2160 * 3);
        assert.equal(w.over1 + n.over1, 0, "CPU 版と 2 階調以上違う");
        // 実 GPU は平方根や積和の丸めが違い、割合がちょうど 0.5 の境目で 127 と 128 に分かれることがある
        if (angle === "swiftshader") assert.equal(w.selection, 0, "左右の選択が CPU 版と違う");
        for (const k of Object.keys(worst)) worst[k] = Math.max(worst[k], w[k]);
      }
      console.log(`${how} ${name}（${poses.length} 視点）: 6998400 サブピクセル中、左右の選択の違い 最大 ${worst.selection}、1 階調の差 最大 ${worst.off1}、2 階調以上 ${worst.over1}`);
    }
  }
  await p.close();
}

async function player() {
  const helper = await browser.newPage();
  /** 画面の一部を RGBA の配列で取る（CSS の画素 = 信号の画素） */
  async function pixels(p, clip) {
    const png = (await p.screenshot({ clip })).toString("base64");
    return helper.evaluate(async (b64) => {
      const b = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
      const c = new OffscreenCanvas(b.width, b.height).getContext("2d");
      c.drawImage(b, 0, 0);
      return [...c.getImageData(0, 0, b.width, b.height).data];
    }, png);
  }
  const context = await browser.newContext({ viewport: { width: 3840, height: 2160 }, deviceScaleFactor: 1, locale: "ja-JP" });
  const p = await context.newPage(), errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  p.on("request", (r) => { if (!/^(file|data|blob):/.test(r.url())) errors.push(`外への通信: ${r.url()}`); });
  await p.addInitScript({ path: resolve(root, "test/mock_serial.js") });
  await p.addInitScript(() => {
    window.getScreenDetails = async () => ({ currentScreen: screen, screens: [screen] });
  });
  await p.goto(pathToFileURL(resolve(root, "dist/mn1-player.html")).href);
  // 位置を固定して、CPU 版と同じ視点で比べられるようにする
  const pose = { left: { x: -40, y: 12, z: 410 }, right: { x: 24, y: 12, z: 410 } };
  await p.evaluate((e) => { window.fakeMN1.options.eyes = () => e; }, pose);
  const shot = async (name) => { if (shots) { mkdirSync(shots, { recursive: true }); await p.screenshot({ path: resolve(shots, `player-${name}.png`) }); } };
  const text = (ui) => p.locator(`[data-ui=${ui}]`).textContent();
  const until = (ui, re) => p.waitForFunction(([k, r]) => new RegExp(r).test(document.querySelector(`[data-ui=${k}]`).textContent), [ui, re.source], { timeout: 15000 });
  const param = (key) => p.locator(`[data-param=${key}]`);
  const slide = (key, v) => param(key).locator("input").evaluate((e, x) => { e.value = x; e.dispatchEvent(new Event("input")); }, v);
  const pick = (key, v) => param(key).locator(`[data-value="${v}"]`).click();

  await until("output", /プレビュー/);
  assert.ok(await p.locator(".mn1-ui").isVisible(), "通常の4Kはプレビュー");
  const inStrip = async (what) => {
    await p.locator(what).waitFor();
    const b = await p.locator(what).boundingBox();
    assert.ok(b && b.x >= 1380 && b.x + b.width <= 2460, `${what} が MN1 に見える範囲にない`);
  };
  await inStrip(".mn1-ui");       // MN1 に見えるのは中央だけ。全画面にする前のボタンもそこに要る
  assert.ok(await param("layout").isHidden());
  await p.locator("[data-ui=show]").click();
  await inStrip("[data-ui=current]");
  await p.locator("[data-ui=current]").click();
  await until("output", /平面で表示中/);
  assert.equal(await p.locator(".mn1-ui").isHidden(), true, "MN1 では操作パネルを閉じて始める");
  await shot("0-flat");
  await p.keyboard.press("p");
  await shot("1-ui");
  await inStrip(".mn1-ui");
  await p.locator("[data-ui=connect]").click();
  await until("sensor", /追従中.*ELF-MN1/);
  await until("output", /立体で表示中/);
  await p.waitForTimeout(300);
  await shot("2-demo");

  // SBS 動画: 左の画は赤、右の画は青の四角。両方が重なるところで、赤は左目の画素、青は右目の画素だけに出るはず
  await p.locator("[data-ui=file]").setInputFiles(resolve(root, "test/media/clip_fsbs.webm"));
  await until("name", /2560×720.*自動: 左右（SBS）/);
  await slide("z", 0);
  await p.locator("[data-ui=play]").click();
  await p.waitForTimeout(400);
  await shot("3-sbs-ui");
  await p.keyboard.press("p");
  await p.mouse.move(100, 100);
  await p.waitForTimeout(400);
  await shot("4-sbs");

  const core = await CheckCore.load(check);
  core.setCalibration(calibration());
  core.decode(1, eyeFrame(pose, 1, 1));
  assert.equal(core.track(1), 1);
  async function leftRight(view, channelOfLeft) {
    core.view({ tracked: true, distance: 380, temperature: 25.5, ...view });
    const y = 1070, x0 = 280, n = 170, w = core.weightsRow(y), got = await pixels(p, { x: 1380 + x0, y, width: n, height: 1 });
    let ok = 0, total = 0;
    for (let i = 0; i < n; i++) for (const c of [0, 2]) {
      const left = w[(x0 + i) * 3 + c];
      if (Math.abs(left - 0.5) < 0.2) continue;          // 境目は混ざるので除く
      total++;
      ok += (got[i * 4 + c] > 128) === (c === channelOfLeft ? left > 0.5 : left < 0.5);
    }
    return ok / total;
  }
  assert.equal(await leftRight({}, 0), 1, "左右の画が、それぞれの目の画素に届いていない");
  await p.keyboard.press("s");
  await p.waitForTimeout(200);
  assert.equal(await leftRight({ phase: -0.5 }, 0), 1, "左右の交換（S）が効いていない");
  await p.keyboard.press("s");
  await p.keyboard.press("p");
  await param("flip").locator("input").check();
  await p.waitForTimeout(200);
  await p.keyboard.press("p");
  await p.waitForTimeout(200);
  assert.equal(await leftRight({}, 2), 1, "「左右の画が逆」が効いていない");

  await p.keyboard.press("p");
  assert.match(await text("sensor"), /追従中 · ELF-MN1 01\.02\.00/);

  for (const [key, v] of [["shape", "vr180"], ["layout", "rgbd"], ["layout", "2d"]]) {
    await pick(key, v);
    await p.waitForTimeout(150);
    await shot(`5-${v}`);
  }
  await p.locator("[data-ui=connect]").click();
  await until("sensor", /未接続/);
  await until("output", /平面で表示中/);
  assert.equal(await text("sensor"), "未接続");
  assert.equal(await text("diagnostics"), "");
  assert.deepEqual(await p.evaluate(() => [window.fakeMN1.unknown, window.fakeMN1.stops]), [[], 1]);
  assert.deepEqual(errors, []);
  console.log(`プレーヤー: ${await text("name")} ／ 左右の画、交換、調整が効いた`);
  await context.close();

  // MN1 でない画面ではプレビュー（左目の画）と操作パネルを出す
  const small = await browser.newPage({ locale: "en-US", viewport: { width: 1280, height: 800 } });
  await small.addInitScript({ path: resolve(root, "test/mock_serial.js") });
  await small.goto(pathToFileURL(resolve(root, "dist/mn1-player.html")).href);
  await small.locator("[data-ui=output]", { hasText: "Preview" }).waitFor();
  assert.equal(await small.locator(".mn1-ui").isVisible(), true);
  assert.equal(await small.locator("[data-ui=connect]").textContent(), "Connect ELF-MN1");
  assert.ok(await small.locator("[data-param=shape]").isHidden());
  if (shots) await small.screenshot({ path: resolve(shots, "saturn.png") });
  // 幾何: 固定の視点（左目 x=-31.5、z=380）から、z=-100 に置いた全体表示の 2D の画の右端が来る位置（左端は窓の外）
  await small.locator("[data-ui=file]").setInputFiles(resolve(root, "test/media/clip_fsbs.webm"));
  await small.locator("[data-param=layout] [data-value='2d']").click();
  await small.locator("[data-param=room] input").uncheck();
  await small.locator("[data-param=z] input").evaluate((e) => { e.value = -100; e.dispatchEvent(new Event("input")); });
  await small.waitForTimeout(400);
  if (shots) await small.screenshot({ path: resolve(shots, "player-6-preview.png") });
  const row = await pixels(small, { x: 440, y: 385, width: 400, height: 1 });
  const bright = (i) => row[i * 4 + 2] > 30, last = [...Array(400).keys()].findLast(bright);
  const k = 380 / 480, edge = -31.5 + (34.02 / k + 31.5) * k;   // 右端のパネル面での x（mm）
  assert.ok(Math.abs(last + 1 - (edge / 68.04 + 0.5) * 400) < 1.5, `右端 ${last}`);
  await small.locator("[data-ui=demo]").click();
  assert.ok(await small.locator("[data-param=layout]").isHidden());
  // 共有をキャンセルしても、読み込み済みの画像とファイル一覧は残る。
  const png = await small.screenshot({ clip: { x: 500, y: 300, width: 100, height: 100 } });
  await small.locator("[data-ui=file]").setInputFiles(["one.png", "two.png"].map(name => ({ name, mimeType: "image/png", buffer: png })));
  await small.locator("[data-ui=name]", { hasText: "one.png" }).waitFor();
  await small.evaluate(() => {
    navigator.mediaDevices.getDisplayMedia = async () => { throw new DOMException("cancel", "NotAllowedError"); };
  });
  await small.locator("[data-ui=capture]").click();
  await small.locator("[data-ui=next]").click();
  await small.locator("[data-ui=name]", { hasText: "two.png" }).waitFor();
  // テスト用のキャンバスを共有し、ブラウザ側の共有停止を再現。
  await small.evaluate(() => {
    navigator.mediaDevices.getDisplayMedia = async () => {
      const canvas = document.createElement("canvas"), ctx = canvas.getContext("2d");
      const stream = canvas.captureStream(10);
      window.captureTrack = stream.getVideoTracks()[0];
      window.paint = setInterval(() => ctx.fillRect(0, 0, 100, 100), 100);
      return stream;
    };
  });
  await small.locator("[data-ui=capture]").click();
  await small.locator("[data-ui=name]", { hasText: "Screen share" }).waitFor();
  await small.evaluate(() => {
    clearInterval(window.paint);
    window.captureTrack.dispatchEvent(new Event("ended"));
  });
  await small.locator("[data-ui=demo]").waitFor({ state: "hidden" });
  assert.equal(await small.evaluate(() => window.captureTrack.readyState), "ended");
  await small.locator("[data-ui=connect]").click();
  await small.locator("[data-ui=sensor]", { hasText: "Tracking" }).waitFor();
  await small.locator("[data-ui=connect]").click();
  await small.locator("[data-ui=sensor]", { hasText: "Disconnected" }).waitFor();
  assert.equal(await small.evaluate(() => window.fakeMN1.stops), 1);
  // 許可がまだで、MN1 かもしれない画面にいるときは、見えない許可の確認を出さずに、その画面を使うかを先に聞く
  {
    const context = await browser.newContext({ locale: "ja-JP", viewport: { width: 3840, height: 2160 }, deviceScaleFactor: 1 }), page = await context.newPage();
    await page.addInitScript(() => {
      navigator.permissions.query = async () => ({ state: "prompt" });
      window.asked = 0;
      window.getScreenDetails = () => { window.asked++; return new Promise(() => {}); };
    });
    await page.goto(pathToFileURL(resolve(root, "dist/mn1-player.html")).href);
    await page.locator("[data-ui=show]").click();
    await page.locator("[data-ui=message]", { hasText: "ここが MN1 なら" }).waitFor();
    assert.equal(await page.evaluate(() => window.asked), 0);
    await page.locator("[data-ui=show]").click();
    await page.locator("[data-ui=message]", { hasText: "許可" }).waitFor();
    assert.equal(await page.evaluate(() => window.asked), 1, "もう一度押せば許可を求める");
    await page.locator("[data-ui=current]").click();
    await page.waitForFunction(() => /平面で表示中/.test(document.querySelector("[data-ui=output]").textContent));
    await context.close();
  }
  // 画面の名前で MN1 を選ぶ。macOS での名前は「SR Display MN」
  for (const label of ["SR Display MN", "ELF-MN1"]) {
    const page = await browser.newPage({ locale: "en-US", viewport: { width: 1280, height: 800 } });
    await page.addInitScript((name) => {
      window.getScreenDetails = async () => ({
        screens: [{ label: "SONY", width: 3840, height: 2160, devicePixelRatio: 1 }, { label: name }], currentScreen: screen,
      });
      document.addEventListener("DOMContentLoaded", () => {
        document.documentElement.requestFullscreen = async ({ screen }) => { window.selectedLabel = screen.label; };
      });
    }, label);
    await page.goto(pathToFileURL(resolve(root, "dist/mn1-player.html")).href);
    await page.locator("[data-ui=show]").click();
    await page.waitForFunction((name) => window.selectedLabel === name, label);
    assert.ok((await page.locator(".mn1-ui").boundingBox()).x < 20, "MN1 でない画面では左上に出す");
    await page.close();
  }
  await small.close();
}
