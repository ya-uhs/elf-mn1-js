import { t } from "../src/lang.js";
// プレーヤーが開くもの（動画・画像・画面の取り込み）と、左右の並びの見分け。

export const LAYOUTS = {
  auto: t("自動", "Auto"), "2d": "2D", sbs: t("左右（SBS）", "SBS"), hsbs: t("左右・半分", "Half SBS"), tb: t("上下", "Top/bottom"), htb: t("上下・半分", "Half T/B"), rgbd: t("色＋深度", "RGB+D"),
};

/**
 * ファイル名と画素数から、並びと形を推定する。名前に手がかりがなければ、横長すぎる（3:1 以上）ものだけ SBS とみなす。
 * 半分（half）は、片目の画を縦横どちらかに半分に縮めて 1 枚に収めたもの
 */
export function detectLayout(name, w, h) {
  const n = ` ${name.toLowerCase().replace(/\.[a-z0-9]+$/, "").replace(/[^a-z0-9]+/g, " ")} `;
  const has = (re) => new RegExp(`(?<![a-z0-9])(${re})(?![a-z0-9])`).test(n);
  const shape = has("(vr|fisheye)? ?180|180(x180|3d|vr)") ? "vr180" : has("(vr)? ?360|360(3d|vr)") ? "vr360" : "flat";
  if (has("rgbd|rgb d|color depth|2d depth")) return { layout: "rgbd", shape };
  const half = has("h ?sbs|h ?ou|h ?tb|h ?tab|half|half ?(sbs|ou|tb)"), full = has("f ?sbs|f ?ou|f ?tb|full ?(sbs|ou|tb)|full");
  if (has("[hf]? ?sbs|(half|full) ?sbs|3dh|lr|side by side")) {
    return { layout: shape === "flat" && (half || (!full && w / h < 2.6)) ? "hsbs" : "sbs", shape };
  }
  if (has("[hf]? ?(ou|tb|tab)|(half|full) ?(ou|tb)|3dv|over under|top bottom")) {
    return { layout: shape === "flat" && (half || (!full && w / h > 1.1)) ? "htb" : "tb", shape };
  }
  if (shape === "vr180") return { layout: w / h > 1.5 ? "sbs" : "2d", shape };
  if (shape === "vr360") return { layout: w / h < 1.5 ? "tb" : "2d", shape };
  return { layout: w / h >= 3 ? "sbs" : "2d", shape };
}

/** 並びごとの、左目（i=0）・右目（i=1）・深度（i=2）の範囲 [x, y, 幅, 高さ]（0..1、左上が原点） */
export function layoutRect(layout, i) {
  if (layout === "sbs" || layout === "hsbs") return [i * 0.5, 0, 0.5, 1];
  if (layout === "tb" || layout === "htb") return [0, i * 0.5, 1, 0.5];
  if (layout === "rgbd") return [i === 2 ? 0.5 : 0, 0, 0.5, 1];
  return [0, 0, 1, 1];
}

/** 片目の画の縦横比（幅 / 高さ） */
export function eyeAspect(layout, w, h) {
  return (w / h) * ({ sbs: 0.5, rgbd: 0.5, tb: 2 }[layout] ?? 1);
}

const VIDEO = /\.(mp4|m4v|mov|webm|mkv|ogv)$/i;

/** 開いたもの。source（texImage2D に渡す）、width、height、name、video（動画と取り込みだけ） */
export class Media {
  static async fromBlob(blob, name) {
    if (!(blob.type.startsWith("video/") || VIDEO.test(name))) {
      const source = await createImageBitmap(blob).catch(() => { throw new Error(t(`開けない: ${name}（画像は JPEG・PNG・WebP・AVIF、動画は MP4・WebM・MOV）`, `Cannot open ${name}. Try JPEG, PNG, WebP, AVIF, MP4, WebM or MOV.`)); });
      return new Media({ name, source, width: source.width, height: source.height });
    }
    return Media._video(name, { src: URL.createObjectURL(blob) });
  }

  static async fromURL(url) {
    const r = await fetch(url);
    if (!r.ok) throw new Error(t(`読めない: ${url}（${r.status}）`, `Cannot load ${url} (${r.status})`));
    return Media.fromBlob(await r.blob(), decodeURIComponent(new URL(url, location.href).pathname.split("/").pop()));
  }

  /** ほかのウィンドウや画面を映す。ユーザー操作の中で呼ぶ */
  static async capture() {
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 60, width: { ideal: 3840 }, height: { ideal: 2160 } }, audio: false });
    return Media._video(t("画面の取り込み", "Screen share"), { srcObject: stream });
  }

  static async _video(name, props) {
    const video = Object.assign(document.createElement("video"), { playsInline: true, loop: true, preload: "auto" }, props);
    const track = video.srcObject?.getVideoTracks()[0];
    try {
      await new Promise((ok, ng) => {
        video.onloadeddata = ok;
        video.onerror = () => ng(new Error(t(`再生できない: ${name}`, `Cannot play ${name}. Try a browser-supported MP4, WebM or MOV.`)));
        if (track) {
          track.onended = () => ng(new DOMException("Capture ended", "AbortError"));
          if (track.readyState === "ended") track.onended();
        }
      });
      // 音ありの自動再生が断られたら、音を消して始める
      await video.play().catch(() => { video.muted = true; return video.play(); }).catch(() => {});
      if (track?.readyState === "ended") throw new DOMException("Capture ended", "AbortError");
    } catch (error) {
      if (props.src) URL.revokeObjectURL(props.src);
      props.srcObject?.getTracks().forEach((track) => track.stop());
      throw error;
    } finally {
      video.onloadeddata = video.onerror = null;
      if (track) track.onended = null;
    }
    const media = new Media({ name, source: video, video, width: video.videoWidth, height: video.videoHeight });
    video.onresize = () => { media.width = video.videoWidth; media.height = video.videoHeight; };   // 取り込み元の大きさが変わった
    return media;
  }

  constructor(props) { Object.assign(this, { fresh: true }, props); if (this.video) this._watch(); }

  /** 新しいコマが届いたときだけテクスチャを作り直す */
  _watch() { this.video.requestVideoFrameCallback?.(() => { this.fresh = true; if (!this.closed) this._watch(); }); }

  close() {
    this.closed = true;
    this.source.close?.();
    if (!this.video) return;
    this.video.onresize = null;
    this.video.pause();
    this.video.srcObject?.getTracks().forEach((track) => { track.onended = null; track.stop(); });
    if (this.video.src) URL.revokeObjectURL(this.video.src);
    this.video.removeAttribute("src");
    this.video.srcObject = null;
  }
}
