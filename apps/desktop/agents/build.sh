#!/bin/sh
# Builds the sample local agent and puts it where the demo data takes it from.
set -eu
cd "$(dirname "$0")/folder-keeper"
cargo build --release --target wasm32-unknown-unknown
cp target/wasm32-unknown-unknown/release/folder_keeper.wasm ../../../api/demo/folder-keeper.wasm
