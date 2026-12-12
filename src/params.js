import { t } from "./lang.js";
// 調整できる値の定義と入れ物。画面（ui.js）はこの定義から作るので、項目を足すときはここ（か、アプリ側の定義）だけでよい。
//
// 項目の形:
//   key, label          名前と見出し
//   def                 初期値
//   type                "range"（省略時）| "check" | "select"
//   min, max, step      range の範囲
//   auto                range で null（自動）を許すときの見出し。例 "実測"
//   options             select の [値, 見出し] の並び
//   format(v)           値の表示
//   hint                1 行の説明
//   transient           true なら保存しない
//   when(get)           false を返す間は隠す

const pct = (v) => `${Math.round(v * 100)}%`;
const signed = (digits) => (v) => (v >= 0 ? "+" : "") + v.toFixed(digits);

/** ドライバの項目。どのアプリでも共通 */
export const DRIVER_PARAMS = [
  { key: "mode", label: t("表示", "Test pattern"), type: "select", def: "stereo", transient: true,
    options: [["stereo", t("立体", "Stereo")], ["labels", t("L/R の札", "L/R")], ["border", t("縁", "Border")]],
    hint: t("札: 左目に L、右目に R だけが見えれば正しい。縁: 四辺の線が欠けずに見えれば等倍で出ている", "Check each eye with L/R or verify all four edges with the border.") },
  { key: "phase", label: t("左右位置", "Phase"), min: -0.5, max: 0.5, step: 0.01, def: 0, format: signed(2),
    hint: t("札が混ざって見えるときに動かす（レンズの周期）。ふつうは 0 で合う", "Adjust if the L and R labels overlap. Start at zero.") },
  { key: "swap", label: t("左右を交換", "Swap eyes"), type: "check", def: false, hint: t("左目に R が見えるときに入れる", "Enable if your left eye sees R.") },
  { key: "strength", label: t("立体感", "3D strength"), min: 0, max: 1, step: 0.05, def: 1, format: pct,
    hint: t("左右のカメラの間隔。疲れるとき・二重に見えるときに下げる。0 で平面", "Reduce the camera separation if you see double. Zero gives a flat image.") },
  { key: "ipd", label: t("目の間隔", "Eye spacing"), min: 50, max: 80, step: 0.5, def: null, auto: t("実測", "Auto"), format: (v) => `${v.toFixed(1)} mm`,
    hint: t("センサーの実測の代わりに使う瞳孔間距離", "Override the measured distance between your pupils.") },
  { key: "distance", label: t("固定の距離", "Distance"), min: 250, max: 800, step: 10, def: 380, format: (v) => `${(v / 10).toFixed(0)} cm`,
    hint: t("顔を追えていないときに使う、正面からの距離", "Viewing distance when tracking is unavailable.") },
  { key: "guard", label: t("二重像の抑制", "Ghosting"), min: 0, max: 0.1, step: 0.005, def: 0, format: (v) => v.toFixed(3),
    hint: t("左右の境目で片目だけの光を弱める。SDK のデモは 0.045。上げすぎると細い線が暗くなる", "Reduce leakage at the lens boundary. High values darken fine lines.") },
  { key: "gain", label: t("漏れの補正", "Crosstalk"), min: 0, max: 0.1, step: 0.002, def: null, auto: t("既定", "Default"), format: (v) => v.toFixed(3),
    hint: t("反対の目に漏れる光を打ち消す強さ。既定は約 0.008", "Compensate for light reaching the other eye. Default is about 0.008.") },
  { key: "stabilize", label: t("揺れを抑える", "Stabilize"), type: "check", def: true, hint: t("止まっているときの目の位置の細かい揺れをならす", "Smooth out small movements when holding still.") },
  { key: "lead", label: t("動きの先読み", "Prediction"), min: 0, max: 60, step: 2, def: 0, format: (v) => `${v} ms`,
    hint: t("頭を横に動かしたときの遅れを見越す。上げると揺れやすい", "Offset tracking delay. Higher values can increase jitter.") },
  { key: "force", label: t("どの画面でも並べ替える", "Force output"), type: "check", def: false, transient: true,
    hint: t("出力が 3840×2160 でなくても並べ替えた画を出す（確認用）", "Test interleaving at any resolution.") },
];

/** 値の入れ物。変わると "change" イベント（detail = { key, value }）を出し、localStorage に保存する */
export class ParamSet extends EventTarget {
  constructor(params, storageKey) {
    super();
    Object.assign(this, { params, storageKey, values: {} });
    this.byKey = new Map(params.map((p) => [p.key, p]));
    this.get = this.get.bind(this);
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(storageKey) || "{}") || {}; } catch { /* 保存なし */ }
    for (const [key, v] of Object.entries(saved)) {
      const p = this.byKey.get(key);
      if (p && !p.transient) this.values[key] = this._clean(p, v);
    }
  }

  /** 範囲外や壊れた値は初期値か端に直す */
  _clean(p, v) {
    if (p.type === "check") return !!v;
    if (p.type === "select") return p.options.some(([o]) => o === v) ? v : p.def;
    if (v === null && p.auto) return null;
    return typeof v === "number" && Number.isFinite(v) ? Math.min(p.max, Math.max(p.min, v)) : p.def;
  }

  get(key) {
    const p = this.byKey.get(key);
    if (!p) throw new Error(`知らない項目: ${key}`);
    return this.values[key] ?? p.def;
  }

  set(key, value) {
    const p = this.byKey.get(key);
    if (!p) throw new Error(`知らない項目: ${key}`);
    const v = this._clean(p, value);
    if (v === this.get(key)) return;
    this.values[key] = v;
    this._save();
    this.dispatchEvent(new CustomEvent("change", { detail: { key, value: v } }));
  }

  /** range を step の n 倍だけ動かす（キー操作用） */
  nudge(key, n) {
    const p = this.byKey.get(key);
    this.set(key, +((this.get(key) ?? p.min) + n * p.step).toFixed(6));
  }

  all() { return Object.fromEntries(this.params.map((p) => [p.key, this.get(p.key)])); }
  visible(p) { return !p.when || !!p.when(this.get); }

  /** when の条件など、値以外が変わったことを画面に知らせる */
  touch() { this.dispatchEvent(new CustomEvent("change", { detail: {} })); }

  /** 指定したグループを初期値に戻す。指定がなければ保存する項目だけ */
  reset(keys) { for (const p of this.params) if (keys ? keys.includes(p.key) : !p.transient) this.set(p.key, p.def); }

  _save() {
    const keep = Object.entries(this.values).filter(([key]) => !this.byKey.get(key).transient);
    try { localStorage.setItem(this.storageKey, JSON.stringify(Object.fromEntries(keep))); } catch { /* 保存できなくても動く */ }
  }
}
