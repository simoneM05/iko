//! dsh's fork capability row (`ForkSupport`).
//!
//! Why a separate file: dsh differs from Claude/Codex not just in "how paths are
//! built" but in the **whole on-disk shape**: the transcript is **multi-frame zstd**
//! (`<dsh home>/sessions/<cwd-slug>/session-<uuid>/session.v<N>.jsonl.zstd`), and
//! reading it with plain `BufReader::lines()` yields binary garbage; the cut point is
//! not "the n-th user record" either (one turn can hold several `user/message`s) but
//! the anchor turn's `turn/end`. The capability table comment at the top of
//! `fork/mod.rs` names exactly this case: put the implementation in a new file and
//! add a row to the table pointing at it.
//!
//! These are established facts about the dsh on-disk format; don't re-derive them:
//! - Each session directory holds **exactly one** transcript file, named
//!   `session.v<N>.jsonl.zstd`, where `N` equals the first-line header's `version`.
//! - The first-line header is the identity: `{"type":"session","version":4,"id":"session-<uuid>",
//!   "cwd":"…",…}`; `id` must equal the **containing directory name** verbatim (both are
//!   `session-<uuid>`).
//! - Turns are delimited by `turn/start` … `turn/end`; one turn can contain several
//!   `user/message`s (subagent reports, `system-reminder`, automatic checkpoints).

use std::collections::HashSet;
use std::io::Write;
use std::path::{Path, PathBuf};

use super::fork::{is_uuid, ForkAnchor};
use crate::history::Message;

/// Session id prefix. Both the dsh directory name and the header `id` use it; they are the same string.
const DSH_SESSION_PREFIX: &str = "session-";

/// Transcript file name stem (`session.v<N>.jsonl.zstd`; parsing `<N>` and the suffix belongs to
/// `history::discovery::dsh_log_generation`, we only borrow its result here instead of duplicating it).
const DSH_LOG_STEM: &str = "session";

/// dsh's row in the fork **capability table**.
///
/// Lives here rather than in `fork/mod.rs`: the three functions the row points to are all defined in this
/// module, keeping "capability + implementation" in one place, so a new engine only needs a new file plus a
/// name in the table.
pub(crate) const DSH_FORK: super::fork::ForkSupport = super::fork::ForkSupport {
    engine: "dsh",
    source_id_ok,
    target_id: new_prefixed_uuid,
    keep_count,
    copy_prefix,
    derive_landing: Some(derive_landing),
    cleanup: remove_written_transcript_and_dir,
};

/// dsh's branch artifact is **a directory + the transcript inside it**; rollback must delete both.
///
/// Deleting only the file leaves an empty directory: that `session-<uuid>` still occupies the id, so reusing
/// the same id later would hit `copy_prefix`'s "directory already in use" check (it refuses to write into a
/// non-empty directory), and `dsh_candidates()` keeps treating the empty directory as a candidate.
///
/// `remove_dir` only removes **empty** directories: a non-empty directory means something else is in there,
/// and keeping it is safer than deleting it by mistake.
fn remove_written_transcript_and_dir(written: &Path) {
    let _ = std::fs::remove_file(written);
    if let Some(dir) = written.parent() {
        let _ = std::fs::remove_dir(dir);
    }
}

/// Session id shapes dsh accepts as a fork source: `session-<uuid>` (the real value; both the directory
/// name and the header `id` use it), and also a **bare uuid** (same-shaped directories appeared in old data,
/// and a caller that omits the prefix should not be judged "not a valid id").
///
/// This can't be unified into `is_uuid` (that's Claude's file-name constraint): it would lock out all of
/// dsh's real ids; the shape of new branch ids is in `new_prefixed_uuid` and unrelated to this.
pub(crate) fn source_id_ok(session_id: &str) -> bool {
    match session_id.strip_prefix(DSH_SESSION_PREFIX) {
        Some(rest) => !rest.is_empty() && is_uuid(rest),
        None => is_uuid(session_id),
    }
}

/// Transcript file name: `session.v<N>.jsonl.zstd`. `N` is the generation number in the **file name**;
/// the file is named after the source file's generation when written, so it's part of the name.
///
/// ⚠️ **The canonical spelling for generation 0 is the bare `session.jsonl.zstd`, not `session.v0.jsonl.zstd`**.
/// `dsh_log_generation` defines the bare name as generation 0 and **explicitly rejects** generation numbers
/// starting with `0` (`digits.starts_with('0')` → `None`), because dsh itself never emits leading zeros. So we
/// must follow its convention: with `session.v0.…`, `dsh_session_log()` would skip it as an unknown file and
/// the branch would effectively not exist for the scanner: the command reports success and the DB has a row,
/// but the file never refreshes and whoever parses the generation from the file name (the host's resume)
/// can't find it either, which shows up as "the branch silently has no context".
fn transcript_name(generation: u32) -> String {
    if generation == 0 {
        return format!("{DSH_LOG_STEM}.jsonl.zstd");
    }
    format!("{DSH_LOG_STEM}.v{generation}.jsonl.zstd")
}

/// Source transcript file name → generation number. If it can't be obtained, the file isn't a dsh session log at all.
fn transcript_generation(source_path: &Path) -> Result<u32, String> {
    let name = source_path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| format!("Unreadable source transcript file name: {}", source_path.display()))?;
    crate::history::discovery::dsh_log_generation(name)
        .ok_or_else(|| format!("Source transcript is not a dsh session log (session.v<N>.jsonl.zstd): {name}"))
}

/// Source session directory name → branch directory name: `session-<new id>`.
///
/// The two identities must be **the same string**: the directory name and the header `id` (`discovery.rs`'s
/// `identify_head` reads the header, `dsh_candidates()` reads the directory; both must recognize this branch,
/// otherwise one side finds it and the other can't read it).
///
/// **Idempotent**: branch ids are now already `session-<uuid>` (`DSH_FORK.target_id`), so we must not blindly
/// prepend again, or we'd get `session-session-<uuid>`. The ability to add the prefix is kept so callers
/// with bare UUIDs (old data, tests) still work.
fn branch_session_id(target_session_id: &str) -> String {
    if target_session_id.starts_with(DSH_SESSION_PREFIX) {
        target_session_id.to_string()
    } else {
        format!("{DSH_SESSION_PREFIX}{target_session_id}")
    }
}

/// New branch id (dsh): a UUIDv4 **with the `session-` prefix**.
///
/// This is dsh's canonical shape: the directory name, the header `id` and the projection cache key the host
/// builds all use it. If the disk has the prefix but the DB row and the id passed to the host are a bare UUID,
/// the host builds a separate projection under the bare id (`inheritedEventCount: 0`) and the model can't see
/// the inherited conversation.
fn new_prefixed_uuid() -> String {
    format!("{DSH_SESSION_PREFIX}{}", uuid::Uuid::new_v4())
}

/// Branch landing path: a **sibling** of the source session directory (under the same cwd-slug directory)
/// + `session-<new id>/` + the same generation name as the source file.
///
/// Being a sibling reuses the engine's own discovery rules (`<dsh home>/sessions/<cwd-slug>/session-<id>/`),
/// sidestepping at the root every spelling assumption about how the cwd-slug is encoded.
fn derive_landing(source_path: &Path, target_session_id: &str) -> Result<PathBuf, String> {
    Ok(branch_dir(source_path, target_session_id)?
        .join(transcript_name(transcript_generation(source_path)?)))
}

/// Branch directory: `<cwd-slug dir>/session-<new id>`.
///
/// ⚠️ It must be the **parent of the source session directory** (i.e. the cwd-slug directory), not the source
/// session directory itself: dsh sessions are **siblings** under the slug directory (`sessions/<slug>/session-<a>/`,
/// `sessions/<slug>/session-<b>/`). Writing `<source session dir>/session-<new id>` would **nest a valid
/// session inside another session's directory**: it would be outside dsh's discovery scope, and
/// `delete_session_disk`'s structure check would see the source session directory as "having extra content".
/// Naming lives only here, shared by writing and deriving.
fn branch_dir(source_path: &Path, target_session_id: &str) -> Result<PathBuf, String> {
    let slug_dir = source_dir(source_path)?
        .parent()
        .ok_or_else(|| format!("Source session directory has no parent directory: {}", source_path.display()))?;
    Ok(slug_dir.join(branch_session_id(target_session_id)))
}

/// The source **session directory** (`…/session-<source id>`), i.e. the directory containing the transcript file.
fn source_dir(source_path: &Path) -> Result<&Path, String> {
    source_path
        .parent()
        .ok_or_else(|| format!("Source transcript has no parent directory: {}", source_path.display()))
}

/// Event type: dsh's type is at the top level (`turn/start` / `turn/end` / `user/message` …).
fn line_type(value: &serde_json::Value) -> Option<&str> {
    value.get("type").and_then(serde_json::Value::as_str)
}

/// dsh's record-level cut point: **after the anchor turn's `turn/end`**.
///
/// Why we can't cut at "the next user record" like Claude: one dsh turn can contain several `user/message`s
/// (subagent reports, `system-reminder`, automatic checkpoints), so cutting by user record would **cut into
/// the middle of a turn**, leaving a partial turn with no `turn/end`. This is the same reason Codex must cut
/// after `task_complete`; only the end markers differ (deliberately not unified).
///
/// The anchor turn is **included** in the branch (the turn the user clicked must stay), so the cut point is
/// where "that turn ends and the next begins" = the line **after** `turn/end`. Records after `turn/end` and
/// before the next `turn/start` go with the anchor turn and are not lost.
///
/// If the anchor turn has no `turn/end` (unfinished turn, truncated transcript) → `None`: the caller reports
/// an explicit error based on it, never degrading to "take everything to the end of the file", which would
/// produce a branch whose content is not what the user clicked.
///
/// Turns are counted by **the order of `turn/start` in the file**, not by the `turn` field in the payload:
/// that field has no verified shape anywhere in this repo (`dsh_session.rs` only handles `turn/end` on the
/// follow stream, with no on-disk sample), so using it as the criterion would build the cut point on a guess.
///
/// ⚠️ **Don't use `anchor_turn`'s return value directly as a turn number.** It counts **visible user
/// messages** (how many user messages precede the `anchor_hit_index` hit), whereas the turn boundary here is
/// `turn/start`, and one dsh turn can contain several visible user messages (subagent reports, automatic
/// checkpoints). The two are equal when 1:1, but as soon as some turn isn't 1:1,
/// the ordinals drift: when the anchor lands on the second user message of a turn, the "turn" computed from
/// the ordinal either doesn't exist (→ a locate failure, though the user can plainly see the message) or is a
/// **later turn** (→ the branch silently carries extra content).
///
/// So this works in two steps: first use `anchor_turn` to get "which visible user message the anchor is" (the
/// **single** hit criterion), then use `user_row_lines` (the same extractor + normalization pipeline as the
/// parser) to get that message's source line number, and from that line search forward for its turn's
/// `turn/end` and cut there.
pub(crate) fn keep_count(
    path: &Path,
    anchor: &ForkAnchor,
    parsed: &[Message],
    accepted_frames: &HashSet<String>,
) -> Option<usize> {
    // Which **visible user message** of the whole file the anchor is (0-based); the hit criterion is `anchor_turn` alone.
    let anchor_user_ordinal = super::fork::anchor_turn(parsed, anchor)?;

    // Which **line** the anchor message is on: the same extractor + normalization pipeline as
    // `parse_session_file` (`user_row_lines`). ⚠️ Don't count raw lines yourself with `dsh_user_message_text`:
    // that's only a quick "is there any text" check that skips `normalize_extracted_row`, so it overcounts
    // `user/message`s made entirely of injected blocks or internal frames, the ordinal ends up larger than the
    // anchor's, and the cut lands one turn early. Codex once got this wrong in exactly this way (see
    // `fork_keep_count_codex` in `fork/anchor.rs`).
    let user_lines = {
        let reader = crate::history::open_line_reader("dsh", path).ok()?;
        crate::history::user_row_lines("dsh", reader, accepted_frames)
    };
    let anchor_line = *user_lines.get(anchor_user_ordinal)?;
    // The sentinel `usize::MAX` is only produced when the anchor ordinal exceeds the number of visible user
    // messages, and `anchor_turn`'s ordinal is always in range.
    if anchor_line == usize::MAX {
        return None;
    }

    // Second pass: from the anchor line, search forward for `turn/end` and cut there (inclusive).
    //
    // **Don't** change this to "count the N-th turn's `turn/end`": one dsh turn can contain several visible user
    // messages, and turn numbers equal user ordinals only when 1:1. Searching forward for the turn end from the
    // anchor's **line number** makes no such assumption.
    let reader = crate::history::open_line_reader("dsh", path).ok()?;
    use std::io::BufRead;
    for (index, line) in reader.lines().enumerate() {
        if index < anchor_line {
            continue;
        }
        let Ok(line) = line else { continue };
        let Some(value) = super::fork::parse_json_line(&line) else {
            continue;
        };
        if line_type(&value) == Some("turn/end") {
            let cut = index + 1;
            // Aligned with codex / Claude: when the anchor is the last turn the whole file is copied, and we
            // return `usize::MAX` (`at_tip`) rather than "whole file copied but at_tip=false".
            let has_later_user = user_lines
                .iter()
                .any(|line| *line != usize::MAX && *line > index);
            return Some(if has_later_user { cut } else { usize::MAX });
        }
    }
    // The anchor turn has no `turn/end` (still running): don't guess, report a locate failure.
    None
}

/// dsh prefix copy: read the **decoded** NDJSON line by line, change only the first-line header's `id`, then
/// write it back as zstd to `<source dir>/session-<new id>/session.v<N>.jsonl.zstd`.
///
/// Three "whys":
/// - **Reading must go through `history::open_line_reader`**: it's the only place in the repo that knows dsh
///   is zstd and must be concatenated across frames up to EOF. Wrapping it again would be a second source of
///   truth.
/// - **Only change the header `id`, not `cwd`**: same reason as Codex. By definition the branch is in the
///   same workspace, so the cwd recorded in the transcript is already correct; rewriting it would introduce a
///   second possibly-inconsistent source (the DB's `workspace_path` vs the transcript's `cwd`), which would
///   only quietly send the branch elsewhere when the two are spelled differently. One less field changed
///   means one less way to fail.
/// - **The directory name and the header `id` must be verbatim equal**: so `id` is written as
///   `session-<new id>` (the header says whatever the branch directory is called), not a bare uuid. On
///   success it returns the **transcript file path** inside that directory (the caller registers it as
///   `file_path` and deletes that file on rollback).
///
/// Write contract: the target directory must **not exist or be empty** (non-empty means it's someone else's
/// stuff: report an explicit error rather than overwrite); the file uses `create_new`; on any failure the
/// half-written directory is removed entirely before reporting the error, since `dsh_candidates()` would scan
/// a half-written directory as a real session (it only checks "the directory has a session log").
pub(crate) fn copy_prefix(
    source_path: &Path,
    target_session_id: &str,
    keep_records: usize,
) -> Result<PathBuf, String> {
    let generation = transcript_generation(source_path)?;
    let dir = branch_dir(source_path, target_session_id)?;
    let dest = dir.join(transcript_name(generation));

    // The target directory name carries a UUIDv4 **just generated by this call**: if it already exists it's
    // someone else's stuff (left over from a previous failed attempt, put there by the user). An empty
    // directory can be reused (the previous failure was already cleaned up); anything non-empty is refused,
    // since `remove_dir_all` on someone else's directory is far worse than an error.
    if let Ok(entries) = std::fs::read_dir(&dir) {
        if entries.into_iter().next().is_some() {
            return Err(format!("Branch session directory is already in use: {}", dir.display()));
        }
    }

    let reader = crate::history::open_line_reader("dsh", source_path)?;
    use std::io::BufRead;

    let mut lines = reader.lines();
    // The first line must be the header: it holds the identity and is the only line to change. If it can't be
    // read/parsed, fail explicitly; never write a branch without a header.
    let header_line = match lines.next() {
        Some(Ok(line)) => line,
        Some(Err(error)) => return Err(format!("Could not read the source transcript: {error}")),
        None => return Err("Source transcript is empty (no header)".into()),
    };
    let mut header = super::fork::parse_json_line(&header_line)
        .ok_or_else(|| "First line of the source transcript is not valid JSON (dsh header)".to_string())?;
    let header_version = header
        .get("version")
        .and_then(serde_json::Value::as_u64)
        .and_then(|v| u32::try_from(v).ok());
    if header_version != Some(generation) {
        // **Refuse** when the name and the header disagree: both are sources of truth, and guessing the wrong
        // one would write a branch the host can't read (or the app can't scan).
        return Err(format!(
            "dsh transcript generation does not match the header version (file name v{generation} / header {header_version:?}): {}",
            source_path.display()
        ));
    }
    let new_session_id = branch_session_id(target_session_id);
    if !rewrite_identity(&mut header, &new_session_id) {
        return Err("First line of the source transcript is not a dsh session header (type=session)".into());
    }
    let header =
        serde_json::to_string(&header).map_err(|e| format!("Could not serialize the dsh header: {e}"))?;

    // Both the directory and the file are created below; any later failure must clean up the whole directory.
    std::fs::create_dir_all(&dir).map_err(|e| format!("Could not create the branch session directory: {e}"))?;
    let written = (|| -> Result<(), String> {
        let file = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&dest)
            .map_err(|e| format!("Could not create the branch transcript: {e}"))?;
        // Compression level 0 (zstd's "default"): we're just forwarding an already-compressed transcript,
        // not worth trading anything off for size.
        // ⚠️ **The first frame must be exactly one header line and nothing else**. The host checks this, and
        // `session/create` rejects it outright otherwise:
        //   "corrupt Zstandard session log: first frame is not exactly one header line"
        // Writing the whole log as **one frame** likewise leaves the host unable to read this branch
        // (`inheritedEventCount` recorded as 0, the model can't see the inherited conversation).
        // So the header gets its own frame, closed right after writing; the remaining lines start from the
        // **second frame**.
        let mut file = file;
        {
            let mut header_frame = zstd::stream::write::Encoder::new(&mut file, 0)
                .map_err(|e| format!("Could not initialize the zstd encoder: {e}"))?;
            header_frame
                .write_all(header.as_bytes())
                .and_then(|_| header_frame.write_all(b"\n"))
                .map_err(|e| format!("Could not write the branch transcript: {e}"))?;
            header_frame
                .finish()
                .map_err(|e| format!("Could not flush the branch transcript: {e}"))?;
        }
        // Copy line by line **without filtering**: auxiliary records (`turn/start`, `step/*`, `tool/*`) must be
        // copied too, otherwise a turn in the branch has no boundary markers and both the cut point and the
        // host's read-back go wrong.
        //
        // `keep_records` counts "how many **lines** of the source file to keep" (the header is line 1), the
        // same convention as `keep_count`'s raw `turn/end` line number + 1, and consistent with the plain-text
        // copy path (`index >= keep_records` in `copy_plain_jsonl_prefix`).
        //
        // ⚠️ This used to count "non-empty lines written" (`written`), while `keep_count` gives **raw line
        // numbers** (blank lines included): a single blank line in the source stream made the two conventions
        // differ by 1, and the copy ran past the cut point by a few lines. Truncation is now uniformly by
        // **source line number**; blank lines are still skipped (they mean nothing in the zstd stream) but no
        // longer affect "which line to stop at".
        //
        // The second frame is **created on demand**: when only the header is kept (`keep_records == 1`) we
        // shouldn't write an extra empty frame.
        let mut rest: Option<zstd::stream::write::Encoder<&mut std::fs::File>> = None;
        for (offset, line) in lines.enumerate() {
            // `lines` has already consumed the header (source line 0), so `offset + 1` is the source line number.
            if offset + 1 >= keep_records {
                break;
            }
            let line = line.map_err(|e| format!("Could not read the source transcript: {e}"))?;
            if line.trim().is_empty() {
                continue;
            }
            if rest.is_none() {
                rest = Some(
                    zstd::stream::write::Encoder::new(&mut file, 0)
                        .map_err(|e| format!("Could not initialize the zstd encoder: {e}"))?,
                );
            }
            let frame = rest.as_mut().expect("just created");
            frame
                .write_all(line.as_bytes())
                .and_then(|_| frame.write_all(b"\n"))
                .map_err(|e| format!("Could not write the branch transcript: {e}"))?;
        }
        if let Some(frame) = rest {
            frame
                .finish()
                .map_err(|e| format!("Could not flush the branch transcript: {e}"))?;
        }
        Ok(())
    })();

    if let Err(error) = written {
        // The scanner would treat a half-written directory as a real session, so delete the whole directory
        // before reporting the error, leaving no half state.
        cleanup_half_written(&dir, &dest);
        return Err(error);
    }
    Ok(dest)
}

/// Failure cleanup: first delete the transcript file that may already have been written, then the directory.
///
/// `remove_file` then `remove_dir_all` rather than only the latter: if the directory happens to contain
/// anything else, `remove_dir_all` deletes it all the same, but the two steps at least make "we only delete
/// what we wrote" visible in the code. The fallback for a non-empty directory is still `remove_dir_all`: the
/// moment where "the directory was created but the file wasn't written" must be cleaned up completely.
fn cleanup_half_written(dir: &Path, dest: &Path) {
    if dest.is_file() {
        let _ = std::fs::remove_file(dest);
    }
    let _ = std::fs::remove_dir_all(dir);
}

/// dsh identity rewrite: **change only the first-line header's `id`** (the directory name must match it).
///
/// `cwd` is left alone (see `copy_prefix` for why). Returns "whether this line was changed": when the first
/// line is not a `session` header the caller must report an error rather than quietly writing a branch with
/// no identity.
fn rewrite_identity(value: &mut serde_json::Value, new_session_id: &str) -> bool {
    let Some(object) = value.as_object_mut() else {
        return false;
    };
    if object.get("type").and_then(serde_json::Value::as_str) != Some("session") {
        return false;
    }
    object.insert(
        "id".to_string(),
        serde_json::Value::String(new_session_id.to_string()),
    );
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::BufRead;

    /// **The file names a branch writes must be recognized by our own discovery logic.**
    ///
    /// The generation number has two independent conventions: `transcript_name` decides which name to write,
    /// `dsh_log_generation` decides which names count as dsh session logs. Once they disagree, the branch really
    /// exists on disk, the DB has a row and the command reports success, **but the scanner never sees it**
    /// (`dsh_session_log()` skips it as an unknown file), and whoever parses the generation from the file name
    /// (the host's resume) can't find it either → it shows up as "the branch silently has no context". The bare
    /// name `session.jsonl.zstd` is the canonical spelling for generation 0; `session.v0.…` is judged invalid
    /// (leading zero).
    ///
    /// So this asserts a **round trip** rather than comparing the two format strings verbatim: the latter only
    /// proves the copy-paste was right, not that both sides follow the same convention.
    #[test]
    fn written_transcript_names_are_recognised_by_discovery() {
        for generation in 0u32..=12 {
            let name = transcript_name(generation);
            assert_eq!(
                crate::history::discovery::dsh_log_generation(&name),
                Some(generation),
                "A file name we write must parse back to the same generation number: {name}"
            );
        }
    }

    /// The host checks that "**the first frame is exactly one header line**", and `session/create` rejects it
    /// outright otherwise:
    ///   `corrupt Zstandard session log: first frame is not exactly one header line`
    ///
    /// This test reads the file back **frame by frame** rather than letting the decoder concatenate all frames:
    /// "how many frames" is exactly what's being checked, and reading them concatenated would hide the problem
    /// completely (with the whole log written as one frame, every "can be read back" assertion still passes).
    #[test]
    fn first_zstd_frame_is_exactly_the_header_line() {
        use std::io::Read as _;

        let (root, source, _id) = fixture(4, 4, true);
        let target = new_prefixed_uuid();
        let dest = copy_prefix(&source, &target, usize::MAX).unwrap();

        let bytes = std::fs::read(&dest).unwrap();
        // zstd frame magic number 0x28 B5 2F FD: find all frame starts and slice out the first frame.
        let magic = [0x28u8, 0xb5, 0x2f, 0xfd];
        let mut starts = Vec::new();
        let mut i = 0usize;
        while i + 4 <= bytes.len() {
            if bytes[i..i + 4] == magic {
                starts.push(i);
                i += 4;
            } else {
                i += 1;
            }
        }
        assert!(
            starts.len() >= 2,
            "Expected at least two frames (one for the header + one for the remaining lines), got {} frames",
            starts.len()
        );

        let mut text = String::new();
        zstd::stream::read::Decoder::new(&bytes[starts[0]..starts[1]])
            .unwrap()
            .read_to_string(&mut text)
            .unwrap();
        let lines: Vec<&str> = text.lines().filter(|l| !l.trim().is_empty()).collect();
        assert_eq!(
            lines.len(),
            1,
            "The first frame must contain **only the header line**, got {} lines: {text:?}",
            lines.len()
        );
        assert!(
            lines[0].contains("\"type\":\"session\""),
            "The first frame must be the dsh session header: {}",
            lines[0]
        );
        assert!(
            lines[0].contains(&target),
            "The header id must be the new branch id ({target}), got: {}",
            lines[0]
        );

        let _ = std::fs::remove_dir_all(&root);
    }

    /// The **shape** of branch ids differs per engine and must match each engine's own convention.
    ///
    /// Once the shapes diverge, the feature breaks in a "looks normal but has no context" way: on disk
    /// (directory name / header) it's `session-<uuid>`, but when the DB row and the id passed to the host are a
    /// bare UUID, the host builds a separate projection under the other spelling (`inheritedEventCount: 0`,
    /// `rows` holding only the new turn), and **the model can't read the inherited conversation**. So all three
    /// shapes are pinned together.
    #[test]
    fn branch_id_shape_matches_each_engines_own_convention() {
        for engine in ["claude", "codex"] {
            let support = super::super::fork::fork_support(engine).expect("The engine must be in the capability table");
            let id = (support.target_id)();
            assert!(
                super::super::fork::is_uuid(&id),
                "{engine}'s branch id must be a **bare UUID** (Claude's --resume checks the file name stem): {id}"
            );
        }

        let dsh = (DSH_FORK.target_id)();
        let bare = dsh.strip_prefix(DSH_SESSION_PREFIX).unwrap_or_else(|| {
            panic!("dsh's branch id must carry the `{DSH_SESSION_PREFIX}` prefix (directory name/header/host cache key all use this shape): {dsh}")
        });
        assert!(
            super::super::fork::is_uuid(bare),
            "Must be a valid UUID after the prefix: {dsh}"
        );

        // **Idempotent**: the directory name and header use `branch_session_id(...)`, and the branch id now
        // already carries the prefix; adding it again would give `session-session-<uuid>`, breaking both.
        assert_eq!(
            branch_session_id(&dsh),
            dsh,
            "An id that already has the prefix must not get it added again"
        );
        assert_eq!(
            branch_session_id(bare),
            dsh,
            "A bare UUID should still be completed to the canonical shape (old data/tests)"
        );
    }

    /// A three-message transcript: turn 1 has a `system-reminder` mixed in, turn 2 has a second
    /// `user/message` (a subagent report) mixed in. Fixed line numbers:
    /// 0 header / 1 turn1 start / 2 user / 3 assistant / 4 reminder /
    /// 5 turn1 end / 6 turn2 start / 7 user / 8 subagent report / 9 assistant /
    /// 10 turn2 end (no line 10 when `with_last_end = false`).
    fn transcript(session_id: &str, cwd: &str, header_version: u32, last_end: bool) -> Vec<String> {
        let mut lines = vec![
            serde_json::json!({
                "type": "session",
                "version": header_version,
                "id": session_id,
                "createdAt": 1_791_000_000_000i64,
                "cwd": cwd,
                "isSeeded": false,
                "delegationDepth": 0,
                "agentPreset": "standard",
            })
            .to_string(),
            turn("turn/start", 1),
            user("First turn question"),
            assistant("First turn answer"),
            serde_json::json!({
                "type": "user/message",
                "data": { "content": [{ "type": "text",
                    "text": "<system-reminder>Injected runtime context</system-reminder>" }] }
            })
            .to_string(),
            turn("turn/end", 1),
            turn("turn/start", 2),
            user("Second turn question"),
            user("Subagent report (second user record in the same turn)"),
            assistant("Second turn answer"),
        ];
        if last_end {
            lines.push(turn("turn/end", 2));
        }
        lines
    }

    fn turn(kind: &str, turn: u32) -> String {
        // `data.turn` is only a record field: the cut point doesn't read it (see the `keep_count` comment).
        serde_json::json!({ "type": kind, "data": { "turn": turn } }).to_string()
    }

    fn user(text: &str) -> String {
        serde_json::json!({
            "type": "user/message",
            "data": { "content": [{ "type": "text", "text": text }] }
        })
        .to_string()
    }

    fn assistant(text: &str) -> String {
        serde_json::json!({
            "type": "assistant/message",
            "data": { "message": { "content": [{ "type": "text", "text": text }] } }
        })
        .to_string()
    }

    /// Single-frame zstd (same shape as the `scanner.rs` test fixtures). dsh transcripts are multi-frame; the
    /// multi-frame case is pinned separately by `multi_frame_transcripts_are_read_across_frames`.
    fn write_zstd_lines(path: &Path, lines: &[String]) {
        let file = std::fs::File::create(path).unwrap();
        let mut encoder = zstd::stream::write::Encoder::new(file, 0).unwrap();
        for line in lines {
            encoder.write_all(line.as_bytes()).unwrap();
            encoder.write_all(b"\n").unwrap();
        }
        encoder.finish().unwrap();
    }

    /// One independent zstd frame per line, bytes concatenated directly: this is the shape of dsh transcripts.
    fn write_multi_frame_lines(path: &Path, lines: &[String]) {
        let mut bytes = Vec::new();
        for line in lines {
            let mut encoder = zstd::stream::write::Encoder::new(Vec::new(), 0).unwrap();
            encoder.write_all(line.as_bytes()).unwrap();
            encoder.write_all(b"\n").unwrap();
            bytes.extend_from_slice(&encoder.finish().unwrap());
        }
        std::fs::write(path, bytes).unwrap();
    }

    /// A source session under a temporary root: `<root>/session-<uuid>/session.v<N>.jsonl.zstd`.
    /// Returns `(root dir, source transcript path, source session id)`.
    fn fixture(file_generation: u32, header_version: u32, last_end: bool) -> (PathBuf, PathBuf, String) {
        let root = std::env::temp_dir().join(format!("thock-fork-dsh-{}", uuid::Uuid::new_v4()));
        let session_id = branch_session_id(&uuid::Uuid::new_v4().to_string());
        let dir = root.join(&session_id);
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join(transcript_name(file_generation));
        let body = transcript(&session_id, "/ws", header_version, last_end);
        write_zstd_lines(&path, &body);
        (root, path, session_id)
    }

    fn parsed_messages(path: &Path) -> Vec<Message> {
        crate::history::parse_session_file("dsh", path, &HashSet::new())
            .unwrap()
            .messages
    }

    /// Every decoded line (the file a fork writes must be readable back through the same read path).
    fn lines_of(path: &Path) -> Vec<String> {
        crate::history::open_line_reader("dsh", path)
            .unwrap()
            .lines()
            .map(|line| line.unwrap())
            .collect()
    }

    fn messages_of(path: &Path) -> Vec<String> {
        parsed_messages(path)
            .iter()
            .map(|m| format!("{}:{}", m.role, m.text))
            .collect()
    }

    fn anchor(text: &str) -> ForkAnchor {
        ForkAnchor {
            user_text_sha256: super::super::fork::text_sha256_hex(text),
            seq_hint: None,
            tail_occurrence: None,
        }
    }

    /// When the anchor lands on the **second** user message of a turn, the cut point must still be in that turn.
    ///
    /// Guards against a drift that really happened: `anchor_turn` counts **visible user messages**, while turn
    /// boundaries are `turn/start`. Turn 2 of the fixture holds two visible user messages (`Second turn question`
    /// and `Subagent report`; that's how subagent reports land on disk). Computing "message N + 1 = turn N", an
    /// anchor on the second one yields a **nonexistent turn 3**: the user clicks a message they can see and gets
    /// "could not locate that turn's message in the transcript"; worse, if more turns follow, the cut point
    /// **silently lands on a later turn**.
    ///
    /// So it's two steps: first use `anchor_turn` to find which visible user message it is, then use
    /// `history::user_row_lines("dsh", …)` (the same extractor + normalization pipeline as the parser) to get
    /// that message's **source line number**, and search forward from there for `turn/end`.
    #[test]
    fn anchoring_the_second_user_message_of_a_turn_still_cuts_that_turn() {
        let (root, source, _id) = fixture(4, 4, true);
        let parsed = parsed_messages(&source);
        let hit = anchor("Subagent report (second user record in the same turn)");

        let keep = keep_count(&source, &hit, &parsed, &HashSet::new())
            .expect("The anchor is the second user message of turn 2; that turn must be locatable");
        // 0 header / 1 turn1 start / 2 user / 3 assistant / 4 reminder / 5 turn1 end /
        // 6 turn2 start / 7 user / 8 subagent report / 9 assistant / 10 turn2 end
        assert_eq!(
            keep,
            usize::MAX,
            "Anchor is the last turn ⇒ the whole file is copied (sentinel, aligned with Claude/Codex); the file has 11 lines, equivalent to cutting after the turn/end on line 10"
        );

        let _ = std::fs::remove_dir_all(&root);
    }

    /// dsh landing: branch directory + transcript; the header `id` is rewritten, `cwd` kept as-is, and the
    /// messages read back match the source.
    #[test]
    fn dsh_copy_prefix_rewrites_identity_and_keeps_messages() {
        let cwd = "D:\\private\\project\\thock";
        let root = std::env::temp_dir().join(format!("thock-fork-dsh-{}", uuid::Uuid::new_v4()));
        let session_id = branch_session_id(&uuid::Uuid::new_v4().to_string());
        let dir = root.join(&session_id);
        std::fs::create_dir_all(&dir).unwrap();
        let source = dir.join(transcript_name(4));
        write_zstd_lines(&source, &transcript(&session_id, cwd, 4, true));

        let target = uuid::Uuid::new_v4().to_string();
        let landing = copy_prefix(&source, &target, usize::MAX).unwrap();

        // Landing location: same directory + `session-<new id>` + the same generation name as the source file.
        assert_eq!(
            landing,
            root.join(branch_session_id(&target))
                .join("session.v4.jsonl.zstd"),
            "The landing path must be named after the new id and reuse the source file's generation name"
        );
        assert_eq!(
            landing,
            derive_landing(&source, &target).unwrap(),
            "derive_landing must derive the same path (registration uses it)"
        );
        assert!(landing.is_file());
        assert_eq!(
            std::fs::read_dir(landing.parent().unwrap()).unwrap().count(),
            1,
            "Exactly one transcript in the branch directory (an extra file means something was written wrong)"
        );

        // header: id = `session-<new id>` (verbatim equal to the directory name), cwd untouched.
        let branch_lines = lines_of(&landing);
        let header: serde_json::Value = serde_json::from_str(&branch_lines[0]).unwrap();
        assert_eq!(header["type"], "session");
        assert_eq!(header["id"], branch_session_id(&target));
        assert_eq!(
            header["id"].as_str().unwrap(),
            landing
                .parent()
                .unwrap()
                .file_name()
                .unwrap()
                .to_str()
                .unwrap(),
            "The directory name and the header id must be verbatim equal (both discovery and reading rely on it)"
        );
        assert_eq!(header["cwd"], cwd, "cwd is not rewritten (same reason as Codex)");
        assert_eq!(header["version"], 4, "The generation number is part of the transcript format; leave it alone");
        assert_eq!(header["agentPreset"], "standard", "No other field changes at all");

        // Messages: identical to the source one by one (the whole file is copied).
        assert_eq!(messages_of(&landing), messages_of(&source));
        assert_eq!(
            messages_of(&landing),
            [
                "user:First turn question",
                "assistant:First turn answer",
                "user:Second turn question",
                "user:Subagent report (second user record in the same turn)",
                "assistant:Second turn answer",
            ],
            "Fixture premise: system-reminder produces no message, and both user records of the same turn are kept"
        );

        let _ = std::fs::remove_dir_all(&root);
    }

    /// What gets written really is zstd (plain `BufReader::lines()` reads binary garbage), and a **multi-frame**
    /// concatenated source can be read across frames to the end: that's the shape of dsh transcripts (the
    /// first frame often holds just the header line).
    #[test]
    fn multi_frame_transcripts_are_read_across_frames() {
        let root = std::env::temp_dir().join(format!("thock-fork-dsh-{}", uuid::Uuid::new_v4()));
        let session_id = branch_session_id(&uuid::Uuid::new_v4().to_string());
        let dir = root.join(&session_id);
        std::fs::create_dir_all(&dir).unwrap();
        let source = dir.join(transcript_name(4));
        let body = transcript(&session_id, "/ws", 4, true);
        write_multi_frame_lines(&source, &body);

        assert_eq!(
            lines_of(&source),
            body,
            "Every line must be read back (an implementation that reads only the first frame would be left with just the header here)"
        );

        let target = uuid::Uuid::new_v4().to_string();
        let landing = copy_prefix(&source, &target, usize::MAX).unwrap();
        let branch = lines_of(&landing);
        assert_eq!(branch.len(), body.len(), "No lines may be lost");
        assert_eq!(branch[1..], body[1..], "Verbatim identical except for the header id");
        assert_eq!(
            parsed_messages(&landing).len(),
            parsed_messages(&source).len(),
            "After copying across frames and re-parsing, the message count must match"
        );

        let _ = std::fs::remove_dir_all(&root);
    }

    /// `keep_count` cuts after the anchor turn's `turn/end`; how many `user/message`s a turn holds doesn't
    /// affect the cut point.
    #[test]
    fn dsh_cut_lands_after_the_anchor_turns_end() {
        let (root, source, _id) = fixture(4, 4, true);
        let messages = parsed_messages(&source);
        let frames = HashSet::new();

        assert_eq!(
            keep_count(&source, &anchor("First turn question"), &messages, &frames),
            Some(6),
            "Anchor turn = turn 1: cut after its turn/end (line 6 = turn 2's turn/start)"
        );
        assert_eq!(
            keep_count(&source, &anchor("Second turn question"), &messages, &frames),
            Some(usize::MAX),
            "Anchor turn = turn 2: having two user records in the turn doesn't affect the cut point"
        );
        assert_eq!(
            keep_count(&source, &anchor("This sentence is not in the transcript"), &messages, &frames),
            None,
            "Anchor not hit → None (the caller reports an explicit error, never degrading to taking everything to the end)"
        );

        // Actually copy using the return value: the branch holds exactly "turn 1", not one record more or less.
        let target = uuid::Uuid::new_v4().to_string();
        let landing = copy_prefix(&source, &target, 6).unwrap();
        assert_eq!(
            parsed_messages(&landing)
                .iter()
                .map(|m| m.text.clone())
                .collect::<Vec<_>>(),
            ["First turn question", "First turn answer"],
            "Cut after turn/end: the anchor turn stays, nothing from turn 2's turn/start onward may come in"
        );

        let _ = std::fs::remove_dir_all(&root);
    }

    /// The anchor turn has no `turn/end` (unfinished turn): `None`; never cut mid-turn, never take everything to the end.
    #[test]
    fn dsh_cut_refuses_a_turn_without_end() {
        let (root, source, _id) = fixture(4, 4, false);
        let messages = parsed_messages(&source);
        let frames = HashSet::new();

        assert_eq!(
            keep_count(&source, &anchor("Second turn question"), &messages, &frames),
            None,
            "Can't guess a cut point for an unfinished turn"
        );
        // In the same file turn 1 is complete: it must still be cuttable, so as not to conflate "the whole
        // file has no turn/end" with "only the last turn hasn't ended".
        assert_eq!(
            keep_count(&source, &anchor("First turn question"), &messages, &frames),
            Some(6)
        );

        let _ = std::fs::remove_dir_all(&root);
    }

    /// Failure cleanup: `cleanup_half_written` must remove the half-written directory **entirely** (a
    /// half-written directory would be scanned by `dsh_candidates()` as a real session), and must be idempotent
    /// when the directory doesn't exist.
    ///
    /// Why test this function directly rather than provoke a write failure: write failures can't be produced in
    /// a unit test. The only reliably triggerable failure is "the target transcript already exists", but then the
    /// target directory is necessarily non-empty and gets stopped **first** by the "already in use" check above
    /// (that path must never delete the directory, it may be someone else's stuff, see
    /// `dsh_copy_prefix_never_adopts_an_occupied_directory`). So the only remaining entry into the cleanup logic is
    /// real I/O errors (permissions, disk full), which can't be reproduced reliably in a unit test. Pinning the
    /// cleanup function directly is more meaningful than keeping an "end-to-end" test that never reaches its
    /// assertion.
    #[test]
    fn cleanup_half_written_removes_the_partial_directory() {
        let root = std::env::temp_dir().join(format!("thock-fork-dsh-cleanup-{}", uuid::Uuid::new_v4()));
        let dir = root.join(branch_session_id(&uuid::Uuid::new_v4().to_string()));
        let dest = dir.join(transcript_name(4));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(&dest, b"half").unwrap();

        cleanup_half_written(&dir, &dest);
        assert!(
            !dir.exists(),
            "Cleanup must remove the whole half-written directory (the scanner would treat the directory as a real session)"
        );

        // Idempotent: on the failure path the directory may never have been created.
        cleanup_half_written(&dir, &dest);
        assert!(!dir.exists());

        let _ = std::fs::remove_dir_all(&root);
    }

    /// Non-empty target directory → explicit error; never overwrite, and never casually delete someone else's stuff.
    #[test]
    fn dsh_copy_prefix_never_adopts_an_occupied_directory() {
        let (root, source, _id) = fixture(4, 4, true);
        let target = uuid::Uuid::new_v4().to_string();
        let dir = root.join(branch_session_id(&target));
        std::fs::create_dir_all(&dir).unwrap();
        let foreign = dir.join("someone-elses-stuff.txt");
        std::fs::write(&foreign, "keep me").unwrap();

        let error = copy_prefix(&source, &target, usize::MAX).expect_err("Must error when the directory is not empty");
        assert!(error.contains("already in use"), "{error}");
        assert_eq!(std::fs::read_to_string(&foreign).unwrap(), "keep me");

        let _ = std::fs::remove_dir_all(&root);
    }

    /// An empty directory can be reused (the previous failure was cleaned up, only the directory shell is
    /// left): success, with exactly one transcript in the directory.
    #[test]
    fn dsh_copy_prefix_reuses_an_empty_directory() {
        let (root, source, _id) = fixture(4, 4, true);
        let target = uuid::Uuid::new_v4().to_string();
        let dir = root.join(branch_session_id(&target));
        std::fs::create_dir_all(&dir).unwrap();

        let landing = copy_prefix(&source, &target, usize::MAX).unwrap();
        assert_eq!(landing.parent().unwrap(), dir);
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);

        let _ = std::fs::remove_dir_all(&root);
    }

    /// Refuse on a generation mismatch: both the file name and the header `version` are sources of truth, and
    /// guessing the wrong one would write a branch the host can't read or the app can't scan.
    #[test]
    fn dsh_copy_prefix_refuses_a_generation_mismatch() {
        // File name v3, header says 4.
        let (root, source, _id) = fixture(3, 4, true);
        let target = uuid::Uuid::new_v4().to_string();

        let error = copy_prefix(&source, &target, usize::MAX).expect_err("A generation mismatch must be an error");
        assert!(error.contains("generation"), "{error}");
        assert!(!root.join(branch_session_id(&target)).exists());

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn dsh_source_ids_accept_the_prefixed_and_bare_forms() {
        let uuid_text = "3f7a1c2e-9b44-4d18-8a55-6c0d2e7b91af";
        assert!(source_id_ok(uuid_text), "Bare uuids are accepted too");
        assert!(source_id_ok(&format!("session-{uuid_text}")));
        // Real ids are `session-<uuid>`: judging by UUID alone would lock them all out.
        assert!(!source_id_ok("session-"));
        assert!(!source_id_ok("session-not-a-uuid"));
        assert!(!source_id_ok(""));
        // Free text such as titles must never get into argv/paths.
        assert!(!source_id_ok("My forked session"));
        assert!(!source_id_ok("branch-3f7a1c2e-9b44-4d18-8a55-6c0d2e7b91af"));
    }

    /// This row in the capability table must really point to dsh's implementation (the table is the only allowlist).
    #[test]
    fn dsh_is_registered_in_the_fork_support_table() {
        let support = super::super::fork::fork_support("dsh").expect("dsh must be in the capability table");
        assert_eq!(support.engine, "dsh");
        assert!(
            support.derive_landing.is_some(),
            "dsh's landing path is derivable; file_path shouldn't be left empty at registration"
        );
        assert!((support.source_id_ok)("session-3f7a1c2e-9b44-4d18-8a55-6c0d2e7b91af"));
        assert!(!(support.source_id_ok)("not-a-session"));
    }
}
