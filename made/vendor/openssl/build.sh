#!/bin/sh
# Makes openssl.wasm: the OpenSSL that Node 24.24.0 has, 3.5.10, as WebAssembly with glue.c. It is kept here, because it takes a
# compiler: zig, which brings a C library for WebAssembly (`pip download ziglang`, tried with 0.17.1).
#   sh vendor/openssl/build.sh OPENSSL ZIG   OPENSSL is the unpacked https://github.com/openssl/openssl/releases/download/openssl-3.5.10/openssl-3.5.10.tar.gz
set -e
here=$(cd "$(dirname "$0")" && pwd) src=$1 zig=$2 tools=$(mktemp -d)
printf '#!/bin/sh\nexec %s cc -target wasm32-wasi "$@"\n' "$zig" > "$tools/cc"; printf '#!/bin/sh\nexec %s ar "$@"\n' "$zig" > "$tools/ar"; printf '#!/bin/sh\nexec %s ranlib "$@"\n' "$zig" > "$tools/ranlib"; chmod +x "$tools"/*
WASI="-D_WASI_EMULATED_PROCESS_CLOCKS -D_WASI_EMULATED_SIGNAL -D_WASI_EMULATED_MMAN -D_WASI_EMULATED_GETPID"
if [ ! -f "$src/libcrypto.a" ]; then
  cat > "$src/Configurations/99-wasm.conf" <<'C'
my %targets = ( "wasm32-wasi" => { inherit_from => [ "BASE_unix" ], CFLAGS => "-O2", bn_ops => "BN_LLONG", thread_scheme => "(unknown)", dso_scheme => undef, lib_cppflags => "-DL_ENDIAN", ex_libs => "" } );
C
  (cd "$src" && CC="$tools/cc" AR="$tools/ar" RANLIB="$tools/ranlib" CPPFLAGS="$WASI -Dgetuid=getpagesize -Dgeteuid=getpagesize -Dgetgid=getpagesize -Dgetegid=getpagesize" ./Configure wasm32-wasi \
    no-asm no-async no-ktls no-module no-secure-memory no-shared no-sock no-thread-pool no-threads no-ui-console no-tests no-apps no-docs no-dso no-engine no-cmp no-cms no-ct no-ocsp no-ts no-quic no-dgram no-ssl no-http no-srp no-srtp no-psk no-nextprotoneg && make -j2 build_generated libcrypto.a)
fi
"$tools/cc" -O2 -mexec-model=reactor -s $WASI -I"$src/include" $(tr ' ' '\n' < "$here/functions.txt" | grep . | sed 's/^/-Wl,--export=/') -Wl,-z,stack-size=1048576 -o "$here/openssl.wasm" "$here/glue.c" "$src/libcrypto.a" -lwasi-emulated-process-clocks -lwasi-emulated-signal -lwasi-emulated-mman -lwasi-emulated-getpid
cp "$src/LICENSE.txt" "$here/LICENSE"
rm -r "$tools"; ls -l "$here/openssl.wasm"
