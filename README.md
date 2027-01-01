<div align="center">

# Kitsubi

**One desktop app to talk to any AI.**
Coding CLIs like Claude Code and Codex, provider APIs and local models, side by side, with your projects, your limits and your costs in view.

[![CI](https://github.com/kitsubi-dev/kitsubi/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/kitsubi-dev/kitsubi/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-black.svg)](LICENSE)
![Status](https://img.shields.io/badge/status-release%20candidate-lightgrey)
![Platforms](https://img.shields.io/badge/platform-Linux%20%C2%B7%20macOS%20%C2%B7%20Windows-lightgrey)

<img src="docs/assets/screenshot-light.png" alt="Kitsubi: sidebar with work, projects and tools; an empty conversation ready to start" width="860">

</div>

---

## Why Kitsubi

Each AI coding tool ships its own terminal, its own history and its own way of telling you how much you have left. Kitsubi puts them in one window:

- **Every AI in one place.** Claude Code, Codex, Kimi, Grok, Pi, OpenCode, Qoder, MiniMax, CodeBuddy and more run as their official CLIs, with your own login. Kitsubi never reads their credentials.
- **A model of your own, too.** *Local AI* runs a model you downloaded on your computer, through [llama.cpp](https://github.com/ggml-org/llama.cpp): it reads the open folder and creates new files after your yes.
- **Your projects first.** Conversations are grouped by project or by AI. Each project keeps its branch, its changes and its terminal next to the chat.
- **Limits and costs in view.** The 5-hour and weekly plan windows that Claude Code and Codex report are shown next to the composer and in the sidebar. Every turn is recorded locally, so *Settings › Usage and costs* can break spending down by day, AI, model and conversation. Engines that don't report a cost get an estimate, marked with `~`.
- **Your work, tracked.** *In progress* shows what is running, what is waiting for you and which projects have uncommitted changes. *Tracker* lists the open GitHub issues of the project's repository.
- **Built for the keyboard.** Every action has a shortcut you can rebind, the sidebar can be driven with the arrow keys, and typing anywhere goes into the composer.
- **Minimal by default.** The interface is built on [shadcn/ui](https://ui.shadcn.com) and [ReUI](https://reui.io) with neutral colours. You choose the font (bundled or installed on your system), the text size, the icon set (Lucide, Phosphor, Tabler) and how much chrome to show.

<table>
  <tr>
    <td><img src="docs/assets/screenshot-home-dark.png" alt="Home in dark mode: recent conversations, today's spend, plan limits and projects"></td>
    <td><img src="docs/assets/screenshot-tracker.png" alt="Tracker: open GitHub issues of the project, with labels and comment counts"></td>
  </tr>
  <tr>
    <td align="center"><sub>Home, dark mode</sub></td>
    <td align="center"><sub>Tracker with the project's GitHub issues</sub></td>
  </tr>
</table>

## Status

Kitsubi (called Iko up to 0.7.25) is usable every day and still changing. Linux packages are in [Releases](https://github.com/kitsubi-dev/kitsubi/releases) (Windows installers stop at 0.7.1 for now); you can also build it from source (below). Versions follow [Semantic Versioning](https://semver.org): `vX.Y.Z-rc.N` tags are release candidates and `vX.Y.Z` tags are releases. See [Releases](https://github.com/kitsubi-dev/kitsubi/releases) and the in-app *Release Notes* tab.

## Install on Linux

```bash
curl -fsSL https://github.com/kitsubi-dev/kitsubi/releases/latest/download/install.sh | sh
```

It installs the package of your system (`.deb` on Debian and Ubuntu, `.rpm` on Fedora and openSUSE, a pacman package on Arch) with everything Kitsubi needs, and the AppImage in your home where no package fits. It checks every download, and asks for your password only to install a package. The same command updates Kitsubi; so does *Settings › About*. Kitsubi needs an x86_64 computer.

To read the script first, or to do it by hand, take [install.sh](scripts/install.sh) and the packages from [Releases](https://github.com/kitsubi-dev/kitsubi/releases).

## Build from source

### Requirements

- Node.js 22.13 or newer and pnpm 10
- Rust 1.90 or newer
- The system packages Tauri 2 needs on your platform ([Tauri prerequisites](https://v2.tauri.app/start/prerequisites/))
- At least one AI CLI you want to use (for example [Claude Code](https://code.claude.com/docs/en/cli-reference) or [Codex](https://learn.chatgpt.com/docs/codex/cli)), already signed in

### Build and run

```bash
git clone https://github.com/kitsubi-dev/kitsubi.git
cd kitsubi
pnpm install
pnpm dev            # run the app in development mode
pnpm tauri build    # build an installable bundle
```

Kitsubi keeps its data in `~/.kitsubi`.

## Privacy and security

Kitsubi is designed to look harmless to endpoint security software, because it is:

- It **never probes the system credential store** and never reads another program's tokens without an explicit, per-location consent dialog.
- AI tools run as their **official CLIs** under your own login. Kitsubi only shows what they emit, such as plan limits and costs.
- Nothing runs on a timer to collect data. Network calls happen when you act: sending a message, opening the Tracker, which uses GitHub's public API with no credentials.
- Content from your workspaces is treated as untrusted. Previews never share an origin with anything that can reach your files.

See [SECURITY.md](SECURITY.md) to report a vulnerability.

## Development

| Command | What it does |
| --- | --- |
| `pnpm dev` | Run the app with hot reload |
| `pnpm build` | Type check and build the frontend |
| `pnpm test` | Frontend tests (Vitest) and Node regression tests |
| `pnpm test:rust` | Rust tests (cargo nextest) |
| `pnpm check:deps` | Architecture guards for packages (TS) and crates (Rust) |

The repository is a pnpm workspace plus a Cargo workspace:

```text
apps/desktop          the Tauri app: React shell (src/) and Rust host (src-tauri/)
packages/*            @thock/* frontend packages: ui (kit, shadcn, reui), chat, settings, git, ipc, i18n, …
crates/*              thock-* Rust crates: engines, database, git, files, settings, usage, …
docs/                 UI/UX spec, invariants, research notes
```

Interaction rules and component visuals are documented in [docs/ui-ux-spec.md](docs/ui-ux-spec.md); the engineering invariants are in [docs/invariants.md](docs/invariants.md). Text in the app is available in English and Italian.

## Contributing

Bug reports, ideas and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first: it covers branches, commit style and what a PR needs to be merged. Larger changes start as an [issue](https://github.com/kitsubi-dev/kitsubi/issues), so we can agree on the approach before code is written.

## License

[MIT](LICENSE). Kitsubi includes MIT-licensed code from earlier open-source work; the original copyright notices are kept in [LICENSE](LICENSE), and third-party components are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
