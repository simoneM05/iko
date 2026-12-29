#!/usr/bin/env bash
# Makes the Arch package from the .deb of the same version.
#
#   build.sh <Iko_X.Y.Z_amd64.deb> <X.Y.Z> <output folder>
#
# Uses makepkg when the computer has it, an Arch container otherwise.
set -euo pipefail

if [ "$#" -ne 3 ]; then
  echo "usage: $0 <deb> <version> <output folder>" >&2
  exit 2
fi
DEB=$1
VERSION=$2
OUT=$3
HERE=$(cd "$(dirname "$0")" && pwd)
case "$VERSION" in
  *-*) echo "pacman refuses '-' in a version: $VERSION" >&2; exit 2 ;;
esac

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
cp "$DEB" "$WORK/iko.deb"
cp "$HERE/PKGBUILD" "$HERE/../../../LICENSE" "$WORK/"

# --nodeps: nothing is compiled, the dependencies are only written down.
if command -v makepkg > /dev/null && [ "$(id -u)" -ne 0 ]; then
  (cd "$WORK" && IKO_VERSION="$VERSION" PKGDEST="$WORK" PKGEXT=.pkg.tar.zst makepkg --nodeps --force)
else
  # makepkg refuses to run as root; the folder must belong to its user.
  docker run --rm -e IKO_VERSION="$VERSION" -v "$WORK:/work" archlinux:base-devel bash -euc "
    useradd --uid $(id -u) --non-unique builder
    cd /work
    su builder -c 'IKO_VERSION=$VERSION PKGDEST=/work PKGEXT=.pkg.tar.zst makepkg --nodeps --force'"
fi

mkdir -p "$OUT"
cp "$WORK/iko-$VERSION-1-x86_64.pkg.tar.zst" "$OUT/"
