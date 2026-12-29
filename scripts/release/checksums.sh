#!/usr/bin/env bash
# Writes <folder>/SHA256SUMS, read by install.sh: one line per file to publish.
set -euo pipefail
cd "$1"
shopt -s nullglob
FILES=(*.AppImage *.deb *.rpm *.pkg.tar.zst *.dmg *-setup.exe)
if [ "${#FILES[@]}" -eq 0 ]; then
  echo "no packages in $1" >&2
  exit 1
fi
sha256sum "${FILES[@]}" > SHA256SUMS
cat SHA256SUMS
