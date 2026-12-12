// 配布するものを dist/ に作る。
//   dist/mn1-player.html … プレーヤー。この 1 ファイルを Chrome で開くだけで動く
//   dist/elf-mn1.js      … ドライバ。<script type="module"> から import して使う（WASM も入っている）
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bundleHTML, bundleJS, licenseBanner, write } from "./bundle.mjs";

const root = fileURLToPath(new URL("..", import.meta.url)), dist = resolve(root, "dist");
await bundleHTML({ html: resolve(root, "player/index.html"), out: resolve(dist, "mn1-player.html") });
write(resolve(dist, "elf-mn1.js"), licenseBanner() + await bundleJS(resolve(root, "src/index.js")));
