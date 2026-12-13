import { t } from "./lang.js";
// ELF-MN1 のブラウザ用ドライバの入口。接続・視点・出力の大きさ・調整値をまとめる。
//
//   const driver = await createDriver();
//   button.onclick = () => driver.connect();              // ユーザー操作の中で呼ぶ（ポートの選択が出る）
//   function loop() {
//     const frame = driver.frame(10, 3000);                // 視点は frame.view（パネル中心からの mm）
//     … frame.view.eyes[i] と projections[i] で、左右の目から 1080×2160 ずつ描く …
//     weave.draw({ left, right, frame });                  // weave.js か three.js
//     requestAnimationFrame(loop);
//   }
import { MN1Core } from "./core.js";
import { MN1Tracker, findPorts } from "./serial.js";
import { APERTURE, panelViewport } from "./panel.js";
import { DRIVER_PARAMS, ParamSet } from "./params.js";
import { currentView } from "./view.js";
import wasmSource from "./wasm-source.js";

const SIGNAL = { w: 3840, h: 2160 };   // MN1 に送る 4K 信号
const MN1_NAME = /\bMN1\b|\bSR Display MN\b/i;   // OS が報告する画面の名前。macOS では「SR Display MN」

/** 利用者に画面を選んでもらう必要があるときのエラー。message をそのまま見せる */
const manual = (message) => Object.assign(new Error(message), { manual: true });

export class MN1Driver extends EventTarget {
  /** core は読み込み済みの MN1Core。ふつうは createDriver() で作る */
  constructor(core, { storageKey = "mn1-driver" } = {}) {
    super();
    this.core = core;
    this.tracker = new MN1Tracker(core);
    this.tracker.addEventListener("change", () => this.dispatchEvent(new Event("change")));
    this.params = new ParamSet(DRIVER_PARAMS, storageKey);
    this._raster = { w: 0, h: 0 };
  }

  get connected() { return this.tracker.running; }

  /** つなぐ。許可済みのポートが足りなければ、選択の画面が最大 2 回出る（IF1 と IF3。順番は問わない）。つなげなければ例外 */
  connect(progress) {
    // 接続中にもう一度呼ばれたら、同じ結果を返す
    if (!this._connecting) {
      const attempt = this._connecting = this._connect(progress, () => this._connecting !== attempt);
      const done = () => { if (this._connecting === attempt) this._connecting = null; };
      attempt.then(done, done);
    }
    return this._connecting;
  }

  async _connect(progress, cancelled) {
    if (!("serial" in navigator)) throw new Error(t("Web Serial が必要です。Chrome / Edge で開いてください。", "Web Serial required. Open in Chrome or Edge."));
    if (this.connected) return;
    const ports = await findPorts(progress);
    if (cancelled()) throw new Error(t("接続を中止しました", "Connection cancelled"));
    await this.tracker.start(ports);
  }

  /** 切る。つないでいる途中なら中止し、connect() は例外で終わる */
  async disconnect() {
    this._connecting = null;
    await this.tracker.stop();
  }

  /**
   * 毎フレームの最初に呼ぶ。near と far は mm。戻り値:
   *   view      今の視点（view.js）
   *   raster    描画の大きさ { w, h }（画面の画素）。canvas の大きさが違えば、これに合わせてから描く
   *   viewport  その中のパネルの範囲（panelViewport）
   *   onPanel   MN1 に全画面で出しているか。false ならプレビュー（左目の画だけ）
   *   mode      並べ替えのモード（shader.js の MODES）
   */
  frame(near = 10, far = 3000) {
    // 毎フレーム大きさを確かめる。画面をまたぐ全画面（Mac の Chrome）では resize の通知が来ないことがある
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(window.innerWidth * dpr), h = Math.round(window.innerHeight * dpr);
    const resized = w !== this._raster.w || h !== this._raster.h;
    if (resized) this._raster = { w, h };
    const o = this.params.all();
    // 画面情報がない場合、手動指定後に等倍表示を抜けたら再指定が必要。
    if (!this._details && this._onPanel && (w !== SIGNAL.w || h !== SIGNAL.h)) this._target = null;
    const selected = this._target && (!this._details || this._details.currentScreen === this._target);
    const onPanel = o.force || !!(selected && w === SIGNAL.w && h === SIGNAL.h);
    const viewport = panelViewport(w, h) || { x: 0, y: 0, width: w, height: h };
    const view = currentView(this.core, this.tracker, o, near, far);
    this.last = { view, raster: this._raster, viewport, onPanel, mode: onPanel ? o.mode : "left" };
    const changed = this._onPanel !== onPanel;
    this._onPanel = onPanel;
    if (resized || changed) this.dispatchEvent(new Event("change"));
    return this.last;
  }

  /** 名前で 1 つに決まったときだけ、MN1 の画面を返す */
  _screenOfMN1() {
    const matches = this._details?.screens.filter((s) => MN1_NAME.test(s.label)) || [];
    return matches.length === 1 ? matches[0] : null;
  }

  /**
   * ウィンドウの中で MN1 に見える範囲 { x, width }（CSS の画素）。MN1 に出ていなければ null。
   * MN1 に見えるのは 4K 信号の中央だけなので、全画面にする前の操作パネルもここに置く。
   * MN1 がどの画面かわからないうちは、4K の画面を MN1 かもしれないとみなす。
   */
  visibleArea() {
    const dpr = window.devicePixelRatio || 1, s = this._details?.currentScreen || screen, mn1 = this._screenOfMN1();
    if (mn1 ? s !== mn1 : Math.round(s.width * dpr) !== SIGNAL.w || Math.round(s.height * dpr) !== SIGNAL.h) return null;
    const left = (s.left ?? s.availLeft ?? 0) + (SIGNAL.w - APERTURE.w) / 2 / dpr - window.screenX;
    const x = Math.max(0, left), width = Math.min(window.innerWidth, left + APERTURE.w / dpr) - x;
    return width > 0 ? { x, width } : null;
  }

  /** 機種名で一意に識別できるときだけ自動選択。画面情報が取れなければ現在の画面を明示的に選んでもらう。 */
  async show(element = document.documentElement, { current = false } = {}) {
    if (!current && !this._details && window.getScreenDetails) {
      // 初回はブラウザが許可を求める。確認はウィンドウの左上に出て MN1 の上では見えず、出ている間は全画面にもできない。
      // そのため、MN1 かもしれない画面にいるときは、先に「この画面か」を選んでもらう（もう一度呼べば許可を求める）
      const permission = await navigator.permissions?.query({ name: "window-management" }).then((p) => p.state, () => "");
      if (permission === "prompt" && !this._offered && this.visibleArea()) {
        this._offered = true;
        throw manual(t("ここが MN1 なら「この画面を使う」を押してください。違うなら、もう一度「MN1 に表示」を押してください。", "If this is the MN1, click Use this screen. Otherwise click Display on MN1 again."));
      }
      this.asking = true;
      this._details = await window.getScreenDetails().catch(() => null);   // 断られたら手動選択
      this.asking = false;
    }
    const details = this._details;
    const target = current ? details?.currentScreen || screen : this._screenOfMN1();
    if (!target) throw manual(t("ウィンドウを MN1 へ移して「この画面を使う」を押してください。", "Move this window to the MN1 and click Use this screen."));
    // OS 側の全画面（macOS の ⌃⌘F など）ですでに等倍ならそのまま使う。
    const here = !details || target === details.currentScreen;
    const fullSize = Math.round(innerWidth * devicePixelRatio) === SIGNAL.w && Math.round(innerHeight * devicePixelRatio) === SIGNAL.h;
    if (!(here && fullSize)) {
      if (here) await element.requestFullscreen();
      else await element.requestFullscreen({ screen: target });
    }
    this._target = target;
    this.dispatchEvent(new Event("change"));
  }

  /** 画面に出す状態の文 */
  status() {
    const s = this.tracker.state, { view, raster, onPanel } = this.last || this.frame();
    const head = view.tracked && view.head;
    const preview = this._target
      ? t("MN1 で 3840×2160 の全画面にしてください", "Use 3840×2160 fullscreen on the MN1")
      : t("プレビュー", "Preview");
    const output = !onPanel ? preview : view.routing ? t("立体で表示中", "Stereo") : t("平面で表示中", "2D");
    const model = [s.model, s.firmware].filter(Boolean).join(" ");
    return {
      sensor: [s.status, model, s.rate && s.rate.toFixed(0) + " Hz", s.note].filter(Boolean).join(" · "),
      diagnostics: [s.temperature != null && s.temperature + " °C", head && `x=${head.x.toFixed(0)} y=${head.y.toFixed(0)} z=${head.z.toFixed(0)} mm`].filter(Boolean).join(" · "),
      output: `${raster.w}×${raster.h} · ${output}`,
    };
  }
}

/** options は { storageKey }。調整値を保存する localStorage のキー */
export async function createDriver(options) {
  const d = new MN1Driver(await MN1Core.load(await wasmSource()), options);
  // 閉じる・再読み込みのときにカメラを止める（間に合わなくても、次の接続でそのまま使うか、約 75 秒で止まる）
  document.addEventListener("fullscreenchange", () => {
    if (!document.fullscreenElement) d._target = null;
  });
  addEventListener("pagehide", () => { if (d.connected) d.tracker.stop(); });
  return d;
}

