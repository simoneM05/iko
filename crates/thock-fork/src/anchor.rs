//! Fork anchor: locates "which turn the user clicked", plus that message's source line number.
//!
//! The anchor's identity is the text digest of the **user message** — assistant rows get split
//! by `claude_flush_text`, so the text stored by the frontend is not guaranteed to equal the
//! text of the backend row.

use super::*;
/// Fork point for a mid-conversation fork: located via "that turn's user message".
///
/// Why not use the text of the clicked message itself: one assistant record is split by
/// `claude_flush_text` into several rows in `fold_rows` (on thinking / tool_use the
/// accumulated text is flushed separately first), so the text segment stored by the frontend
/// is **not guaranteed to equal** the text of the backend row. User turns have none of these
/// blocks: one `user` record maps to exactly one row with identical text.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ForkAnchor {
    /// Lowercase hex SHA-256 of the turn's user message **raw stored text** (the store's
    /// `message.text`, not the text stripped by the display layer).
    pub user_text_sha256: String,
    /// The turn's user message seq; only used to disambiguate by proximity when the text
    /// matches in several places, never part of the authoritative decision.
    ///
    /// ⚠️ It is a number **accumulated locally by the frontend**, not from the same source as
    /// the seq the backend renumbers in parse order: the frontend inserts plan-approval /
    /// Q&A cards into `messages` as local messages that take up a seq, while the parser
    /// produces no message for such records. When several identical texts are sent in a row,
    /// a drift of one or two units is enough to resolve "the middle one" to the next one. So
    /// disambiguation **prefers** `tail_occurrence` below; this is only a degraded fallback.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub seq_hint: Option<i64>,
    /// How many user messages with **exactly the same text** come after this one (index
    /// counted from the tail, 0 = the very last one).
    ///
    /// Why it is more reliable than `seq_hint`: it only depends on "the order in which the
    /// same text occurs", not on any numbering, so it is immune to seq value drift between the
    /// two sides. And the frontend's message window is **always the tail of the transcript**
    /// (history pagination inserts pages before, `load-earlier` only prepends), so "how many
    /// come after" agrees on both sides — even when only the last few pages are loaded.
    ///
    /// This assumes the UI already reflects the latest content on disk: if another client (the
    /// CLI in a terminal, another window) appends a message with the **same text** to the
    /// session before the UI refreshes, the backend counts a few more, picks the newer one,
    /// and the branch carries a few extra turns. This is a known limitation; no speculative
    /// fallback for it here.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tail_occurrence: Option<u32>,
}


/// Lowercase hex SHA-256 of the text. Must match the frontend's `src/lib/sha256.ts` byte for
/// byte: the frontend hashes the **raw text** of that user message in the store, and the
/// backend uses the same digest to locate it in the transcript. Each side has its own
/// implementation (the frontend cannot rely on `crypto.subtle` — LAN HTTP is an insecure
/// context), so a test pins the expected value for a CJK text.
pub fn text_sha256_hex(text: &str) -> String {
    use sha2::{Digest, Sha256};
    let digest = Sha256::digest(text.as_bytes());
    digest.iter().map(|b| format!("{b:02x}")).collect()
}


/// Index of the anchor hit in `parsed`: role is user and the text digest matches; with
/// several hits, pick the closest to `seq_hint`, or without a hint the last one (the most
/// recent turn).
///
/// Shared by both engines: the cut algorithms are **deliberately different** (Claude cuts at
/// the next user row, Codex at the turn boundary), but "which message is the anchor" must have
/// exactly one criterion; the turn number is derived from here by `anchor_turn`, and both cut
/// functions only consume that turn number.
///
/// Distance uses `abs_diff` rather than `(a - b).abs()`: `seq_hint` comes from the frontend
/// and can also be sent by the Web bridge, so its value is unconstrained — an extreme value
/// like `i64::MIN` would overflow `i64 - i64`, panicking in dev/test and wrapping in release to
/// pick the wrong duplicate turn.
///
/// Digests are always lowercased before comparing: the shape check allows uppercase hex while
/// `text_sha256_hex` only produces lowercase; without folding it would end with "could not
/// locate that turn's message in the transcript" — reporting a caller formatting problem as a
/// transcript problem.
pub(super) fn anchor_hit_index(parsed: &[crate::history::Message], anchor: &ForkAnchor) -> Option<usize> {
    let wanted = anchor.user_text_sha256.to_ascii_lowercase();
    let matches: Vec<usize> = parsed
        .iter()
        .enumerate()
        .filter(|(_, m)| m.role == "user" && text_sha256_hex(&m.text) == wanted)
        .map(|(i, _)| i)
        .collect();
    let hit = match matches.as_slice() {
        [] => None,
        [only] => Some(*only),
        many => {
            // **Preferred**: same-text index counted from the tail (0 = the last one). It only
            // depends on "the order the same text occurs in", not on either side's seq
            // numbering, so it is immune to frontend seq drift — when several "continue"
            // messages are sent in a row, clicking the middle one no longer resolves to the
            // last. The frontend window is always the tail of the transcript (history
            // pagination inserts pages before), so this index agrees on both sides
            // (assumptions and limits in the field comment).
            let by_tail = anchor
                .tail_occurrence
                .map(|tail| tail as usize)
                .filter(|tail| *tail < many.len())
                .map(|tail| many[many.len() - 1 - tail]);
            // Degraded: old frontends without tail_occurrence go by seq proximity (on a tie,
            // the earlier one).
            by_tail.or_else(|| match anchor.seq_hint {
                // `min_by_key` returns the **first** minimum: on a tie the earlier one (parse
                // order) wins, consistent with "disambiguate by proximity", and it keeps the
                // cut for the same input stable and reproducible.
                Some(hint) => Some(
                    many.iter()
                        .copied()
                        .min_by_key(|i| parsed[*i].seq.abs_diff(hint))
                        .unwrap_or(many[many.len() - 1]),
                ),
                None => Some(many[many.len() - 1]),
            })
        }
    };
    log_anchor_drift(parsed, anchor, hit, &matches);
    hit
}

/// Observability probe for "disambiguate by proximity": logs one line **on every fork**, to
/// measure the drift between the frontend seq and the backend parsed seq.
///
/// Why it is needed: `seq_hint` is **accumulated locally** by the frontend
/// (`seq: lastSeq + 1 + i` in `session-utils.ts`), while the backend here **renumbers** in
/// parse order. The two only line up at the moment history is loaded (history comes through
/// `reader.rs` with the backend's seq), and evolve independently afterwards: the frontend
/// inserts plan-approval / Q&A cards into `messages` as local messages that take up a seq,
/// while the parser produces no message for such records.
///
/// **How to read this log line** (important: `drift` is computed against the **picked** one,
/// not the real drift):
///
/// Let two same-text messages have backend seqs `P1 < P2`, gap `G = P2-P1`, real drift
/// `d = hint - P_intended` (`P_intended` is the one the user **clicked**). The selection rule
/// is "smallest distance, earlier on a tie", so:
///
/// | User clicked | Condition for picking the other one | Log shows |
/// |---|---|---|
/// | `P1` (earlier) | `d > G/2` (frontend too high pushes it past the midpoint) | `drift = d - G` (**negative**, `\\|drift\\| < G/2`) |
/// | `P2` (later) | `d < -G/2` (frontend too low pulls it past the midpoint) | `drift = d + G` (**positive**, `< G/2`) |
///
/// In other words: **it can cut wrong in both directions**, and when it does `|drift|` is
/// always below `G/2` — so "small drift" **does not mean safe**; it is exactly what a possible
/// wrong cut looks like. The reliable signal is where `hint` falls within `seqs=[...]`:
///   - `hint` right next to one candidate (`|drift| ≪ G`) → almost certainly picked right;
///   - `|drift|` close to `G/2` (especially `hint` right between two candidates) → **possibly
///     a coin flip**; review that sample by hand (look at `hint` together with `seqs`, and
///     compare with which turn the user clicked in the UI).
///   - With `hits=1` no ambiguity is involved, and `drift` is a clean sample of the **real
///     drift** (the most valuable data to collect): it equals exactly "how many more seqs the
///     frontend counted than the backend".
///
/// Logs only numbers and candidate seqs, **never any user text**.
fn log_anchor_drift(
    parsed: &[crate::history::Message],
    anchor: &ForkAnchor,
    hit: Option<usize>,
    matches: &[usize],
) {
    // Candidate seqs are taken from a window **around the hit**: a repeated short prompt can
    // match six or more times in a long session, and printing only the earliest few would put
    // `parsed_seq` outside the printed `seqs`, losing the gap needed to interpret it.
    let seqs = {
        const WINDOW: usize = 6;
        let window: &[usize] = if matches.len() <= WINDOW {
            matches
        } else {
            let pos = hit
                .and_then(|h| matches.iter().position(|i| *i == h))
                .unwrap_or(matches.len() - 1);
            let start = pos.saturating_sub(WINDOW / 2).min(matches.len() - WINDOW);
            &matches[start..start + WINDOW]
        };
        window
            .iter()
            .map(|i| parsed[*i].seq.to_string())
            .collect::<Vec<_>>()
            .join(",")
    };
    let hits = matches.len();
    match (hit, anchor.seq_hint) {
        (Some(index), Some(hint)) => {
            let parsed_seq = parsed[index].seq;
            if hits > 1 {
                eprintln!(
                    "[fork][anchor] hits={hits} picked_by={} tail={:?} hint={hint} parsed_seq={parsed_seq} drift={} seqs=[{seqs}]",
                    if anchor.tail_occurrence.is_some() { "tail" } else { "seq" },
                    anchor.tail_occurrence,
                    hint.saturating_sub(parsed_seq)
                );
            } else {
                eprintln!(
                    "[fork][anchor] hits={hits} hint={hint} parsed_seq={parsed_seq} drift={}",
                    hint.saturating_sub(parsed_seq)
                );
            }
        }
        (Some(index), None) => eprintln!(
            "[fork][anchor] hits={hits} hint=- parsed_seq={} drift=-",
            parsed[index].seq
        ),
        (None, hint) => {
            eprintln!("[fork][anchor] hits={hits} hint={hint:?} hit=none")
        }
    }
}


/// **0-based index** of the anchor turn: how many user messages precede the hit message.
///
/// All three engines' cut functions start from here (hit criterion in `anchor_hit_index`);
/// they differ only in "how to get the cut from this index" — Claude takes the **source line**
/// of the `n+1`-th user record, Codex looks forward from the anchor row for the first
/// end-of-turn marker (`task_complete` / `turn_aborted`), dsh looks forward for the first
/// `turn/end`. This "which turn is the anchor" reasoning is written only once: with two copies,
/// any change to one would make the engines disagree on "the same turn".
/// Visibility: `pub(crate)` lets the sibling `fork_dsh` reuse it (re-exported via `mod.rs`);
/// the scope should still stay within `engine` — **do not** start a second "which turn is
/// the anchor" criterion elsewhere.
pub(crate) fn anchor_turn(parsed: &[crate::history::Message], anchor: &ForkAnchor) -> Option<usize> {
    let hit = anchor_hit_index(parsed, anchor)?;
    Some(parsed.iter().take(hit).filter(|m| m.role == "user").count())
}


/// **Record-level cut** for a mid-conversation fork: keep the first N records of the source
/// file.
///
/// Semantics (design doc §3.3 / §3.4): cut = the starting line of the first user record
/// **after the anchor turn**, i.e. where "this turn ends and the next begins" — the branch
/// **includes** the turn the user clicked (clicking "Ask a math question" → the branch has this
/// turn + everything before it) and nothing after it. Since it cuts at "the next user row", it
/// necessarily lands on a complete turn boundary: the first user record after the anchor turn
/// is the start of the next turn.
///
/// Returning `None` means the anchor did not match (the file was modified externally, or the
/// text does not match) — callers must report an explicit error, never degrade to "take the
/// last one".
///
/// The cut may **only** come from the extractor pipeline (`history::user_row_lines`: line
/// numbers and user messages come from the same source, in the same pass). Any separate
/// "which user record is it" criterion would inevitably diverge from the extractor: it
/// disagrees with the extractor's visibility rules in three places — local command stdout,
/// skill command envelopes, image-only turns — shifting the whole cut by N turns; in the
/// extreme it lands inside CLI chrome and the branch contains not a single turn of
/// conversation. Do not reattach a second criterion.
pub(super) fn fork_keep_count(
    path: &Path,
    anchor: &ForkAnchor,
    parsed: &[crate::history::Message],
    accepted_frames: &std::collections::HashSet<String>,
) -> Option<usize> {
    // Which user message the anchor turn is (criterion in `anchor_turn`).
    let user_ordinal = anchor_turn(parsed, anchor)?;

    let file = std::fs::File::open(path).ok()?;
    let lines =
        crate::history::user_row_lines("claude", std::io::BufReader::new(file), accepted_frames);
    // Cut at the line of the user record **after the anchor turn**: the branch **includes**
    // the turn the user clicked (the "Ask a math question" turn + everything before it)
    // instead of excluding it.
    // `user_row_lines` carries a trailing sentinel, so when the anchor turn is the last one
    // this yields the whole file.
    lines.get(user_ordinal + 1).copied()
}


/// Record-level cut for Codex. Unlike Claude, Codex must cut on a **complete turn**
/// boundary: its turns are wrapped by `event_msg` `task_started` … `task_complete`, and
/// non-conversation records (`turn_context` / `token_count`) are scattered inside a turn.
/// Using "the line of the n-th user record" directly would cut into the middle of a turn,
/// leaving a partial turn with no end marker.
///
/// Two steps, each relying on **a single** criterion:
/// 1. **Which line** the anchor user message, or its last imported background notification,
///    sits on — from `codex_fork_lines`, which goes through the same extractor +
///    `normalize_extracted_row` pipeline as `parse_session_file`.
///    ⚠️ Do not count raw lines with `codex_line_is_visible_user` instead: it only checks "is
///    there text or an image", without normalization, so injected rows the extractor drops,
///    like `# AGENTS.md instructions` / `<environment_context>` / `<skill>`, are still
///    counted, `users_seen` exceeds the anchor index, and the cut moves one turn earlier —
///    the branch silently loses the turn the user clicked (regression test
///    `hidden_context_rows_must_not_shift_the_cut`).
/// 2. From the anchor line forward, find **this turn's end marker**: `task_complete`, or
///    `turn_aborted` written on user interruption. Looking only at `task_complete` would make
///    an interrupted turn search on to the next turn's marker, and the branch would carry one
///    extra turn (regression test `an_aborted_anchor_turn_must_not_pull_in_the_next_turn`).
pub(super) fn fork_keep_count_codex(
    path: &Path,
    anchor: &ForkAnchor,
    parsed: &[crate::history::Message],
    accepted_frames: &std::collections::HashSet<String>,
) -> Option<usize> {
    // The anchor is "which **visible user message**" (0-based) — the only hit criterion is
    // `anchor_turn`, whose visibility rules are the parser's, the same source as the line
    // numbers in step 1 below.
    let anchor_user_ordinal = anchor_turn(parsed, anchor)?;

    let file = std::fs::File::open(path).ok()?;
    let user_lines =
        crate::history::codex_fork_lines(std::io::BufReader::new(file), accepted_frames);
    // Source line of the anchor message. The `usize::MAX` sentinel is only reached when the
    // anchor index exceeds the number of visible user messages, and `anchor_turn`'s index is
    // always in range, so it is never returned here.
    let anchor_line = *user_lines.get(anchor_user_ordinal)?;
    if anchor_line == usize::MAX {
        return None;
    }

    // Second pass only looks for the end-of-turn marker: scan from the anchor line (markers
    // before the anchor belong to earlier turns).
    let file = std::fs::File::open(path).ok()?;
    use std::io::BufRead;
    for (index, line) in std::io::BufReader::new(file).lines().enumerate() {
        if index < anchor_line {
            continue;
        }
        let Ok(line) = line else { continue };
        let Some(value) = parse_json_line(&line) else {
            continue;
        };
        if codex_line_ends_turn(&value) {
            let cut = index + 1;
            // When the anchor is the last turn the whole file is carried over — aligned with
            // the Claude side as `usize::MAX` (i.e. `at_tip`). Otherwise the same "fork from
            // the last turn" would return different plans on different engines: the file is
            // identical, yet `at_tip` is false and there is an extra `keepRecords`, so any
            // later consumer would reach contradictory conclusions.
            let has_later_user = user_lines
                .iter()
                .any(|line| *line != usize::MAX && *line > index);
            return Some(if has_later_user { cut } else { usize::MAX });
        }
    }
    // The anchor turn has no end marker yet (still running), or the transcript was truncated:
    // don't guess, report a location failure. The UI only offers forking on finalized rows, so
    // normally this is never reached.
    None
}


/// Whether a Codex line marks **the end of a turn**.
///
/// Two sources, both required:
/// - `event_msg/task_complete`: normal completion.
/// - `event_msg/turn_aborted`: user interruption (Esc). An interrupted turn **is still a
///   complete turn** — it is on disk, visible in the UI, and the user may well want to fork
///   from it. Recognizing only `task_complete` would make an anchor on an interrupted turn
///   search on to the next turn's marker, and the branch would carry one extra turn.
pub(super) fn codex_line_ends_turn(value: &serde_json::Value) -> bool {
    if value.get("type").and_then(serde_json::Value::as_str) != Some("event_msg") {
        return false;
    }
    matches!(
        value
            .get("payload")
            .and_then(|p| p.get("type"))
            .and_then(serde_json::Value::as_str),
        Some("task_complete") | Some("turn_aborted")
    )
}


/// Regression tests for the Codex cut.
///
/// Both correspond to real defects (reproduced with temporary tests during code review):
/// - Injected rows (`# AGENTS.md instructions` / `<environment_context>` / `<skill>`) are
///   dropped by the extractor's normalization, but they **are** `response_item`s with
///   `role=user`. Counting by "is the raw line a user line" includes them in the turn count,
///   `users_seen` exceeds the anchor index, the cut moves one turn earlier, and the turn the
///   user clicked disappears.
/// - `turn_aborted` (user pressed Esc) is also a turn end. Recognizing only `task_complete`,
///   an anchor on an interrupted turn searches on to the **next** turn's end marker, and the
///   branch carries one whole extra turn.
///
/// Assertions are on "which messages the branch has once re-parsed", not on intermediate
/// values: only what the user can see counts.
#[cfg(test)]
mod codex_cut_tests {
    use super::*;
    use std::collections::HashSet;

    const META: &str = r#"{"type":"session_meta","payload":{"id":"src"}}"#;
    const AGENTS: &str = r##"{"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"# AGENTS.md instructions for /tmp/ws\n\n<INSTRUCTIONS>rules</INSTRUCTIONS>"}]}}"##;
    const ENV: &str = r#"{"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"<environment_context>\n  <cwd>/tmp/ws</cwd>\n</environment_context>"}]}}"#;
    const START: &str = r#"{"type":"event_msg","payload":{"type":"task_started"}}"#;
    const DONE: &str = r#"{"type":"event_msg","payload":{"type":"task_complete"}}"#;
    const ABORT: &str = r#"{"type":"event_msg","payload":{"type":"turn_aborted"}}"#;

    fn msg(role: &str, kind: &str, text: &str) -> String {
        format!(
            r#"{{"type":"response_item","payload":{{"type":"message","role":"{role}","content":[{{"type":"{kind}","text":"{text}"}}]}}}}"#
        )
    }

    /// Cuts the prefix at `fork_keep_count_codex`'s cut, then reads it back with **ordinary
    /// parsing**.
    fn branch_messages(lines: &[&str], anchor_text: &str) -> Vec<String> {
        let dir = std::env::temp_dir().join(format!("thock-codex-cut-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let source = dir.join("rollout-src.jsonl");
        std::fs::write(&source, lines.join("\n") + "\n").unwrap();
        let parsed =
            crate::history::parse_session_file("codex", &source, &HashSet::new()).unwrap().messages;
        let anchor = ForkAnchor {
            user_text_sha256: text_sha256_hex(anchor_text),
            seq_hint: None,
            tail_occurrence: None,
        };
        let keep = fork_keep_count_codex(&source, &anchor, &parsed, &HashSet::new())
            .expect("should be able to locate the anchor turn");
        let branch = dir.join("rollout-branch.jsonl");
        let body: String = lines.iter().take(keep).map(|line| format!("{line}\n")).collect();
        std::fs::write(&branch, body).unwrap();
        let out = crate::history::parse_session_file("codex", &branch, &HashSet::new())
            .unwrap()
            .messages
            .iter()
            .map(|m| format!("{}:{}", m.role, m.text))
            .collect();
        let _ = std::fs::remove_dir_all(&dir);
        out
    }

    /// Injected rows must not change the count of "which visible user message the anchor is".
    #[test]
    fn hidden_context_rows_do_not_shift_the_cut() {
        let (q1, a1) = (msg("user", "input_text", "Q1"), msg("assistant", "output_text", "A1"));
        let (q2, a2) = (msg("user", "input_text", "Q2"), msg("assistant", "output_text", "A2"));
        let (q3, a3) = (msg("user", "input_text", "Q3"), msg("assistant", "output_text", "A3"));
        let lines = [
            META, AGENTS, ENV, START, &q1, &a1, DONE, START, &q2, &a2, DONE, START, &q3, &a3, DONE,
        ];
        // Defect symptom: the branch only has ["user:Q1","assistant:A1"]; the Q2 turn the user
        // clicked is lost entirely.
        assert_eq!(
            branch_messages(&lines, "Q2"),
            ["user:Q1", "assistant:A1", "user:Q2", "assistant:A2"]
        );
    }

    #[test]
    fn codex_import_fork_includes_background_followup_before_next_prompt() {
        let first = r#"{"type":"event_msg","payload":{"type":"task_started","turn_id":"external-import-turn-1"}}"#;
        let followup = r#"{"type":"event_msg","payload":{"type":"task_started","turn_id":"external-import-turn-2"}}"#;
        let notice = msg("user", "input_text", "<task-notification><task-id>bg1</task-id><status>completed</status><summary>done</summary></task-notification>");
        let lines = [
            META, first, &msg("user", "input_text", "Q1"), &msg("assistant", "output_text", "waiting"), DONE,
            followup, &notice, &msg("assistant", "output_text", "finished"), DONE,
            START, &msg("user", "input_text", "Q2"), DONE,
        ];
        assert_eq!(
            branch_messages(&lines, "Q1"),
            ["user:Q1", "assistant:waiting", "tool:task_notification", "assistant:finished"]
        );
    }

    /// An interrupted turn is a complete turn: the cut must stop at its `turn_aborted`, not go
    /// past it.
    #[test]
    fn an_aborted_anchor_turn_does_not_pull_in_the_next_turn() {
        let q1 = msg("user", "input_text", "Q1");
        let (q2, a2) = (msg("user", "input_text", "Q2"), msg("assistant", "output_text", "A2"));
        let lines = [META, START, &q1, ABORT, START, &q2, &a2, DONE];
        let branch = branch_messages(&lines, "Q1");
        assert_eq!(branch, ["user:Q1"]);
    }

    /// The anchor is the last turn and that turn was interrupted: this is a valid cut (= the
    /// whole file); it must not report a location failure just because "no `task_complete`
    /// was found".
    #[test]
    fn an_aborted_last_turn_is_a_valid_cut() {
        let q1 = msg("user", "input_text", "Q1");
        let lines = [META, START, &q1, ABORT];
        assert_eq!(branch_messages(&lines, "Q1"), ["user:Q1"]);
    }
}

