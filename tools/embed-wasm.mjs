// esbuild のプラグイン: src/wasm-source.js（fetch で取る）を、WASM のバイト列を埋め込んだものに差し替える。
// 使う側の build には loader: { ".wasm": "binary" } も要る。
import { dirname } from "node:path";

export const embedWasm = {
  name: "embed-wasm",
  setup(b) {
    b.onLoad({ filter: /[\\/]src[\\/]wasm-source\.js$/ }, ({ path }) => ({
      contents: 'import bytes from "./mn1_core.wasm"; export default async () => bytes;',
      loader: "js", resolveDir: dirname(path),
    }));
  },
};
