#!/bin/sh
# Installs Kitsubi on Linux, or updates it:
#
#   curl -fsSL https://github.com/kitsubi-dev/kitsubi/releases/latest/download/install.sh | sh
#
# It picks the package of this system (.deb, .rpm, pacman) and uses the AppImage
# where none fits. The package manager installs what Kitsubi needs. Every download
# is checked against the SHA256SUMS of the release before it is used, and the
# administrator password is asked only to install a package.
#
#   ... | sh -s -- --appimage    always the AppImage, in your home, no password
#
# Published by release.yml as an asset of each release. Tests:
# apps/desktop/tests/install-script.test.ts and scripts/release/test-install.sh.
#
# Everything is in functions and main is called on the last line, so a download
# cut in half runs nothing.
set -eu

# Overridden by the tests only.
RELEASES=${KITSUBI_RELEASES_URL:-https://github.com/kitsubi-dev/kitsubi/releases}
SYSTEM_ROOT=${KITSUBI_SYSTEM_ROOT:-}

# What the packages need from the system, and what the AppImage brings needs.
MIN_WEBKIT=2.40
MIN_APPIMAGE_GLIBC=2.38

DATA_HOME=${XDG_DATA_HOME:-$HOME/.local/share}
APPIMAGE=$DATA_HOME/kitsubi/Kitsubi.AppImage
MENU_ENTRY=$DATA_HOME/applications/kitsubi.desktop
ICON=$DATA_HOME/icons/hicolor/512x512/apps/kitsubi-appimage.png
COMMAND=$HOME/.local/bin/kitsubi
MARK='X-Kitsubi-Installer=true'
OTHER_MENU_ENTRY=$DATA_HOME/applications/kitsubi-appimage.desktop

say() { printf '%s\n' "$*"; }
warn() { printf '%s\n' "$*" >&2; }
die() { printf 'Kitsubi was not installed: %s\n' "$*" >&2; exit 1; }
have() { command -v "$1" > /dev/null 2>&1; }

usage() {
  say "Installs or updates Kitsubi."
  say "  --appimage   use the AppImage even if this system has a package"
  say "  --help       show this text"
}

# newer <version> <than>: comparing major.minor.patch. A pre-release (1.2.3-rc.1)
# comes before its version; dpkg alone would say the opposite.
newer() {
  printf '%s %s\n' "$1" "$2" | awk '{
    split($1, a, /[^0-9]+/); split($2, b, /[^0-9]+/)
    for (i = 1; i <= 3; i++) if (a[i] + 0 != b[i] + 0) exit !(a[i] + 0 > b[i] + 0)
    exit !(index($1, "-") == 0 && index($2, "-") > 0)
  }'
}

# at_least <version> <minimum>, comparing major.minor.
at_least() {
  printf '%s %s\n' "$1" "$2" | awk '{
    split($1, a, /[^0-9]+/); split($2, b, /[^0-9]+/)
    exit !(a[1] + 0 > b[1] + 0 || (a[1] + 0 == b[1] + 0 && a[2] + 0 >= b[2] + 0))
  }'
}

# --- Download ---------------------------------------------------------------

# The curl of Ubuntu's snap cannot write outside its own folders.
have_curl() {
  case "$(command -v curl 2> /dev/null)" in '' | /snap/*) return 1 ;; esac
}

# fetch <url> <file> [quiet]
fetch() {
  if have_curl; then
    set -- "$1" "$2" "${3:-}" -fL --retry 3
    # From here "$@" is: url file quiet options…
    fetch_url=$1 fetch_file=$2 fetch_quiet=$3
    shift 3
    case "$fetch_url" in https:*) set -- "$@" --proto '=https' ;; esac
    if [ -z "$fetch_quiet" ] && [ -t 2 ]; then set -- "$@" --progress-bar; else set -- "$@" -sS; fi
    curl "$@" -o "$fetch_file" "$fetch_url" < /dev/null
  elif have wget; then
    wget -q -O "$2" "$1" < /dev/null
  elif have curl; then
    die "the curl installed as a snap cannot save files here. Install the system's one: sudo apt install curl"
  else
    die "curl or wget is needed to download it."
  fi
}

sha256_of() {
  if have sha256sum; then
    sha256sum "$1" | awk '{ print $1 }'
  elif have shasum; then
    shasum -a 256 "$1" | awk '{ print $1 }'
  else
    die "sha256sum is needed to check the download."
  fi
}

# The checksum of a file of the release; nothing when it is not listed.
listed_sum() {
  awk -v file="$1" '$2 == file || $2 == "*" file { print $1; exit }' "$TMP/SHA256SUMS"
}

# The name of the release's file with this suffix.
file_named() {
  awk -v suffix="$1" '{
    sub(/^\*/, "", $2)
    if (length($2) > length(suffix) && substr($2, length($2) - length(suffix) + 1) == suffix) { print $2; exit }
  }' "$TMP/SHA256SUMS"
}

# download <file of the release> <where to put it>: only a file with the right
# checksum ever gets there.
download() {
  expected=$(listed_sum "$1")
  case "$expected" in
    *[!0-9a-f]* | '') die "the release has no checksum for $1." ;;
  esac
  [ "${#expected}" -eq 64 ] || die "the release has no checksum for $1."
  say "Downloading $1"
  if ! fetch "$RELEASES/download/v$VERSION/$1" "$2"; then
    rm -f "$2"
    die "the download of $1 stopped. Try again."
  fi
  if [ "$(sha256_of "$2")" != "$expected" ]; then
    rm -f "$2"
    die "$1 is not the file that was published (wrong checksum). Try again."
  fi
}

# --- Packages ---------------------------------------------------------------

as_root() {
  if [ "$(id -u)" -eq 0 ]; then
    "$@"
  elif have sudo; then
    sudo "$@"
  elif have doas; then
    doas "$@"
  else
    pkexec "$@"
  fi
}

can_be_root() { [ "$(id -u)" -eq 0 ] || have sudo || have doas || have pkexec; }

# Asked once, before the download: a refused password is not a broken package.
# doas and pkexec may ask at every command, so they are not tried in advance.
may_be_root() { [ "$(id -u)" -eq 0 ] || ! have sudo || sudo true < /dev/null; }

# Systems that replace or hide /usr: a package does not belong there.
fixed_system() {
  [ -e "$SYSTEM_ROOT/run/ostree-booted" ] || have transactional-update || have nixos-version || have steamos-readonly
}

# The package manager that owns this system. Its database is what counts, so
# derived distributions need no list of names.
system_kind() {
  if fixed_system || ! can_be_root; then
    say appimage
  elif have pacman && [ -e "$SYSTEM_ROOT/var/lib/pacman/local/ALPM_DB_VERSION" ]; then
    say pacman
  elif have apt-get && [ -s "$SYSTEM_ROOT/var/lib/dpkg/status" ]; then
    say deb
  elif have zypper; then
    say zypper
  elif have dnf; then
    say dnf
  else
    say appimage
  fi
}

suffix_of() {
  case "$1" in
    deb) say _amd64.deb ;;
    dnf | zypper) say .x86_64.rpm ;;
    pacman) say -x86_64.pkg.tar.zst ;;
    appimage) say _amd64.AppImage ;;
  esac
}

installed_version() {
  case "$1" in
    # shellcheck disable=SC2016 # dpkg's own placeholders
    deb) dpkg-query -W -f '${db:Status-Status} ${Version}\n' kitsubi 2> /dev/null | awk '$1 == "installed" { print $2 }' ;;
    dnf | zypper) if rpm -q kitsubi > /dev/null 2>&1; then rpm -q --qf '%{VERSION}\n' kitsubi; fi ;;
    pacman) pacman -Q kitsubi 2> /dev/null | awk '{ sub(/-[^-]*$/, "", $2); print $2 }' ;;
  esac
}

webkit_candidate() {
  case "$1" in
    deb) LC_ALL=C apt-cache policy libwebkit2gtk-4.1-0 2> /dev/null | awk '$1 == "Candidate:" && $2 != "(none)" { sub(/^[0-9]+:/, "", $2); print $2 }' ;;
    pacman)
      {
        LC_ALL=C pacman -Si webkit2gtk-4.1 2> /dev/null | awk '$1 == "Version" { print $3; exit }'
        # Already there, on a system that never fetched its lists.
        pacman -Q webkit2gtk-4.1 2> /dev/null | awk '{ print $2 }'
      } | awk 'NR == 1 { sub(/^[0-9]+:/, ""); print }'
      ;;
  esac
}

# Whether the system's web engine is there and recent enough. dnf and zypper
# are not asked: they refuse the package themselves when it is missing.
webkit_ok() {
  case "$1" in deb | pacman) ;; *) return 0 ;; esac
  webkit=$(webkit_candidate "$1")
  if [ -z "$webkit" ] && [ "$1" = deb ]; then
    # New systems start with no package lists at all.
    as_root apt-get update -q < /dev/null || return 1
    webkit=$(webkit_candidate "$1")
  fi
  [ -n "$webkit" ] && at_least "$webkit" "$MIN_WEBKIT"
}

# Never called with something older than what is installed (see main).
install_package() {
  case "$1" in
    # --allow-downgrades: for dpkg a pre-release is newer than its version.
    deb)
      as_root env DEBIAN_FRONTEND=noninteractive apt-get install -y --allow-downgrades "$2" < /dev/null && return
      # Old package lists name files that are gone.
      as_root apt-get update -q < /dev/null &&
        as_root env DEBIAN_FRONTEND=noninteractive apt-get install -y --allow-downgrades "$2" < /dev/null
      ;;
    # The rpm carries no OpenPGP signature, which Fedora 45 asks for: its
    # checksum was verified above.
    dnf) as_root dnf install -y --setopt=localpkg_gpgcheck=0 "$2" < /dev/null ;;
    zypper) as_root zypper --non-interactive install --allow-unsigned-rpm "$2" < /dev/null ;;
    pacman) as_root pacman -U --noconfirm "$2" < /dev/null ;;
  esac
}

# --- AppImage ---------------------------------------------------------------

# Text for a desktop entry's Exec: quoted as its specification asks.
exec_quote() {
  printf '"%s"' "$(printf '%s' "$1" | sed -e 's/[\\"`$]/\\&/g' -e 's/\\/\\\\/g' -e 's/%/%%/g')"
}

can_mount() { [ -e "$SYSTEM_ROOT/dev/fuse" ] && { have fusermount3 || have fusermount; }; }

refresh_menu() {
  if have update-desktop-database; then update-desktop-database -q "$DATA_HOME/applications" || :; fi
  if have gtk-update-icon-cache; then gtk-update-icon-cache -q -t -f "$DATA_HOME/icons/hicolor" 2> /dev/null || :; fi
}

ours() { [ -f "$1" ] && grep -q "$MARK" "$1"; }

# Whatever package of Kitsubi is there, on systems where none is installed by this.
any_package() {
  for db in deb dnf pacman; do
    found=$(installed_version "$db")
    if [ -n "$found" ]; then say "$found"; return; fi
  done
}

install_appimage() {
  # Why there is no package, when that is not the user's choice.
  why=${1:+"$1, and "}
  # It would end in the home of root, where nobody finds it.
  if [ "$(id -u)" -eq 0 ] && [ -n "${SUDO_USER:-}" ] && [ "$SUDO_USER" != root ]; then
    die "${why}the AppImage goes in your own home: run this again without sudo."
  fi
  RUNNER=
  if have nixos-version; then
    have appimage-run || die "NixOS opens AppImages with appimage-run. Set 'programs.appimage.enable = true;' in its configuration and run this again."
    RUNNER="appimage-run "
  fi
  glibc=$(getconf GNU_LIBC_VERSION 2> /dev/null | awk '{ print $2 }') || glibc=
  [ -n "$glibc" ] || die "${why}this system does not use glibc, which Kitsubi needs."
  at_least "$glibc" "$MIN_APPIMAGE_GLIBC" ||
    die "${why}this system is too old for the AppImage (glibc $glibc, it needs $MIN_APPIMAGE_GLIBC)."

  packaged=$(any_package)
  [ -z "$packaged" ] || warn "The package of Kitsubi $packaged is installed too: the menu will show both. Remove it with your package manager to keep only this one."

  # An entry the user made is not replaced.
  if [ -e "$MENU_ENTRY" ] && ! ours "$MENU_ENTRY"; then MENU_ENTRY=$OTHER_MENU_ENTRY; fi

  file=$(file_named "$(suffix_of appimage)")
  [ -n "$file" ] || die "the release has no AppImage."
  mkdir -p "$(dirname "$APPIMAGE")" "$(dirname "$MENU_ENTRY")" "$(dirname "$ICON")" "$(dirname "$COMMAND")"
  if [ -f "$APPIMAGE" ] && [ "$(sha256_of "$APPIMAGE")" = "$(listed_sum "$file")" ]; then
    say "Kitsubi $VERSION is already here: checking its menu entry."
  else
    # In the same folder, so the old one is replaced in one step, even while
    # it runs.
    PART=$APPIMAGE.part
    download "$file" "$PART"
    chmod 755 "$PART"
    # Before it takes the place of one that works.
    if [ -z "$RUNNER" ] && ! "$PART" --appimage-version > /dev/null 2>&1 < /dev/null; then
      die "${why}this system cannot run the AppImage."
    fi
    mv -f "$PART" "$APPIMAGE"
  fi

  picture=usr/share/icons/hicolor/512x512/apps/kitsubi.png
  if [ -z "$RUNNER" ] && (cd "$TMP" && "$APPIMAGE" --appimage-extract "$picture" > /dev/null 2>&1 < /dev/null) && [ -f "$TMP/squashfs-root/$picture" ]; then
    cp "$TMP/squashfs-root/$picture" "$ICON"
  else
    warn "The icon could not be read: the menu shows a generic one."
  fi

  run=$RUNNER$(exec_quote "$APPIMAGE")
  if [ -z "$RUNNER" ] && ! can_mount; then
    say "FUSE is missing: Kitsubi unpacks itself at each start, which is slower. Installing 'fuse3' and running this again fixes it."
    run="env APPIMAGE_EXTRACT_AND_RUN=1 $run"
  fi
  printf '%s\n' '[Desktop Entry]' 'Type=Application' 'Name=Kitsubi' 'Comment=Talk to any AI' \
    "Exec=$run" 'Icon=kitsubi-appimage' 'Terminal=false' 'StartupWMClass=kitsubi' 'Categories=Development;' "$MARK" > "$MENU_ENTRY"

  # The `kitsubi` command, unless something else already has that name.
  if [ -n "$packaged" ]; then
    # It would hide the one of the package.
    :
  elif [ ! -e "$COMMAND" ] && [ ! -L "$COMMAND" ] || ours "$COMMAND" || [ "$(readlink "$COMMAND" 2> /dev/null)" = "$APPIMAGE" ]; then
    rm -f "$COMMAND"
    if [ -z "$RUNNER" ] && can_mount; then
      ln -s "$APPIMAGE" "$COMMAND"
    else
      quoted=$(printf '%s' "$APPIMAGE" | sed "s/'/'\\\\''/g")
      printf '%s\n' '#!/bin/sh' "# $MARK" "APPIMAGE_EXTRACT_AND_RUN=1 exec $RUNNER'$quoted' \"\$@\"" > "$COMMAND"
      chmod 755 "$COMMAND"
    fi
  else
    warn "$COMMAND is something else and was left alone: open Kitsubi from the menu."
  fi
  refresh_menu
}

# After a package: the AppImage this script had installed goes away, so the menu
# has one Kitsubi. The data is in ~/.kitsubi and is the same for both.
remove_own_appimage() {
  if ! ours "$MENU_ENTRY"; then MENU_ENTRY=$OTHER_MENU_ENTRY; fi
  ours "$MENU_ENTRY" || return 0
  say "Removing the AppImage this command had installed before: the package replaces it. Your data stays."
  if [ "$(readlink "$COMMAND" 2> /dev/null)" = "$APPIMAGE" ] || ours "$COMMAND"; then rm -f "$COMMAND"; fi
  rm -f "$MENU_ENTRY" "$APPIMAGE" "$ICON"
  # "Open Kitsubi when the computer starts" named the file that is gone.
  autostart=${XDG_CONFIG_HOME:-$HOME/.config}/autostart/kitsubi.desktop
  if [ -f "$autostart" ] && grep -qF "$APPIMAGE" "$autostart"; then
    sed 's|^Exec=.*|Exec=/usr/bin/kitsubi|' "$autostart" > "$TMP/autostart" && cat "$TMP/autostart" > "$autostart"
  fi
  refresh_menu
}

# --- Other copies -----------------------------------------------------------

# AppImages of Kitsubi (or Iko and Thock, its old names) the user keeps somewhere else. Only
# reported, and removed after a yes.
other_copies() {
  for dir in "$HOME" "$HOME/Applications" "$HOME/AppImages" "$HOME/.local/bin" "$HOME/bin" "$HOME/Downloads" "$HOME/Desktop"; do
    for copy in "$dir"/[Kk]itsubi.[Aa]pp[Ii]mage "$dir"/[Kk]itsubi[_-][0-9]*.[Aa]pp[Ii]mage \
      "$dir"/[Ii]ko.[Aa]pp[Ii]mage "$dir"/[Ii]ko[_-][0-9]*.[Aa]pp[Ii]mage \
      "$dir"/[Tt]hock.[Aa]pp[Ii]mage "$dir"/[Tt]hock[_-][0-9]*.[Aa]pp[Ii]mage; do
      [ -f "$copy" ] || continue
      say "There is another copy of Kitsubi: $copy"
      if ask "Delete it? Your data stays. [y/N] "; then
        rm -f "$copy"
        say "Deleted."
      else
        say "Left where it is. It uses the same data as this one."
      fi
    done
  done
}

# Asks the person at the terminal: with "curl | sh" the input is the script.
ask() {
  # In its own shell: a redirection that fails would end this one.
  (exec < /dev/tty) 2> /dev/null || return 1
  printf '%s' "$1" > /dev/tty
  answer=
  read -r answer < /dev/tty || return 1
  case "$answer" in [Yy]*) return 0 ;; *) return 1 ;; esac
}

# ----------------------------------------------------------------------------

cleanup() {
  rm -rf "$TMP"
  if [ -n "$PART" ]; then rm -f "$PART"; fi
}

main() {
  forced=
  for arg in "$@"; do
    case "$arg" in
      --appimage) forced=appimage ;;
      -h | --help) usage; exit 0 ;;
      *) usage >&2; exit 2 ;;
    esac
  done
  [ "$(uname -s)" = Linux ] || die "this command is for Linux. Other systems: $RELEASES"
  case "$(uname -m)" in
    x86_64 | amd64) ;;
    *) die "there is no package for $(uname -m) yet, only for x86_64." ;;
  esac

  PART=
  TMP=$(mktemp -d)
  trap cleanup EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM HUP
  # apt reads the package as another user.
  chmod 755 "$TMP"

  fetch "$RELEASES/latest/download/SHA256SUMS" "$TMP/SHA256SUMS" quiet || die "the latest release could not be read. Is the network up?"
  VERSION=$(file_named "$(suffix_of appimage)" | sed -n 's/^Kitsubi_\([0-9][0-9A-Za-z.-]*\)_amd64\.AppImage$/\1/p')
  [ -n "$VERSION" ] || die "the latest release could not be read."

  reason=
  kind=${forced:-$(system_kind)}
  if [ -z "$forced" ] && ! fixed_system && ! can_be_root; then
    reason="a package needs sudo, doas or pkexec, which are missing"
  fi
  if [ "$kind" != appimage ]; then
    installed=$(installed_version "$kind")
    if [ -n "$installed" ] && ! newer "$VERSION" "$installed"; then
      say "Kitsubi $installed is already installed."
      remove_own_appimage
      other_copies
      exit 0
    fi
    file=$(file_named "$(suffix_of "$kind")")
    [ "$(id -u)" -eq 0 ] || say "Installing the package of this system: it may ask for your password."
    if [ -z "$file" ]; then
      reason="this release has no package for this system"
    elif ! may_be_root; then
      reason="a package needs the administrator password"
    elif ! webkit_ok "$kind"; then
      reason="this system has no recent enough WebKitGTK"
      if [ "$kind" = pacman ]; then reason="$reason ('sudo pacman -Syu' fetches the list of what it has)"; fi
    else
      download "$file" "$TMP/$file"
      # What is there afterwards counts, not only what the manager answered.
      if install_package "$kind" "$TMP/$file" && [ "$(installed_version "$kind")" = "$VERSION" ]; then
        remove_own_appimage
      else
        reason="the package could not be installed"
        if [ "$kind" = pacman ]; then reason="$reason (an update of the system with 'sudo pacman -Syu' often fixes it)"; fi
      fi
    fi
    if [ -n "$reason" ]; then
      installed=$(installed_version "$kind")
      # Two copies side by side would only confuse: the old package stays.
      [ -z "$installed" ] || die "$reason. Kitsubi $installed is still there."
      kind=appimage
    fi
  fi
  if [ "$kind" = appimage ]; then
    if [ -n "$reason" ]; then say "Using the AppImage: $reason."; fi
    install_appimage "$reason"
  fi

  other_copies
  say "Kitsubi $VERSION is installed. Open it from the menu of your applications."
}

main "$@"
