// テスト用のヘッドレスブラウザ。elf-mn1-js を使うアプリのテストからも使える
import { chromium } from "playwright-core";

/** angle: "swiftshader"（どこでも同じ結果）、"metal" など（実 GPU） */
export async function launch(angle = "swiftshader") {
  const args = [`--use-angle=${angle}`, "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--autoplay-policy=no-user-gesture-required"];
  const tries = [process.env.MN1_CHROME && { executablePath: process.env.MN1_CHROME }, { channel: "chromium" }, { channel: "chrome" }];
  let last;
  for (const t of tries.filter(Boolean)) { try { return await chromium.launch({ ...t, args, headless: true }); } catch (e) { last = e; } }
  throw last;
}
