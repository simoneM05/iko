//! (Crate thock-fork, livello 4: usa solo thock-history e i crate sotto di lui.
//! Il comando Tauri `fork_session` è un involucro in engine/fork.rs dell'app.)
//!
//! Session forking (Fork Conversation).
//!
//! Design doc: `docs/design/session-fork-conversation.zh-CN.md`.
//!
//! Two landing paths:
//!
//! - **Tip fork** (the fork point is the end of the source session) — copies the whole source
//!   transcript (`keep_records` is `usize::MAX`), sharing the same "write prefix + register"
//!   mechanism as mid-conversation forks.
//! - **Mid-conversation fork** (the fork point is earlier) — copies a record prefix of the
//!   source transcript into the target session file, which is then continued with a plain
//!   `--resume <new id>`.
//!
//! **Lands on disk on click**: the `fork_session` command resolves the cut, writes the prefix
//! file and registers the `sessions` row; when it returns the forked session already exists,
//! without going through the send path.
//!
//! **Engine differences live in one place only**: all funneled into the `ForkSupport`
//! capability table. The main flow (resolve cut → write prefix → register → roll back) has no
//! engine special cases; adding a new engine only takes one more row in the table.
//!
//! Fork points always land on a **complete turn** (question + answer) boundary: a half turn
//! with a question but no answer is not worth keeping, and dropping it on fork is the correct
//! behavior.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

// The frame identity caps share one set of constants with the IPC path
// (`reader::record_accepted_internal_frame`): forking copies the same batch of identities from
// the same table, and two separately written numbers would inevitably drift.
use crate::history::reader::{MAX_RECORDED_FRAMES_PER_SESSION, MAX_RECORDED_FRAMES_TOTAL};

mod anchor;
mod landing;
mod title;
pub mod fork_dsh;

// Alias nascosti: i file vengono da engine/fork/ e engine/fork_dsh.rs dell'app
// e usano `crate::history::…`, `crate::db::…` e `super::fork::…` come prima.
#[doc(hidden)]
pub(crate) use crate as fork;
#[doc(hidden)]
pub(crate) use thock_db as db;
#[doc(hidden)]
pub(crate) use thock_history as history;
#[doc(hidden)]
pub(crate) use thock_history::HistoryState;

use anchor::*;
use landing::*;
use title::*;

// anchor_turn is used by the sibling fork_dsh, so it is re-exported separately with crate
// visibility.
pub(crate) use anchor::anchor_turn;

// These two names are pub externally (both web::dispatch and fork_dsh use them).
pub use anchor::{text_sha256_hex, ForkAnchor};

/// Return value of `fork_session`: a branch that **has already landed** (the command has
/// written the prefix file and registered the `sessions` row; the frontend can build a tab
/// from `target_session_id` and read the history right away).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ForkPlan {
    /// Id of the session forked from.
    pub source_session_id: String,
    /// Engine of the source session.
    pub source_engine: String,
    /// Workspace of the source session (`sessions.workspace_path`) — **not** the caller's
    /// current workspace. The branch row is registered under it, and Claude's
    /// `--resume <new id>` only looks for transcripts in the project directory of the cwd: the
    /// frontend must build the tab with it, otherwise the branch's first message would be
    /// spawned in another cwd and the transcript might not be found.
    pub workspace_path: String,
    /// New session id assigned to the branch (UUIDv4). On the Claude side it must be both the
    /// file name stem and every line's `sessionId` (`--resume` locates by stem and validates it
    /// as a UUID).
    pub target_session_id: String,
    /// Whether the fork point is the end of the source: equivalent to **the whole transcript
    /// being carried over** (`keep_records == usize::MAX`) — also true when the anchor happens
    /// to be the last turn.
    pub at_tip: bool,
    /// Number of source records kept in the branch (`usize::MAX` = keep the whole file).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub keep_records: Option<usize>,
    /// The source session's **current name** (`custom_title` if non-empty, otherwise the
    /// `title` derived from the transcript), so the frontend can show the branch title right
    /// away. The naming rule `<source session's current name> (fork #N)` builds on it: the
    /// branch title **appends** to it and never strips anything (see `next_fork_title`).
    pub source_title: String,
    /// Items that were degraded but still count as success (currently the last step of the
    /// chain, session memory: `model` / `effort` / `provider`). The branch **is already
    /// established**, these items just were not inherited — the first turn will use the
    /// engine defaults, and the frontend must tell the user so, instead of letting them think
    /// "it's the same as the original session".
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub degraded: Vec<String>,
}

/// Shape check for forked session ids: must be a valid UUID.
///
/// Claude's `--resume` rejects values that are neither a UUID nor a title
/// (`is not a UUID and does not match any session title`), so the new id can only be a
/// UUIDv4. The source id must also be a UUID, to avoid splicing free text such as a title into
/// argv.
///
/// It is just the `source_id_ok` of two rows in the capability table (both engines' source ids
/// are UUIDs), **not** a universal criterion for every engine: an engine with a different id
/// shape just swaps this entry in its row.
pub fn is_uuid(value: &str) -> bool {
    uuid::Uuid::parse_str(value).is_ok()
}

/// Single-line parsing, same as parse_session_file: bad lines are skipped instead of failing
/// the whole file.
pub(crate) fn parse_json_line(line: &str) -> Option<serde_json::Value> {
    let trimmed = line.trim();
    if trimmed.is_empty() || !trimmed.contains('"') {
        return None;
    }
    serde_json::from_str::<serde_json::Value>(trimmed).ok()
}

/// One engine's fork capabilities: **every** engine difference in the whole `fork_session`
/// flow is funneled here.
///
/// Why a table rather than methods on the `Engine` trait: `Engine`'s methods are all queried
/// on the **send/start** path (`drives_own_transport` is asked on every `send_reserved`),
/// whereas fork capabilities are queried once, only in the `fork_session` command. Putting it
/// on the trait would force the ten other engines that can never fork to implement it too or
/// take an empty default — AGENTS.md explicitly says not to introduce abstractions for
/// speculative future needs.
///
/// **How to add the next engine**:
/// - Both the cut rule and the on-disk shape can reuse existing ones (yet another plain-text
///   JSONL) → add a row to the table, pointing the capabilities at existing functions;
/// - It needs new cut semantics or a new on-disk shape (the immediate example is dsh: the
///   transcript is **multi-frame zstd**, and the cut has to go through its own extractor) →
///   put the implementation in a **new file** and add a row pointing at it;
/// - These don't need touching: the orchestration in `fork_session` (size guard → resolve →
///   title → write → register → roll back), command registration, title numbering, and the
///   transaction that copies internal frames.
///
/// Conversely, the following are **deliberately not** unified; do not "conveniently" merge
/// them in a later refactor (AGENTS.md: implementations with clear semantic differences are
/// not forcibly unified):
/// - `keep_count`: Claude cuts at the next visible user record (its record chain is linear,
///   with no turn markers); Codex must cut after the anchor turn's end marker (`task_complete`
///   or `turn_aborted`). The asymmetry when the anchor misses is also deliberate: Claude's
///   last turn returns the whole file, Codex's unfinished turn returns `None` (an explicit
///   error), not "take the tail on failure".
/// - Identity rewriting: Claude rewrites `sessionId` on every line, Codex only rewrites the
///   first `session_meta` (new `id` / `session_id`, adds `forked_from_id`, same shape as
///   Codex's native fork) and deliberately leaves `cwd` alone. Turning this into a
///   "configurable field list" would replace the conclusion "one less field rewritten is one
///   less failure surface" with guesswork.
/// - Landing location and naming: Claude writes `<new id>.jsonl` next to the source file;
///   Codex lands in the same Codex home at
///   `sessions/<local date>/rollout-<local time>-<new id>.jsonl` (`codex_candidates()` in
///   `discovery.rs` only picks up the `rollout-` prefix; Codex refuses to resume sessions in
///   the archive directory). Not a path template.
pub(crate) struct ForkSupport {
    /// Engine id: same value as `sessions.engine` and `Engine::id()`; the table is looked up by
    /// it.
    pub engine: &'static str,
    /// Shape of session ids this engine accepts as a **fork source**.
    ///
    /// Cannot be unified into a UUID check: `--resume` only accepts UUIDs and also keeps free
    /// text such as titles out of argv — that is Claude's own file name constraint; dsh's real
    /// ids are `session-<uuid>`, and a UUID check would shut them all out. The shape of the
    /// branch's new id is `target_id`, unrelated to this entry.
    pub source_id_ok: fn(&str) -> bool,
    /// Shape of the branch's new id.
    ///
    /// Claude / Codex use a **bare UUIDv4** (Claude's `--resume` locates by file name stem and
    /// validates it as a UUID; an extra prefix is rejected); dsh's canonical id **carries the
    /// `session-` prefix** — the directory name, the header's `id` and the host's own
    /// projection cache key all use that shape.
    ///
    /// This shape must be **consistent everywhere**. The host builds its projection cache from
    /// the **id passed in**: if the disk uses `session-<uuid>` while IPC passes a bare UUID,
    /// the projection drifts apart from the transcript and the model cannot read the inherited
    /// conversation (the UI shows history, yet the agent says it has no context).
    pub target_id: fn() -> String,
    /// Record-level cut: the branch keeps the first few records of the source transcript.
    ///
    /// What is wanted here is "how this engine **locates** the cut", not a second criterion
    /// for "which raw record counts as a user message" — which turn the anchor is, is decided
    /// solely by `anchor_turn` (reasoning in the comment there). The last parameter is the set
    /// of accepted internal frame identities, which `user_row_lines` needs to stay in sync with
    /// the extractor.
    pub keep_count: fn(
        &Path,
        &ForkAnchor,
        &[crate::history::Message],
        &std::collections::HashSet<String>,
    ) -> Option<usize>,
    /// Writes out the branch transcript (naming + encoding + identity rewrite + cleanup on
    /// failure), returning the path actually written.
    ///
    /// Parameters are `(source transcript path, branch new id, records to keep)`. Naming and
    /// encoding stay inside because "copy the prefix" itself depends on them: plain-text JSONL
    /// can be moved line by line, dsh's multi-frame zstd cannot. Do not split it into
    /// "naming" + "generic copy" halves.
    pub copy_prefix: fn(&Path, &str, usize) -> Result<PathBuf, String>,
    /// Derivation of the landing path when none is given (used by
    /// `register_fork_landing_with_path`).
    ///
    /// `None` = this engine cannot derive it: better to leave `file_path` empty for the
    /// scanner to fill in than to guess a possibly wrong path — Codex's rollout names carry the
    /// timestamp of when they were written, so a file with the same name cannot be produced
    /// after the fact.
    pub derive_landing: Option<fn(&Path, &str) -> Result<PathBuf, String>>,
    /// On rollback, removes the branch artifacts just written (the parameter is the landing
    /// path returned by `copy_prefix`).
    ///
    /// Why it differs per engine: a dsh branch is **a directory + the transcript inside it**
    /// (`session-<uuid>/session.v<N>.jsonl.zstd`). Deleting only the file would leave an empty
    /// directory, keeping that id occupied, and reusing the id would hit `copy_prefix`'s
    /// "directory already taken" check. The other two engines' branches are a single file.
    pub cleanup: fn(&Path),
}

/// Rollback: deletes the written branch file. For Claude / Codex this one file is the whole
/// branch artifact.
fn remove_written_file(written: &Path) {
    let _ = std::fs::remove_file(written);
}

/// Capability table: the **only** fork whitelist (not found = this engine does not support
/// session forking yet).
///
/// `FORK_ENGINES` in the frontend's `src/features/chat/fork.ts` mirrors this table; change
/// both together when adding an engine (the frontend has no other way of knowing which
/// engines the backend accepts).
const FORK_SUPPORT: &[ForkSupport] = &[CLAUDE_FORK, CODEX_FORK, fork_dsh::DSH_FORK];

/// Looks up the capability table by engine id. A linear scan over a couple of rows; no map
/// needed for that.
pub(crate) fn fork_support(engine: &str) -> Option<&'static ForkSupport> {
    FORK_SUPPORT.iter().find(|support| support.engine == engine)
}

/// Engines without registered capabilities are always rejected; the resolve and landing entry
/// points share the same message, so the same rejection is never worded two ways.
fn ensure_fork_supported(engine: &str) -> Result<&'static ForkSupport, String> {
    fork_support(engine).ok_or_else(|| format!("This engine does not support session forking yet: {engine}"))
}

/// Claude: plain-text JSONL transcript; `--resume <new id>` locates the transcript by file name
/// stem.
const CLAUDE_FORK: ForkSupport = ForkSupport {
    engine: "claude",
    source_id_ok: is_uuid,
    target_id: new_bare_uuid,
    keep_count: fork_keep_count,
    copy_prefix: claude_copy_prefix,
    derive_landing: Some(claude_derive_landing),
    cleanup: remove_written_file,
};

/// Branch new id (Claude / Codex): a **bare UUIDv4**.
///
/// Claude's `--resume` validates the file name stem as the id and rejects an extra prefix
/// outright; Codex's file name plays no part in locating, so a bare UUID works there too.
fn new_bare_uuid() -> String {
    uuid::Uuid::new_v4().to_string()
}

/// Codex: plain-text JSONL rollout; `thread/resume <new id>` locates by the thread id in the
/// content (the file name plays no part, see `codex_rewrite_identity`).
const CODEX_FORK: ForkSupport = ForkSupport {
    engine: "codex",
    source_id_ok: is_uuid,
    target_id: new_bare_uuid,
    keep_count: fork_keep_count_codex,
    copy_prefix: codex_copy_prefix,
    derive_landing: None,
    cleanup: remove_written_file,
};

/// dsh: multi-frame zstd transcript, landing at
/// `<source dir>/session-<new id>/session.v<N>.jsonl.zstd` (the directory name and the header's
/// `id` must match character for character). Cut, encoding and identity rewrite all live in
/// `fork_dsh.rs` — dsh's difference is not "how the path is built" but the whole on-disk shape,
/// so per the capability table's rules it gets its own file. Source ids are `session-<uuid>`
/// (bare uuids also accepted), and **the branch's new id also carries the `session-` prefix**
/// (same shape as its directory name / header / host projection cache key, see `target_id`).
///
/// No separate `const DSH_FORK` alias here: the table refers to `super::fork_dsh::DSH_FORK`
/// directly; an alias would just be one more constant nobody reads (and trigger a `dead_code`
/// warning).

/// Resolves a fork request: locate the source session, check shapes, compute the record-level
/// cut, allocate a new id.
///
/// Only resolves and allocates; writing the prefix file and registering the `sessions` row are
/// done afterwards by `fork_session`.
///
/// Size cap for source transcripts a fork may move (same yardstick as
/// `MAX_REMOTE_SESSION_BYTES` in `reader.rs`, design doc §5). Exceeding it is an explicit
/// error; no large synchronous copy.
const MAX_FORK_SOURCE_BYTES: u64 = 64 * 1024 * 1024;

/// Rejects over-limit sources, and runs **before reading any content** (see where
/// `fork_session` calls it).
///
/// Plain-text transcripts (Claude / Codex) just look at `metadata().len()` — barely touching
/// the file content, the cheapest entry check; when the metadata cannot be read it neither
/// lets it through nor wrongly rejects it, it reports an error so the problem is visible.
///
/// **Compressed transcripts (dsh's zstd) must use the decoded byte count**: `metadata()` gives
/// the compressed size (measured compression ratio about 2.7×), and comparing that to 64 MiB
/// would effectively loosen the real cap to ~170 MiB, while this path decodes the source file
/// several times (parse, count anchors, find `turn/end`, copy prefix). Here decoding streams
/// and stops at the cap, costing one **bounded** read rather than a full decode.
fn ensure_fork_source_within_limit(
    db: &crate::db::Db,
    engine: &str,
    session_id: &str,
) -> Result<(), String> {
    let source = crate::history::reader::session_meta_by_id(db, engine, session_id)?
        .ok_or_else(|| format!("session not found: {engine}/{session_id}"))?;
    let path = std::path::Path::new(&source.file_path);
    let compressed_bytes = std::fs::metadata(path)
        .map_err(|e| format!("Could not read the source session size ({}): {e}", source.file_path))?
        .len();
    let bytes = if source.file_path.ends_with(".zstd") {
        decompressed_len_bounded(path).unwrap_or(compressed_bytes)
    } else {
        compressed_bytes
    };
    if bytes > MAX_FORK_SOURCE_BYTES {
        return Err(format!(
            "Source session transcript is {} MiB, over the {} MiB limit; fork refused",
            bytes / (1024 * 1024),
            MAX_FORK_SOURCE_BYTES / (1024 * 1024),
        ));
    }
    Ok(())
}

/// Byte count from streaming decode that stops at the cap (only for compressed transcripts,
/// see the call site).
///
/// Returning `None` means it could not be decoded (corrupt file / unknown encoding) — the
/// caller falls back to the compressed size and lets the real parse report the specific
/// error, rather than rejecting arbitrarily here.
fn decompressed_len_bounded(path: &std::path::Path) -> Option<u64> {
    let mut reader = crate::history::open_line_reader("dsh", path).ok()?;
    let mut buf = vec![0u8; 64 * 1024];
    let mut total: u64 = 0;
    loop {
        match std::io::Read::read(&mut reader, &mut buf) {
            Ok(0) => return Some(total),
            Ok(n) => {
                total += n as u64;
                if total > MAX_FORK_SOURCE_BYTES {
                    return Some(total);
                }
            }
            Err(_) => return None,
        }
    }
}

/// `at` being `None` means a tip fork (the fork point is the complete turn boundary at the end
/// of the source session).
///
/// **Lands on disk on click**: when the command returns the forked session already exists
/// (file written + registered), and the branch tab can read the inherited context
/// immediately. No message needs to be sent first — we write the prefix file ourselves, so it
/// costs no tokens and adds no turns. It must not become lazy (created only on the first
/// message): the branch window would be empty after the user clicks.
pub async fn fork_session(
    state: &crate::HistoryState,
    engine: String,
    session_id: String,
    at: Option<ForkAnchor>,
) -> Result<ForkPlan, String> {
    // The whole chain is **blocking IO**: reading a transcript of up to 64 MiB, a full parse,
    // writing the branch file, an SQLite transaction. Running it directly in the async command
    // would hog a runtime worker thread (the same reason `load_session_page` in the same crate
    // is wrapped in `spawn_blocking`). A fork happens once, but that once can take from a few
    // hundred milliseconds to several seconds.
    let db = std::sync::Arc::clone(&state.db);
    let plan = tauri::async_runtime::spawn_blocking(move || {
        fork_session_blocking(&db, &engine, &session_id, at.as_ref())
    })
    .await
    .map_err(|e| format!("Session fork task ended abnormally: {e}"))??;
    // The broadcast stays on the async side: it is just an event notification and does not need
    // to occupy the blocking thread pool.
    state.sink.emit_sessions_changed();
    Ok(plan)
}

/// Forks within one process run **one at a time**.
///
/// Branch numbering is three steps, "read existing titles → write file → register", with no
/// atomicity in between: two concurrent forks would read the same title snapshot and get the
/// same `#N`. The desktop window and the LAN web client drive **the same process**; the
/// frontend's `forkingByKey` only blocks repeated clicks in the same window, not this kind of
/// concurrency. Forks are rare and each is bounded (64 MiB size guard), so serializing costs
/// next to nothing. Two app processes sharing one data directory can still collide on a
/// number; that would need a cross-process lock and is not handled here.
static FORK_SERIAL: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// Blocking body of `fork_session` (takes the db rather than Tauri state, so tests can drive it
/// directly).
pub(crate) fn fork_session_blocking(
    db: &crate::db::Db,
    engine: &str,
    session_id: &str,
    at: Option<&ForkAnchor>,
) -> Result<ForkPlan, String> {
    // A panic in some fork only "poisons" the lock; the lock guards an empty tuple with no
    // state to corrupt, so keep using it.
    let _serial = FORK_SERIAL
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    // The whitelist is checked **first**: for an engine the capability table does not know, we
    // should not even answer "does the session exist" (otherwise the user gets
    // `session not found` while the session is right there in the sidebar), let alone run the
    // size check first.
    ensure_fork_supported(engine)?;
    // The size guard must come **before any parsing**: `resolve_fork_plan` parses the whole
    // source transcript to locate the fork point, so checking in `materialize_trimmed_fork`
    // would be too late — a file of hundreds of MB would already have been read and parsed.
    // Putting it first rejects over-limit sources outright without reading a single byte.
    ensure_fork_source_within_limit(db, engine, session_id)?;
    let mut plan = resolve_fork_plan(db, engine, session_id, at)?;
    // Compute the title first (it does not need the branch file): if it cannot be computed,
    // don't write the file, to avoid leaving an orphan file behind.
    // The backend generates the title as `<source session's current name> (fork #N)`: the
    // number requires looking up existing sibling branch names, which only the backend knows;
    // and the suffix is language-neutral, so it needs no translation.
    let branch_title = next_fork_title(db, engine, &plan.source_title)?;
    let keep = plan.keep_records.unwrap_or(usize::MAX);
    let written = materialize_trimmed_fork(
        db,
        engine,
        &plan.source_session_id,
        &plan.target_session_id,
        keep,
    )?;
    // Panic guard: the file has been written; if anything after that (parsing the freshly
    // written branch file, stat, surprises in the transaction) **panics**, the rollback branch
    // of `register_fork_or_rollback` is never reached — leaving a "file but no row" orphan: a
    // retry generates a new uuid, and a later scan backfills a row for it with no branch
    // title. Normal returns and `Err` are still rolled back by the register function itself;
    // this guard only kicks in **while unwinding**, so it never deletes twice.
    let _written_guard = WrittenGuard::new(engine, &written);
    // Register in the app's own table: the sidebar must be able to see this branch, and
    // `load_session_page` also requires a `sessions` row first, otherwise opening the branch
    // tab reports "session not found".
    //
    // ⚠️ If registration fails **the file just written must be deleted** (failure semantics of
    // design doc §4.1: no half-finished artifacts). Otherwise we are left in the worst
    // intermediate state: a usable branch file on disk with no matching row in the table — a
    // later scan **backfills a row without a title**, so the branch looks "usable" but has no
    // branch title, and neither users nor developers can tell anything ever failed here.
    //
    // Name the real path: `written` is right at hand, there is no reason to make registration
    // "guess" it. Passing `None`, engines that cannot derive the landing path
    // (`ForkSupport::derive_landing` is `None`, e.g. Codex) would leave an empty `file_path` in
    // the row — the branch tab's subsequent `open("")` fails, and under a custom `codex_home`
    // the scan would even judge it "outside the home directory" and **delete the whole row**.
    register_fork_or_rollback(
        db,
        engine,
        &plan.source_session_id,
        &plan.target_session_id,
        &written,
        &branch_title,
        &mut plan.degraded,
    )?;
    Ok(plan)
}

/// Body of `fork_session`, taking the db rather than Tauri state: same reason as
/// `send_message_inner`, so integration tests can drive it directly.
pub(crate) fn resolve_fork_plan(
    db: &crate::db::Db,
    engine: &str,
    session_id: &str,
    at: Option<&ForkAnchor>,
) -> Result<ForkPlan, String> {
    // The whitelist is the capability table: the "prefix transcript + plain resume" mechanism
    // only holds for the engines in the table (Claude `--resume <new id>`, Codex
    // `thread/resume <new id>`, design doc §5.3). Native fork facilities (`--fork-session` /
    // `thread/fork`) play **no part** in landing.
    let support = ensure_fork_supported(engine)?;
    // The source id shape is up to the engine (`ForkSupport::source_id_ok`): Claude's
    // `--resume` only accepts UUIDs, dsh's canonical id is `session-<uuid>`; sharing one
    // criterion would shut out half of them.
    if !(support.source_id_ok)(session_id) {
        return Err(format!("Session id is not a valid UUID: {session_id}"));
    }
    if let Some(anchor) = at {
        // The anchor must be a 64-digit hex SHA-256; a wrong shape means the caller built it
        // incorrectly, so reject it right away instead of finding out at landing time. This is
        // **case-insensitive** (both hex spellings are valid); the actual comparison folds to
        // lowercase — `text_sha256_hex` only produces lowercase, and without folding all you
        // would get is a misleading "could not locate the turn" error.
        if anchor.user_text_sha256.len() != 64
            || !anchor
                .user_text_sha256
                .bytes()
                .all(|b| b.is_ascii_hexdigit())
        {
            return Err("Fork point anchor is not a valid SHA-256".into());
        }
    }
    // The source session must really be registered: its file_path determines where the fork
    // lands (Claude writes in the source file's directory, dsh in a sibling directory, Codex
    // back into the same Codex home's `sessions/`, all derived from the source file, which
    // sidesteps path-encoding assumptions at the root).
    let source = crate::history::reader::session_meta_by_id(db, engine, session_id)?
        .ok_or_else(|| format!("session not found: {engine}/{session_id}"))?;
    // There is **no** remote guard here, on purpose: `session_meta_by_id` always fills
    // `remote` with `None` (the `sessions` table has no such column), and remote sessions
    // never get a `sessions` row — they are already "session not found" at the previous query,
    // so another guard would never fire. The frontend greys out and explains the entry point
    // for remote sessions on its own (design doc §5); the backend does not rely on this field.
    // The cut is computed right here (re-parse from the file on disk + locate that turn's user
    // record). A location failure must be an explicit error — never degrade to "fork from the
    // end", which would derive a branch whose content is not what the user clicked, worse than
    // an error.
    //
    // Semantics: the branch must **include** the fork point's turn (the user clicks the "Ask a
    // math question" turn, so the branch should have this turn + everything before it). So the
    // cut is where "this turn ends and the next begins".
    let keep_records = match at {
        // No anchor = fork from the end: the whole transcript is carried over.
        None => usize::MAX,
        Some(anchor) => {
            let path = std::path::Path::new(&source.file_path);
            let (accepted, _) = db.accepted_internal_frames(engine, session_id)?;
            let parsed = crate::history::parse_session_file(engine, path, &accepted)?;
            // **How** the cut is computed is an engine difference, implemented per row of the
            // capability table (Claude cuts by the session chain's user records, Codex after
            // the end-of-turn marker; see each function's comment).
            // The accepted internal frames are the same set as in the parse above
            // (`accepted`), so the Claude-side cut line numbers line up one-to-one with
            // `parsed`.
            match (support.keep_count)(path, anchor, &parsed.messages, &accepted) {
                Some(count) => count,
                // Either of two causes: the anchor turn's text cannot be found in the
                // transcript, or the turn **never got an end marker** (Codex/dsh cuts require a
                // complete turn). The latter is more common and usually means the process was
                // killed mid-turn (window closed / crash / kill) rather than the file being
                // modified — tell the two apart, otherwise users get steered toward the wrong
                // conclusion of "data corruption".
                None => {
                    return Err(
                        "Could not locate the fork point for this turn in the transcript: the turn may not have finished (an interrupted process leaves no end marker), or the source file was modified externally"
                            .into(),
                    );
                }
            }
        }
    };
    Ok(ForkPlan {
        source_session_id: session_id.to_string(),
        source_engine: engine.to_string(),
        // The branch necessarily lands in the source session's own workspace: Claude finds
        // transcripts by "the directory of the source file", and the frontend must build the
        // tab with the same workspace, otherwise the two facts would diverge.
        workspace_path: source.workspace_path.clone(),
        // The **shape** of the branch id is an engine difference (Claude/Codex bare UUIDv4;
        // dsh with the `session-` prefix, matching its directory name / header / host cache
        // key). A mismatched shape makes the host build a separate projection under the other
        // spelling, and the model cannot read the inherited conversation.
        target_session_id: (support.target_id)(),
        // Whether it lands at the end depends on the **actual cut**: `at` being `None` and
        // "the anchor is exactly the last turn" both yield `usize::MAX` (the whole file was
        // carried over), with the same meaning — the branch kept everything.
        at_tip: keep_records == usize::MAX,
        // When keeping everything, **don't send the number**: `usize::MAX` through JSON is
        // read by JS as 18446744073709552000 (precision already lost), which neither equals
        // `Number.MAX_SAFE_INTEGER` nor can be used in arithmetic — one field meaning both
        // "how many" and "all" is a trap. `at_tip` already expresses this state, so the
        // sentinel never goes over the wire.
        keep_records: (keep_records != usize::MAX).then_some(keep_records),
        source_title: source
            .custom_title
            .filter(|t| !t.trim().is_empty())
            .unwrap_or(source.title),
        // Filled in by `fork_session` during registration (degradation only happens at the
        // last step of the chain).
        degraded: Vec::new(),
    })
}

/// Panic fallback for "the branch file has already been written" (see the explanation in
/// `fork_session`).
///
/// Cleans up only while **unwinding**: normal returns and `Err` are rolled back by
/// `register_fork_or_rollback` itself; deleting again here would make two rollback paths fight
/// over the same file.
struct WrittenGuard<'a> {
    engine: &'a str,
    written: &'a std::path::Path,
}

impl<'a> WrittenGuard<'a> {
    fn new(engine: &'a str, written: &'a std::path::Path) -> Self {
        Self { engine, written }
    }
}

impl Drop for WrittenGuard<'_> {
    fn drop(&mut self) {
        if std::thread::panicking() {
            eprintln!(
                "[fork] panic after the branch was written to disk; rolling back written artifacts: {}",
                self.written.display()
            );
            cleanup_fork_artifact(self.engine, self.written);
        }
    }
}

#[cfg(test)]
mod tests;
