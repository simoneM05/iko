#!/usr/bin/env bash
# Installs the packages of a build with install.sh inside a clean system and
# opens the app there.
#
#   test-install.sh <image> <deb|rpm|pacman|appimage> <folder with the packages>
#
# The folder holds the files that release.yml publishes. `appimage` marks the
# system as one with a fixed /usr, where a package must not be used.
set -euo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)

if [ "${1:-}" != --inside ]; then
  IMAGE=$1
  EXPECTED=$2
  PACKAGES=$(cd "$3" && pwd)
  # The same addresses as GitHub's, under /site.
  SITE=$(mktemp -d)
  trap 'rm -rf "$SITE"' EXIT
  chmod 755 "$SITE"
  bash "$HERE/checksums.sh" "$PACKAGES" > /dev/null
  VERSION=$(sed -n 's/.* Kitsubi_\(.*\)_amd64\.AppImage$/\1/p' "$PACKAGES/SHA256SUMS")
  mkdir -p "$SITE/latest/download" "$SITE/download/v$VERSION"
  cp "$PACKAGES/SHA256SUMS" "$SITE/latest/download/"
  cp "$PACKAGES"/* "$SITE/download/v$VERSION/"
  cp "$HERE/../install.sh" "$HERE/test-install.sh" "$SITE/"
  # No /dev/fuse in there, so the AppImage is also tried without FUSE.
  docker run --rm --shm-size=512m -v "$SITE:/site:ro" "$IMAGE" \
    bash /site/test-install.sh --inside "$EXPECTED" "$VERSION"
  exit
fi

# --- Inside the container, as root ------------------------------------------
EXPECTED=$2
VERSION=$3
export RELEASES=file:///site

prepare() {
  # Only what a desktop always has and the image leaves out: a display, sudo.
  if command -v apt-get > /dev/null; then
    apt-get update -q
    DEBIAN_FRONTEND=noninteractive apt-get install -y -q --no-install-recommends \
      sudo curl ca-certificates xvfb dbus procps
    # The script must cope with a system that never fetched its lists.
    rm -rf /var/lib/apt/lists/*
  elif command -v pacman > /dev/null; then
    pacman -Syu --noconfirm --needed sudo curl xorg-server-xvfb dbus procps-ng
  elif command -v zypper > /dev/null; then
    zypper --non-interactive install sudo curl gawk xorg-x11-server-Xvfb dbus-1-daemon procps
  else
    dnf install -y sudo curl gawk xorg-x11-server-Xvfb dbus-daemon procps-ng
    # An AppImage leaves the graphics, font and Wayland libraries to the
    # system: libwayland-server comes with GNOME, KDE and every Wayland desktop.
    if [ "$EXPECTED" = appimage ]; then
      dnf install -y gtk3 mesa-libEGL mesa-libGL mesa-libgbm libglvnd-gles \
        libwayland-server
    fi
  fi
}
prepare || { sleep 20; prepare; }

if [ "$EXPECTED" = appimage ]; then mkdir -p /run && touch /run/ostree-booted; fi
useradd -m tester
echo 'tester ALL=(ALL) NOPASSWD: ALL' > /etc/sudoers.d/tester
as_tester() { sudo -u tester -H env KITSUBI_RELEASES_URL="$RELEASES" "$@"; }

echo "== install"
# As in the README: from a pipe.
as_tester sh -c 'cat /site/install.sh | sh'

echo "== what is installed"
case "$EXPECTED" in
  deb) dpkg-query -W -f '${Version}\n' kitsubi | grep -Fx "$VERSION" ;;
  rpm) rpm -q --qf '%{VERSION}\n' kitsubi | grep -Fx "$VERSION" ;;
  pacman) pacman -Q kitsubi | grep -F "$VERSION-"; grep -Fx pacman /usr/share/kitsubi/package ;;
  appimage) test -x /home/tester/.local/share/kitsubi/Kitsubi.AppImage ;;
esac
if [ "$EXPECTED" = appimage ]; then
  PROGRAM=/home/tester/.local/bin/kitsubi
else
  PROGRAM=/usr/bin/kitsubi
  test ! -e /home/tester/.local/share/kitsubi/Kitsubi.AppImage
fi

echo "== a second time changes nothing"
as_tester sh /site/install.sh | grep -E 'already (installed|here)'

echo "== open it"
LOG=/tmp/kitsubi.log
# shellcheck disable=SC2016 # expanded by the inner shell
as_tester env PROGRAM="$PROGRAM" sh -c '
  export XDG_RUNTIME_DIR=$(mktemp -d) DISPLAY=:77 GDK_BACKEND=x11 LIBGL_ALWAYS_SOFTWARE=1
  Xvfb :77 -screen 0 1280x900x24 -nolisten tcp > /dev/null 2>&1 &
  sleep 2
  exec dbus-run-session -- "$PROGRAM"' > "$LOG" 2>&1 &
APP=$!
# The page process starts only once the app runs and its window is made.
for _ in $(seq 1 60); do
  if pgrep -f WebKitWebProcess > /dev/null; then break; fi
  kill -0 "$APP" 2> /dev/null || break
  sleep 1
done
# Long enough for a missing library or plugin to end it.
sleep 8
if ! kill -0 "$APP" 2> /dev/null || ! pgrep -f WebKitWebProcess > /dev/null; then
  echo "::error::Kitsubi did not stay open" >&2
  tail -n 60 "$LOG" >&2
  exit 1
fi
echo "Kitsubi $VERSION is open"
