#!/bin/sh
# Makes brotli.wasm out of Brotli's own source, the version that Node 24.24.0 has. It is kept here, because it needs clang
# with wasm-ld:   sh vendor/brotli/build.sh FOLDER   where FOLDER is https://github.com/google/brotli at v1.2.1
set -e
cd "$(dirname "$0")"
names="BrotliEncoderCreateInstance BrotliEncoderDestroyInstance BrotliEncoderSetParameter BrotliEncoderCompressStream BrotliEncoderPrepareDictionary BrotliEncoderAttachPreparedDictionary BrotliEncoderDestroyPreparedDictionary BrotliDecoderCreateInstance BrotliDecoderDestroyInstance BrotliDecoderSetParameter BrotliDecoderDecompressStream BrotliDecoderGetErrorCode BrotliDecoderErrorString BrotliDecoderAttachDictionary"
clang --target=wasm32 -O2 -mbulk-memory -ffreestanding -nostdlib -Iinc -I"$1/c/include" -Wl,--no-entry -Wl,--allow-undefined -Wl,-z,stack-size=262144 -Wl,--strip-all $(for f in $names; do echo "-Wl,--export=$f"; done) -o brotli.wasm shim.c "$1"/c/common/*.c "$1"/c/dec/*.c "$1"/c/enc/*.c
