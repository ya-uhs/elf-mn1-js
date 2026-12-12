// 実機の確認: src/serial.js を Node から本物の ELF-MN1 につなぎ、読み出しと追従を見る。
//   node test/device.mjs [秒数（既定 5）] [ポート 1] [ポート 2]
// カメラが動く。読んだキャリブレーションは個体固有なので local/（.gitignore 済み）にだけ書く。
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { MN1Core } from "../src/core.js";
import { MN1Tracker } from "../src/serial.js";
import { NodePort, listPorts } from "../tools/node-serial.mjs";

const [seconds = "5", ...given] = process.argv.slice(2);
const paths = given.length ? given : listPorts();
if (paths.length !== 2) { console.error(`ポートを 2 つに決められない: ${paths.join(" ") || "なし"}`); process.exit(1); }

const core = await MN1Core.load(readFileSync(new URL("../src/mn1_core.wasm", import.meta.url)));
const encode = core.encode.bind(core), sent = [];
const t0 = performance.now();
core.encode = (...a) => { const b = encode(...a); sent.push(`${((performance.now() - t0) / 1000).toFixed(1)}s ${Buffer.from(b).toString("hex")}`); return b; };

const tracker = new MN1Tracker(core), seen = {};
tracker.addEventListener("change", () => { seen[tracker.state.status] = (seen[tracker.state.status] || 0) + 1; });
process.on("SIGINT", () => tracker.stop().then(() => process.exit(1)));
await tracker.start(paths.map((p) => new NodePort(p)));
if (!tracker.running) { console.error(tracker.state.status); process.exit(1); }
const s = tracker.state;
console.log(`IF1 = ${tracker._control.port.path}  ${s.model} ${s.firmware}  ${s.temperature} ℃  パネル ${s.panel.w.toFixed(2)} × ${s.panel.h.toFixed(2)} mm  ${s.note}`);
const dir = new URL("../local/", import.meta.url);
mkdirSync(dir, { recursive: true });
writeFileSync(new URL("calibration.bin", dir), tracker.calibration);
console.log(`local/calibration.bin に保存（sha256 ${createHash("sha256").update(tracker.calibration).digest("hex").slice(0, 8)}…）`);

const end = performance.now() + seconds * 1000;
while (performance.now() < end && tracker.running) {
  await new Promise((r) => setTimeout(r, 1000));
  const v = core.view({ tracked: tracker.tracking(), distance: 380, temperature: s.temperature });
  const f = (p) => `(${[p.x, p.y, p.z].map((x) => x.toFixed(1)).join(", ")})`;
  console.log(`${s.status}  ${s.rate.toFixed(0)} Hz  ${s.temperature} ℃  ${tracker.tracking() ? "追従" : "固定"}  左目 ${f(v.eyes[0])} 右目 ${f(v.eyes[1])}`);
}
const lost = !tracker.running;
await tracker.stop(lost ? s.status : undefined);
console.log("状態の内訳:", seen);
console.log("送った要求:\n  " + sent.join("\n  "));
process.exit(lost ? 1 : 0);
