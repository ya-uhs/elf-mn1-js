#!/usr/bin/env bash
# core-rs/（r1cebank/elf-mn1-sdk のラッパー）を WASM にする。
#   src/mn1_core.wasm         … ドライバが使うもの
#   test/mn1_core_check.wasm  … 検証用の関数（feature "check"）を足したもの。テストだけで使う
# できたものはコミットしてあるので、core-rs/ を変えたときだけ要る。Rust 1.88 以降と wasm32-unknown-unknown が必要。
set -euo pipefail
cd "$(dirname "$0")/.."
# brew の rustup は PATH に入らないので補う
command -v cargo >/dev/null || PATH="/opt/homebrew/opt/rustup/bin:$HOME/.cargo/bin:$PATH"
command -v cargo >/dev/null || {
  echo "cargo がない。brew install rustup && rustup toolchain install stable --target wasm32-unknown-unknown" >&2; exit 1; }
# panic の文言にビルドした人のパスが残らないようにする
export RUSTFLAGS="--remap-path-prefix=$HOME=~ --remap-path-prefix=$PWD=."
build() {
  local out="$1"; shift
  cargo build --locked --manifest-path core-rs/Cargo.toml --release --target wasm32-unknown-unknown "$@"
  cp core-rs/target/wasm32-unknown-unknown/release/mn1_core.wasm "$out"
  if grep -aq "$HOME" "$out"; then echo "$out にホームのパスが残っている" >&2; exit 1; fi
  echo "$out: $(($(wc -c < "$out") / 1024)) KB"
}
build test/mn1_core_check.wasm --features check
build src/mn1_core.wasm
