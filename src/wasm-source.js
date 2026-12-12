// WASM のバイト列。ソースのまま使うときはここで取りに行き、まとめるとき（tools/bundle.mjs）は
// このモジュールを、WASM を埋め込んだものに差し替える（file:// では fetch できないため）。
export default async function wasmSource() {
  const r = await fetch(new URL("./mn1_core.wasm", import.meta.url));
  if (!r.ok) throw new Error("mn1_core.wasm を読めない");
  return r.arrayBuffer();
}
