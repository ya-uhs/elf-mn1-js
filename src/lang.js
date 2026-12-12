// 配布版はブラウザの言語に合わせる。?lang=en / ?lang=ja で明示できる。
const requested = typeof window === "undefined" ? "ja" : new URLSearchParams(location.search).get("lang") || navigator.language;
export const language = /^ja\b/i.test(requested) ? "ja" : "en";
export const t = (ja, en) => language === "ja" ? ja : en;
