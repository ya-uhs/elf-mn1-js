// 画面の言葉はブラウザの言語に合わせる（日本語でなければ英語）。
export const language = typeof window === "undefined" || /^ja\b/i.test(navigator.language) ? "ja" : "en";
export const t = (ja, en) => language === "ja" ? ja : en;
