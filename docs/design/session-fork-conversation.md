# Fork Conversation design

> **Status**: design v8 · **all decisions confirmed; implemented and accepted on real hardware for all three engines**
> **Scope**: the three engines Claude Code / Codex / DeepSeek Harness (dsh), local workspaces
> **Related document**: `docs/ui-ux-spec.md` (updated in the same commit)
>
> **The four confirmed decisions**
> | # | Decision | Where |
> |---|---|---|
> | 1 | **Lands on disk on click** (v7; replaced the earlier "lazy landing"): when the user clicks "Create branch" the backend writes the inherited prefix transcript and registers a `sessions` row, so the branch tab **immediately** shows all the conversation before the fork point. No real message has to be sent, no tokens are spent, no extra turn is created (we write the file ourselves). | §2.3 |
> | 2 | **Action row visibility**: under **assistant replies**, Copy and Fork are **always visible**; **user bubbles only have Copy**, still revealed on hover / `focus-visible`, and **no fork entry**; the metadata (time / duration / tokens / model / reasoning effort) stays hover-revealed; **during streaming the buttons keep their place but are disabled** | §4.3.1 |
> | 3 | **The icon is `GitFork` from `lucide-react`** (not `GitBranch`, to avoid confusion with the status bar git branch switcher) | §4.3.1 |
> | 4 | **The user bubble has no always-visible actions and no fork entry** (only hover Copy; forks are located by "turn", so the user bubble and the reply of the same turn point at the same fork point, and one entry is enough) | §4.3.1 |
>
> **Key changes in v4 (from requirement clarification + additional measurements)**
> 1. Forking was originally "lazy"; **v7 changed it to land on click**. At the time we observed that `--fork-session` produces no file unless a message is sent, and concluded a fork could only land with the first message. Later we switched to **writing the prefix transcript ourselves**, which does not depend on the engine's native fork and so does not have to wait for a send. **No wasted turns.**
> 2. **There is a single entry shape: a complete turn boundary.** The requirement was clarified as "a half turn (question with no answer) is not worth keeping", so the fork point always falls after a **complete turn**.
> 3. **Both engines "trim the prefix themselves"** (§2.3): tip forks and mid-conversation forks take the same path: write the file, change the identity, resume normally. The measurements of the native facilities (Claude `--fork-session`, Codex `thread/fork`) are still valid (§2.1), but **the implementation no longer uses them**.
> 4. On the Claude side **the intermediate file is gone**: the prefix copy is written directly as the target session file, and `--resume <new id>` resumes it (measured, passes). `--fork-session` is not involved.
>
> **Evidence conventions**: conclusions marked "measured" come from **isolated experiments with the real CLIs on this machine** (Claude 2.1.252 / codex-cli 0.130.0), without touching the real `~/.claude` or `~/.codex`. Conclusions marked "source" carry a `file:line` (paths updated to the current monorepo layout; line numbers given only where re-checked). Inferences are marked explicitly.

---

## 0. Implementation order (suggested)

Ordered "lowest risk first, each step independently acceptable":

1. **Claude tip fork end to end** (v4–v6 planned "lazy landing + landing with the first message"; **superseded by v7's land-on-click**, kept here for the record): `fork_session` command → manual acceptance (can fork, inherits, original session unchanged).
2. **Action row UI** (§4.3.1): always-visible Copy/Fork + hover metadata + disabled while streaming + `focus-visible`. Can run in parallel with step 1.
3. **Claude mid-conversation fork**: prefix copy + record-level cut point (a contiguous prefix is naturally ancestor-closed, nothing to fill in).
4. **Codex**: **shares the same prefix-trim path** with Claude (rewrite the identity in the first `session_meta`, then resume normally; see the 0.164 addendum in §5.3). It does **not** use `thread/rollback` (append-only, §2.4) and **no longer** uses `thread/fork` (removed together with v7). That a hand-written rollout can be resumed is confirmed by measurement (§5.3).
5. **Wrap-up**: registration in `apps/desktop/src-tauri/src/web/dispatch.rs`, `docs/ui-ux-spec.md` updated in the same commit, `packages/ipc/src/version/changelog.ts` as needed.

---

## 1. Background and goals

### 1.1 Pain point

After a session has accumulated requirement analysis, technology choices and a lot of project background, trying a different implementation approach leaves only two options:

1. Start a new session → all background context is lost and has to be pasted again;
2. Continue in the original session → pollutes the original discussion; the two approaches interfere and cannot be compared side by side.

### 1.2 Target behavior

- Derive a new branch from an existing session, inheriting the full context before the fork point (user messages, model replies, tool call context).
- The new branch is an **independent native session**: its own transcript file and its own session id.
- The original session is completely unchanged; later conversation on either side does not affect the other.
- The action row of history messages gets a new "Create branch" entry.
- Supported by both Claude Code and Codex.

### 1.3 Key clarification: only "complete turns" are fork points

> **Confirmed**: a **complete turn** = question + answer. Only complete turns are worth keeping and forking from.
> For example "Q: hi, who are you / A: hi, I am Claude" is a complete turn and can be forked from; a half turn with "only the question, the answer never came" is **not worth keeping**, and dropping it when forking is **correct behavior**, not a bug.

This clarification brings two important simplifications:

1. **Fork points only fall on complete-turn boundaries** → a branch's history always ends with "an answered question"; there is never a dangling `tool_use` or half reply, and the model never sees a broken turn.
2. (Obsolete since v7: "it is acceptable that the fork only lands on the first send, so forking can be lazy".) Turns that are never sent must still be forkable, so it was changed to land on click: lazy landing left the branch tab empty at first, which acceptance testing on real hardware judged a bug.

### 1.4 Findings from surveying the code at the time (key constraints)

| Fact | Evidence |
|---|---|
| The engine's "new vs resume" decision depends only on `SendRequest.session_id`: `None` = new, `Some(id)` = resume | source `crates/thock-engine-api/src/request.rs:51` (`SendRequest`), `crates/thock-engine-claude/src/claude.rs`, `crates/thock-engine-codex/src/codex.rs` |
| The app never passes `--session-id`; Claude's id is generated by the CLI | source `crates/thock-engine-claude/src/claude.rs:243` (`preassigned_session_id: None`) |
| At the time, **no** production code in the repo wrote native transcripts (only read + delete) | source `crates/thock-history/src/reader.rs` |
| At the time, the repo had **no** session fork capability | `use-branch-switcher.ts` (`packages/chat/src/features/chat/components/use-branch-switcher.ts`) is actually the status bar git branch switcher |
| The frontend `Message` has no stable identity; `seq` is neither stable nor unique | source `packages/ipc/src/ipc.ts:99` (`interface Message`), `packages/chat/src/features/chat/store/stream.ts` |
| Session discovery is driven by the `sessions` table → **a new row must be registered explicitly** | source `crates/thock-history/src/discovery.rs`, `crates/thock-history/src/scanner.rs` |

---

## 2. Core design

### 2.1 Measurement summary (real CLIs, isolated environment)

| # | Check | Result |
|---|---|---|
| 1 | Claude `--resume --fork-session --session-id <new id> -p "<real message>"` | ✅ exit 0; **opens a new independent session file**, source file unchanged; context correctly inherited (answers the passphrase planted in the seed) |
| 2 | Claude `--fork-session` **without `-p`** (no send) | ❌ exit 1 `Provide a prompt to continue the conversation`, **produces no file at all** → a native fork can only land via a send |
| 3 | Claude prefix copy **truncated mid-conversation** + `--resume <new id>` (**without** `--fork-session`) | ✅ exit 0; the branch history only contains the kept turns (asked to "list all user messages", it lists only TURN-A; TURN-B was trimmed) |
| 4 | Claude mid truncation + `--fork-session` as a second fork | ✅ also works, but **leaves an extra intermediate file** → not adopted (see §2.5) |
| 5 | Claude: rewrite `sessionId` on every line (keeping `uuid`/`parentUuid`), then `--resume` | ✅ exit 0; the CLI appends to the copied chain; **no need to remap the uuid chain** |
| 6 | Claude session chain structure | **Single root, no branches** (764 child records, each parent has exactly 1 child, 1 root) → truncating by record prefix is naturally ancestor-closed |
| 7 | Claude **dangling `parentUuid`** after truncation | **0**. (But of 765 records, 29 have a `parentUuid` pointing to non-conversation records such as `attachment`/`system` → the **full record prefix** must be copied) |
| 8 | What Claude `--resume` uses as identity | **The file name stem**, which **must be a valid UUID**: a non-UUID stem → exit 1 `is not a UUID…`; the in-line `sessionId` is not used to locate |
| 9 | Claude cut in the middle of a tool pair (drop the `tool_result`) | ✅ exit 0 (tolerated) → but **we still never produce this on purpose** (§1.3) |
| 10 | Does the Claude workspace need to be registered in `.claude.json`? | **No** (exit 0 with or without an entry; the CLI does not create an entry either) |
| 11 | Claude sidechain location and whether it is read | In a sibling directory `…/<session-id>/subagents/agent-<agentId>.jsonl`, with `sessionId` equal to the main session id; `--resume` **does not read it at all** (still exit 0 after poisoning it, tokens only +36) → **no need to copy** |
| 12 | Codex `thread/fork {threadId}` | ✅ new thread id, `forkedFromId` = source id, its own rollout file |
| 13 | Codex `thread/fork {path}` | ✅ also works (official schema: *"load the thread from disk by path and fork it into a new thread"*) |
| 14 | Codex `thread/rollback {numTurns:1}` | ✅ `thread/read` turn count 2→1; **rollback is an appended record** (file 73→75 lines, appends `event_msg/thread_rolled_back`) |
| 15 | **Does a Codex rollback really affect the history the model sees?** | ✅ **Yes**. After forking and rolling back 1 turn, asked to "list all user messages you received", the model lists only TURN1 and the current message; **TURN2 is gone** |
| 16 | Codex app-server `thread/resume` accepts a hand-forked rollout | ✅ `thread.id` matches, `preview` carries the inherited history, `inputTokens=84994` |
| 17 | What Codex uses as identity | **`session_meta.payload.id` inside the file** (the file name plays no part), the exact opposite of Claude |
| 18 | Codex with a brand-new home (no `state_*.sqlite`/index) | ✅ exit 0 → **no need to write engine-side db/index**; the date directory does not matter either |
| 19 | Time to rewrite a 1,854,872 B / 953-line transcript | **median ~10 ms** (whole process including startup 113–121 ms) → a synchronous rewrite is fast enough |
| 20 | Transcript containing bad lines | One invalid-JSON line + one truncated-JSON line still exit 0 (bad lines are skipped) |

### 2.2 Two candidate mechanisms (the v4 trade-off; **settled: always use (B) prefix copy**, see §2.3)

| Mechanism | Applies to | Measured | Assessment |
|---|---|---|---|
| **(A) Native fork** | Claude / Codex support it; dsh has no such facility | #1, #12–#15 | ❌ **Rejected (v7)**: native fork conflicts with "land on click": it only produces a file once the first message is sent, and dsh has no `session/fork` interface at all |
| (B) Prefix copy | Generic fallback | #3, #5, #6, #7 | Kept as fallback; measured and fully usable (now the only path, see §2.6) |

**Why (A) was considered better at the time (historical reasoning)**: it hands "the transcript format", the thing most likely to drift between CLI versions, **back to the engine itself**, so the design would not depend on whether our understanding of the `.jsonl` fields is correct.

### 2.3 Land on click (v7; overturns the "lazy" design of v4–v6)

**The v4–v6 design (obsolete)**: the click only registered a "pending branch" in the frontend, and the branch landed when it sent its first real message.
The reasoning was "`--fork-session` does not land without a send (measured #2), so we will not fake a send".

**What was wrong with it**: it took "the engine's native fork needs a send" to mean "a fork must wait for a send". In fact we **can write the prefix file ourselves**
(exactly the mechanism mid-conversation forks were already using), so there is no need to wait:

- **When "Create branch" is clicked**: the backend immediately trims the prefix at the fork point, writes it as a new session file and registers the `sessions` row.
  Opening the branch tab shows **all the conversation before the fork point**.
- **No send needed**: no tokens spent, no extra turn, the source session is untouched (the source file is only read).
- **At runtime the fork point includes the turn the user clicked**: click the "ask a math question" turn → the branch contains that turn + everything before it.

**Why this is right**: the user's intent when clicking Fork is "continue from the current progress with a different approach", so they must **see** that progress.
In v4–v6 the branch tab opened blank, which directly contradicts that intent; real-hardware acceptance judged it a bug.

**The fork point includes the turn the user clicked** (v7 fix): click the "ask a math question" turn → the branch contains that turn + everything before.
For all three engines the cut is taken at "this turn ends, the next turn starts" (**every criterion shares its source with the parser**, see below):
- Claude: cut before the **next** visible user record (if the anchor turn is the last turn, keep the whole file).
- Codex: keep the complete turns "up to and including the anchor turn" (cut after the anchor turn's `task_complete`); if the anchor turn is not finalized yet, return an explicit error.

⚠️ On the frontend, `resolveForkAnchors` must **include the row itself** for **user rows** (it used to fall back to the end of the previous turn, which excluded the turn the user had just clicked, and gave a different result from clicking the assistant reply of the same turn). Regression: the "user row == assistant row of the same turn" assertion in `apps/desktop/src/features/chat/components/resolve-fork-anchor.test.ts`.

**Cost**: clicking without sending leaves a real session file (one more sidebar entry). This is the necessary cost of "see the context immediately",
and the file is complete and can be deleted at any time, so it is not junk data.

### 3.5 dsh: cut after `turn/end` (third engine)

The dsh transcript is **multi-frame zstd** (`<dsh home>/sessions/<cwd-slug>/session-<uuid>/session.v<N>.jsonl.zstd`),
so its on-disk shape differs entirely from the two plain-text engines. The implementation lives separately in `crates/thock-fork/src/fork_dsh.rs` (one row
`DSH_FORK` in the capability table points to it):

- **Source id**: `session-<uuid>` (directory name = the transcript header's `id`); branch ids carry the same prefix.
- **Cut point**: the **first `turn/end`** of the anchor turn (inclusive). A dsh turn can contain several visible user messages,
  so we **search forward from the anchor line for the end of the turn**; we cannot "count the turn/end of the n-th turn".
- **Anchor location** also goes through `user_row_lines("dsh", …)` (`crates/thock-history/src/extract.rs`): counting raw lines with `dsh_user_message_text` directly would
  count injected blocks / internal frames as user messages and move the cut one turn early.
- **No `turn/end`** → explicit error; it does not degrade to "fork from the end".
- **Rollback** must delete the directory too (a branch is "directory + transcript"; deleting only the file leaves an empty directory occupying that
  `session-<uuid>`), so the capability table's `cleanup` points to `remove_written_transcript_and_dir`.
> Related: the two **native** facilities `--fork-session` (Claude) and `thread/fork` (Codex) are **no longer used to land a fork**;
> both engines "trim the prefix themselves". The measurements (#1/#3/#12) are still valid, they are just no longer the main path.

### 2.4 Engine calls at landing time

> ⚠️ **This section records the native facilities used in v4–v6. Since v7 both engines "trim the prefix themselves" (§2.3),
> and these calls are no longer used to land forks.** The section is kept because its measurements (#1/#3/#12) are still valid
> and are evidence that the fallback really works; but **the implementation no longer contains this code**, so do not go looking for it based on this section.
> The native path described in the Claude subsection below has been replaced by §2.3's prefix copy.

#### Claude (measured #1 / #3)

**Tip fork** (the fork point is the end of the source session):

```
claude --resume <source id> --fork-session --session-id <new id> -p <the user's first message>
```

- `--fork-session` produces an independent new session; `--session-id` lets **us choose the new id** (so the frontend can create the tab immediately).
- Source file unchanged; the new session file appears immediately (measured #1).

**Mid-conversation fork** (the fork point is an earlier complete turn): **both engines "trim the prefix themselves"** (v6 decision, reasons below) instead of using the engines' in-place trimming facilities:

1. Generate `new id = UUIDv4`.
2. Read the source file line by line and **copy up to the fork point** (record-level cut point, see §3.3/§3.4).
3. Rewrite the identity fields and write the target file directly (**no intermediate file**; for Claude it is `<source dir>/<new id>.jsonl`, for Codex see below):
   - Claude: on every line `sessionId` → new id (`uuid`/`parentUuid` **kept as is**, measured #5).
   - Codex: only change the first `session_meta`: `id` / `session_id` → new id; `forked_from_id`, if missing, is set to the source id (kept if already present); `cwd` untouched;
     written into the same Codex home under `sessions/<local date>/rollout-<local time>-<new id>.jsonl` (see §5.3).
4. The first message is a normal resume: Claude `--resume <new id>`, Codex `thread/resume <new id>`
   (**neither with a fork flag**, measured #3).

#### Codex (measured #12, #15, #16)

**Tip fork**: `thread/fork {threadId}` → Codex copies and assigns a new thread id itself
(the response carries `forkedFromId` = source id, and `thread.path` = the rollout it actually wrote).
**Mid-conversation fork**: the "trim the prefix ourselves" path above, then a normal `thread/resume <new id>`.

> **Why Codex does not use `thread/rollback` (v6 decision, backed by measurement)**
> `thread/rollback` is an **appended** record: measured (§2.1 #14) the file goes 73→**75** lines, adding an
> `event_msg/thread_rolled_back {"num_turns":1}`, and the rolled-back turns **remain in the transcript**.
> The engine does trim the model-visible history accordingly (#15 proves it: the model lists only TURN1 and the current message),
> but **the app timeline would still show turns the model can no longer see**: the UI and the model context disagree,
> which is unacceptable. Trimming the prefix ourselves keeps the two naturally consistent, and shares one mechanism and one test suite with Claude;
> it also removes the need to convert "roll back how many turns ↔ keep up to which record".
>
> ⚠️ This corrects a v4/v5 planning mistake: `thread/rollback` had been chosen as the implementation of Codex mid-conversation forks
> without considering that it is append-only, even though measurement #14 was already available.

**A Codex mid-conversation cut must land on a turn boundary** (unlike Claude): Codex turns are
wrapped by the `event_msg` records `task_started` … `task_complete`, with non-conversation records such as
`turn_context` / `token_count` inside the turn. So the cut is "the line after the
`task_complete` of turn n−1", not "the line number of the n-th user record": the latter would cut into the middle of a turn
and leave a partial turn without `task_complete`. (Regressions: `codex_cut_lands_between_complete_turns`,
`codex_cut_never_lands_inside_a_turn`.)

### 2.5 Identity rules of the two engines (both must hold)

| | Authoritative source | Hard constraint |
|---|---|---|
| **Claude** | **File name stem** | The stem must be a **valid UUIDv4** (measured #8); the in-line `sessionId` must equal it too, otherwise "the app recognizes it, the CLI does not" |
| **Codex** | **`session_meta.payload.id` inside the file** | The file name is renamed to match; the file must live under `sessions/` (Codex refuses to resume sessions in the archive directory) |

**Unified rule: the new UUIDv4 is written both into the file name and into all of this session's identity fields.** (Codex only looks at the first `session_meta`; parent-session `session_meta` records replayed into the file by an older native fork describe the parent session and are kept as is.)

### 2.6 Mechanism (B)'s prefix copy is now the main path (the old "fallback" role is obsolete)

With mechanism (A) rejected, prefix copy is the **only** path: the copy implementation for both engines was validated in §2.1 #3/#5/#6/#7. The original reasoning was "keep a fallback in case some engine version stops supporting native forks"; that conclusion has been adopted by §2.3 as the design itself. If an engine version stops supporting native forking, there is nothing to "fall back" to: this is already the path in use, and it is a verified working fact.

---

## 3. Locating the fork point

### 3.1 Problem: the frontend `seq` cannot be an anchor

- `Message` only has `seq: number`, **no id/uuid** (source `packages/ipc/src/ipc.ts:99`).
- `seq` is generated by the backend **in parse order** (`crates/thock-history/src/extract.rs`); the frontend synthesizes `lastSeq + 1` for live rows (`packages/chat/src/features/chat/store/stream.ts`, `packages/chat/src/features/chat/store/session-utils.ts`), and **explicitly tolerates duplicates** (`stream.ts`).
- Parsing also **folds**: `__usage__` produces no row, `__tool_result__` is folded back into its call row (`extract.rs`) → row count ≠ record count.

### 3.2 Rejected: "add a native anchor field to `Message`"

**Flaw one: the native `uuid` is not "unique per message".** `seq += 1` is per Row (`extract.rs`), and **one assistant record can produce several rows**: on `thinking` / `tool_use` the text is first flushed into a separate row → one `uuid` maps to up to N Messages; conversely `__usage__`/`__tool_result__` produce no Message. Using it as an anchor would require inventing an "index within the record", so complexity does not go down.

**Flaw two: rows streamed in the current session never get an anchor.** `selectSession` has an early return `if (existing && existing.messages.length > 0) return;` (now `if (existing && !existing.historyEvicted && existing.messages.length > 0)`, `packages/chat/src/features/chat/store/sessions.ts:1176`), and `refreshSessionUsage` only patches `usage` → for messages just produced in this session `anchor` is always `undefined`, and the button would be missing on many rows. (That early return is a deliberate performance guard and must not be touched for fork.)

### 3.3 Approach: locate by "that turn's user message", exact match

Based on a **provable 1:1 relationship**:

| | Frontend | Backend parse | Exact match possible? |
|---|---|---|---|
| **User message** | one turn → one live user row | one `user` record → **one** user row (user turns have no thinking/tool_use blocks, so no flush is triggered) | ✅ **identical text** |
| Assistant message | one row per text segment | **one record can produce several rows** | ❌ would mismatch |

**So the locating key = the text of the user message of the "complete turn" the clicked message belongs to**, not the clicked message's own text.

```rust
/// Fork point: located via "that turn's user message".
pub struct ForkAnchor {
    /// SHA-256 of the turn's user message **raw stored text** (message.text in the store,
    /// not the display-stripped text); keeps very long text out of IPC.
    user_text_sha256: String,
    /// The turn's user message seq, used only to disambiguate multiple hits by proximity.
    seq_hint: Option<i64>,
}
```

(Current code: `crates/thock-fork/src/anchor.rs`.)

How the frontend gets it: if the clicked row has `role === "user"` it is the row itself; if it is `assistant`, scan **backwards** for the nearest `role === "user"` (the same "reset on user" scan as `turnFinal` in `packages/chat/src/features/chat/components/timeline-rows.ts`).

**Backend algorithm (deterministic)**:

1. Re-parse from the file on disk (`parse_session_file`, `crates/thock-history/src/extract.rs:18`).
2. Take the set `C` of rows with `role == "user"` and `sha256(text) == user_text_sha256`.
3. `C` empty → **explicit error** (currently `"Could not locate the fork point for this turn in the transcript: the turn may not have finished (an interrupted process leaves no end marker), or the source file was modified externally"`, `crates/thock-fork/src/lib.rs`); no guessing, no degradation.
4. `C` has more than one → take the one whose `seq` is closest to `seq_hint`; if `seq_hint` is missing, take the last one.
5. **Cut point = the start of the first user row "after" the matched row**; if there is no later user row (last turn), cut point = end of file.

**Why it matches**: for every turn the app writes the user text as one user row; Claude's CLI chrome is dropped wholesale by `claude_drop_local_command` (`crates/thock-history/src/extract.rs:254`), and **dropped rows do not appear in the frontend either** → "user messages present in the frontend" ↔ "user rows present in the backend" are 1:1 with identical text.

**This also holds for rows being streamed right now**: a streamed user row gets its `text` at send time, from the same source as the transcript → **the turn just sent can be forked too** (which is exactly the tip fork case).

### 3.4 Record-level cut point

- **Claude**: the chain is linear (measured #6). Take the line number `L_next` of the "next user record" and copy **all records** in `[0, L_next)` (including auxiliary records such as `attachment`, as measured #7 requires); if there is no next one, copy the whole file.
- **Codex**: shares the same prefix-trim path with Claude (tip forks too), but the cut is computed differently:
  `fork_keep_count_codex` (`crates/thock-fork/src/anchor.rs:293`) computes a **turn boundary** (the line after the anchor turn's `task_complete`),
  not "the line number of the next user record": Codex turns contain `turn_context`/`token_count`,
  and cutting on user records would produce a partial turn without `task_complete` (§2.4).

**Ancestor closure (v8 correction: no longer implemented separately)**: this originally required "after copying, check that every kept record's `parentUuid` is in the kept set, and recursively pull in missing ancestors". **It is not needed**: what is copied is a **contiguous prefix** of the file, and in the transcript a parent record always comes before its children, so as long as the source file is closed, any prefix is **necessarily closed** (§2.1 #7 measured dangling = 0). Adding a defensive step for a path that cannot trigger by construction only adds code that never runs; if a dangling reference ever does show up, **the source file is broken**, and that should be fixed in the source rather than patched while forking.

> Because the cut is bounded by "the next user row", **it never falls in the middle of an unfinished turn**, unless that is the file's last turn, in which case copying the whole file is correct.

---

## 4. Implementation

### 4.1 Backend: `crates/thock-fork/src/` (`lib.rs` / `anchor.rs` / `title.rs` / `landing.rs` / `fork_dsh.rs`)

The Tauri command is a thin wrapper in `apps/desktop/src-tauri/src/engine/fork.rs`; the logic is `fork_session` in `crates/thock-fork/src/lib.rs:379`.

```rust
#[tauri::command]
pub async fn fork_session(
    state: tauri::State<'_, crate::AppState>,
    engine: String,        // "claude" | "codex"
    session_id: String,    // source session id
    at: Option<ForkAnchor>, // fork anchor; None = take the whole file (tip)
) -> Result<ForkPlan, String>
```

> ⚠️ **The lazy-landing design of v4 (described briefly here) was overturned by v7**: `fork_session` now lands on click, and `SendRequest` has no fork field. It is mentioned only to explain "why `fork_from` / `--fork-session` / `thread/fork` cannot be found in the code".

**Lazy-landing design (v4 core, obsolete)**: the command did **not** create the engine-side session immediately; it returned a description of a "pending branch" that the frontend attached to the tab; the branch's **first message**, sent through the existing `send_message`, carried the fork parameters, and the engine adapter performed the landing calls of §2.4. Concretely, `SendRequest` was to get an optional field `fork_from: Option<ForkSpec>`: `{ source_session_id, mode: Tip | Trimmed(u32 /*turns to keep*/) }`.

> ⚠️ **The engine adapters need no changes at all** (since v7): the fork is landed on disk inside `fork_session`, and every message of the branch
> is a **normal resume** (Claude `--resume <id>` / Codex `thread/resume <id>`);
> `SendRequest` has no fork field, and `build_command` and `thread_open_request` have no fork branch.
> The "land at send time" adaptations of the earlier design (`fork_from`, `--fork-session`, `thread/fork`,
> staging in the `prepare_launch` phase) **have all been deleted**; do not look for them based on the old description.

**Registration and notification (shared by both engines)**:

| Step | Action | Basis |
|---|---|---|
| 1 | Locate the source file | Use `session_meta_by_id(engine, session_id)` (`crates/thock-history/src/reader.rs:107`) to get `file_path` (no visibility change needed) (precedent: private `mod codex_titles` + `pub(super) fn sync`, called from `crates/thock-history/src/scanner.rs`) |
| 2 | Reject unsupported cases | Engine ∉ {claude, codex, dsh} → `Err("This engine does not support session forking yet: {engine}")` (engine not found in the capability table, `crates/thock-fork/src/lib.rs:252`). The former "`remote` session → `Err`" check **was removed (v7, measured)**: it is **unreachable by construction**: `session_meta_by_id` hard-codes `remote: None`, the `sessions` table **has no `remote` column**, and remote sessions never produce a `sessions` row. The remote gate is the **frontend's** job, based on catalog meta (greyed out + explanation); the backend keeps no dead branch |
| 3 | Locate + compute the cut | §3.3 / §3.4 |
| 4 | Generate the new id | `Uuid::new_v4()` (workspace `Cargo.toml:13` already has `uuid` + `v4`). **Must be UUIDv4** (measured #8) |
| 5 | Claude mid fork: write the prefix file | `create_new(true)`, **never overwrites an existing file**; on failure, clean up with `remove_file` |
| 6 | Register the `sessions` row | **`upsert_rows` cannot be reused** (private + tied to `PreparedUpsert`/`Tier1` + `advance_markers` writes a global marker). Use `scan_summary_file` (`crates/thock-history/src/extract.rs:55`) + `stat_signature` (`crates/thock-history/src/lib.rs:158`) + an INSERT…ON CONFLICT of the same shape as the one in `upsert_rows` (`crates/thock-history/src/scanner.rs:801`) |
| 7 | Copy `accepted_internal_frames` | **Required** (otherwise the branch shows THOCK internal frames again). ⚠️ **Do not** use `db.record_accepted_internal_frame_hash`: measured in v7, that function (`crates/thock-db/src/lib.rs:298`) **has no cap logic at all**, it only does `INSERT OR IGNORE` + `DELETE FROM fts_state`; the cap lives only in the IPC command `record_accepted_internal_frame` (`crates/thock-history/src/reader.rs:1308`), and its `Ok(false)` means "identity already present" (`changed == 0`), not "over the cap". Correct approach: a single `INSERT OR IGNORE … SELECT … LIMIT`, with the caps from `history::reader::{MAX_RECORDED_FRAMES_PER_SESSION, MAX_RECORDED_FRAMES_TOTAL}` (5 000 per session / 100 000 global), deleting `fts_state` only once. **When over the cap, fail the fork and roll back the file instead of copying a subset**: a subset would silently show again internal frames the source session had hidden, which is a false success |
| 8 | Write `accepted_frames_signature` | That column is `ALTER TABLE … NOT NULL DEFAULT ''` (`crates/thock-db/src/lib.rs`); **writing NULL fails**. Use `db::accepted_internal_frames_from(&tx, engine, target_session_id)` (`crates/thock-db/src/lib.rs:419`) to read the copied set **within the same transaction** and compute the signature from it |
| 9 | Copy session memory | Reuse `db.remember_session_model` (`crates/thock-db/src/lib.rs:228`) / `remember_session_effort` (`:252`) / `remember_session_provider` (`:276`); no hand-written SQL. **`session_providers` only affects plan approval** (sole consumer `session_provider_id` in `crates/thock-engine-codex/src/codex_app.rs:1511` ← `run_plan_decision` `:2160`); ordinary conversation gets providerId from the frontend on each send |
| 10 | Title | `custom_title` gets the branch title (`upsert_rows` **does not touch** `pinned`/`custom_title`); the `title` column gets the **scan-derived** title. **Naming rule (set by the user in v8, overturning v7's "single lineage numbering")**: `<source session's current name> (fork #N)`, where "current name" = the source row's `custom_title` if non-empty, otherwise its derived `title`; `N = 1 + max{ k \| a session named "<parent current name> (fork #k)" exists }` (**max+1, gaps are not reused**). Forking a branch again **stacks**, giving `Math (fork #1) (fork #1)`; this is **intentional**: v7's "repeatedly strip the suffix and share one numbering across the whole lineage" behaved on real hardware as "forked from #2 but named #3", which looks like a sibling rather than a child, and the lineage is lost. **Siblings must be detected by exact full-string match** (prefix matching would count grandchildren as siblings and inflate the number). The old function `fork_base_title` has been deleted. The suffix is language-neutral → built by the backend, no need to go through `packages/i18n/src`. **Length cap (v8)**: the whole title is at most **80 characters** and the suffix chain at most **5 segments** (`MAX_FORK_TITLE_CHARS` / `MAX_FORK_SUFFIX_SEGMENTS` in `crates/thock-fork/src/title.rs`); beyond that the **oldest** segments are dropped and `…` is inserted after the root name; when the root name is cut by the budget, `…` is added too ("every truncation leaves a mark", the same convention as the diff truncation marker in `crates/thock-git/src/git.rs`); the number `N` is still computed from the **full** parent name |
| 11 | Notify the frontend | `emit_sessions_changed()` (`crates/thock-core/src/event_sink.rs:179`). Note it **only re-reads the table, it does not rescan**, so step 6 must succeed first |

Path source: `session_meta_by_id(engine, session_id)?.file_path` (`crates/thock-history/src/reader.rs`). **No** visibility change to `session_file_path` is needed, and `PreparedUpsert`/`Tier1` do **not** need touching (`upsert_rows` is not used).

**Failure semantics**: any failure in steps 1–5 → `Err`; at that point **no file has been written**, so nothing half-made is left; failure in steps 6–8 → **delete the branch file already written and fail the command** (`register_fork_or_rollback`, `crates/thock-fork/src/landing.rs:11`). Not rolling back would be wrong: a branch that "has a file but no row" is invisible to the scanner yet occupies the name, and the user can neither reach nor use it. **Step 9 (session memory) is the only exception**: the branch already exists, so a write failure does not roll back, but it is **logged item by item, never silently** (otherwise the branch would quietly run on the engine's default model).

### 4.2 Command registration (every location is required)

| Location | Action |
|---|---|
| `crates/thock-fork/src/lib.rs` | Engine-agnostic main flow (`fork_session` / `resolve_fork_plan`) + capability table `FORK_SUPPORT` (`:241`) |
| `crates/thock-fork/src/anchor.rs` | Anchor and cut point: `ForkAnchor`, `text_sha256_hex`, `anchor_turn`, the two `fork_keep_count*` |
| `crates/thock-fork/src/title.rs` | Branch title numbering, stacking and length cap |
| `crates/thock-fork/src/landing.rs` | Landing and registration: prefix copy, identity rewrite, `register_fork_landing_with_path`, failure rollback |
| `apps/desktop/src-tauri/src/engine/fork.rs` | Tauri `#[tauri::command]` wrapper around the crate |
| `apps/desktop/src-tauri/src/lib.rs:453` | Registered in `invoke_handler` (`engine::fork::fork_session`) |
| `apps/desktop/src-tauri/src/web/dispatch.rs:790` | `"fork_session"` arm + args struct. **Web mode goes through this channel; if it is missing, only the desktop app can fork** |
| `packages/ipc/src/ipc.ts:1554` | `forkSession` wrapper + types (modelled on `deleteSession`) |

### 4.3 Frontend

**Entry**: `packages/chat/src/features/chat/components/MessageTimeline.tsx`

Verified at the time: per-message actions **were only the Copy button**; no context menu, no generic edit/retry (the only per-message resend is the permission card `GrantCard.tsx` in `packages/chat/src/features/chat/components/`, whose disabled/loading visuals can be borrowed).

- **Signature reality (at the time)**: `MessageActions` took `{ text }: { text: string }` and **had no access to the message**; `UserMessageCopy` likewise (with an empty-text early return). To let the button know "which message was clicked", parameters had to be added. (Today `MessageActions` is at `MessageTimeline.tsx:459`; `UserMessageCopy` has since been folded into `UserMessageRow`, `:557`.)
- Entry: **only on the assistant reply's action row** (`MessageActions`). The user bubble gets **no** fork entry: forks are located by "turn", the user bubble and the reply of the same turn point at the same fork point, and putting it on both sides would double icon density with zero extra information. The icon is `GitFork` (**not** `GitBranch`, reasons in §4.3.1), reusing the `iconBtn` spec (`size-6`).
- ⚠️ **Do not loosen the `turnFinal` guard**: that guard wraps both `MessageActions` **and `MessageMeta`**, and `turnFinal` is false for the whole streaming window (there is also `&& !turnLive`). Loosening it wholesale would show "time/usage/model" on a reply that is **still growing**. → Split it into "always-visible row + hover metadata" as in §4.3.1.
- Building the fork point: as in §3.3, first take **that turn's user message**, and hash the **raw `message.text` from the store** (**not** the `stripped.text` rendered by `UserMessageRow`).
- Interaction: click → call `forkSession` → on success the new session opens in a new tab → the user continues in that tab. On failure → see "Error display" below.
  (v7 correction: the branch has already landed on disk inside `fork_session`, §2.3; the old description "the engine has not landed it yet, it lands with the first message" is obsolete.)

### 4.3.1 Action row visibility (confirmed; replaces the original hover-only approach)

> Note: the current `docs/ui-ux-spec.md` (§3, "assistant reply action row") has since refined this: Copy is always visible, while "Create branch" is rendered only on the **last assistant segment** of a turn and revealed on hover / `focus-visible`, with one fork entry per turn. That document is authoritative for the current UI.

**Goal**: the Copy and Fork buttons are **always visible**; time · duration · tokens · model · reasoning effort **stay hover-revealed**; no thumbs up/down (the repo has none, so nothing to remove).

**Structural change (it must be split this way, otherwise the metadata gets exposed too)**: at the time both components shared one row and the whole row was wrapped by `turnFinal` (`MessageTimeline.tsx`). The correct split:

```tsx
<div className="group flex flex-col text-left">
  <Markdown … />
  {/* always-visible row: Copy + Fork (no longer depends on turnFinal) */}
  <div className="mt-1 flex items-center gap-2">
    <MessageActions … onFork={…} />
    {/* metadata stays in the same flex row, still revealed with opacity→group-hover ⇒ no layout shift
        (MessageMeta uses opacity-0 rather than conditional rendering; keep the existing approach) */}
    <MessageMeta message={message} />
  </div>
</div>
```

**Side benefit**: the row no longer depends on `turnFinal`, so the fork entry can appear on **any** assistant segment, which solves the existing problem "the reply the user wants to fork from is not necessarily the last segment of the turn".

**During streaming (decided: keep the placeholder + disable, do not hide)**

- The row is **always rendered**; during streaming both buttons are shown `disabled` (`opacity-50 cursor-not-allowed`) and become usable once `turnLive` ends.
- Reasons: ① avoids the layout shift of a row appearing when the reply ends; ② **semantically correct**: copying while the reply is still growing would grab half a sentence, and "visible but clearly unavailable" is more honest than "hidden"; ③ reuses the existing disabled visuals of `GrantCard.tsx`.
- Per `docs/ui-ux-spec.md` §3 "disabled because a precondition is not met": **if** the disabled state needs explanatory text, it must use `aria-disabled` + a click guard (native `disabled` receives no hover/focus, so an explanatory tooltip cannot be read). Here the reason is self-evident and **no tooltip is added**, so native `disabled` is compliant; if a hint is ever added, it must switch to `aria-disabled`.

**Icon: fork uses `GitFork` from `lucide-react`, not `GitBranch`**

- The status bar git branch switcher (`useBranchSwitcher` → `packages/chat/src/features/chat/components/ChatConversation.tsx:494` → `ConversationFooter`) already owns the visual meaning of `GitBranch`; if fork reused the same icon, "switch git branch" and "fork session" would look identical.
- Confirmed that `lucide-react@0.562.0` exports both `GitBranch` and `GitFork`, with clearly different outlines (GitFork: two top nodes + merging line + one bottom node; GitBranch: one vertical line + one arc).

**Accessibility (fixes an existing violation along the way)**: at the time `MessageActions` and `UserMessageCopy` were revealed only by `group-hover`, **with no `focus-visible` fallback** → keyboard / screen reader users could not reach "Copy", violating `docs/ui-ux-spec.md` ("interactive elements implement at least: default / hover / `focus-visible` (`ring-border-focus-ring`) / active / disabled"). Making the row always visible removes the visibility problem; the buttons still need a `focus-visible` focus ring.

**The user bubble gets no fork entry, and Copy is not always visible there**: keep the pre-change hover / `focus-visible` reveal (its empty-text guard keeps handling image-only messages). Reason: see the fork rules in §3: fork semantics are located by "turn", the user bubble and the reply of the same turn point at the same fork point, so only the assistant side keeps one entry.

**Copy feedback**: reuse `useCopied` (`packages/ipc/src/hooks/use-copied.ts`; on success shows `Check` and resets after **1500ms**); per `docs/ui-ux-spec.md`, the accessible name also changes to "Copied".

**Passing the callback (optional)**: verified that `MessageTimeline` **already has store context** (it imports and subscribes to the store), and store actions are created only once inside `create<ChatStore>` (`packages/chat/src/features/chat/store.ts:57`) → `useChatStore(s => s.forkSession)` is a **stable reference**; no prop drilling needed.
⚠️ **Split-view trap**: reading "which pane's session this is" must use `useScopedSession()` (`packages/chat/src/features/chat/split/session-scope.tsx:28`), **not** `useChatStore(s => s.active)` (SplitLayout has one `ChatConversation` per pane, each with its own `active`).
If you still choose prop drilling: the chain includes `ConversationBody` (`ChatConversation.tsx`), `SessionTimeline`, and the user bubble's `UserMessageRow` → `UserMessageCopy`; the callback must be pinned with `useCallback`, otherwise every streaming flush re-renders all mounted rows (row stability relies on the WeakMap cache in `timeline-rows.ts`, virtual list `overscan: 8`). Test impact: `apps/desktop/src/features/chat/components/MessageTimeline.test.tsx` renders `MessageRow`/`MessageTimeline` directly in many places, so **new props must be optional**.

**Opening the new tab**: reuse `selectSession(engine, newId, workspacePath)` (`packages/chat/src/features/chat/store/sessions.ts:1092`).
- For native sessions `sessionKey` is `${engine}/${sessionId}` (now `packages/workbench/src/session.ts:17`, re-exported by `packages/chat/src/features/chat/store/persistence.ts`; **does not include workspacePath**), so a new uuid never collides; the new tab only needs `{engine, sessionId, workspacePath}`.
- ⚠️ `selectSession` **does not depend on the frontend catalog** (all catalog reads are optional `?.model` etc.); it really depends on **the backend `sessions` row** (`crates/thock-history/src/reader.rs:341` reports `session not found` when it is missing) → if registering that row fails, the result is "tab activated but blank + error banner".
- ⚠️ **Order**: `upsertSessionMetaInto(set, the real meta returned)` must run **before** `selectSession`, so the branch immediately inherits model/effort/provider. **Do not use `optimisticMeta`** (the command already returns the real meta).

**Error display**: the repo has **no generic toast**. Use `set({ actionError: errorText(error) })`, exactly like `deleteSession`/`renameSession`/`pinSession`/`archiveSession` (`packages/chat/src/features/chat/store/sessions.ts`; the fork case is at `:1351` and wraps it in `chat.forkFailed`) → rendered by `packages/chat/src/features/chat/ChatPage.tsx:289-292`, dismissible, localized.

**i18n**: add `forkConversation` ("Create branch" / "Fork conversation") and `forkFailed` to the chat namespace of the message files (now `packages/i18n/src/messages/en.ts` and `it.ts`; the original `zh.ts` has since been removed). **Locale consistency is enforced by the type system** (`export type Messages = typeof en`, `packages/i18n/src/messages/en.ts:2549`), not by tests; at the time the repo had **no** generic i18n parity test.

**No search index work needed**: `index_pending` in `crates/thock-history/src/search.rs:349` indexes incrementally by stat changes, so the new session is indexed automatically.

### 4.3.2 How a pending branch looks in the tab (gap found in acceptance, since fixed)

> ⚠️ **This section describes the "pending branch" state of v4–v6. Since v7 forks land on click (§2.3),
> and that state no longer exists in the implementation.** The section is kept because it records the gap found in that real-hardware acceptance and
> how it was fixed at the time, and it is the reason "do not bring the not-yet-created hint back to the tab"; but **do not go looking for this code**:
> the `tab.forkFrom` binding, the `forkPendingBadge` badge, the pending empty state and the title fallback have all been deleted
> (the session fork entry in `docs/ui-ux-spec.md` states it explicitly: **there is no "pending branch" state**,
> and the tab title always uses the `customTitle` written by the backend).

Forking **lands on click** (since v7; v4–v6 designed it as lazy): clicking the fork icon makes the backend write the prefix transcript, issue a new id and register the `sessions` row.
In the pending design two things had to be handled explicitly, otherwise what the user saw did not match the real state:

| Gap | Symptom | Fix |
|---|---|---|
| Tab title | `use-chat-tabs.ts` takes `meta?.customTitle \|\| meta?.title`; while pending `meta` is `undefined` → shows **"New conversation"**, and it is not clear where the tab came from | Fall back one more level to `tab.forkFrom.sourceTitle`, composed with the i18n key `chat.forkBranchTitle` (`"{{title}} · Branch"`) |
| State explanation | The user thinks the session already exists | Put a `GitFork` badge on the tab, `role="img"`, accessible name `chat.forkPendingBadge`, `title` from `chat.forkPendingHint` ("after sending the first message in the composer…"). **Use `role="img"` rather than a button**: a tab must not contain a nested focusable control, and this also avoids an extra tab stop |
| Conversation area | **Actual feedback from real-hardware acceptance**: the timeline was empty, and the user read it as "the current window has been cleared" and thought the original session was lost | `ChatConversation` renders an empty state when `active.forkFrom && messageCount === 0` (`chat.forkPendingBadge` + `chat.forkPendingFrom` explaining the source + `chat.forkPendingHint` explaining how it lands). **An empty view must explain itself**; the user must not have to guess whether it is "empty" or "broken" |

`SessionTabItem.pendingFork` was derived by `use-chat-tabs.ts` from `Boolean(tab.forkFrom)`; after landing,
`forkFrom` was removed (§4.4), the badge and title fallback stopped applying, and the tab switched automatically to the backend row's `customTitle`.

**Text ownership (architectural constraint)**: the title suffix **had to** be composed by the frontend in the current language and passed down via `fork_from.title`
(§4.1 step 10). An earlier implementation hard-coded the Chinese " · branch" suffix in Rust, so an English UI showed a Chinese suffix:
user-visible text always goes through `packages/i18n/src`; the native layer does not compose sentences. Regressions: `apps/desktop/src/features/chat/use-chat-tabs.test.tsx` (title fallback),
`apps/desktop/src/features/chat/components/session-tab-strip.test.tsx` (badge accessible name).

### 4.4 Things explicitly not changed

- **No change** to the semantics of `session_providers`, `upsert_rows`, `PreparedUpsert`/`Tier1`.
- **No change** to `selectSession`'s early return (`packages/chat/src/features/chat/store/sessions.ts:1176`): it is a deliberate performance guard.
- **No** Claude pre-registration via `preassigned_session_id` (the v1 (b) optimization): `--session-id` can already set the new id, no need to touch the registration semantics shared by 12 engines.

---

## 5. Edge cases and failure paths

| Scenario | Behavior |
|---|---|
| Half turn (question, no answer) | **Not a fork point** (requirement clarified); fork points always fall on complete-turn boundaries |
| Forking a branch again | Allowed, chained derivation |
| Clicked Fork but sent no message | The branch **is already a real session** (land on click, §2.3): it has a file, a `sessions` row, and the tab shows the inherited history; if unwanted, delete it like any session |
| Source session deleted after the branch landed | The branch is unaffected (independent since landing) |
| Source session keeps growing after the fork point | The branch does not see it (it inherits the prefix as of the fork moment), as expected |
| Row currently streaming | The action row keeps its placeholder, both buttons `disabled` (§4.3.1); usable once streaming ends |
| Session has been compacted | The prefix contains the `compact_boundary` record, so the summary semantics are naturally preserved |
| Image attachments | Records copied as is (Claude data URLs, Codex absolute paths) |
| sidechain / subagent | Claude's are in a sibling directory and `--resume` does not read them → **no need to copy** (measured #11) |
| Message text rewritten / edited externally | Locating fails → **explicit error**, no guessing |
| Same text appears several times | Pick the closest via `seq_hint` |
| Transcript contains bad lines | Tolerated (measured #20); no per-line validation needed when copying |
| WSL / remote sessions | Not supported in v1; **the entry is greyed out with a `title` explanation** (not hidden) |
| Other engines | Backend `Err("This engine does not support session forking yet: {engine}")`; the frontend greys out and explains locally from the same whitelist: erroring only after the click would use a backend error as feedback |
| Disk write failure / insufficient permissions | Explicit error + clean up partial output |
| Transcript over 64 MiB | Explicit error (`MAX_FORK_SOURCE_BYTES`, `crates/thock-fork/src/lib.rs:307`; originally aligned with `load_remote_session_page`, since removed) |
| Codex rollback records not recognized by the app | **No longer applicable**: forking does not use the engine's native rollback (`thread/rollback`); the branch is a prefix transcript we write ourselves, so "the app does not recognize the rollback" cannot happen |
| Copying session memory fails | No rollback; **the degradation is reported honestly**, not silenced |

### 5.1 Cost of inheriting context: comparison of approaches (measured on this machine)

"The branch's first message has to re-read all the inherited context" is handled very differently by each tool. Everything below comes from **verification on this machine**,
not speculation from documentation.

| | Who owns the model loop | How history gets into the request | Cost of a large history |
|---|---|---|---|
| **Claude Code 2.1.252** | The CLI itself | The transcript **inlines** every `tool_result` (measured: 31.5% of transcript bytes); `--resume` reads everything | You pay for as much as you inherit. Only `--autocompact <auto\|100k–1M>` curbs **future** growth |
| **Codex** | The CLI / app-server itself | Rollout inlined; `model_auto_compact_token_limit` triggers compaction; with `wire_api="responses"` server-side conversation state can be used (that switch is set by user config) | Same as above |
| **This design (Thock fork)** | Borrows the two CLIs above | Copies the prefix, **inlines everything** | **Same cost as the original session at the same point** |

**Core conclusion: whether history can be "kept out of the request" depends on who owns the model loop.** An agent that builds its own prompt can freely decide
how much to send; Claude Code / Codex are **self-contained CLIs**, and we can only influence them through "what we put in the transcript".
And `tool_result` blocks must be paired with `tool_use` (an API constraint), so **"moving tool output out of the transcript" is not an option for these two
engines**: that is an optimization only a home-grown agent can make.

**The only thing we can do is "put in a bit less", and the measured gain is small** (byte breakdown in §5.2: machine payload is only 35%):

| Option | Measured gain | Cost | Verdict |
|---|---|---|---|
| Drop complete tool call pairs + thinking blocks | ≈35% smaller | The model no longer knows which files it changed | **Not done**: lossy for 35% is not worth it |
| Truncate very large `tool_result` content (keep the block, replace the content with a marker) | ≈31% smaller (upper bound) | Tool output details lost | Not done, same reason; in the measured sample tool output was not the bulk |
| **Inherit fewer turns** (e.g. "only the last N turns") | **No measured gain**: 4.6× size difference → 0.35× time (inverse), see §5.1.1 | Breaks the agreed semantics "include all conversation before the fork point" | **Not done**: not worth sacrificing context completeness for a gain that does not exist |

**So: forking introduces no new category of cost.** The tokens sent by the branch's first message are the **same** as the original session at the same point
(measured: Codex fork resume `inputTokens 84994`). The only way to be faster is "inherit less", and that would first require changing the semantics.

#### 5.1.1 Why the branch's first turn is slow: three measurements, two hypotheses refuted

This subsection records **the measurement process and conclusions**, because two successive intuitions were overturned by the data. The method each time was "copy a real transcript into a copy with a new
`sessionId` → time `claude --resume <copy> -p ok`", touching only copies, never the user's sessions.

**First: warm/cold cache** (the same 252 KiB transcript, 3 copies back to back, the third after 6 minutes idle)

```
A first (cache unknown) 345.0s      B right after (identical prefix) 271.1s      C after 6 min idle 410.4s
```

The warm/cold difference is **real but not dominant** (C is 51% slower than B, B only 21% faster than A); and 252 KiB takes 271–410 s, while an earlier run
**on 1.84 MB took only 22 s** → **size and time are not proportional**. **That 22 s figure is therefore void; do not cite it again.**

**Second: tiny-context control** (brand-new sessions, near-zero history)

```
T1 new session 16.9s    T2 new session 8.9s    T3 resume the just-created session 5.5s
```

"Zero context ≈ 6 s" vs "real session ≈ 150–440 s". This looked like "size dominates".

**Third: same source, different trim ratios** (the same transcript, first 25% / 50% / 100%)

```
 25%   55 KiB : 443.7s
 50%  133 KiB : 233.1s
100%  252 KiB : 154.5s        ← size ratio 4.6x, time ratio 0.35x
```

**Size went up 4.6×, time went down to 0.35×.** So **size is not the dominant factor**; the "size dominates" impression from the second test came from the jump
"real content vs almost no content", not from a linear relationship.

**Conclusions (three, all citable)**

1. **The branch's first turn takes about 150–440 s, with huge run-to-run variance**, and is **uncorrelated** with inherited size. The previously cited 22 s is void.
2. **"Inherit fewer turns" should not be done**: a 4.6× size difference brought no stable gain, and sacrificing context completeness
   for a non-existent gain is not worth it. The corresponding row of the §5.1 table was changed accordingly from "pending product decision" to **not done**.
3. The cost lies in the **model/proxy stack**, not in our copy logic nor in the fork mechanism: on this machine `claude` goes through a local proxy
   (`ANTHROPIC_BASE_URL` pointing to a **local proxy**) running **a 1M-context model** with
   thinking enabled. **The only thing we should do is make the wait visible** (a clear in-progress state for the branch's first turn), not try to optimize a latency we do
   not control.

> Methodology lesson (worth remembering): in this subsection I first guessed "cache dominates", then "size dominates", and **both were refuted by my own measurements**.
> A single measurement on this stack is not representative at all (both 154 s and 443 s have been seen for the same operation); a conclusion needs a control point first.

> Note: our copy re-serializes every line with `serde_json::Value`, so **key order may differ from the source file** (different file bytes),
> but **the parsed message semantics are identical**, so the model-side cache key is unaffected. This is deliberate "bytes change, semantics do not" behavior.

### 5.2 Scale of creating the branch itself (measured; answers "will many turns freeze it?")

Synthesized a **100-turn** transcript in the proportions of a real session (4 turns / 29 records / 49 KiB) and measured:

```
100 turns → 800 records / 1.38 MiB
  trim to  25% (200 records) → line-by-line rewrite 1.9 ms (median)
  trim to  50% (400 records) → line-by-line rewrite 3.9 ms
  trim to 100% (800 records) → line-by-line rewrite 7.2 ms (max 7.9 ms)
  parse all 800 JSON records: 7.3 ms
```

**Conclusion: creating the branch itself does not freeze the app.** The file work is about 15 ms and scales linearly; the table measures Node's JSON round trip
(slower than Rust serde, so a **conservative upper bound**); the earlier Rust measurement on a real 1.8 MiB / 953-line file was also about **10 ms**.

The two things that really need attention:

1. **Sending the first message in a branch is slow**: the engine has to process all the inherited context for that turn. Measured **150–440 s** (huge variance,
   see §5.1.1). This is an **inherent cost of fork semantics** (a branch necessarily carries all prior conversation), and **the original session pays the same cost on every
   turn at the same point**: forking only carries an existing cost over to the branch; it is **not the app freezing**, and not a cost added by forking.
   **And it cannot be mitigated by limiting inherited turns**: §5.1.1 measured a 4.6× size difference → 0.35× time (inverse), no gain.
2. **A size cap must exist**: the table above estimates **plain text**. Images in transcripts are base64 and huge tool outputs also bloat,
   so in extreme cases a transcript can reach hundreds of MB, and a synchronous copy would take seconds and lots of disk. The "over 64 MiB → error" row in §5
   is the hard guard for this (`MAX_FORK_SOURCE_BYTES` in `crates/thock-fork/src/lib.rs:307`; originally aligned with `MAX_REMOTE_SESSION_BYTES` in `reader.rs`, since removed).

---

### 5.3 Feasibility of a hand-written Codex rollout (measured; closes the biggest unknown)

Codex branch landing was once the **only step not verified on real hardware**: we hand-write the rollout and replace the first line's
`session_meta.payload.id` with the new id, but nobody had confirmed that Codex accepts such a file. Now confirmed by measurement:

| Experiment | Result |
|---|---|
| Copy a real rollout, only replace the old id with the new id in the content, keep the name `rollout-<timestamp>-<id>.jsonl` | `codex exec resume <new id>` **succeeds**, replies `ok`, `tokens used 16,841` → it really loaded the inherited context |
| Same copy but **deliberately** named `<new id>.jsonl` (no `rollout-` prefix) | Also **succeeds** |

**Two conclusions**:
1. Codex discovers sessions by **`session_meta.payload.id` in the content**, and a hand-written rollout can be resumed.
2. **The file name convention does not matter** (with or without the `rollout-` prefix), so our copy name `<new id>.jsonl` is fine
   and we do not need to follow Codex's naming style. (The later 0.164 addendum below nevertheless writes `rollout-<local time>-<new id>.jsonl` to match Codex.)

**Incidental fix**: the copy **no longer rewrites `cwd`**. A branch is always in the same workspace as its source session, so the path recorded in the rollout is correct;
rewriting it would introduce a second source of "workspace" (the DB's `workspace_path` vs the rollout's `cwd`), and if the two were spelled differently
the branch would silently run somewhere else. **Change only the identity, touch as few fields as possible.**

**Codex 0.164 addendum (measured before merge, `codex exec` + a local mock Responses API)**:

| Experiment | Result |
|---|---|
| Three-turn session forked at turn 2, then resumed | The context the model gets is exactly the first two turns + the new question; the new turn is written to the branch file, the source file is unchanged |
| First line of a native fork via `codex exec fork` | Both `id` and `session_id` are the new id, plus `forked_from_id` (the source) and `history_base` (history is not copied but inherited by reference) |
| Branch changes only `id`, leaving `session_id` as the source id | Resumes, but Codex shows the source id as the session number and uses it as the prompt cache key; there is also no `forked_from_id`, so usage accounting counts the copied old usage (the `token_count` records before 0.151) again |
| `id` / `session_id` replaced and `forked_from_id` added | Resumes normally, no duplicated context; when the source session is itself a native fork, its existing `forked_from_id` / `history_base` are kept and the ancestors' history is inherited as usual |
| Branch file placed in `archived_sessions/` | Resume refused: `session … is archived` |

So Codex branches are written in the identity shape of a native fork, and always land in the same Codex home under `sessions/<local date>/`
(the time in the file name is also local time, consistent with Codex's own naming).

> Also: `thread/fork` (Codex's native tip fork) was deleted together with the whole "land at send time" chain (§2.3, v7).
> Both engines now **share the same prefix-copy path**, and that path has now been measured on both sides.

## 6. Verification plan

### 6.1 Done during design (§2.1, 20 items, all passed)

The biggest risks have all been resolved: whether forking is possible, **whether a send is required to land**, whether mid-conversation forks work, whether the two native facilities work, whether rollback really affects the model-visible history, the authoritative identity source, the stem format constraint, engine-side db/index, workspace registration, sidechains, performance, bad-line tolerance.

### 6.2 Must be verified during implementation

1. **End to end (land on click)**: click Fork → **without sending a message**, confirm the branch tab already shows the inherited history, an independent session file exists, and the source file is unchanged → then send a message in the branch and confirm the answer reflects the inherited context (once each for Claude / Codex / dsh).
2. **One mid-conversation fork each for Codex and Claude**: confirm the branch history contains only the kept turns and
   nothing after the fork point. Prefix trimming cuts cleanly at the file level, so the timeline and the model context
   should agree; this must be confirmed by hand (the earlier worry about the `thread_rolled_back` display gap no longer applies since we
   switched to prefix trimming, see §2.4).
3. **`session_file_path` visibility**: if changed to `pub(super)`, confirm no regression.
4. **Zero frontend regressions**: `pnpm build` + `pnpm exec vitest run`; confirm that any new function prop (if prop drilling is used) does not break `MessageRow`'s `memo`.

### 6.3 Unit / integration tests (`crates/thock-fork/src/tests.rs`)

- `cargo test fork`: anchor location (single hit / multiple + `seq_hint` / zero hits → error), record-level cut point, Claude "rewrite `sessionId` only where present" keeping `uuid`, Codex turn count derivation (`task_complete` count), `create_new` overwrite protection and failure cleanup.
- Build test transcripts in the style of the existing `extract.rs` fixtures.

### 6.4 Web mode

With `fork_session` registered in `apps/desktop/src-tauri/src/web/dispatch.rs`, exercise the same entry once from the browser through the web channel.

### 6.5 End to end (real app, must be checked by a human)

Claude / Codex / dsh **once each**: long session → mid-conversation fork → in the branch ask "what approach did we just settle on" → confirm the answer reflects the inherited context and **contains none of the trimmed turns** → go back to the original session and continue → the two sides do not affect each other, and the sidebar shows two independent sessions.

**What to watch for each**:
- Claude: if the branch tab opens with **empty** history, landing registration did not take effect (when registration succeeds the history should be **visible immediately**: land on click).
- Codex: the branch title is `<source title> (fork #N)`, and the first message in the branch resumes normally (a hand-written rollout is confirmed resumable by §5.3;
  if it reports `session not found`, `session_meta.payload.id` was not rewritten).
- dsh: the branch directory must be a **sibling** of the source session directory (not nested inside it), the directory name must be **character-for-character equal** to the header's `id`, and the transcript's **first frame must contain exactly one line, the header** (the host validates this; otherwise `session/create` rejects it with `corrupt Zstandard session log`). Sending a message in the branch resumes and the answer reflects the inherited context.
- None of the three engines may produce the half-made state "file present, `sessions` row missing": that is exactly what the §4.1 failure semantics guard against.

---

## 7. Explicitly out of scope for v1

- Visualizing fork points as a "branch tree" / lineage graph (Codex has `forkedFromId` ready, Claude has no equivalent; left for later).
- Cross-workspace forks (same workspace by default).
- Forking WSL / remote sessions.
- Automatically creating a git branch/worktree when forking (orthogonal to this feature).
- Merging a branch back into the main session.
- Engines other than Claude / Codex. **(Since v8 dsh is done; this item now reads "engines outside the capability table".)**
- Migrating sidechain / subagent records.
- Undoing / reclaiming a fork (use the existing session deletion).

### 7.1 Follow-up: use a **semantic summary** as the title (researched, approach undecided)

Product intent: instead of the behavioral `<parent name> (fork #N)`, the branch title could be **a semantic summary of the first message**. The research results are recorded here so the discussion does not start from scratch next time.

**Key fact: the engines usually already generate titles, we do not need to make our own.**
- In `crates/thock-history/src/extract.rs` the derivation order is **first the engine-provided title record** (`self.title = truncate_chars(&body, 80)`), and only if there is none fall back to the first user message (also cut at 80).
- Codex has a dedicated `crates/thock-history/src/codex_titles.rs`: it syncs the app task name from an **append-only index** (when the same id has several names, the later one wins), and **runs even if the rollout's stat has not changed**.
- The dsh transcript has a `session/title` record type: **the host generates titles itself**.

So this item should read "**prefer the title provided by the engine/host; consider synthesizing one only when the engine does not provide it**", not "we build a summarization service".

**Hard constraint: the summary request must not appear in the conversation.**
- Where the engine supports title records (dsh `session/title`, Codex's task name index), **write it there**: by nature it is not a visible message.
- If we must issue it ourselves, **only an out-of-band one-off session / non-conversation call** is allowed (the "copy a transcript and run it" pattern used for this project's stress tests is that shape); it must **never enter the user's session, nor be written to disk as a visible record**.

**Conflict with fork naming (must be resolved first)**: when forking we **intentionally** overwrite the engine title with `<parent name> (fork #N)` so the lineage is visible. A reasonable way for both to coexist is **summary as the "root", lineage suffix as before**: `<summary> (fork #1)`.

**Undecided**: who issues it, when (at fork time? at the end of the first turn?), and whether to fall back to "first message cut at 80" on failure.

---

## Appendix A: Claude Code record shapes (measured on a real 953-line transcript)

| Record type | Count | Part of the conversation chain |
|---|---|---|
| `assistant` | 523 | yes |
| `user` | 242 | yes |
| `last-prompt` | 48 | no (contains `leafUuid`, marks the chain tail) |
| `queue-operation` | 46 | no |
| `mode` | 35 | no |
| `attachment` | 29 | no (but **referenced as parentUuid by conversation records**) |
| `file-history-snapshot` | 23 | no |
| `file-history-delta` | 4 | no |
| `system` | 3 | no |

→ The **full record prefix** must be copied (measured #7). Chain structure: 1 root, 764 child records, each parent has exactly 1 child.

## Appendix B: Codex rollout record shapes (measured on a real 516-line rollout)

- Line 1 `session_meta` (`payload.id` / `cwd` / `base_instructions`).
- `turn_context`: the turn's `cwd` / `approval_policy` / `sandbox_policy` / `model` / `effort`.
- `event_msg`: `task_started` / `user_message` / `agent_message` / `agent_reasoning` / `token_count` / `task_complete` / **`thread_rolled_back`**.
- `response_item`: `message` / `reasoning` / `function_call` / `function_call_output`.
- Turn boundary = `task_started` … `task_complete`; **number of complete turns = number of `task_complete` records**.
