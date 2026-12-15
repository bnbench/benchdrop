#!/bin/sh
# Builds the Rust core for the browser into src/wasm/: the WebAssembly and its JavaScript glue.
set -eu
cd "$(dirname "$0")/.."
export PATH="$HOME/.cargo/bin:$PATH"
CARGO_TARGET_DIR=target/wasm cargo build --locked -p benchdrop-wasm --target wasm32-unknown-unknown --release
wasm-bindgen --target web --out-dir src/wasm --out-name core target/wasm/wasm32-unknown-unknown/release/benchdrop_wasm.wasm
