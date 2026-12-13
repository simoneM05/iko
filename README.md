# Thock

Thock is a desktop app for talking to any AI from one place: coding CLIs such as Claude Code and Codex, provider APIs, and local models.

**Status: in development.** There are no releases yet, and things change without notice.

## Build

You need:

- Node.js 22.13 or newer and pnpm 10
- Rust 1.90 or newer
- The system packages Tauri 2 needs on your platform ([Tauri prerequisites](https://v2.tauri.app/start/prerequisites/))

```bash
git clone https://github.com/simoneM05/thock.git
cd thock
pnpm install
pnpm dev                # run the app in development mode
pnpm tauri build        # build an installable bundle
```

Checks:

```bash
pnpm build                                            # type check and frontend build
pnpm test                                             # frontend tests
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml       # Rust tests
```

The app keeps its data in `~/.thock`.

## Credits

Thock started as a fork of [desktop-cc-gui](https://github.com/zhukunpenglinyutong/desktop-cc-gui) by zhukunpenglinyutong, released under the MIT License. The original copyright notice is kept in [LICENSE](LICENSE).
