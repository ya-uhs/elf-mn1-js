# 第三者のコード

## r1cebank/elf-mn1-sdk

`src/mn1_core.wasm`（`core-rs/`）は、r1cebank/elf-mn1-sdk（https://github.com/r1cebank/elf-mn1-sdk 、1b40a70、0.2.0）を
そのままリンクしている。`core-rs/src/lib.rs` の `Stabilizer` は `src/display/mod.rs`、`Motion` は `src/display/live.rs`、`src/shader.js` の並べ替え（`route`）は
`src/display/interleave.wgsl` を移植したもので、`src/serial.js` の手順は `src/device.rs`・`src/tracking.rs`・`src/display/live.rs` に合わせた。元のライセンス:

```
MIT License

Copyright (c) 2026 kari_mikumao

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

WASM には Rust の標準ライブラリ（MIT または Apache-2.0、Copyright (c) The Rust Project Contributors）も含まれる。

## aRySt0cat/elf-mn1-mac-sdk

`src/shader.js` の表示テスト（L/R の札・縁）は、aRySt0cat/elf-mn1-mac-sdk（https://github.com/aRySt0cat/elf-mn1-mac-sdk 、2026-12-12 時点の ccb2df0）の
`app/Scene.metal` を GLSL に移植したもの。`player/demo-shader.js` の土星は、同じファイルの `planetScene` を手本に作り直したもの。元のライセンス:

```
MIT License

Copyright (c) 2026 aRySt0cat and contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
