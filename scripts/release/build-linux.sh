#!/usr/bin/env bash
# Compiles the Linux program inside linux-base (see its Dockerfile), with the
# Rust, Node and pnpm of this machine, then checks what it asks of a system.
# Leaves target/release/kitsubi where `tauri bundle` looks for it.
set -euo pipefail

cd "$(dirname "$0")/../.."
OLDEST_GLIBC=2.35

docker build -t kitsubi-linux-base scripts/release/linux-base

# Same paths and same user inside and outside: Cargo's cache holds absolute
# paths, and the files must not end up belonging to root.
MOUNTS=(-v "$PWD:$PWD" -v "$HOME:$HOME")
if [ -d /opt/hostedtoolcache ]; then
  MOUNTS+=(-v /opt/hostedtoolcache:/opt/hostedtoolcache:ro)
fi
# OpenSSL (git over HTTPS and SSH) goes inside the program: Fedora and Arch
# have already moved past libssl.so.3, and without that file the app does not
# start. The folders are spelled out because pkg-config refuses static
# libraries under /usr.
docker run --rm --init --user "$(id -u):$(id -g)" "${MOUNTS[@]}" -w "$PWD" \
  -e HOME -e PATH -e CI -e NODE_OPTIONS \
  -e CARGO_HOME -e RUSTUP_HOME -e RUSTUP_TOOLCHAIN -e CARGO_INCREMENTAL \
  -e CARGO_PROFILE_RELEASE_LTO -e CARGO_PROFILE_RELEASE_CODEGEN_UNITS \
  -e OPENSSL_STATIC=1 \
  -e OPENSSL_LIB_DIR=/usr/lib/x86_64-linux-gnu \
  -e OPENSSL_INCLUDE_DIR=/usr/include \
  kitsubi-linux-base pnpm --filter @thock/desktop exec tauri build --no-bundle

NEEDED=$(readelf -d target/release/kitsubi | grep NEEDED)
echo "$NEEDED"
if grep -E 'libssl|libcrypto' <<< "$NEEDED"; then
  echo "::error::the program needs an OpenSSL that newer systems do not have"
  exit 1
fi
NEWEST=$(readelf -V target/release/kitsubi | grep -oE 'GLIBC_[0-9]+\.[0-9]+' | sed 's/GLIBC_//' | sort -Vu | tail -n 1)
echo "oldest glibc it starts on: $NEWEST"
if [ "$(printf '%s\n' "$NEWEST" "$OLDEST_GLIBC" | sort -V | tail -n 1)" != "$OLDEST_GLIBC" ]; then
  echo "::error::the program needs glibc $NEWEST, newer than the $OLDEST_GLIBC of Ubuntu 22.04"
  exit 1
fi
