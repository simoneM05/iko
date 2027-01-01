# Writing the release notes

One text, in two places:

- **In the app**: a new first entry of `CHANGELOG_DATA` (`packages/ipc/src/version/changelog.ts`).
- **On GitHub**: `.github/release-notes/v<version>.md`, the same text plus an **Install** section. `release.yml` publishes it.

English only, written to the reader ("you"), about what they notice. No commit list.

## Format

```md
# The main change, in a few words

![What the picture shows](/release-notes/<version>/hero.webp)

One or two sentences: what changed and what you gain.

## A highlight

![What the picture shows](/release-notes/<version>/<name>.webp)

Two or three sentences.

## Improvements

- **Area:** one sentence.

## Fixes

- **Area:** one sentence.
```

- The app shows "Highlights" on top by itself: the title and the first sentence of each `##` story, as a link to it. So make that first sentence say what the reader gains, on its own. In the GitHub file write the same list by hand under the opening (`- **[A highlight](#a-highlight)**: its first sentence`), when there are two or more.
- Two to four highlights. Everything else is one line under Improvements or Fixes. Leave out an empty section.
- A picture only where it says more than the text: one at the top, at most one per highlight. A small release can have none.
- Links are shown as plain text in the app.

In the GitHub file, add this before Improvements, with the previous version:

```md
## Install

- From <previous version>: Settings › About › "Check for updates", then "Update and restart". For a pre-release the channel must be "Pre-releases too".
- Linux: `curl -fsSL https://github.com/kitsubi-dev/kitsubi/releases/latest/download/install.sh | sh` picks the package of your system. By hand: `.deb` (Ubuntu, Debian), `.rpm` (Fedora, openSUSE), `.pkg.tar.zst` (Arch) or the AppImage (any distribution).
- Windows: the `-setup.exe` installer. It is not signed yet, so SmartScreen may show "Windows protected your PC": choose "More info", then "Run anyway".
```

The command installs the latest stable version: in the notes of a pre-release keep only the packages, which are `.deb` and AppImage.

Windows is off by default in `release.yml`: leave its line out unless you tick `windows` when you run the workflow.

## Publishing

1. Push the version bump to a branch named `release/<version>` and open the PR to `main`. The push already builds the Linux packages, while CI runs.
2. Merge the PR, then run the **Release** workflow on `main` with the version. If `main` has exactly the files of the release branch, the packages are ready and are only published; otherwise the workflow builds them first. For a stable version `install.sh` has then been run with them on clean Ubuntu, Debian, Fedora, openSUSE and Arch systems (`scripts/release/test-install.sh`), and a failure there stops the release.

## Pictures

They live in `apps/desktop/public/release-notes/<version>/` and ship inside the app. The tab opens by itself after an upgrade and the app makes no other network request at startup, so it refuses remote pictures. Keep the `/release-notes/…` path in the GitHub file too: `release.yml` turns it into the address of the released commit.

Never use a real window: it shows real projects and conversations. `tests/browser/release-shots.html` is the real interface with invented data. From `apps/desktop`, with `pnpm exec vite --port 1420` running:

```sh
node scripts/release-shots.mjs public/release-notes/<version> "hero=dark" "limits=dark&limits@372,440,800,360"
```

Each argument is `name=query[@x,y,width,height]`. The queries (`dark`, `rail`, `drawer`, `notes`, `limits`, `lang=it`) are listed in `tests/browser/release-shots.tsx`: add one for a state that is missing. Look at every picture before using it.

- WebP, under 200 KB each. Dark, so one picture fits both themes.
- When you add a version, delete the pictures of versions older than the last three, and the image lines of their entries.

`tests/release-notes-images.test.ts` checks that every picture exists, has a description and is used.
