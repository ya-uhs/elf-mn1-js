// テストで使う MN1Core。SDK の CPU 版で並べ替えを求める関数を足してある（test/mn1_core_check.wasm が要る）。
import { MN1Core } from "../src/core.js";

export class CheckCore extends MN1Core {
  /** 直前の view について、パネルの y 行目（上から）の左目の割合（RGB × 1080） */
  weightsRow(y) { return this._floats(this.wasm.weights_row(y)); }

  /** y 行目の左右の画（RGBA8 × 1080）を合成する */
  compositeRow(y, left, right) {
    const n = left.length;
    this._bytes(n).set(left);
    this._bytes(n, n).set(right);
    return this._bytes(this.wasm.composite_row(y), n * 2).slice();
  }
}
