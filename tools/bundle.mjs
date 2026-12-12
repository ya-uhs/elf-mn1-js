// まとめる道具。elf-mn1-js を使うアプリからも import して使える。
import { build } from "esbuild";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { embedWasm } from "./embed-wasm.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
/** 配布物の先頭に入れる、このドライバと第三者のライセンス */
const license = () => ["LICENSE", "THIRD_PARTY.md"].map((f) => readFileSync(resolve(root, f), "utf8")).join("\n");

/** 1 つの JS にまとめる（WASM も埋め込む）。options は esbuild の設定への追加 */
export async function bundleJS(entry, { alias = {}, ...options } = {}) {
  const r = await build({
    entryPoints: [entry], bundle: true, format: "esm", minify: true, write: false, target: "es2022", legalComments: "inline", logLevel: "warning",
    loader: { ".wasm": "binary" }, plugins: [embedWasm], alias: { "elf-mn1-js": resolve(root, "src/index.js"), ...alias }, ...options,
  });
  const js = r.outputFiles[0].text;
  if (js.includes("wasm-source") || js.includes("mn1_core.wasm")) throw new Error("WASM が埋め込まれていない");
  return js;
}

/**
 * HTML と、その中の <script type="module" src="./X"> を 1 つの HTML にまとめる。サーバも CDN もいらず、file:// で開ける。
 * edit(html) で仕上げの加工ができる。notices は、同梱したほかのものの表示
 */
export async function bundleHTML({ html, out, alias, nodePaths, notices = "", edit = (s) => s }) {
  let text = readFileSync(html, "utf8");
  const tag = text.match(/<script type="module" src="(\.\/[^"]+)"><\/script>/);
  if (!tag) throw new Error(`${html} に module の script がない`);
  const js = (await bundleJS(resolve(dirname(html), tag[1]), { alias, nodePaths })).replaceAll("</script", "<\\/script");
  text = text.replace(/<script type="importmap">[\s\S]*?<\/script>\n?/, "").replace(tag[0], () => `<script type="module">\n${js}\n</script>`);
  text = edit(text).replace("<head>", () => `<head>\n<!--\n${`${license()}\n${notices}`.replaceAll("--", "- -")}\n-->`);
  write(out, text);
}

export function write(out, text) {
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, text);
  console.log(`${out}: ${(Buffer.byteLength(text) / 1024).toFixed(0)} KB`);
}

export const licenseBanner = () => `/*\n${license().replaceAll("*/", "* /")}*/\n`;
