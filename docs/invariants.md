# Thock engineering verification guide

Start by establishing which behaviors must always hold, then design inputs that could break them. The table below lists the scenarios and boundaries already covered by regression tests.

## Entry points

Run from the repository root with Node 22.13+ (CI uses Node 24) and the pnpm version pinned in `packageManager`.

```sh
pnpm test:invariants
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --lib db_cross_tests::session_model
pnpm bench:reveal
```

The first command runs the dependency matrix check (`pnpm check:deps`), then the Node regression tests in `apps/desktop/tests` and the Vitest files in the [invariant list](../apps/desktop/vitest.invariants.config.ts). If a file in that list is renamed or deleted, loading the config fails. These tests also run as part of `pnpm test`. The `frontend` job of the [CI workflow](../.github/workflows/ci.yml) runs the same command on every push to `dev`/`main` and on every pull request. Older runs for the same ref are cancelled automatically. The workflow has read-only permissions, installs from the lockfile and disables dependency install scripts. The second command verifies model selection against a temporary SQLite database; the existing Windows library tests and `pnpm test:rust` also run it. The third command measures only the update cost of the reveal controller. For browser verification, see the [React replay notes](../apps/desktop/tests/browser/README.md).

## Core invariants and known counterexamples

| Area | Behavior that must hold | Counterexamples covered and test entry point |
|---|---|---|
| Append-only reveal | The displayed cursor never moves backwards. Once a batch enters the controller, it must be fully shown by the first animation frame at or after 240ms. After termination no callbacks remain pending | The [stream replay](../apps/desktop/tests/stream-reveal.test.ts) reproduces 100 characters arriving first and 1 more character 144ms later. Also covers dense streams, interleaved large and small packets, 504 combinations, OMP pacing, cancel and resume, the first batch on an empty panel, and history mounting |
| Markdown parse throttling | Streaming render cost is updated only when the body snapshot changes. Parent re-renders while waiting must not erase the record of the last slow render. On completion the full text is shown immediately | The [throttle test](../apps/desktop/src/hooks/use-throttled.test.tsx) simulates one 25ms render followed by continuous updates. The [body test](../apps/desktop/src/features/chat/components/Markdown.test.tsx) checks selection when trailing spaces are appended, bold, plugin registration and unregistration, and the final text |
| Streaming Markdown reuse | When reusing already committed preceding text, the rendered output, line breaks between blocks and reveal cursor offsets match a full-document parse. Plugins receive the complete document | The [full-text comparison](../apps/desktop/tests/cached-highlight.test.ts) covers cross-segment references, footnotes, tables, fences, indentation, packets split at line breaks, and edit rollback. The [component regression](../apps/desktop/src/features/chat/components/Markdown.test.tsx) checks parse input, DOM nodes, selection, copy and plugin switching |
| Incremental timeline updates | Interleaved body and thinking produce the same result as a full rebuild. Unchanged tool groups keep their references, and earlier snapshots remain readable. Search reads the latest content, and forks still point at the original prompt | The [row structure comparison](../apps/desktop/src/features/chat/components/timeline-rows.test.ts) covers both channel orders, placeholders turning into body text, edits in the middle of history, model changes and paging. The [component regression](../apps/desktop/src/features/chat/components/MessageTimeline.test.tsx) covers virtual list row keys, search and forks of repeated prompts |
| Scroll follow | Scrolling up to read is not pulled back. After scrolling back to the bottom, following continues even if an off-screen reply grows when it remounts. The more recent upward gesture wins | The [scroll timing test](../apps/desktop/src/features/chat/components/use-scroll-follow.test.ts) covers wheel events arriving before and after native scrolling, and consecutive gestures in opposite directions |
| Edit diffs | Line counts, the line-limited preview and the fully expanded view agree on added/removed counts and line numbers. A shared parameter object must not leak file paths between uses | The [diff comparison](../apps/desktop/src/features/chat/components/edit-line-stats.test.ts) checks 500 edits and 300 patch inputs against an independent line-splitting algorithm. The [expand and copy test](../apps/desktop/src/features/chat/components/ProcessDisclosure.test.tsx) covers leading blank lines, reuse across paths and copying the original text |
| Fork anchoring | Every row in a turn points at that turn's original user text, disambiguated by the number of later user rows with the same text. When the turn's prompt is not loaded, there is no anchor | The [fork regression](../apps/desktop/src/features/chat/components/resolve-fork-anchor.test.ts) compares against a row-by-row backward search and the later-occurrence count, covering duplicate sequence numbers, image turns, cards and CJK text with emoji |
| Card replay | New cards are placed after body text already received. Duplicate cards do not cut off in-progress body or thinking, do not notify twice, and publish no new state when nothing is pending | [Event notifications](../apps/desktop/src/features/chat/store/engine-events.notifications.test.ts) cover ordinary questions, tool confirmations and permission denials. The [state subscription test](../apps/desktop/src/features/chat/store/tool-batching.test.ts) checks references and notification counts when nothing changed |
| Tool events | Starting a call does not require indexing historical sequence numbers. Results are matched by call ID; out-of-order or duplicate sequence numbers keep the original patching behavior | [Tool batching](../apps/desktop/src/features/chat/store/tool-batching.test.ts) covers reversed results, old sequence numbers, the no-ID fallback and the number of history reads |
| Session isolation and terminal state | Body, thinking and tool content of each session stay ordered independently. Ordinary late deltas or retries cannot revive a run that has completed or failed. Explicit resume has separate semantics | The [two-session interleaving test](../apps/desktop/src/features/chat/store/tool-batching.test.ts) generates batch boundaries and events before and after the terminal state, and checks routing and queue consumption counts. Historical fix `009bc643d` |
| Closing sessions | Active tasks are never evicted. The budget is recomputed when history arrives late, on terminal states and when a temporary key is promoted. Pending send queues and actionable cards are kept. After deletion, an old resume event cannot reattach the session | The [real state store](../apps/desktop/src/features/chat/store.test.ts), [close budget](../apps/desktop/src/features/chat/store/tabs.test.ts) and [retry lifecycle](../apps/desktop/src/features/chat/store/subagent-status.test.ts) tests cover close and reopen, resume within the same batch and across batches, same-name sessions on different engines, late send receipts and closing during a retry |
| Hidden timelines | Once hidden, fade-in reveal, batched parsing and avatar animation stop. Returning restores the original position and shows the latest text. A visible but unfocused split pane keeps working | [Split switching](../apps/desktop/src/features/chat/session-timeline-keepalive.test.tsx), [Markdown](../apps/desktop/src/features/chat/components/Markdown.test.tsx), [avatar](../apps/desktop/src/features/bots/bot-avatar-view.test.tsx) |
| History images | In-flight thumbnail reads are shared, and the subscription is released on unmount. The original is read only when its preview opens, and a preview closed with its timeline does not come back | The [image regression](../apps/desktop/src/features/chat/components/MessageAttachments.test.tsx) covers failed reads, shared pending reads, hidden timelines and fast remounts |
| Launch model | An explicit selection wins, then the last request, then the engine default. Reported names and historical model names do not affect the next request | The [#1554 regression](../apps/desktop/src/features/chat/launch-model.test.ts) includes no request record, a single historical model name, and the user explicitly choosing a name ending in `-code` |
| Persistence | The same session ID is independent across engines. After out-of-order writes, reopening the database still reads the request model with the latest timestamp | `session_model_survives_reopen_per_engine_and_session_in_any_write_order` in the [database test](../apps/desktop/src-tauri/src/db_cross_tests.rs) enumerates all six orderings of three writes, including an engine with no record |
| Split view | Changing the drop target mid-drag does not cause extra commits from the drag source. Given a consistent tab snapshot, non-empty cells reference only open sessions and a session occupies at most one cell. Empty cells may repeat | [Split sync](../apps/desktop/src/features/chat/split/store.test.ts) covers closing the active tab, switching to an empty cell, promoting a draft and cold start. The [drag replay](../apps/desktop/src/features/chat/split/SplitLayout.test.tsx) checks drop target highlighting, the actual split, focus and source row commit counts |
| Markdown highlighting | Cache hits and evictions do not change the final highlighting or the copied original text. Plain-text code blocks keep the selection after a cache hit, and node changes made by component extensions must not pollute the shared cache | The [highlight comparison](../apps/desktop/tests/cached-highlight.test.ts) uses an independent rehype-highlight reference result. The [long code regression](../apps/desktop/src/features/chat/components/Markdown.test.tsx) covers unknown languages, unclosed fences, escaping, copy, selection and plugin unmounting |
| Questions and approvals | The sidebar and the composer point at the same pending item. Answers and submit state of different sessions or turns are isolated from each other. Renumbering or continuation frames of the same question keep the input | The [monitor combinations](../apps/desktop/src/features/chat/active-monitor.test.ts) enumerate 96 states. The [component wiring](../apps/desktop/src/features/chat/active-monitor.test.tsx) and [question replay](../apps/desktop/src/features/chat/question.test.tsx) cover approvals from old turns, identical sequence numbers, late receipts and OMP continuation frames |
| Pending images | Images, previews and errors stay with their original session. After a key is reused, requests that were deleted, archived or cannot be traced back must not write back | The [ownership comparison](../apps/desktop/src/features/chat/store/attachments.test.ts) compares the final ownership of 300 deferred saves against immediate saves. [Session migration](../apps/desktop/src/features/chat/store/composer-attachments.test.ts) and [async import](../apps/desktop/src/features/chat/components/use-composer-images.test.tsx) check shared history, workspace removal and late callbacks |
| Workspace menu cache | A read after invalidation does not wait for the old request. Success, failure or completion of an old request cannot affect a newer result | [Request interleaving](../apps/desktop/src/components/application/ai-chat/create-root-cache-store.test.ts) enumerates invalidation or removal, return order, and success or failure. With no new request, an already open menu may show stale content; the next open still reads again |
| Login shell PATH | Startup never waits for `$SHELL -l -i`; it runs on a thread and the process env is never changed. A CLI lookup or spawn that comes before the answer waits for it, at most until the probe's 3 s cap plus 250 ms, and every caller sees the same final outcome: the login PATH, or (failure, timeout, app exit) the inherited PATH plus the well-known install dirs, logged with the reason only. A late answer after the cap is dropped. App exit wakes waiters and kills the shell | The [gate and probe tests](../crates/thock-core/src/process/login_path.rs) cover not started, ready before the request, a request before ready, the cap with a late answer, eight concurrent waiters (answer and cap), shell failure, missing shell, no marker, a hung shell killed and reaped, and app exit during the probe. `cargo test -p thock-core login_path` |

## Turning past defects into regressions

1. Find the real fixes along the paths you are touching. For example, use `git log --no-merges --oneline --grep='^fix' -- apps/desktop/src/features/chat packages/chat/src/features/chat` to pick defects that affect several entry points. Record the trigger conditions and the allowed exceptions.
2. First make the old implementation fail with the shortest sequence of operations. Judge with an independent reference result, observable state, or an equivalent transformation of the same input. Avoid replicating the decision branches of the implementation under test.
3. Enumerate small sets of combinations directly. Generate long sequences with fast-check, with fixed `seed` and `numRuns`, and reset clocks, storage, registrations and routing on every run. On failure, copy the printed `seed` and `path` into that property's options and rerun, keep the shrunk counterexample, then remove the temporary `path` to restore the full range.
4. After the fix, rerun the same inputs. Property tests can find counterexamples; passing a finite sample does not prove every state correct. Behavior that involves real layout, native events or system permissions needs separate verification at the matching layer.

## Performance and simplification work

- Fix the input, environment, timing start and end points, and acceptance criteria. Record the old result first, then try to remove redundant computation. When comparing long sessions, record engine arrival, IPC, parsing, React commit and visible display times separately.
- `pnpm bench:reveal` pre-generates text snapshots of 1 thousand, 10 thousand and 100 thousand UTF-16 code units, appends 200 times in a row per round, warms up for two rounds and takes the median of nine rounds. It times only `StreamReveal.update` and does not advance animation frames. For real pacing, see the per-batch replays in the table above; native CPU and frame rate must be measured separately. Do not turn timings from one machine into a hard CI gate.
- Before deleting a path, list its callers, compatibility branches and side effects. For replaceable algorithms, verify that old and new outputs are equivalent; for registrations and subscriptions, check execution counts and release order. For example, deciding whether a message was replaced depends only on half the length of the shorter text and compares at most the first 24 UTF-16 code units, so scanning a common prefix beyond that threshold can be skipped entirely.
- Choose the work by risk. Build separate baselines for long sessions, first load, concurrent streams and idle resources, and record the input size and what was not tested. Speedup factors and line-removal ratios are fine for brainstorming; acceptance is based on behavior and measured data.

### Long session benchmarks

Both benchmarks run locally on demand. `24f282419` is the old version; the same replay files were placed in the old and new code for comparison. The data below comes from macOS ARM64, in milliseconds. Each session holds its own array of 100,000 messages, and completed history message objects are shared by 10 sessions. This input is suited to measuring computation, not the memory footprint of 1 million independent messages.

**Foreground timeline**　Run `pnpm bench:chat`, open the address printed in the terminal in a browser, and keep the page in the foreground. See the [metric definitions](../apps/desktop/tests/browser/README.md#long-conversation-replay). Production build, headless Chromium 148, 1440 × 960 viewport, normal motion. One timeline is mounted, with 9 more sessions in the background. Each session receives a packet of 10 numbered text units every 20 milliseconds for 3 seconds. That is 500 simulated units per second, not counted with a model tokenizer. Old and new versions alternate, 5 runs each; the table shows the median of the per-run P95.

| Measured interval | Old | Optimized |
|---|---:|---:|
| Foreground state notification to React layout effect | 21.0 | 2.2 |
| Scheduled packet send to the React commit containing it | 56.4 | 39.0 |
| Scheduled packet send to an animation frame sample reading the full DOM prefix | 188.0 | 187.6 |
| Interval between consecutive animation frame callbacks while streaming | 32.4 | 23.4 |

Every replay verified the final text of all ten sessions, run completion and route cleanup, as well as the foreground sampled prefix and the final DOM. The timeline no longer repeats grouping, rebuilding fork and outline indexes, or full re-measurement of the virtual list. It still compares history references and shallow-copied row arrays. The DOM wait also includes Markdown parse throttling and smooth reveal; this round observed no stable reduction there. Actual screen painting, the engine, native IPC, cold start and loading history from disk were not measured.

Separately, the wheel was used to scroll up 1800px so the reply left the virtual list's mounted range. After staying for about 700ms, it scrolled down 5000px. Before the fix, the event trace showed the viewport had reached the bottom at that moment, but the remounted reply grew by 638px before the next frame, and when the stream ended the viewport was still more than 2000px from the bottom. After the fix, both replays held position while reading, followed continuously after returning, and ended the stream 0px from the bottom. This interaction replay is not part of the timings above.

**Event handling**　Run `pnpm bench:chat-stream`. Under Node 24.22.0, each version is replayed once in its own Vitest process, with 5% of history being tool messages. First, 60 batches of deltas are flushed manually, 500 chunks per session in total. Then 30 rounds of tool start and result are repeated, each start preceded by one unflushed chunk. The first 20% of samples of each phase are dropped, and the time to process all 10 sessions once is reported. React is not run and there is no frame-rate throttling.

| Phase | Old P50 / P95 | Optimized P50 / P95 |
|---|---:|---:|
| Delta buffering | 0.017 / 0.032 | 0.018 / 0.035 |
| Manual flush | 0.610 / 2.526 | 0.652 / 2.768 |
| Tool start and flushing pending text | 69.936 / 74.340 | 5.940 / 7.852 |
| Tool result patch | 60.093 / 71.291 | 9.776 / 11.354 |

The pure delta path is unchanged. Tool events still scan history to close active rows. When sequence numbers are strictly increasing the target row can be located directly; a full index is built only for out-of-order or duplicate sequence numbers.

The table above comes from the earlier replay harness. `pnpm bench:chat-stream` now runs the same four phases as `vitest bench` cases (#108), each on its own 10 × 100,000-row store, and reports tinybench statistics instead of these P50/P95 values, so do not compare its numbers with the table. The flush case also includes buffering its frame, and the start case includes buffering its one chunk. The same cases run on every PR on CodSpeed in CPU simulation, which is not one machine's wall-clock timing: see [CONTRIBUTING.md](../CONTRIBUTING.md#performance-check-codspeed) for the 25% threshold.

### Streaming body display latency

After the previous timeline optimization, the React commit happens earlier, but the body still waits for Markdown parsing and character-by-character reveal. This round catches up with sustained dense input at the measured rate. When a small packet arrives less than 16ms after a large one, the rate limit of the same sampling period still applies. The body always uses the existing Markdown renderer. With no Markdown extensions, source length at most 16000 UTF-16 code units, and the last measured render-to-commit time within (0, 3] milliseconds, one extra parse wait is skipped.

Using `021e3dc9f` as the baseline, both versions run the same [browser replay](../apps/desktop/tests/browser/chat-stress.tsx). The production build, viewport, motion and input size are the same as the foreground timeline above, with 150 packets per session. Default mode and `?formatted` mode are compared separately; the latter only adds bold markup to session names, and the displayed text is identical. For each input the old and new versions alternate 5 times; the table shows the median of the per-replay P95, in milliseconds.

| Measured interval | Plain baseline | Plain optimized | Bold baseline | Bold optimized |
|---|---:|---:|---:|---:|
| Scheduled packet send to the first sample reading the full DOM prefix | 190.6 | 94.1 | 172.6 | 93.4 |
| Foreground state notification to React layout effect | 2.4 | 4.2 | 2.5 | 4.3 |
| Scheduled packet send to the React commit containing it | 38.7 | 40.0 | 37.8 | 43.8 |
| Interval between consecutive animation frame callbacks while streaming | 24.8 | 26.1 | 24.5 | 25.3 |

All 20 replays passed the text, order, terminal state and scroll checks, ending 0px from the bottom. The new version's plain-text DOM latency P95 ranged from 90.2–103.7ms, below 100ms in 4 of 5 runs. The bold control ranged from 87.9–99.1ms, below 100ms in all 5 runs. More frequent parsing increased some React commit times, and frame intervals also grew slightly.

A separate interaction replay (wheel up, pause, scroll back to the bottom) is not included in the table. In one run, the position read 400ms after scrolling down was 24px from the bottom. After adding per-frame and resize sampling to both versions, both reproduce a brief gap while the body grows. The maximum gap in animation frame samples 100ms after scrolling down was 24px for the baseline and 48px for the new version. Once following resumes, the `ResizeObserver` samples taken after the stick-to-bottom handling and the final position are all 0px. Screen frames were not captured per frame here.

Timings include late timers and catch-up at the end of the stream, but not actual screen painting. Under heavy load during development both groups exceeded 100ms at times. This target is for local comparison and is not a hard CI gate.

### macOS native WebView replay

Run `pnpm bench:chat:native`, keep the test window visible and do not scroll. You can also specify the order, for example `pnpm bench:chat:native rich plain rich`. See [how to run it and what the fields mean](../apps/desktop/tests/browser/README.md#native-webview-replay). The test uses a standalone Tauri sample program that loads the frontend production build. It does not start the main app or any CLI and does not touch the session database. Input starts at the frontend event handler; the measurement excludes waiting on a real engine, transport, native event dispatch and screen painting.

The machine is macOS 27.0.1 ARM64, Tauri 2.12.5 debug host, system WKWebView, 1024 × 760 window, 960 × 640 timeline, normal motion. Both versions use the same replay page, replacing only the five production modules that changed between `021e3dc9f` and `5f8a62cf1`. The conditions are the same: 10 sessions, 100,000 messages per session, only one timeline mounted. Each input alternates baseline and new version for 5 rounds, each in a fresh private window. The table shows the 5-run median of each metric, times in milliseconds.

| Input | Packet-to-DOM P95 baseline → new | New per-round P95 range | Frame interval P95 baseline → new | Host CPU baseline → new |
|---|---:|---:|---:|---:|
| Plain text | 146 → 73 | 71–76 | 15 → 15 | 5.71% → 5.70% |
| Bold session names | 151 → 71 | 70–74 | 15 → 15 | 5.54% → 5.54% |
| Complex Markdown | 133 → 97 | 93–100 | 17 → 17 | 6.05% → 6.50% |

The plain and bold controls measure the full prefix of 150 packets. The complex input sends Chinese text, combining characters, emoji, tables and TypeScript code blocks in 30 groups across the 150 packets. Each group is timed from the scheduled send of its last packet until the closing bold phrase is first read completely in the DOM. Each round has only 30 timing samples, which is suitable for comparing the same input. One of the five rounds reached 100ms.

All 30 replays passed the source text, terminal state and reveal checks. The virtual list was sampled 3756 times after stick-to-bottom handling, with a maximum remaining scroll distance of 0px. No streaming frame interval above 50ms was observed. Only auto-follow is verified here; native trackpad gestures were not simulated.

Host CPU is the process's cumulative CPU time during one replay divided by elapsed wall time, with one fully loaded core counting as 100%. It covers only the test host and cannot be used to infer WebContent, GPU or whole-client usage. For the complex input, the P95 from state notification to React layout effect rose from 2ms to 4ms, and the median cumulative body render-to-commit time recorded per replay in the new version is 318ms. This is wall-clock time. The render timing point moved between the two versions, so the cumulative values are not directly comparable.

### Reusing preceding streaming Markdown

The [segmentation logic](../packages/chat/src/features/chat/components/live-markdown.ts) reuses only the last fully committed render result. New content must be a pure append. The previous segment must have at least 512 UTF-16 code units, and the last top-level node of the parse tree must be a paragraph, heading, table, or a fenced code block whose closing can be confirmed. The new input must also prove there is a blank line in between. When the split point falls inside a packet, old nodes are not moved proactively, so the actual gain depends on where packets are cut. The existing very-long-document path is unchanged.

Potential references and footnotes stay in the same tree as later definitions. Square brackets inside top-level code blocks do not take part in this check. When Markdown extensions are present this reuse is disabled, so extensions can read the complete body. All segments share the reveal cursor, with offsets accumulated over the strings that actually take part in the reveal; code highlighting markup, math and structural line breaks do not take up cursor positions.

This round uses `ee18a7d55` as the baseline and re-measures with the same native replay program and macOS environment as above. Each input alternates for 5 rounds; the table shows the median of each metric across rounds, in milliseconds. Both versions time from the body snapshot render to the React layout effect.

| Input | Packet-to-DOM P95 baseline → new | Cumulative body render time per round baseline → new | Frame interval P95 baseline → new | Host CPU baseline → new |
|---|---:|---:|---:|---:|
| Plain text | 73 → 74 | 189 → 193 | 15 → 15 | 5.46% → 5.52% |
| Bold session names | 73 → 72 | 200 → 203 | 15 → 15 | 5.58% → 5.68% |
| Complex Markdown | 101 → 72 | 319 → 157 | 17 → 16 | 6.18% → 6.16% |

Timed per group's last packet, the complex input's P95 dropped from 99–108ms to 70–85ms. All 30 replays passed, and the maximum remaining scroll distance across 3914 resize samples was 0px. Display latency for the plain and bold controls differed by 1ms each, with no stable improvement observed. Host CPU measurement excludes WebContent, so the data above cannot be used to infer the whole client's CPU reduction.

Separately, a local build added a counter to the ReactMarkdown entry point, and the complex input was run once with each version. From after warm-up to the end of the replay, parse calls rose from 118 to 148, total input fell from 269532 to 46745 UTF-16 code units, and the longest single input fell from 5371 to 540. With lighter parsing, the throttler can show the tail more often. These two extra replays are not part of the timings in the table.

### Single replies of 50,000 and 100,000 characters

Run `pnpm bench:chat:native rich50 code50 rich100 code100`. The [replay page](../apps/desktop/tests/browser/README.md#long-markdown-replay) mounts a single real `Markdown` component in a 960 × 640 container. The mixed inputs contain 125 or 250 groups of paragraphs, tables and TypeScript code blocks. The single-code-block inputs are one closed TypeScript fence. Lengths are counted in UTF-16 code units and include Chinese text, combining characters and emoji.

Same macOS and WKWebView environment as above. The control group uses the four production modules from `e2919a4e8`, with the same replay page and native host. Each window warms up for 10 frames, then loads the history body for the first time. Once the placeholders are gone and the trailing comments of all code blocks are highlighted, a new paragraph is started after the same body, a packet is appended every 20ms, and the last packet ends the stream. Each input alternates baseline and new version for 5 rounds. The table shows the 5-run median of each metric, in milliseconds.

| Input | History first visible | History formatting done | History longest frame interval | Append longest frame interval | Append-to-DOM P95 | Cumulative streaming render time |
|---|---:|---:|---:|---:|---:|---:|
| 50k mixed | 21 → 20 | 127 → 129 | 25 → 25 | 17 → 16 | 133 → 78 | 25 → 40 |
| 100k mixed | 25 → 25 | 206 → 206 | 37 → 38 | 17 → 17 | 133 → 84 | 33 → 54 |
| 50k single code block | 20 → 20 | 124 → 117 | 49 → 48 | 43 → 21 | 135 → 100 | 41 → 21 |
| 100k single code block | 26 → 25 | 214 → 186 | 92 → 83 | 94 → 38 | 136 → 83 | 83 → 34 |

A trial run before timing failed because the window was hidden and is not included. All 40 recorded replays passed. Each one reads the history and the final body and compares paragraphs, tables and code source item by item. During appending, every frame checks the boundaries of fully displayed packets, the number of code blocks, the first and last code nodes and their trailing highlighting. A plain-text placeholder is allowed at first appearance. Append latency is measured from each of the 60 packets' scheduled times to the animation frame that reads the matching DOM prefix, including timer error and the final catch-up. The longest frame interval includes one extra frame after the end. Cumulative streaming render time is measured from body render to React layout effect, excludes the non-streaming finish, and cannot be used to infer CPU usage.

Long code blocks reuse the highlighted text and `span` elements, avoiding a rebuild of the whole highlighted component tree when later text is appended. Plain text with no language or an unknown language does not swap nodes. With Markdown extensions enabled, the highlight cache is isolated so extensions receive complete nodes. With no extensions and the most recent valid render at most 3ms, the parse interval for very long bodies drops from 128ms to 64ms. Zero values caused by insufficient timer precision do not overwrite the last valid sample.

History load time for mixed bodies did not improve noticeably. For 100k mixed, the median number of streaming commits per round rose from 11 to 19, cumulative time rose accordingly, and the per-round append latency P95 still fluctuates between 83–125ms. For 100k single code block, the first formatting still has a frame interval above 80ms. This experiment does not cover performance while typing continuously inside an unclosed code block, session list scrolling, a real engine, IPC or screen painting.

### Long code block generation and closing

Use `pnpm bench:chat:native code50 grow50 code100 grow100` to measure history loading and code generation separately. The [replay notes](../apps/desktop/tests/browser/README.md#long-markdown-replay) list the timing boundaries of each phase. `grow` appends one line of Chinese text, emoji and combining characters inside an unclosed TypeScript fence every 20ms. Only after all 60 packets appear in the DOM is the fence closed and the stream ended. In the finishing phase the code source is compared every frame until the last comment is highlighted and no groups are pending.

[Fence detection](../packages/chat/src/features/chat/components/long-fence.ts) handles only long code that starts a segment, is not indented, uses three backticks or tildes, and has a simple language name. Each time it rechecks the earliest position where the fence could close, so that later input turning a temporary closing marker into code does not leave a stale result on screen. Special inputs and Markdown extensions use the original parse pipeline. On close or end, the whole block is highlighted with the same lowlight grammar library as rehype-highlight, reusing the same bounded cache. Highlighted nodes are mounted in batches split at top-level line breaks, preserving unprocessed lines, selection and the copied original text. Long lines without a suitable line break and syntax nodes spanning lines are not forcibly split.

The [parse comparison](../apps/desktop/src/features/chat/components/long-fence.test.ts) compares against ReactMarkdown with a fixed random seed, covering leading and trailing line breaks, packet splits, fake closings and trailing references. The [component test](../apps/desktop/src/features/chat/components/Markdown.test.tsx) checks multi-line comments, pausing and resuming selection, replacement, copy and subsequent body text. The [preprocessing test](../apps/desktop/src/features/chat/components/math-delimiters.test.ts) additionally verifies that math delimiters inside tilde fences are not rewritten.

Using `b62e35d76` as the baseline, both versions use the same production build configuration and replay page. Below is one valid comparison round on macOS WKWebView, times in milliseconds. 5 samples with a hidden window and 2 timeouts are excluded. The sample is small; single-round numbers are for observation only.

| Code length | History formatting done | History longest frame interval | In-block append-to-DOM P95 | Finish longest frame interval | Finish highlighting done |
|---|---:|---:|---:|---:|---:|
| 50k | 125 → 124 | 55 → 30 | 141 → 79 | 55 → 28 | 55 → 70 |
| 100k | 187 → 167 | 84 → 44 | 143 → 83 | 90 → 38 | 90 → 112 |

For a repeatable comparison, 5 more rounds were run on the local headless Chromium 148.0.7778.96, browser window 1440 × 960, body container still 960 × 640. Each pair of adjacent replays uses the same input; odd rounds run the baseline first, even rounds the new version first. All 40 passed. Each value is the 5-run median, in milliseconds.

| Code length | History formatting done | History longest frame interval | In-block append-to-DOM P95 | Finish longest frame interval | Finish highlighting done |
|---|---:|---:|---:|---:|---:|
| 50k | 57.0 → 62.6 | 41.0 → 29.9 | 133.4 → 69.1 | 29.9 → 17.8 | 29.9 → 35.9 |
| 100k | 87.3 → 104.1 | 65.7 → 43.0 | 130.4 → 69.4 | 51.4 → 26.4 | 51.4 → 57.0 |

While generating 100k characters of code, Chromium's cumulative streaming render time fell from 80.1ms to 5.5ms, and the longest frame interval rose from 21.8ms to 23.0ms. Batched highlighting shortens the longest frame at the finish, at the cost of taking longer to color everything. When loading history, the longest frame interval for 100k characters is still above the local stretch target of 32ms. Both replay sets cover only the single-reply component, not a real engine, IPC, the full timeline or screen painting.

### Closed sessions and idle timelines

In headless Chromium 148 on macOS ARM64, the same [resource replay](../apps/desktop/tests/browser/README.md#closed-tabs-and-idle-timelines) compares `ca2f0e27a` with this change. Production build, 1440 × 960 viewport, normal motion. Each run uses a fresh browser context, alternating 5 measurements each and taking the median. It uses the real frontend timeline and state store, with synthetic messages and IPC replaced by stubs.

| Metric | Before | After |
|---|---:|---:|
| Repaints of the 18 avatars in 3 hidden timelines after switching to a text-only session | 544 | 0 |
| Renderer main-thread CPU time in that idle scenario, fixed 2 seconds | 218.37 ms | 0.14 ms |
| `visibilitychange` listeners on the document while idle | 42 | 0 |
| Full histories kept after 10 generating tabs are closed and all finish | 10 | 3 |
| V8 external storage growth after garbage collection | 22.0 MB | 6.6 MB |
| V8 in-heap used space growth over the same period | 168 kB | 184 kB |

Repaint counts include sampling setup; the median windows are 2038 ms and 2028 ms respectively. Both versions resume animation after switching back to a session with avatars. After unmounting the timeline, document listener counts return to 0 in both. CPU comes from Chromium's `ThreadTime`; whole-machine Tauri usage, GPU and engines were not measured.

Memory figures are relative to the empty state after unmounting the timeline, using decimal units. Each history contains one independent 1.1-million-character ASCII tool result for the main message and one for a subagent. In this environment that text counts toward `backingStorageSize`, and in-heap `usedSize` grows slightly. The closed-session cache targets at most 4 histories and an estimated 8 million UTF-16 code units in total, evicted in closing order. While running, the budget may be exceeded temporarily, and it is rechecked in the same batch after completion. Unsent queues, pending cards and run identifiers are kept separately. This budget cannot be used to infer a process memory ceiling.
