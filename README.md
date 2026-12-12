# elf-mn1-js

日本語 | [English](README.en.md)

[![build](https://github.com/ya-uhs/elf-mn1-js/actions/workflows/build.yml/badge.svg)](https://github.com/ya-uhs/elf-mn1-js/actions/workflows/build.yml)

ソニーの空間再現ディスプレイ ELF-MN1 を、ブラウザから直接使うための非公式 JavaScript ドライバです。動画や写真を立体で見るためのプレーヤーも付いています。

## 概要

ELF-MN1 のセンサーと Web Serial で通信し、見ている人の目の位置に合わせた立体映像を WebGL2 で表示します。Unity や公式ランタイムは必要ありません。

- **ドライバ**（`elf-mn1.js`）: 接続、視線認識、左右の画像の合成、全画面表示、設定画面。three.js と素の WebGL2 で使えます。
- **プレーヤー**（`mn1-player.html`）: 2D、SBS、上下、RGBD、VR180 / 360 の動画と写真を再生します。1 つの HTML ファイルで動きます。

光学計算とセンサーの処理には、Rust 製の [r1cebank/elf-mn1-sdk](https://github.com/r1cebank/elf-mn1-sdk) を WebAssembly にして使っています。

## 必要なもの

- ELF-MN1（USB-C で接続）
- Chrome または Edge（Web Serial と WebGL2 を使います）

動作を確認しているのは macOS の Chrome だけです。Windows と Linux では未確認です。

## はじめかた

### ディスプレイの設定

OS のディスプレイ設定で、ELF-MN1 を次のようにします。

- 拡張ディスプレイ（ミラーリングしない）
- 解像度 3840×2160、拡大率 100%

センサーを使うほかのアプリは終了してください。

### プレーヤーを使う

1. [mn1-player.html をダウンロード](https://github.com/ya-uhs/elf-mn1-js/releases/latest/download/mn1-player.html)して、Chrome で開きます。
2. **MN1 に接続**を押します。ポートの選択画面が 2 回出るので、ELF-MN1 を 1 つずつ選びます。
3. **MN1 に表示**を押します。初回は、ウィンドウの管理の許可を求められるので許可します。
4. 動画や写真をウィンドウにドロップします。

ウィンドウがすでに ELF-MN1 の上にあるときは、3 のあとに出る**この画面を使う**を押します。

| 形式 | 自動で判別するファイル名の例 |
| --- | --- |
| 左右（SBS） | `movie_sbs.mp4` `movie_LR.mp4` |
| 左右・半分 | `movie_hsbs.mp4` |
| 上下 | `movie_tb.mp4` `movie_ou.mp4` |
| 上下・半分 | `movie_htb.mp4` `movie_hou.mp4` |
| 色＋深度 | `photo_rgbd.png` |
| VR180 / VR360 | `movie_vr180.mp4` `movie_360.mp4` |

`_sbs` `_LR` `_tb` `_ou` は、縦横比から通常か半分かも判別します。判別が違うときは、設定画面の「映し方」で選べます。

| キー | 動作 |
| --- | --- |
| `P` | 設定画面を開く・閉じる |
| `M` | 表示テスト（L/R、縁） |
| `←` `→` | 左右位置の調整 |
| `S` | 左右の交換 |
| `Space` | 再生・停止 |
| `J` `L` | 5 秒戻る・進む |
| `N` `B` | 次・前のファイル |
| `R` | 位置を戻す |

### 自分のアプリで使う

[elf-mn1.js](https://github.com/ya-uhs/elf-mn1-js/releases/latest/download/elf-mn1.js) をダウンロードして、HTML と同じフォルダに置きます。three.js で立方体を表示する例です。

```html
<!DOCTYPE html>
<meta charset="utf-8">
<style>
  body { margin: 0; background: #000; overflow: hidden }
  canvas { position: fixed; inset: 0; width: 100%; height: 100% }
</style>
<script type="importmap">
  { "imports": { "three": "https://cdn.jsdelivr.net/npm/three@0.187.0/build/three.module.js" } }
</script>
<script type="module">
  import * as THREE from "three";
  import { APERTURE, ThreeWeave, createDriver, mountUI, placeCamera } from "./elf-mn1.js";

  const driver = await createDriver();
  const ui = mountUI({ driver, title: "My App" });
  addEventListener("keydown", (e) => ui.key(e));

  const renderer = new THREE.WebGLRenderer();
  const canvas = document.body.appendChild(renderer.domElement);
  const weave = new ThreeWeave(THREE, renderer);
  const cameras = [new THREE.Camera(), new THREE.Camera()];
  const targets = cameras.map(() => new THREE.WebGLRenderTarget(APERTURE.w, APERTURE.h, { samples: 4 }));

  const scene = new THREE.Scene();
  const cube = new THREE.Mesh(new THREE.BoxGeometry(25, 25, 25), new THREE.MeshNormalMaterial());
  scene.add(cube);

  renderer.setAnimationLoop((time) => {
    const frame = driver.frame();
    const { w, h } = frame.raster;
    if (canvas.width !== w || canvas.height !== h) renderer.setSize(w, h, false);

    cube.rotation.set(time / 2000, time / 1500, 0);
    cameras.forEach((camera, i) => {
      placeCamera(camera, frame.view, i);
      renderer.setRenderTarget(targets[i]);
      renderer.render(scene, camera);
    });
    weave.draw({ left: targets[0].texture, right: targets[1].texture, frame });
  });
</script>
```

`file://` では読み込めないので、ローカルサーバーで開きます。

```sh
python3 -m http.server 8000   # http://localhost:8000
```

## ディレクトリ構成

```
elf-mn1-js/
├── src/                 ドライバ本体
│   ├── index.js         公開 API
│   ├── driver.js        接続、視点、全画面表示
│   ├── serial.js        Web Serial での通信
│   ├── core.js          WASM の呼び出し
│   ├── mn1_core.wasm    core-rs/ のビルド結果
│   ├── view.js          目の位置と射影行列
│   ├── shader.js        左右の画像を合成するシェーダ
│   ├── weave.js         WebGL2 用の描画
│   ├── three.js         three.js 用の描画
│   ├── params.js        設定項目
│   ├── ui.js            設定画面
│   ├── panel.js         パネルの寸法
│   └── lang.js          日本語と英語の切り替え
├── core-rs/             elf-mn1-sdk の WASM ラッパー（Rust）
├── player/              プレーヤー
├── test/                テスト
├── tools/               ビルド用スクリプト
└── .github/workflows/   CI とリリース
```

## API

座標の単位は mm です。原点はパネルの中心で、+X が右、+Y が上、+Z が手前です。パネルの大きさは 68.04 × 136.08 mm です。

### `createDriver(options?)`

ドライバを作ります。`Promise<MN1Driver>` を返します。

| オプション | 型 | 既定値 | 説明 |
| --- | --- | --- | --- |
| `storageKey` | `string` | `"mn1-driver"` | 設定を保存する localStorage のキー |

### `MN1Driver`

| メソッド・プロパティ | 説明 |
| --- | --- |
| `connect(progress?)` | センサーに接続します。クリックなどのユーザー操作の中で呼びます。`progress(n)` は、ポートを選ぶ前に選択済みの数（0、1）で呼ばれます |
| `disconnect()` | センサーを止めて切断します |
| `connected` | 接続中なら `true` |
| `show(element?, { current }?)` | ELF-MN1 に全画面で表示します。ユーザー操作の中で呼びます。画面を特定できないときは、`manual: true` の付いたエラーになります。`current: true` を渡すと、今の画面を使います |
| `frame(near = 10, far = 3000)` | 現在の視点と描画サイズを返します。毎フレーム呼びます |
| `status()` | 表示用の状態を `{ sensor, diagnostics, output }` の文字列で返します |
| `visibleArea()` | ウィンドウのうち ELF-MN1 に映る範囲を `{ x, width }`（CSS ピクセル）で返します。映らないときは `null` です |
| `params` | 設定値の `ParamSet` |
| `"change"` イベント | 接続や表示の状態が変わったときに発生します |

`frame()` の戻り値:

| プロパティ | 説明 |
| --- | --- |
| `view.eyes` | 左目と右目の位置 `[{ x, y, z }, { x, y, z }]` |
| `view.projections` | 左目と右目の射影行列（列優先、16 要素） |
| `view.head` | 両目の中点 `{ x, y, z }` |
| `view.tracked` | 目を追跡できていれば `true` |
| `raster` | canvas に設定する大きさ `{ w, h }` |
| `viewport` | canvas の中でパネルに映る範囲 `{ x, y, width, height }` |
| `onPanel` | ELF-MN1 に 3840×2160 の全画面で表示していれば `true`。`false` の間は左目の画像だけを表示します |
| `mode` | 表示モード `"stereo" \| "labels" \| "border" \| "left"` |

### 描画

左右の画像を 1080×2160 のテクスチャに描き、`draw()` で合成して canvas に出します。

| API | 説明 |
| --- | --- |
| `new ThreeWeave(THREE, renderer)` | three.js 用 |
| `new WeavePass(gl)` | WebGL2 用 |
| `.draw({ left, right, frame, linear })` | 合成して表示します。`linear` はテクスチャがリニア色空間かどうかで、既定値は three.js 用が `true`、WebGL2 用が `false` です |
| `placeCamera(camera, view, i)` | three.js のカメラに左目（`0`）か右目（`1`）の視点を設定します |
| `compileProgram(gl, vertex, fragment)` | GLSL ES 3.00 のプログラムを作ります。`#version` の行は自動で付きます |
| `fullscreenVertex` | 画面全体を覆う三角形の頂点シェーダ |

### `mountUI({ driver, title, sections, keysHelp })`

接続、全画面表示、設定のパネルをページに追加します。`sections` に `{ title, params }` か `{ title, element }` を渡すと、アプリの項目を足せます。

| 戻り値のメソッド | 説明 |
| --- | --- |
| `key(event)` | 共通のキー操作を処理します。処理したら `true` を返します |
| `toggle(open?)` | パネルを開閉します |
| `message(text)` | パネルにメッセージを表示します |
| `toast(text)` | メッセージを短い時間だけ表示します |

### `ParamSet`

設定値の入れ物です。値は localStorage に保存され、変わると `"change"` イベントが発生します。アプリの設定にも使えます。

```js
const params = new ParamSet([
  { key: "speed", label: "速さ", min: 0, max: 2, step: 0.1, def: 1 },
  { key: "grid", label: "グリッド", type: "check", def: true },
], "my-app");

mountUI({ driver, sections: [{ title: "表示", params }] });
params.get("speed");   // 1
```

| メソッド | 説明 |
| --- | --- |
| `get(key)` / `set(key, value)` | 値を読み書きします |
| `all()` | すべての値をオブジェクトで返します |
| `nudge(key, n)` | 値を `step` の `n` 倍だけ動かします |
| `reset(keys?)` | 指定した項目を初期値に戻します。省略すると、保存される項目をすべて戻します |

`driver.params` の項目（`DRIVER_PARAMS`）:

| キー | 既定値 | 範囲 | 説明 |
| --- | --- | --- | --- |
| `strength` | `1` | 0〜1 | 立体感。0 で平面 |
| `ipd` | `null` | 50〜80 mm | 目の間隔。`null` は自動 |
| `distance` | `380` | 250〜800 mm | 追跡できないときの視聴距離 |
| `phase` | `0` | −0.5〜0.5 | 左右位置 |
| `swap` | `false` | | 左右の交換 |
| `guard` | `0` | 0〜0.1 | 二重像の抑制 |
| `gain` | `null` | 0〜0.1 | 漏れの補正。`null` は既定値 |
| `stabilize` | `true` | | 揺れを抑える |
| `lead` | `0` | 0〜60 ms | 動きの先読み |
| `mode` | `"stereo"` | `stereo` `labels` `border` | 表示テスト |
| `force` | `false` | | 3840×2160 以外でも合成して表示 |

### 定数

| 名前 | 値 | 説明 |
| --- | --- | --- |
| `PANEL_MM` | `{ w: 68.04, h: 136.08 }` | パネルの大きさ（mm） |
| `APERTURE` | `{ w: 1080, h: 2160 }` | 片目の画像の大きさ（px） |
| `DEFAULT_DISTANCE_MM` | `380` | 標準の視聴距離 |
| `EYE_SEPARATION_MM` | `63` | 標準の目の間隔 |
| `panelViewport(w, h)` | | 映像信号の中でパネルに映る範囲を返す関数 |

## 開発

Node.js が必要です。WASM はビルド済みのものが入っているので、`core-rs/` を変更しない限り Rust は要りません。

```sh
git clone https://github.com/ya-uhs/elf-mn1-js.git
cd elf-mn1-js
npm install
npm run build
```

| コマンド | 説明 |
| --- | --- |
| `npm run build` | `dist/` に `mn1-player.html` と `elf-mn1.js` を作ります |
| `npm run serve` | 開発用サーバー（http://localhost:8766/player/ ） |
| `npm test` | 単体テスト |
| `npm run test:browser` | ブラウザでの表示テスト |
| `npm run test:device` | 実機テスト（カメラが動きます） |
| `npm run build:core` | WASM のビルド（Rust 1.88 以降と `wasm32-unknown-unknown`） |
| `npm run test:core` | Rust のテスト |

バージョンのタグを push すると、GitHub Actions がテストとビルドを行い、Releases に公開します。

```sh
npm version patch && git push --follow-tags
```

## 注意事項

- 非公式のソフトウェアです。ソニーとは関係ありません。
- 本体には、情報の読み出しとカメラの開始・停止だけを送ります。本体の設定は変更しません。
- 本体から読み出したキャリブレーションは、保存も送信もしません。
- 視線を追跡できるのは 1 人です。

## 謝辞

- [r1cebank/elf-mn1-sdk](https://github.com/r1cebank/elf-mn1-sdk)（Rust、MIT）: このドライバの土台です。光学計算とセンサーの処理を WebAssembly にして使い、シェーダと通信手順を移植しています。
- [aRySt0cat/elf-mn1-mac-sdk](https://github.com/aRySt0cat/elf-mn1-mac-sdk)（C / Metal、MIT）: 表示テスト（L/R、縁）を移植しています。土星のデモも、このアプリのものを参考にしています。

## ライセンス

[MIT](LICENSE)。第三者のコードのライセンスは [THIRD_PARTY.md](THIRD_PARTY.md) にあります。
