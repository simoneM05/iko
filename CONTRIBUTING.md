# Contributing to Kitsubi

Thanks for helping make Kitsubi better. This page covers how a change gets into the repo. For environment setup, see the [README](README.md#build).

Security issues: do not open a public issue, see [SECURITY.md](SECURITY.md).

---

## Before you start

- **Bugs**: open an [issue](https://github.com/kitsubi-dev/kitsubi/issues) with the Kitsubi commit or version, your OS, the engine involved (Claude Code, Codex, …), steps to reproduce, and what you expected. Logs and screenshots help; remove API keys and private conversation content first.
- **Large features or behavior changes**: open an issue and agree on the approach before writing code, so the work doesn't end up in a PR that can't be merged.
- **UI changes that come down to taste** (moving controls, reworking layouts, changing default interactions): PRs that reshape the default experience are usually not merged even when the code is fine.

---

## Branches

| Branch | Purpose |
| --- | --- |
| `main` | Stable branch. Only the maintainer merges into it, from `dev`, at release time. |
| `dev` | Integration branch. Every feature and fix PR targets it. |
| `feat/…`, `fix/…`, `refactor/…`, `chore/…` | Your working branch, cut from `dev`. Branch names are in English. |

1. Branch from `dev`: `git switch -c fix/xxx origin/dev`.
2. Open the PR against `dev`, **not `main`**.

---

## Making changes

- **Use strict TypeScript** and keep user-facing strings in sync across the English and Italian bundles in `packages/i18n/src/messages`. Never commit API keys or tokens.
- **Put behavior where it belongs.** Frontend features live in `packages/*/src/features` and `apps/desktop/src/features`, shared UI in `packages/ui`, native code in `crates/*` and `apps/desktop/src-tauri/src`. Engine differences are handled in the engine adapter layer, not with engine checks scattered through the UI. `pnpm check:deps` enforces the allowed dependencies between packages and crates.
- **Fix the root cause.** If the same cause shows up in several places, fix them together. For bugs, add a test that fails before the fix and passes after it whenever you can.
- **IPC commands, event payloads**: when you change one, check the producer, every consumer and the failure path. No empty stubs, swallowed errors or fake success.
- **User-visible feedback, base components, animation timing**: follow [docs/ui-ux-spec.md](docs/ui-ux-spec.md), and update it in the same PR if you change that behavior.
- **Logs** keep enough context to debug, but never credentials or full user conversations. Remove temporary debug output before pushing.
- **One topic per PR.** No drive-by refactors or reformatting of unrelated files.

---

## Using AI coding agents

AI-assisted contributions are welcome; much of this project is built that way. [AGENTS.md](AGENTS.md) holds the rules for coding agents in this repo, so point your agent at it. You are still the author: read the whole diff, run the checks yourself, and be ready to explain any line during review.

---

## Checking your work

Run what your change touches:

| Changed | Run |
| --- | --- |
| Frontend, TypeScript | `pnpm build` (type check and build), `pnpm test` |
| Rust (`apps/desktop/src-tauri`, `crates/*`) | `cargo test -p <crate> [filter]`, or `pnpm test:rust` for the whole workspace |
| Streaming, Markdown, render caches | `pnpm test:node` (also run first by `pnpm test`) |
| Package boundaries | `pnpm check:deps` |
| Docs only | Check the rendered result; no build needed |

- For behavior changes, also run the app with `pnpm dev` and try it. Green tests don't by themselves mean the problem is fixed.
- `pnpm test` needs Node 22.13+: it runs the `node --test` suite first, which uses `--experimental-strip-types`.
- CI on GitHub runs the full Rust and frontend suites on every push to `dev` and `main` and on every PR.

### Performance check (CodSpeed)

Every PR also runs the chat store benchmarks (`apps/desktop/src/features/chat/store/chat-stream.bench.ts`) on [CodSpeed](https://codspeed.io/docs/features/performance-checks), in CPU simulation: the result does not depend on the GitHub runner and barely moves between runs. Each benchmark is compared with the latest commit of the PR's base branch that has a CodSpeed run.

- **Up to 25% slower**: CodSpeed comments on the PR with the change of every benchmark. This is only a warning; if a change is unexpected, explain it in the PR description.
- **More than 25% slower** on any benchmark: the **CodSpeed Performance Analysis** check fails. The check is required, so the PR cannot be merged.
- **Accepting a slowdown on purpose** (for example a correctness fix that has to do more work): explain why in the PR. The maintainer opens the CodSpeed report from the link in the PR comment or check, expands the benchmark and clicks **Acknowledge regression**. The check passes without rerunning the job. Only the maintainer can acknowledge; contributors cannot unblock their own PR. A later push produces a new report, so check it again.
- **Faster or unchanged**: nothing to do.

Locally, `pnpm bench:chat-stream` runs the same cases with `vitest bench` and prints wall-clock times for your machine; the 25% threshold applies only to the CodSpeed numbers. To compare on one machine, run `pnpm --filter @thock/desktop bench:chat-stream --outputJson before.json` on the old code, then `pnpm --filter @thock/desktop bench:chat-stream --compare before.json` on the new code. Renaming a `bench()` or its `describe` starts a new series on CodSpeed with no baseline, so keep the names stable. CodSpeed does not see the WebView: rendering changes still need the local `pnpm bench:chat:native` before/after comparison in the PR.

---

## Opening a pull request

- **Base branch**: `dev`.
- **Titles and commits** are in English and follow [Conventional Commits](https://www.conventionalcommits.org/), e.g. `fix(chat): preserve drafts when switching tabs`. No emoji or AI attribution lines.
- **Description** (the PR template has the sections): the problem and why it matters, the linked issue, how you verified it (commands and manual steps), and anything not covered or known limits.
- **UI changes**: add before/after screenshots or a short recording.
- **Don't** bump the version or edit the in-app release notes (`packages/ipc/src/version/changelog.ts`); the maintainer does that at release time.

---

## License

By contributing, you agree that your contribution is licensed under the project's [MIT License](LICENSE). Only submit code you wrote or have the right to share. If you bring in third-party code or assets, keep their license and copyright notice and say so in the PR.
