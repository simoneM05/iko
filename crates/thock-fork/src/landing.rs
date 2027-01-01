//! Landing and registration: write the branch transcript, register the `sessions` row, roll back on failure.

use super::*;
/// Register the branch, funnelling both failure paths into an `Err` that "rolls back together with the file".
///
/// `register_fork_landing_with_path`'s `Ok(false)` (file missing, registration refused) **is not success**:
/// the command would return a `ForkPlan` that looks "already landed" while the `sessions` row doesn't
/// exist, so opening the branch tab gives `session not found`, exactly the half state design doc §4.1
/// forbids. So `false` is treated the same as `Err`: both delete the just-written file here and report an
/// error.
pub(super) fn register_fork_or_rollback(
    db: &crate::db::Db,
    engine: &str,
    source_session_id: &str,
    target_session_id: &str,
    written: &Path,
    title: &str,
    degraded: &mut Vec<String>,
) -> Result<(), String> {
    let registered = register_fork_landing_with_path(
        db,
        engine,
        source_session_id,
        target_session_id,
        Some(&written.to_string_lossy()),
        Some(title),
        degraded,
    );
    match registered {
        Ok(true) => Ok(()),
        Ok(false) => {
            // The file vanished between writing and registering (external deletion, antivirus quarantine):
            // registration refuses to write a row pointing to a missing file, and there's nothing to roll back
            // here either, but it must never be reported as success.
            cleanup_fork_artifact(engine, written);
            Err(format!(
                "Branch transcript was not registered (file does not exist): {}",
                written.display()
            ))
        }
        Err(error) => {
            cleanup_fork_artifact(engine, written);
            Err(error)
        }
    }
}


/// Roll back the branch artifact via the capability table; if no capability entry is found, degrade to
/// "delete only the file" (an unknown engine should never get here, but the rollback path must not panic or
/// delete nothing because of it).
pub(super) fn cleanup_fork_artifact(engine: &str, written: &Path) {
    let cleanup = fork_support(engine)
        .map(|support| support.cleanup)
        .unwrap_or(remove_written_file);
    cleanup(written);
}


/// Regression cases for rollback and "bad line" semantics.
#[cfg(test)]
mod artifact_tests {
    use super::*;

    fn temp_dir(tag: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("thock-{tag}-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// dsh's branch artifact is a directory + the transcript inside it: rollback must delete the directory
    /// too, otherwise that `session-<uuid>` stays occupied (reusing the same id later would hit "directory
    /// already in use").
    #[test]
    fn dsh_rollback_removes_the_branch_directory_too() {
        let dir = temp_dir("dsh-rollback");
        let branch = dir.join("session-3f7a1c2e-9b44-4d18-8a55-6c0d2e7b91af");
        std::fs::create_dir_all(&branch).unwrap();
        let written = branch.join("session.v4.jsonl.zstd");
        std::fs::write(&written, b"x").unwrap();

        cleanup_fork_artifact("dsh", &written);

        assert!(!written.exists(), "the transcript should be deleted");
        assert!(!branch.exists(), "the branch directory should be deleted");
        assert!(dir.exists(), "the parent directory isn't ours and must not be touched");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Single-file engines (Claude / Codex) delete only the file and don't touch the parent directory: that's
    /// the engine's session directory, which holds other sessions too.
    #[test]
    fn rollback_for_file_only_engines_keeps_the_engine_directory() {
        let dir = temp_dir("claude-rollback");
        let written = dir.join("8a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d.jsonl");
        std::fs::write(&written, b"x").unwrap();

        cleanup_fork_artifact("claude", &written);

        assert!(!written.exists());
        assert!(dir.exists(), "the engine session directory doesn't belong to this fork and must not be deleted");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A non-UTF-8 line must be **copied verbatim**: `BufRead::lines()` errors out on it outright, which
    /// contradicts the "a bad line doesn't fail the whole fork" contract.
    #[test]
    fn a_non_utf8_line_is_copied_verbatim_instead_of_failing_the_fork() {
        let dir = temp_dir("bad-utf8");
        let source = dir.join("source.jsonl");
        let mut bytes = Vec::new();
        bytes.extend_from_slice(b"{\"type\":\"x\"}\n");
        bytes.extend_from_slice(&[0xFF, 0xFE, b'\n']); // a line of invalid UTF-8
        bytes.extend_from_slice(b"\n"); // blank line: not written out
        bytes.extend_from_slice(b"{\"type\":\"y\"}\n");
        std::fs::write(&source, &bytes).unwrap();

        let dest = dir.join("branch.jsonl");
        copy_plain_jsonl_prefix(&source, &dest, usize::MAX, |_| false).unwrap();

        let mut expected = Vec::new();
        expected.extend_from_slice(b"{\"type\":\"x\"}\n");
        expected.extend_from_slice(&[0xFF, 0xFE, b'\n']);
        expected.extend_from_slice(b"{\"type\":\"y\"}\n");
        assert_eq!(std::fs::read(&dest).unwrap(), expected);
        let _ = std::fs::remove_dir_all(&dir);
    }
}


/// Landing path of a Codex branch: `<codex home>/sessions/YYYY/MM/DD/rollout-YYYY-MM-DDTHH-MM-SS-<id>.jsonl`,
/// with both date and time in **local time**, matching Codex's own rule for writing rollouts (its file names
/// and date directories are both in local time), so branches mixed in with Codex's own files don't sort out
/// of place.
///
/// The codex home is found by walking up from the source file: the parent of the nearest `sessions` /
/// `archived_sessions` directory. It must land back in `sessions/`: if the source session is archived
/// (`archived_sessions/rollout-*.jsonl`), a branch that followed it into the archive directory would be
/// refused outright by Codex on resume ("session … is archived", measured on 0.164).
/// When no such ancestor exists (non-standard layout, test temp directory) it falls back to the source
/// file's directory.
///
/// The instant is given by the caller (production passes `chrono::Local::now()`): it's formatted in `now`'s
/// own time zone, never converted to UTC first.
pub(super) fn codex_branch_path<Tz: chrono::TimeZone>(
    source_path: &Path,
    target_session_id: &str,
    now: chrono::DateTime<Tz>,
) -> Result<PathBuf, String>
where
    Tz::Offset: std::fmt::Display,
{
    let name = format!(
        "rollout-{}-{target_session_id}.jsonl",
        now.format("%Y-%m-%dT%H-%M-%S")
    );
    let home = source_path.ancestors().skip(1).find_map(|dir| {
        match dir.file_name().and_then(|n| n.to_str()) {
            Some("sessions" | "archived_sessions") => dir.parent(),
            _ => None,
        }
    });
    let dir = match home {
        Some(home) => home
            .join("sessions")
            .join(now.format("%Y").to_string())
            .join(now.format("%m").to_string())
            .join(now.format("%d").to_string()),
        None => source_dir(source_path)?.to_path_buf(),
    };
    Ok(dir.join(name))
}


/// Landing for a mid-conversation fork: copy the first `keep_records` records of the source transcript into
/// the target session file.
///
/// **Must complete before the engine is spawned**: both engines then read this file through a normal resume
/// (Claude `--resume <new id>`, Codex `thread/resume <new id>`), and fail if it's missing.
///
/// Why both engines copy it themselves instead of using an engine-side "in-place trim" facility (design doc
/// §2.4):
/// - Claude has **no** history-trimming facility (`--fork-session` can only fork from the end).
/// - Codex's `thread/rollback` is an **append-only** record (`event_msg/thread_rolled_back`
///   + `num_turns`), and the rolled-back turns stay in the transcript. The app timeline would then show
///   content the model **can no longer see**: UI and model context disagree. Trimming the prefix ourselves
///   keeps the two consistent by construction, and both engines share one mechanism.
///
/// Naming, encoding and identity rewriting all live in the capability table (`ForkSupport::copy_prefix`);
/// this only fetches the source session and calls it. The copy can't be inlined as a "copy line by line"
/// loop: such a loop assumes the source transcript is **plain-text JSONL**, while dsh's transcript is
/// multi-frame zstd (`history::extract::open_line_reader` wraps `zstd::stream::read::Decoder` precisely for
/// it), and reading it line by line just yields binary garbage. That's an **unstated assumption**, more
/// dangerous than an explicit branch: it doesn't fail to compile, it just quietly writes a broken file for a
/// new engine.
pub(crate) fn materialize_trimmed_fork(
    db: &crate::db::Db,
    engine: &str,
    source_session_id: &str,
    target_session_id: &str,
    keep_records: usize,
) -> Result<PathBuf, String> {
    let support = ensure_fork_supported(engine)?;
    let source = crate::history::reader::session_meta_by_id(db, engine, source_session_id)?
        .ok_or_else(|| format!("fork source vanished: {source_session_id}"))?;
    // The size guard is enforced uniformly by `fork_session` **before parsing**
    // (`ensure_fork_source_within_limit`), so it isn't checked again here: this function is its only caller,
    // and two checks would become two sources of truth.
    (support.copy_prefix)(
        Path::new(&source.file_path),
        target_session_id,
        keep_records,
    )
}


/// Directory containing the source transcript: the landing directory for Claude branches (the same directory
/// reuses the engine's own discovery rules and sidesteps every spelling assumption about how the workspace
/// path is encoded), and also Codex's fallback when no `sessions` ancestor is found.
pub(super) fn source_dir(source_path: &Path) -> Result<&Path, String> {
    source_path
        .parent()
        .ok_or_else(|| format!("Source transcript has no parent directory: {}", source_path.display()))
}


/// Skeleton of the plain-text JSONL prefix copy, shared by Claude and Codex (dsh is multi-frame zstd and is
/// written by its own `copy_prefix`, not through this layer).
///
/// Copy rules (design doc §2.3/§2.5):
/// - No filtering: auxiliary records (`attachment` / `mode` / `system` / `turn_context` …) are copied too,
///   because session records' `parentUuid` points to them; copying only user/assistant would break the chain.
/// - Bad lines are copied verbatim (the CLI tolerates bad lines; one line of bad data must not fail the whole
///   fork).
/// - The target uses `create_new`: it's a new uuid file, so it can't overwrite an existing file; clean up on
///   failure.
///
/// Identity rewriting is injected by the caller as `rewrite_identity` (returning "whether this line was
/// changed"): **the rewrite rules differ per engine, deliberately not unified**: Claude rewrites `sessionId`
/// on every line, Codex only the first `session_meta` (see the comments on the two `*_rewrite_identity`).
pub(super) fn copy_plain_jsonl_prefix(
    source_path: &Path,
    dest: &Path,
    keep_records: usize,
    rewrite_identity: impl Fn(&mut serde_json::Value) -> bool,
) -> Result<PathBuf, String> {
    if dest.exists() {
        // Never "reuse" a file with the same name: the name carries a UUIDv4 **just generated by this call**,
        // and a retry would only get a new id, so hitting a same-named file here means it's someone else's
        // stuff (left over from a previous failed attempt, put there by the user, written by another program).
        // Carrying on would register an unrelated transcript as the branch, far worse than an error.
        // `create_new` already refuses to overwrite; this just spells out the conflict one step earlier.
        return Err(format!("Branch transcript path is already in use: {}", dest.display()));
    }

    let file = std::fs::File::open(source_path).map_err(|e| format!("Could not open the source transcript: {e}"))?;
    let mut reader = std::io::BufReader::new(file);
    use std::io::{BufRead, Write};
    let mut out = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(dest)
        .map_err(|e| format!("Could not create the branch transcript: {e}"))?;

    let write_result = (|| -> Result<(), String> {
        // Read by **bytes**, not as `String` lines: `BufRead::lines()` returns `InvalidData` outright on
        // non-UTF-8 bytes, failing the whole fork, while the contract here is "copy bad lines verbatim".
        // Transcripts are UTF-8 in principle, but if even one line isn't, the user can't fork and the error
        // message doesn't match the real cause ("this line isn't UTF-8"). Reading by bytes, whatever parses as
        // JSON gets its identity rewritten and whatever doesn't (including non-UTF-8) is written verbatim,
        // consistent with the comment.
        let mut buffer: Vec<u8> = Vec::new();
        let mut index = 0usize;
        loop {
            if index >= keep_records {
                break;
            }
            buffer.clear();
            let read = reader
                .read_until(b'\n', &mut buffer)
                .map_err(|e| format!("Could not read the source transcript: {e}"))?;
            if read == 0 {
                break;
            }
            // Strip the trailing newline (`lines()` likewise strips `\n` and a `\r` right before it).
            if buffer.last() == Some(&b'\n') {
                buffer.pop();
                if buffer.last() == Some(&b'\r') {
                    buffer.pop();
                }
            }
            index += 1;
            // Blank lines aren't written out (consistent with the old behavior); the line still counts toward
            // `keep_records`, because the cut point is given as a **source line number**.
            if buffer.iter().all(|byte| byte.is_ascii_whitespace()) {
                continue;
            }
            let rewritten: Vec<u8> = match std::str::from_utf8(&buffer) {
                // Non-UTF-8: copy verbatim (it can't be parsed as JSON, so there's no identity to rewrite).
                Err(_) => buffer.clone(),
                Ok(text) => match serde_json::from_str::<serde_json::Value>(text) {
                    Ok(mut value) => {
                        if rewrite_identity(&mut value) {
                            serde_json::to_string(&value)
                                .map_err(|e| format!("Could not serialize the record: {e}"))?
                                .into_bytes()
                        } else {
                            buffer.clone()
                        }
                    }
                    // Bad line (tolerated by the CLI): copy verbatim, don't fail the whole fork over one line of bad data.
                    Err(_) => buffer.clone(),
                },
            };
            out.write_all(&rewritten)
                .map_err(|e| format!("Could not write the branch transcript: {e}"))?;
            out.write_all(b"\n")
                .map_err(|e| format!("Could not write the branch transcript: {e}"))?;
        }
        out.flush().map_err(|e| format!("Could not flush the branch transcript: {e}"))
    })();

    if let Err(error) = write_result {
        // A half-written file must never stay in the engine's session directory to be taken as a real session: delete it, then report the error.
        drop(out);
        let _ = std::fs::remove_file(dest);
        return Err(error);
    }
    Ok(dest.to_path_buf())
}


/// Derivation for Claude when no landing path was named (`ForkSupport::derive_landing`).
///
/// Landing location and name: **same directory as the source file** + `<new id>.jsonl`. `--resume` locates
/// the transcript by file name stem, so the name can only be determined by the new id and carry nothing
/// else; the in-line `sessionId` must match it (see `claude_rewrite_identity`).
pub(super) fn claude_derive_landing(source_path: &Path, target_session_id: &str) -> Result<PathBuf, String> {
    Ok(source_dir(source_path)?.join(format!("{target_session_id}.jsonl")))
}


/// Claude identity rewrite: change the top-level `sessionId` **on every line** (the file name stem and the
/// in-line id must match, the CLI locates by stem). Records without that key (auxiliary records, bad lines)
/// are copied verbatim.
pub(super) fn claude_rewrite_identity(value: &mut serde_json::Value, target_session_id: &str) -> bool {
    let Some(object) = value.as_object_mut() else {
        return false;
    };
    if !object.contains_key("sessionId") {
        return false;
    }
    object.insert(
        "sessionId".to_string(),
        serde_json::Value::String(target_session_id.to_string()),
    );
    true
}


/// Claude prefix copy: plain-text JSONL copied line by line, identity rewritten on every line (see `claude_rewrite_identity`).
pub(super) fn claude_copy_prefix(
    source_path: &Path,
    target_session_id: &str,
    keep_records: usize,
) -> Result<PathBuf, String> {
    let dest = claude_derive_landing(source_path, target_session_id)?;
    copy_plain_jsonl_prefix(source_path, &dest, keep_records, |value| {
        claude_rewrite_identity(value, target_session_id)
    })
}


/// Codex prefix copy: plain-text JSONL copied line by line, identity changed only in the **first**
/// `session_meta` (see `codex_rewrite_identity`). For landing location and naming see `codex_branch_path`.
///
/// `discovery.rs`'s `codex_candidates()` only picks up `rollout-*.jsonl` (checked with
/// `starts_with("rollout-")`); writing `<new id>.jsonl` would be permanently ignored by our own scanner, so
/// registration couldn't get the path and the branch tab couldn't read the history.
///
/// This is also why Codex's `derive_landing` is `None`: the timestamp in the name is taken **at the moment
/// of writing**, so the same name can't be derived afterwards.
///
/// Only the first one is changed: older Codex versions' native fork replays the parent session's
/// `session_meta` into the child file too; that line describes the parent session and is kept as-is
/// (readers such as usage stats only look at the first one anyway).
pub(super) fn codex_copy_prefix(
    source_path: &Path,
    target_session_id: &str,
    keep_records: usize,
) -> Result<PathBuf, String> {
    let dest = codex_branch_path(source_path, target_session_id, chrono::Local::now())?;
    // Date directories are created on demand; rollback deletes only the file and **deliberately** leaves the
    // possibly empty date directory behind: Codex creates the same directories itself, and deleting one here
    // could collide with the moment Codex is about to write a new rollout into it.
    if let Some(dir) = dest.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("Could not create the branch session directory: {e}"))?;
    }
    let rewritten = std::cell::Cell::new(false);
    copy_plain_jsonl_prefix(source_path, &dest, keep_records, |value| {
        if rewritten.get() || !codex_rewrite_identity(value, target_session_id) {
            return false;
        }
        rewritten.set(true);
        true
    })
}


/// Codex identity rewrite: the thread identity lives in `session_meta.payload` and is changed following the
/// shape of Codex's native fork (what `codex exec fork` writes, measured on 0.164):
/// - `id` → new id: Codex finds this thread by it (and by the id in the file name);
/// - `session_id` (only present from 0.16x) → new id: Codex shows it as the session number and uses it as
///   the prompt cache key; keeping the source session's value would make the branch "the same household" as
///   the source session in Codex's eyes;
/// - `forked_from_id` → source id, **kept if already present**: it's the lineage marker, and tools reading
///   Codex logs use it to attribute the old records copied into the branch to the same lineage without
///   double counting.
///   When the source session is itself a native fork, its `forked_from_id` points to the ancestor together
///   with `history_base`, and overwriting it would make the two contradict each other.
///
/// The other fields of this line (including `history_base`) are kept as-is. Measured on 0.164, resuming a
/// branch of the shape above: the context the model gets is exactly the source session's up to that turn,
/// with no duplicates.
///
/// **`cwd` is left alone**: the branch is necessarily in the same workspace as the source session, so the
/// rollout already records the correct path; rewriting it would introduce a possibly inconsistent source
/// (the DB's workspace_path vs the rollout's cwd), which would only quietly send the branch elsewhere when
/// the two are spelled differently. One less field changed means one less way to fail.
pub(super) fn codex_rewrite_identity(value: &mut serde_json::Value, target_session_id: &str) -> bool {
    let Some(object) = value.as_object_mut() else {
        return false;
    };
    if object.get("type").and_then(serde_json::Value::as_str) != Some("session_meta") {
        return false;
    }
    let Some(payload) = object
        .get_mut("payload")
        .and_then(serde_json::Value::as_object_mut)
    else {
        return false;
    };
    let target = serde_json::Value::String(target_session_id.to_string());
    let source_id = payload
        .insert("id".to_string(), target.clone())
        .and_then(|old| old.as_str().map(str::to_string))
        .filter(|old| !old.trim().is_empty() && old != target_session_id);
    if payload.contains_key("session_id") {
        payload.insert("session_id".to_string(), target);
    }
    // Existing non-empty lineage is kept as-is; the source id is filled in only when missing, `null` or an empty string.
    let has_lineage = payload
        .get("forked_from_id")
        .and_then(serde_json::Value::as_str)
        .is_some_and(|parent| !parent.trim().is_empty());
    if let (false, Some(source_id)) = (has_lineage, source_id) {
        payload.insert(
            "forked_from_id".to_string(),
            serde_json::Value::String(source_id),
        );
    }
    true
}


/// Copy the source session's internal frame identities to the branch in full (design doc §4.1 step 7), in
/// **a single statement**.
///
/// Why not `db.record_accepted_internal_frame_hash` as named in the design doc: that's a one-at-a-time helper
/// with **no limit at all** (the limit only exists in the IPC command `reader::record_accepted_internal_frame`);
/// calling it per item would make one fork issue 2N statements (each also deleting `fts_state` once), and its
/// `Ok(false)` means "this identity is already there", which has nothing to do with "over the limit". The copy
/// here is an `INSERT ... SELECT`: one read/write, one-to-one with the source set, checked against **the same
/// constants** as that IPC path.
///
/// If it doesn't fit it errors out rather than copying fewer: copying fewer means the branch would show
/// internal frames that should be hidden while the command still reports success, with nothing in the UI to
/// tell the branch apart from the source session. Same reason `record_accepted_internal_frame` errors at the
/// limit.
pub(super) fn copy_accepted_frames(
    conn: &rusqlite::Connection,
    engine: &str,
    source_session_id: &str,
    target_session_id: &str,
    workspace_path: &str,
    source_count: usize,
) -> Result<(), String> {
    if source_count == 0 {
        return Ok(());
    }
    // Same yardstick as the IPC path: first see how much room this branch row has left, then the whole table.
    let (target_count, total): (i64, i64) = conn
        .query_row(
            "SELECT
                (SELECT COUNT(*) FROM accepted_internal_frames
                  WHERE engine=?1 AND session_id=?2),
                (SELECT COUNT(*) FROM accepted_internal_frames)",
            rusqlite::params![engine, target_session_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .map_err(|e| format!("Could not count the recorded internal frame identities: {e}"))?;
    let headroom = (MAX_RECORDED_FRAMES_PER_SESSION - target_count)
        .min(MAX_RECORDED_FRAMES_TOTAL - total)
        .max(0);
    if source_count as i64 > headroom {
        return Err(format!(
            "Recorded internal frame identities have reached the limit ({MAX_RECORDED_FRAMES_PER_SESSION} per session / {MAX_RECORDED_FRAMES_TOTAL} total); cannot copy the source session's {source_count} identities to the branch, fork cancelled"
        ));
    }
    conn.execute(
        "INSERT OR IGNORE INTO accepted_internal_frames(engine, session_id, frame_hash, workspace_path)
         SELECT ?1, ?2, frame_hash, ?3 FROM accepted_internal_frames
          WHERE engine=?1 AND session_id=?4
          ORDER BY rowid
          LIMIT ?5",
        rusqlite::params![
            engine,
            target_session_id,
            workspace_path,
            source_session_id,
            source_count as i64
        ],
    )
    .map_err(|e| format!("Could not copy the recorded internal frame identities: {e}"))?;
    // Same reason as the IPC path: the FTS marker only looks at the file stat + INDEX_VERSION, and internal
    // frames copied into the branch transcript may already have been indexed; without deleting the marker
    // they'd stay searchable forever. Deleting once for the whole batch is enough, no need to delete per insert.
    conn.execute(
        "DELETE FROM fts_state WHERE engine=?1 AND session_id=?2",
        rusqlite::params![engine, target_session_id],
    )
    .map_err(|e| format!("Could not reset the branch session index marker: {e}"))?;
    Ok(())
}


/// After a fork lands, register the new session in the app's own table.
///
/// The prefix file is written first by `materialize_trimmed_fork`, and this row must follow, otherwise:
///   - the branch doesn't appear in the sidebar (`emit_sessions_changed` only re-reads the table, no rescan);
///   - opening the fork tab makes `load_session_page` report `session not found`.
///
/// Session memory (model / effort / provider) is copied from the **source session**; the title is given by
/// the **caller** (`fork_session` has already built `<source session current name> (fork #N)` with
/// `next_fork_title`), falling back to the source's current name itself only if the caller gave none.
/// `explicit_path` can name the transcript's actual landing path (when omitted it's derived via the
/// capability table: `ForkSupport::derive_landing`; for engines where it can't be derived `file_path` is left
/// empty for the scanner to fill in).
/// If the file doesn't exist yet it returns `Ok(false)`, never registering a row that points to a missing
/// file; **the caller must treat `false` as failure** (`register_fork_or_rollback` rolls back together with
/// the file).
pub(crate) fn register_fork_landing_with_path(
    db: &crate::db::Db,
    engine: &str,
    source_session_id: &str,
    target_session_id: &str,
    explicit_path: Option<&str>,
    title: Option<&str>,
    degraded: &mut Vec<String>,
) -> Result<bool, String> {
    let source = crate::history::reader::session_meta_by_id(db, engine, source_session_id)?
        .ok_or_else(|| format!("fork source vanished: {source_session_id}"))?;
    let target = landing_target(engine, &source, target_session_id, explicit_path)?;
    if target.as_ref().is_some_and(|target| !target.is_file()) {
        // Refuse to register if the file is missing (`Ok(false)`); never write a row pointing to a missing
        // file. The caller **must** treat it as failure (see `register_fork_or_rollback`): there's no
        // "retry on the next send" path, and a command reporting success with no row in the table is a half
        // state.
        return Ok(false);
    }
    // Frame identities: copy the source session's record set (design doc §4.1 step 7). Without the copy, THOCK
    // internal frames hidden in the branch would show up again, since the new id's record set is empty, as if
    // "no frame was ever accepted". The branch summary must also be computed with these identities (they
    // decide which frames get hidden), so fetch them first.
    let (frames, _) = db.accepted_internal_frames(engine, source_session_id)?;
    if engine == "claude" {
        if let Some(path) = target.as_deref() {
            crate::history::claude_sessions::append_title(path, &branch_custom_title(title, &source))?;
        }
    }
    let row = branch_row(engine, target.as_deref(), &frames, &source, title)?;
    insert_branch_rows(
        db,
        engine,
        source_session_id,
        target_session_id,
        &source.workspace_path,
        frames.len(),
        &row,
    )?;
    inherit_session_memory(db, engine, target_session_id, &source, degraded);
    Ok(true)
}


/// Landing path of the branch transcript; `None` = this engine can't derive it and the caller didn't name it.
///
/// Consistent with the §2.5 identity rules: engines that can derive the landing path (Claude locates by
/// **file name stem**, and the location is the source file's directory, reused directly to sidestep every
/// spelling assumption about how the workspace path is encoded) go through `ForkSupport::derive_landing`;
/// engines that can't (Codex's rollout name is chosen by `materialize_trimmed_fork` itself as
/// `rollout-<ts>-<id>.jsonl` and **named** back by the caller) would rather leave `file_path` empty for the
/// scanner to fill in than guess a possibly wrong path.
fn landing_target(
    engine: &str,
    source: &crate::history::SessionMeta,
    target_session_id: &str,
    explicit_path: Option<&str>,
) -> Result<Option<PathBuf>, String> {
    match explicit_path {
        // The caller named the landing path: use it directly.
        Some(path) if !path.trim().is_empty() => Ok(Some(PathBuf::from(path))),
        _ => match fork_support(engine).and_then(|support| support.derive_landing) {
            Some(derive_landing) => {
                derive_landing(Path::new(&source.file_path), target_session_id).map(Some)
            }
            // No path reported and none derivable: don't guess a file name; register a row first so the
            // branch shows up in the sidebar, leaving `file_path` empty for the scanner to fill in.
            None => Ok(None),
        },
    }
}


/// Values of the branch's row in the `sessions` table.
struct BranchRow {
    file_path: String,
    file_size: i64,
    file_mtime_ms: i64,
    /// Title derived from the transcript (`title` column), **not** the branch title, see `branch_row`.
    title: String,
    preview: String,
    created_at: Option<i64>,
    updated_at: Option<i64>,
    message_count: i64,
    /// Branch title (`custom_title` column), the single source of the branch number.
    custom_title: String,
}


/// Read the branch row's values from the real file (title/preview/times/count are all parsed, not guessed).
/// When the path is unknown (the caller didn't name it and the capability table can't derive it, see
/// `landing_target`) the stats are left empty for the scanner to fill in later.
fn branch_row(
    engine: &str,
    target: Option<&Path>,
    frames: &std::collections::HashSet<String>,
    source: &crate::history::SessionMeta,
    title: Option<&str>,
) -> Result<BranchRow, String> {
    let (summary, file_size, file_mtime_ms) = match target {
        Some(path) => {
            let summary = crate::history::scan_summary_file(engine, path, frames)?;
            let (size, mtime_ms) = crate::history::stat_signature(path)
                .ok_or_else(|| format!("Could not read the branch transcript: {}", path.display()))?;
            (summary, size, mtime_ms)
        }
        None => (
            crate::history::ScanSummary {
                native_title: None,
                native_title_error: None,
                title: String::new(),
                preview: String::new(),
                first_ts: None,
                last_ts: None,
                message_count: 0,
                issue_url: None,
                pull_url: None,
            },
            0,
            0,
        ),
    };
    // ⚠️ The `title` column must hold the **title derived by scanning** (`summary.title`), not the branch
    // title. Using one value for both columns breaks two things at once:
    //
    //   1. `title` should be "the transcript's first user message"; writing `… (fork #N)` makes this row's
    //      `title` false for a while: rows not yet rescanned fall back to showing the branch title in the
    //      sidebar, rescanned rows show the derived title, so the same batch of branches displays
    //      inconsistently.
    //   2. `title` is **the effective name of a non-renamed session** (`taken_titles` folds the two columns
    //      into one name first), so the branch itself would be counted as a sibling of the source session:
    //      after `A`'s branch #1 writes its title into `title`, the next branch computed from "the max among
    //      siblings" comes out as #3 (#1 being itself). Once some rescan overwrites `title` with the derived
    //      title, the number goes back to #2: **the same operation gets different numbers depending on
    //      whether a rescan happened in between**.
    //
    // Conclusion: the branch number is determined only by `custom_title`; `title` is just a faithful
    // projection of the transcript.
    Ok(BranchRow {
        file_path: target
            .map(|path| path.to_string_lossy().into_owned())
            .unwrap_or_default(),
        file_size,
        file_mtime_ms,
        title: summary.title.trim().to_string(),
        preview: summary.preview,
        created_at: summary.first_ts.or(Some(file_mtime_ms)),
        updated_at: summary.last_ts.or(Some(file_mtime_ms)),
        message_count: summary.message_count,
        custom_title: branch_custom_title(title, source),
    })
}


/// `custom_title` (the sidebar label) uses **the branch title given by the caller**: `fork_session` has
/// already built `<source session current name> (fork #N)` with `next_fork_title` (the suffix is
/// language-neutral, no frontend sentence-building needed). If the caller gave none, it falls back to the
/// source's current name itself, **without a suffix**: better to lack a marker than to hard-code a suffix in
/// one language here.
fn branch_custom_title(title: Option<&str>, source: &crate::history::SessionMeta) -> String {
    title
        .map(str::trim)
        .filter(|t| !t.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| {
            source
                .custom_title
                .clone()
                .filter(|t| !t.trim().is_empty())
                .unwrap_or_else(|| source.title.clone())
        })
        .trim()
        .to_string()
}


/// Internal frame identities + the `sessions` row + `custom_title` are written in **the same transaction**
/// (shaped like scanner.rs's existing code: `db.0.lock()` → `conn.transaction()`): the three writes either all
/// succeed or none do. INSERT succeeding while UPDATE fails would leave an orphan row without a title; frame
/// identities written without the `sessions` row would leave a record set with no session, which neither the
/// scan nor `remove_workspace` can ever recognize again, while the caller can only delete the file.
fn insert_branch_rows(
    db: &crate::db::Db,
    engine: &str,
    source_session_id: &str,
    target_session_id: &str,
    workspace_path: &str,
    source_frame_count: usize,
    row: &BranchRow,
) -> Result<(), String> {
    let mut conn = db.0.lock();
    let tx = conn
        .transaction()
        .map_err(|e| format!("Could not start the registration transaction: {e}"))?;
    copy_accepted_frames(
        &tx,
        engine,
        source_session_id,
        target_session_id,
        workspace_path,
        source_frame_count,
    )?;
    // What goes into the sessions row is the signature of the record set **after copying**, so it's re-derived
    // for the target session within the same transaction: omitting the column would give '' (the column is
    // NOT NULL DEFAULT ''), inconsistent with the value derived from accepted_internal_frames; the scanner uses
    // it to decide "which frames of this row are hidden", and a wrong signature re-shows or fails to hide them.
    let (_, signature) =
        crate::db::accepted_internal_frames_from(&tx, engine, target_session_id)?;
    tx.execute(
        "INSERT INTO sessions(engine, session_id, workspace_path, file_path, file_size,
                              file_mtime_ms, title, preview, created_at, updated_at,
                              message_count, accepted_frames_signature)
         VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)
         ON CONFLICT(engine, session_id) DO UPDATE SET
            workspace_path=excluded.workspace_path,
            file_path=excluded.file_path,
            file_size=excluded.file_size,
            file_mtime_ms=excluded.file_mtime_ms,
            title=excluded.title,
            preview=excluded.preview,
            updated_at=excluded.updated_at,
            message_count=excluded.message_count,
            accepted_frames_signature=excluded.accepted_frames_signature",
        rusqlite::params![
            engine,
            target_session_id,
            workspace_path,
            row.file_path,
            row.file_size,
            row.file_mtime_ms,
            row.title,
            row.preview,
            row.created_at,
            row.updated_at,
            row.message_count,
            signature,
        ],
    )
    .map_err(|e| format!("Could not register the branch session: {e}"))?;
    // Fork registration must set custom_title explicitly, otherwise the sidebar falls back to the original
    // title derived from the transcript and there's no telling it's a branch. This column is the single
    // source of the branch number.
    tx.execute(
        "UPDATE sessions SET custom_title=?3 WHERE engine=?1 AND session_id=?2",
        rusqlite::params![engine, target_session_id, row.custom_title],
    )
    .map_err(|e| format!("Could not set the branch title: {e}"))?;
    tx.commit()
        .map_err(|e| format!("Could not register the branch session: {e}"))
}


/// The three session-memory rows: reuse the existing helpers, no hand-written SQL (design doc §4.1 step 9).
///
/// A write failure **does not roll back** the branch: the file and the `sessions` row both exist at this
/// point, and deleting the whole branch over three rows of "remember the last model used" would be putting
/// the cart before the horse. But it **must not be silent** either: silently, the branch would quietly run on
/// the engine's default model while the user assumes it uses the original session's setup. So each item is
/// logged and the degradation reported truthfully, no `let _ =`.
fn inherit_session_memory(
    db: &crate::db::Db,
    engine: &str,
    target_session_id: &str,
    source: &crate::history::SessionMeta,
    degraded: &mut Vec<String>,
) {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);
    let present = |value: &Option<String>| value.clone().filter(|v| !v.trim().is_empty());
    if let Some(model) = present(&source.model) {
        if let Err(e) = db.remember_session_model(engine, target_session_id, &model, now) {
            degraded.push("model".into());
            eprintln!("[fork] branch {target_session_id} could not inherit the model ({e})");
        }
    }
    if let Some(effort) = present(&source.effort) {
        if let Err(e) = db.remember_session_effort(engine, target_session_id, &effort, now) {
            degraded.push("effort".into());
            eprintln!("[fork] branch {target_session_id} could not inherit the thinking level ({e})");
        }
    }
    if let Some(provider) = present(&source.provider) {
        if let Err(e) = db.remember_session_provider(engine, target_session_id, &provider, now) {
            degraded.push("provider".into());
            eprintln!("[fork] branch {target_session_id} could not inherit the provider ({e})");
        }
    }
}

