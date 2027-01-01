# Project conventions for coding agents

Deliver behavior changes that are correct, verifiable and easy to maintain. Explicit user requests come first. Understand the goal and the constraints before changing anything, then fix the problem where its root cause lives. Touching fewer files or turning tests green is not a substitute for a complete fix.

## Building context

- Before starting, check the branch, the working-tree diff and the relevant entry points, and tell existing changes apart from yours. Protect the user's files and uncommitted work: never overwrite, clean up or revert them on your own.
- Follow the call chain through the affected implementation, its callers and its tests. Widen the scope only as far as the target behavior requires; do not sweep the whole repo or refactor unrelated modules on the way.
- When code, tests and docs disagree, find out which one is right; do not assume the current implementation is the intended design. Resolve uncertainty through the source and reversible experiments first; ask the user only about trade-offs that are theirs to make.
- On long tasks, keep track of the goal, key evidence, ruled-out approaches, current state and next step. When resuming, check the existing changes first so you don't repeat attempts that already failed.
- **When a change "has no effect", first check which data home the app is using.** In development the app may run in **portable mode**: `target/debug/portable-data.json` (the Cargo workspace is at the repo root; release builds use `target/release/`) has an `appHome` that redirects the session database, settings and everything else elsewhere. In that case `~/.kitsubi/app.db` is a **different, stale database**, and reading the wrong one leads to the opposite conclusion. `app.db` also runs in WAL mode: writes land in `app.db-wal` and reach the main file only at checkpoint, so **the main file's mtime does not change on every write** and cannot tell you whether the database is live (look at `app.db-wal`). The file lives under `target/`, so `cargo clean` deletes it and switches back to the default home.

## Project boundaries

- Thock is a Tauri desktop client (monorepo: `apps/desktop` is the app, `packages/*` are the npm packages `@thock/*`, `crates/*` are the Rust crates `thock-*`; the allowed dependency matrix is in `.dependency-cruiser.cjs` and `scripts/arch/check-rust-deps.py`). Frontend features live in `packages/*/src/features` and `apps/desktop/src/features`, shared UI in `packages/ui` and `apps/desktop/src/components`, native code in `crates/*` and `apps/desktop/src-tauri/src`.
- Put behavior in the module that actually owns it, and reuse existing entry points. Engine protocol differences belong in the adapter layer, not as engine special cases scattered through the UI.
- When you change an IPC command or event format, check the producer, every consumer, compatibility and the failure path. Do not hide gaps with empty stubs, swallowed errors or fake success.
- User-visible text goes through `packages/i18n` (English and Italian bundles). Logs keep the error context needed for debugging but never credentials, full user conversations or other sensitive data; remove temporary debug output.
- Tool versions and commands follow the current `package.json` files, lockfiles and configs. The repo is a pnpm workspace: `pnpm dev` starts Tauri, `pnpm build` runs the type check and frontend build.

## Security-sensitive behavior (endpoint security / EDR)

The upstream project was once flagged by a corporate security review because a hidden window kept running `cmdkey /list`. When you implement a feature, besides checking that it works, ask what the behavior looks like to security software. The pre-release self-check commands are in [SECURITY.md](SECURITY.md#pre-release-self-check).

- **Never enumerate or probe the system credential store** to show login state: no `cmdkey`, `CredEnumerateW` / `CredReadW`, `security find-generic-password`, `secret-tool`, or keychain / credential manager APIs. A third-party CLI's login state is whatever the CLI itself reports; a neutral message is better than probing.
- **Reading another program's credentials or tokens** (e.g. `~/.claude/.credentials.json`, `~/.codex/auth.json`, keychain entries) requires the backend consent check `thock_usage::consent::require` first, plus a native confirmation dialog listing the exact locations read. The web client offers no way to grant it. New read points reuse this check; no side doors. The only exception is a settings section that manages a CLI's own login (such as the Pi / OMP auth section): it may read only while the user has that page open and the engine is enabled, never on window focus or by polling, and it never returns secrets to the frontend.
- **Do not use hidden-window scripts or system tools for what a native API can do.** Do not add PowerShell / cmd / system tool invocations with `CREATE_NO_WINDOW` for icons, files, the registry or other in-process work. When an external process is truly needed, document why, and never combine it with credential reads, network uploads or encoded output.
- **No screenshots, input injection or global hooks.** Computer use has been removed entirely; the app must not pull in screenshot or keyboard/mouse injection libraries (such as `xcap` / `enigo`) and must not register global shortcuts. If such a capability is ever needed, it goes into a separate program that runs only in turns the user starts, after a fresh security review. The one exception is `use_page` (`site_act.rs`): events given to the web view of the page on screen in the Browser panel, inside Kitsubi's own window, for a site the user allowed and in a turn they started; never to the desktop, another program or Kitsubi's own page, and with no injection library. `page_image` pictures that same view only. Cross-process access (`OpenProcess`, locating other apps with `EnumWindows`, …) must be triggered by a user action and documented.
- **Sensitive operations must never run on component mount, window focus or a polling timer.** When a feature is disabled, do not mount components with side effects: an overlay is only visual, and disabling must also stop the side effects.
- **Treat everything in a workspace as untrusted.** Repo-provided MCP configs, CLI settings (hooks, `permissions`) and HTML/SVG files must not be executed, auto-probed or rendered with scripts until the user explicitly confirms. One exception: a page that the agent itself wrote in the user's own chat, or built from a template it wrote in the same turn (`made` in the artifact store) starts by itself, always inside the `thock-preview` sandbox (opaque origin, no network, no IPC). Sites served by this computer load only in the Browser panel and only after a click, or a call of the `open_page` tool in a turn the user started (`app_control.rs`; never approved beforehand, so the permission mode of the chat decides), never by probing ports; the app's own origin is refused there. Preview content must never share an origin with anything that can call IPC or read the home directory.
- **Never load or execute remote code in a context that can call IPC**, including analytics scripts and CDN resources; the backend must not `eval` downloaded content either.
- **The app update check is the one network request allowed at startup (#121), and only this shape of it.** Once per launch, the desktop app sends a single GET of the release manifest of the user's channel (`latest-stable.json` or `latest-prerelease.json`, assets of the fixed `updater` release of kitsubi-dev/kitsubi; `app_update.rs`; an .rpm or Arch package always reads the stable one, because pre-releases have neither), with no credentials, cookies, tokens or user data, never blocking or failing the startup and logging a failure without user data. It runs only on installs that can update themselves (AppImage, .deb, .rpm, the Arch package, NSIS), never in the web client, never again on focus or on a timer; "Check for updates" in Settings › About repeats it on click. Nothing is downloaded until the user clicks "Update and restart"; the package's minisign signature is checked against `plugins.updater.pubkey` before anything is installed, and a .deb, .rpm or Arch package goes through pkexec, so the system asks for the administrator password. The private updater key lives only outside the repo and in the GitHub secrets. Any other network access at startup needs its own explicit decision written here.
- **Only manage your own processes.** Never kill processes the app did not start; never enumerate or open handles to every process on the system. Sampling is limited to the app's own descendants.
- **When reviewing and merging** (including external PRs and AI "apply review suggestions" passes), check separately every new child process, credential read, hidden window, cross-process access and system-level I/O capability. Run the self-check in SECURITY.md before every release.
- **Windows releases must carry an Authenticode signature.** `release.yml` calls `apps/desktop/scripts/windows-sign.ps1` and verifies the signature after the build. Without a configured certificate the build only warns and still passes; do not treat unsigned builds as normal.

## Design and fixes

- Define the expected behavior on success, failure and cancellation first. For a bug, start with a reproduction or regression test that exposes the old behavior, then show the fix works.
- When one root cause affects several entry points, fix them together; implementations with a real semantic difference stay separate. Do not add abstractions for imagined future needs.
- Changes to permissions, process lifecycle, async events, data migrations and similar areas need extra checks of edge cases, compatibility and recovery. Higher risk means more analysis and verification, not automatically stopping or asking again.
- Never manufacture a pass by loosening assertions, skipping tests or changing the acceptance criteria.
- User-visible interaction feedback, base component visuals and animation durations follow [docs/ui-ux-spec.md](docs/ui-ux-spec.md). When you add or change such behavior, update that document in the same commit; register new refresh/reload entry points in its list as the spec describes.

## Challenging the existing implementation

- When fixing a bug, extract the general property that was broken. If you can generate inputs or event sequences, prefer property-based tests to find counterexamples, and keep a minimal reproducible case.
- When changing state machines, concurrency, caches or persistence, state which conditions must always hold and actively try to break them with reordering, duplication, cancellation and recovery. Separate what you verified from what you only infer.
- For performance work, fix a baseline first, check whether repeated work can be removed entirely, and compare before and after on the same input. Before simplifying code, check callers, external contracts and migration state; protect behavior with equivalence tests, and do not measure success in deleted lines.
- The established invariants, historical bug replays and specific procedures are in the [engineering verification guide](docs/invariants.md). Pick what fits the scope of the change.

## Conversation performance and integrity

- Keep stored content separate from display animation: smooth output must never drop, duplicate, reorder, roll back or alter the original text; completion, interruption, errors and recovery must all converge correctly.
- When optimizing, also check CJK and emoji boundaries, Markdown structure, code blocks, copied content, history loading and session switching. Do not break reference links or tables for the sake of incremental rendering.
- Keep references to unchanged messages stable, so the history list, finished tool rows and code blocks are not recomputed on every delta. Caches must be bounded.
- Timers, frame callbacks, subscriptions and child processes need a cleanup path; check unmount, background, cancellation and late updates from stale tasks.
- Performance claims must state what was measured and under which conditions. Distinguish upstream arrival intervals, IPC wait, parse cost and on-screen latency; local benchmarks, replays and the real native app are not interchangeable. Do not claim an improvement you did not measure, and do not mask a root cause by adding display delay.

## Verify according to impact

- Docs-only and comment-only changes need a content and diff check; no full build is required.
- Features, bugs and refactors are verified along the affected chain; high-risk changes add failure, cancellation, concurrency and recovery scenarios. Once checks pass, do not mechanically rerun unrelated tests unless something new changed.
- Common verification entry points:
  - `pnpm pre-commit` (`scripts/precommit.py`): the full check run once before a commit, chosen from the changed files (docs only: nothing; frontend: TS matrix, Node tests, type check, all of Vitest; Rust: Rust matrix and the touched crates with their dependents). Low priority, at most 4 Vitest workers (`THOCK_TEST_WORKERS` overrides); `--dry-run` shows the plan. Optional Git hook: `git config core.hooksPath scripts/git-hooks`. While working, run only the tests of the touched parts.
  - `pnpm build`: frontend type check and build.
  - `pnpm exec vitest run <test paths>` (from `apps/desktop`): Vitest; check which tests were actually discovered and run. A test file whose whole import graph is plain logic starts with `// @vitest-environment node` (no jsdom); icons are imported one file each (`@thock/ui/icons/<name>`), never from an icon library (guarded by `apps/desktop/tests/icon-set.test.ts`).
  - `pnpm test:node` (`pnpm test` runs it first): streaming scheduling, Markdown and cache regressions under `apps/desktop/tests/*.test.ts`; needs Node 22.13+.
  - `cargo test -p <crate> [filter]` or `pnpm test:rust` (cargo nextest) from the repo root (Cargo workspace); the send and interrupt path has `cargo test -p thock --test send_path`.
  - Real React commit and timer interleaving checks: see `apps/desktop/tests/browser/README.md`.
  - `pnpm check:deps`: package-architecture guards (ticket #53). TS via dependency-cruiser (`.dependency-cruiser.cjs`, baseline `.dependency-cruiser-known-violations.json`), Rust via `scripts/arch/check-rust-deps.py` (baseline `scripts/arch/rust-deps-baseline.json`). They fail only on new violations; baselines are updated (`pnpm check:deps:ts:baseline`, `pnpm check:deps:rust:baseline`) only when violations go down, never to add new ones.
- Report what actually passed, failed, was skipped or is not covered. A zero exit code or a passing build alone does not prove the user's problem is solved.

## Running and delivering

- When asked to write release notes or a changelog, **also update `CHANGELOG_DATA` in `packages/ipc/src/version/changelog.ts`** (the only data source of the in-app release-notes tab: newest first, added by hand, written in English only; `content.it` stays only on older entries). An external Markdown file alone does not count; if you write one too, keep both in sync. Format, pictures and the GitHub file: [docs/release-notes.md](docs/release-notes.md).
- Before starting or restarting the app, check for existing app processes and dev ports so only one instance runs; stop only processes confirmed to belong to this project. Afterwards, confirm the app and its services are actually up.
- Distinguish frontend hot reload, backend recompilation and a full restart; do not call a hot reload a restart. Report optional engines that are not installed instead of installing them or changing the user's config.
- **Never commit or push on your own initiative.** Every `git commit` and `git push` needs an explicit human decision in the current conversation; past authorizations or habit do not count. Commits contain only the files of the change, with a descriptive conventional title (English) covering the behavior change and how it was verified. Permission to push is not permission to merge a PR, deploy or touch shared environments.
- Before opening a PR, check whether one already exists and confirm the base branch (`dev`) and the final diff. Write the description for a reviewer who was not in the conversation: problem, change, verification and real limitations.
- Lead delivery notes with the outcome: what changed, why, how it was verified and what limits remain. Do not present partial results as complete.

## Maintaining this file

Keep only high-value conventions that apply to this project. New rules should come from real problems; merge duplicates and delete stale content. Do not copy rules from other stacks or link to documents that do not exist.
