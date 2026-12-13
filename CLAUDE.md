# CLAUDE.md — elf-mn1-js で作業するエージェント向け

まず `README.md` を読む。コメントと画面の文言は日本語（画面は `t(ja, en)` で英語も付ける）。README は `README.md`（日本語）と `README.en.md`（英語）を同じ内容に保つ。

- **使う人に要らないものを入れない**。確認や比較のための処理は `test/` に置き、`src/`・`player/`・公開 API・設定項目に混ぜない。
- **ここにはアプリ固有の知識を入れない**。プレーヤーは汎用のものだけを扱う。
- 本体に送るのは `core-rs/src/lib.rs` の `command` にある要求だけ（r1cebank/elf-mn1-sdk の `docs/protocol.md` で確認済みの読み出しと、
  カメラの開始 20・停止 2f）。ほかのコマンドを試さない。
- 実機のキャリブレーションは個体固有。`local/`（.gitignore 済み）以外に置かず、コミットも配布もしない。
- 並べ替えた画は 4K 信号の x=1380 から 1080×2160 に**等倍**で出す。拡大縮小・フィルタを挟まない。
- `src/` は依存なしで動かす（three.js も引数で受け取る）。`core-rs/` を変えたら `npm run build:core` で
  `src/mn1_core.wasm` と `test/mn1_core_check.wasm`（検証用の関数入り。配布しない）を作り直し、両方コミットする。
- 変えたら `npm test`、シェーダ・描画・画面なら `npm run test:browser`（実 GPU は `node test/browser.mjs metal`）、`core-rs/` なら `npm run test:core`。
- 調整できる値は `ParamSet` の定義として足す（画面は自動でできる）。説明（hint）を必ず付ける。
- 出典とライセンスは `THIRD_PARTY.md`。移植元を足したらここも直す。
- コミットメッセージは [Conventional Commits](https://www.conventionalcommits.org/ja/v1.0.0/)。種類と範囲は英語、説明は日本語。
  例: `feat(player): 上下の動画に対応`、`fix: 再接続で止まるのを直す`。種類は feat・fix・docs・test・refactor・perf・build・ci・chore。
- 使う人に影響する変更は `CHANGELOG.md` に日英で書く（その版の節がリリースノートに入る）。版を上げるのは `npm version`。コミットは `chore(release): v0.1.1` の形になる（`.npmrc`）。
