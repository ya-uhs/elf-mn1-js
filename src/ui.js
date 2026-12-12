import { t } from "./lang.js";
// 操作パネル。ドライバの項目（params.js）とアプリの項目から画面を作り、値の変更をすぐ反映する。
//
// プレビューでは左上に出す。MN1 に全画面で出しているときは、パネルの表示範囲の下半分に大きな字で重ねる
// （両目に同じ画素が出るので、パネルの面に平らに見える。上半分で効き目を見ながら調整できる）。
// 全画面中は別ウィンドウが見えなくなるため、この形にしている。
//
//   const ui = mountUI({ driver, title: "名前", sections: [{ title: "見出し", params: 自分の ParamSet }, { element }] });
//   addEventListener("keydown", (e) => ui.key(e) || 自分のキー(e));

const CSS = /* css */ `
.mn1-ui,.mn1-gear,.mn1-toast{font:13px/1.5 system-ui,sans-serif;color:#dde;box-sizing:border-box}
.mn1-ui{position:fixed;z-index:10;left:10px;top:10px;width:25.5em;max-width:calc(100% - 20px);max-height:calc(100% - 20px);overflow:auto;background:#0b1220ee;
  border:1px solid #223;border-radius:.6em;padding:.8em .9em;user-select:none}
.mn1-ui[hidden],.mn1-gear[hidden]{display:none}
.mn1-ui *{box-sizing:border-box}
.mn1-ui input{font:inherit}
.mn1-ui h1{font-size:1.1em;margin:0 2em .4em 0;overflow-wrap:anywhere}
.mn1-ui button{font:inherit;color:#cde;background:#18233a;border:1px solid #2a3a58;border-radius:.4em;padding:.25em .7em;margin:.15em .3em .15em 0;cursor:pointer}
.mn1-ui [data-ui=connect]:not(:disabled){background:#245aca;border-color:#497ef1;color:white}
.mn1-ui button:disabled{opacity:.55;cursor:default}
.mn1-ui button:hover{border-color:#4b78f0}
.mn1-ui button.on{background:#2f5bd3;color:#fff;border-color:#4b78f0}
.mn1-ui .close{position:absolute;right:.5em;top:.5em;margin:0}
.mn1-ui .status{font-size:.85em;color:#9ab;font-variant-numeric:tabular-nums}
.mn1-ui .message{color:#fc9}
.mn1-ui details{border-top:1px solid #223;margin-top:.6em;padding-top:.4em}
.mn1-ui summary{cursor:pointer;font-weight:600;margin-bottom:.2em}
.mn1-row{display:flex;align-items:center;gap:.5em;margin:.2em 0;min-height:1.9em}
.mn1-row[hidden]{display:none}
.mn1-row>.name{flex:0 0 7.6em;color:#9ab}
.mn1-row>.options{flex:1;display:flex;flex-wrap:wrap}
.mn1-row>.options button{padding:.1em .5em}
.mn1-row>output{flex:0 0 4.2em;text-align:right;font-variant-numeric:tabular-nums}
.mn1-ui input[type=range]{flex:1;min-width:0;height:1.4em;margin:0;appearance:none;background:none;cursor:pointer}
.mn1-ui input[type=range]::-webkit-slider-runnable-track{height:.35em;border-radius:.2em;background:#2a3a58}
.mn1-ui input[type=range]::-webkit-slider-thumb{appearance:none;width:1.1em;height:1.1em;margin-top:-.375em;border-radius:50%;background:#6f97ff}
.mn1-ui input[type=range].auto::-webkit-slider-thumb{background:#556}
.mn1-ui input[type=checkbox]{width:1.3em;height:1.3em;margin:0;accent-color:#2f5bd3}
.mn1-ui .hint{font-size:.85em;color:#9ab;margin:.3em 0 0;min-height:3em}
.mn1-gear{position:fixed;z-index:9;border:0;border-radius:50%;width:2.2em;height:2.2em;padding:0;background:#18233acc;cursor:pointer}
.mn1-toast{position:fixed;z-index:11;background:#000b;border-radius:.4em;padding:.3em .8em;pointer-events:none;opacity:0;transition:opacity .2s}
.mn1-toast.on{opacity:1}
`;

function el(tag, props = {}, ...children) {
  const e = document.createElement(tag);
  const { data, ...rest } = props;
  Object.assign(e, rest);
  if (data) Object.assign(e.dataset, data);
  e.append(...children);
  return e;
}

/** ParamSet の 1 項目の行。値が変わったら refresh() で合わせる */
function paramRow(set, p) {
  const get = () => set.get(p.key), put = (v) => set.set(p.key, v);
  const row = el("div", { className: "mn1-row", data: { param: p.key } }, el("span", { className: "name", textContent: p.label }));
  let show;
  if (p.type === "check") {
    const input = el("input", { type: "checkbox", onchange: () => put(input.checked) });
    row.append(input);
    show = (v) => { input.checked = v; };
  } else if (p.type === "select") {
    const buttons = p.options.map(([value, text]) => el("button", { type: "button", textContent: text, data: { value }, onclick: () => put(value) }));
    row.append(el("div", { className: "options" }, ...buttons));
    show = (v) => buttons.forEach((b) => b.classList.toggle("on", b.dataset.value === v));
  } else {
    const input = el("input", { type: "range", min: p.min, max: p.max, step: p.step, oninput: () => put(parseFloat(input.value)) });
    const out = el("output");
    row.append(input, out);
    if (p.auto) row.append(el("button", { type: "button", className: "auto", textContent: p.auto, onclick: () => put(null) }));
    const auto = row.querySelector(".auto");
    // ダブルクリックで初期値に戻す
    input.ondblclick = () => put(p.def);
    show = (v) => {
      input.value = v ?? (p.min + p.max) / 2;
      input.classList.toggle("auto", v === null);
      auto?.classList.toggle("on", v === null);
      out.textContent = v === null ? "" : p.format ? p.format(v) : String(v);
    };
  }
  return { row, refresh() { row.hidden = !set.visible(p); show(get()); } };
}

function paramSection({ title, params, keys, open = true, element, when }) {
  const box = el("details", { open }, el("summary", { textContent: title }));
  if (element) box.append(element);
  if (params) {
    const rows = params.params.filter((p) => !keys || keys.includes(p.key)).map((p) => paramRow(params, p));
    const hint = el("p", { className: "hint", textContent: t("項目を指すと説明が出る。つまみのダブルクリックで初期値", "Hover for help. Double-click a slider to reset.") });
    const initial = hint.textContent;
    for (const [i, p] of params.params.filter((p) => !keys || keys.includes(p.key)).entries()) {
      rows[i].row.onpointerenter = rows[i].row.onfocusin = () => { hint.textContent = p.hint || initial; };
    }
    const refresh = () => { box.hidden = !!when && !when(); rows.forEach((r) => r.refresh()); };
    params.addEventListener("change", refresh);   // ほかの項目に左右される行（when）があるので全部合わせる
    refresh();
    box.append(...rows.map((r) => r.row), hint, el("button", { type: "button", textContent: t("初期値に戻す", "Reset section"), onclick: () => params.reset(keys) }));
  }
  return box;
}

export function mountUI({ driver, title = "", sections = [], keysHelp = "" }) {
  document.head.append(el("style", { textContent: CSS }));
  const $ = {};
  const part = (name, tag, props = {}) => ($[name] = el(tag, { ...props, data: { ui: name } }));
  const root = el("div", { className: "mn1-ui" },
    part("title", "h1", { textContent: title }),
    part("close", "button", { type: "button", className: "close", textContent: "×", title: t("閉じる（P）", "Close (P)"), onclick: () => ui.toggle(false) }),
    el("div", {}, part("connect", "button", { type: "button" }), part("show", "button", { type: "button", textContent: t("MN1 に表示", "Display on MN1") })),
    part("current", "button", { type: "button", hidden: true, textContent: t("この画面を使う", "Use this screen") }),
    part("sensor", "div", { className: "status" }), part("output", "div", { className: "status" }),
    part("message", "div", { className: "status message" }),
    ...sections.map(paramSection),
    paramSection({ title: t("立体の調整", "Display settings"), params: driver.params, open: false, keys: ["strength", "ipd", "distance"] }),
    paramSection({ title: t("詳細設定", "Advanced"), params: driver.params, open: false, keys: ["phase", "swap", "guard", "gain", "stabilize", "lead"] }),
    paramSection({ title: t("表示テスト", "Diagnostics"), element: part("diagnostics", "div", { className: "status" }), params: driver.params, open: false, keys: ["mode", "force"] }),
    paramSection({ title: t("操作方法", "Shortcuts"), open: false, element: el("p", { className: "status",
      innerText: [t("P 操作パネル / M 札・縁の確認 / ← → 左右位置 / S 左右交換", "P Controls · M Test pattern · ← → Phase · S Swap eyes"), keysHelp].join("\n") }) }));
  const gear = el("button", { type: "button", className: "mn1-gear", textContent: "⚙", title: t("操作パネル（P）", "Controls (P)"), onclick: () => ui.toggle(true) });
  const toastBox = el("div", { className: "mn1-toast" });
  document.body.append(root, gear, toastBox);

  // 開いているかは、プレビューと MN1 で別に覚える（MN1 では閉じて始める）
  const open = { preview: true, panel: false };
  let where = "preview", moved = 0, toastTimer;
  addEventListener("pointermove", () => { moved = performance.now(); if (!open[where]) gear.hidden = !!document.pointerLockElement; });

  const ui = {
    root, parts: $,
    get isOpen() { return open[where]; },
    toggle(on = !open[where]) {
      open[where] = on;
      if (on) document.exitPointerLock?.();
      ui.update();
    },
    message(text) { $.message.textContent = text; if (text && !open[where]) ui.toast(text); },
    toast(text) {
      toastBox.textContent = text;
      toastBox.classList.add("on");
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => toastBox.classList.remove("on"), 1800);
    },
    /** 共通のキー。処理したら true */
    key(e) {
      if (e.metaKey || e.ctrlKey || e.altKey) return false;
      const { params } = driver, slider = e.target instanceof HTMLInputElement && e.target.type === "range";
      const step = (n) => { params.nudge("phase", n); ui.toast(`${t("左右位置", "Phase")} ${params.get("phase").toFixed(2)}`); };
      switch (e.key) {
        case "ArrowLeft": if (slider) return false; step(e.shiftKey ? -5 : -1); break;
        case "ArrowRight": if (slider) return false; step(e.shiftKey ? 5 : 1); break;
        case "p": case "P": ui.toggle(); break;
        case "s": case "S": params.set("swap", !params.get("swap")); ui.toast(params.get("swap") ? t("左右: 交換", "Eyes swapped") : t("左右: そのまま", "Normal eye order")); break;
        case "m": case "M": {
          const { options } = params.byKey.get("mode"), i = options.findIndex(([v]) => v === params.get("mode"));
          const [value, text] = options[(i + 1) % options.length];
          params.set("mode", value); ui.toast(text); break;
        }
        default: return false;
      }
      e.preventDefault();
      return true;
    },
    update() {
      const { onPanel, viewport } = driver.last || driver.frame(), dpr = window.devicePixelRatio || 1;
      where = onPanel ? "panel" : "preview";
      document.body.classList.toggle("mn1-on-panel", onPanel);
      // MN1 に見える範囲。全画面にする前も MN1 の上にあればここに置く（左上に出すと、MN1 では見えない）
      const area = onPanel ? { x: viewport.x / dpr, width: viewport.width / dpr } : driver.visibleArea();
      const x = area?.x ?? 0, w = area?.width ?? viewport.width / dpr, size = area ? Math.max(13, w / 27) : 13;
      for (const e of [root, gear, toastBox]) e.style.fontSize = `${size}px`;
      Object.assign(root.style, area
        ? { left: `${x + size * 0.75}px`, top: "auto", bottom: `${size * 0.75}px`, maxHeight: "46%" } : { left: "", top: "", bottom: "", maxHeight: "" });
      Object.assign(gear.style, { left: area ? `${x + w - size * 2.8}px` : "10px", top: `${size * 0.6}px` });
      Object.assign(toastBox.style, { left: `${x + size * 0.6}px`, top: `${size * 0.6}px`, maxWidth: `${w - size * 4}px` });
      root.hidden = !open[where];
      gear.hidden = open[where] || !!document.pointerLockElement || (onPanel && performance.now() - moved > 3000);
      const s = driver.status();
      $.sensor.textContent = s.sensor;
      $.diagnostics.textContent = s.diagnostics;
      $.output.textContent = s.output;
      $.connect.textContent = driver.connected ? t("接続を切る", "Disconnect") : t("MN1 に接続", "Connect ELF-MN1");
    },
  };

  if (!navigator.serial) {
    $.connect.disabled = true;
    ui.message(t("接続には Web Serial 対応の Chrome / Edge が必要です。", "Open in Chrome or Edge with Web Serial to connect."));
  }
  $.connect.onclick = async () => {
    $.connect.disabled = true;
    ui.message("");
    try {
      if (driver.connected) await driver.disconnect();
      else await driver.connect((count) => ui.message(count
        ? t("2/2 もう一方のポートを選択", "2/2 Select the other port")
        : t("1/2 MN1 のポートを1つ選択", "1/2 Select one ELF-MN1 port")));
      ui.message("");
    } catch (error) {
      ui.message(error.name === "SecurityError"
        ? t("ポートの許可を確認し、もう一度接続してください。", "Check serial port permission and click Connect again.")
        : error.message);
    }
    finally { $.connect.disabled = false; ui.update(); }
  };
  const show = async (current) => {
    const asking = setTimeout(() => {
      if (driver.asking) ui.message(driver.visibleArea()
        ? t("ウィンドウの左上に出る確認で「許可」を選んでください。MN1 では見えないので、ほかの画面に移して選びます。", "Choose Allow in the prompt at the top left of the window. It is not visible on the MN1, so move the window to another display.")
        : t("ブラウザが出す確認で「許可」を選んでください。", "Choose Allow in the browser prompt."));
    }, 400);
    try {
      await driver.show(document.documentElement, { current });
      clearTimeout(asking);
      $.current.hidden = true;
      ui.message("");
    } catch (error) {
      clearTimeout(asking);
      $.current.hidden = false;
      ui.message(error.manual ? error.message
        : t("全画面にできませんでした。ブラウザのダイアログが出ていれば閉じて、もう一度押してください。", "Fullscreen was blocked. Close any browser dialog and click again."));
    }
  };
  $.show.onclick = () => show(false);
  $.current.onclick = () => show(true);
  let queued = false;
  driver.addEventListener("change", () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; ui.update(); }); } });
  setInterval(() => ui.update(), 250);
  ui.update();
  return ui;
}
