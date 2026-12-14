//! Branch titles: numbering, stacking and length cap for `<source session's current name> (fork #N)`.

/// Branch number suffix. **Language-neutral** (a rule set by the user): `(fork #1)` is not
/// translated, so it does not need to go through `src/i18n` and the backend can build it
/// directly — which also fixes the "localized suffix showing up in the other UI language" problem.
///
/// The building here and the parsing in `fork_sibling_number` must be exact inverses; both
/// share this set of constants.
pub(super) const FORK_MARK: &str = " (fork #";

pub(super) const FORK_MARK_END: char = ')';


/// Separator between suffix segments, i.e. the space between the root name and the suffix chain.
pub(super) const FORK_SUFFIX_SEP: char = ' ';


/// Elision marker: placed **between the root name and the suffix chain**
/// (`A … (fork #4) (fork #5)`), meaning "earlier branch segments are no longer in the name".
/// Without it, an elided name looks as if it had always been that short.
pub(super) const FORK_ELISION_MARK: char = '…';


/// Character cap for a branch title (product decision).
///
/// Counted in **characters**, not bytes: titles are often CJK, and cutting by bytes would
/// split a character in half (same reasoning as in `history::truncate_chars`).
pub(super) const MAX_FORK_TITLE_CHARS: usize = 80;


/// Maximum number of segments kept in the suffix chain (product decision): deeper forks keep
/// only the **newest** few segments and drop the older ones. Capping the segment count is what
/// guarantees `MAX_FORK_TITLE_CHARS` a fixed minimum left for the root name.
pub(super) const MAX_FORK_SUFFIX_SEGMENTS: usize = 5;


/// Branch title: `<source session's current name> (fork #N)`, N = 1 + the highest number among
/// the current **sibling branches**.
///
/// All four rules are product decisions; do not "conveniently" revert to the lowest free number
/// or drop the cap in a later refactor:
/// - **Append to the source session's current name, never strip anything from it**: forking a
///   branch yields `A (fork #1) (fork #1)` — so the lineage is visible in the name. The name
///   does not grow without bound: the segment cap, the 80-character budget and where the
///   elision marker goes all live in `capped_fork_title`.
/// - **`max+1`, not the lowest free number**: with siblings {#1, #3} the next one is **#4**; the
///   missing #2 is deliberately not reused — numbers the user remembers must not be silently
///   recycled.
/// - The sibling set **follows the current names** (renaming only touches `custom_title`): once
///   a numbered branch is renamed it is no longer a sibling and the number space shrinks
///   accordingly; that is the natural consequence of "take the max of the current set".
/// - Siblings are matched against the **full stored parent name** (including any `…` left by
///   the cap), without any "cleanup": numbers must map one-to-one to the name shown in the
///   sidebar.
///
/// Recomputed on every fork, never cached: correctness of the number depends only on the names
/// in the table right now; a cache would introduce a second source of truth.
pub(super) fn next_fork_title(
    db: &crate::db::Db,
    engine: &str,
    source_title: &str,
) -> Result<String, String> {
    // Fallback for empty names: the `title` column may be an empty string (that is what the
    // scanner writes when it backfills rows), and a name starting with a space like
    // `" (fork #1)"` is unrecognizable in the sidebar.
    let parent = match source_title.trim() {
        "" => "Session",
        name => name,
    };
    let taken = taken_titles(db, engine)?;
    // ⚠️ Siblings are matched against the **full stored parent name** (`parent` as-is,
    // including any `…`), not a "cleaned up" version with the root split out:
    // `fork_sibling_number` requires whole-string equality, so if the parent name took another
    // shape the sibling set would change with it, and the numbers would drift apart from the
    // name actually shown in the sidebar — one thing cannot have two criteria.
    let sibling_max = taken
        .iter()
        .filter_map(|name| fork_sibling_number(parent, name))
        .max()
        .unwrap_or(0);
    // Start at `max+1`: normally this returns on the first try. Searching further only covers
    // two edge cases, both of the "two sessions with the same name, indistinguishable in the
    // sidebar" kind:
    //   1. Some session's **effective name** happens to equal the name we are about to emit
    //      (typically a session whose first user message was literally `A (fork #1)`, so its
    //      derived title is exactly that name);
    //   2. **The cap collapsed two different parent names into the same string** (the roots
    //      truncated to the same prefix, or the suffix chains elided to the same 5 segments) —
    //      then there is only one candidate string and only the number can disambiguate it.
    // This is **not** a regression to the "lowest free number" rule: the starting point is
    // always the sibling max + 1.
    for n in (sibling_max + 1)..=9999u32 {
        let candidate = capped_fork_title(parent, n);
        if !taken.contains(&candidate) {
            return Ok(candidate);
        }
    }
    // 9999 is only a defensive upper bound: reaching it means something is wrong with the title
    // space, so fail explicitly instead of looping forever.
    Err("Branch number space exhausted".into())
}


/// Text of one suffix segment (**without** the separating space): `(fork #N)`.
///
/// Built from `FORK_MARK` minus its leading space: building and the parsing in
/// `fork_sibling_number` share the same constants; two separate literals would drift apart
/// sooner or later (the two must be exact inverses).
pub(super) fn fork_suffix_segment(number: u32) -> String {
    format!("{}{number}{FORK_MARK_END}", FORK_MARK.trim_start())
}


/// Parent name → `(root name, trailing (fork #k) suffix chain)`, chain ordered oldest to newest.
///
/// The only criterion is `fork_sibling_number`; this function merely **guesses** the cut point
/// (the last `" (fork #"`) and lets that function decide whether it counts: for shapes like
/// `(fork #x)` or `(fork #)` it returns `None` and the chain stops there — that segment stays
/// in the root (the root of `A (fork #x) (fork #1)` is `A (fork #x)`) instead of being dropped
/// as a segment. There must be no second "what counts as a suffix" criterion: two criteria for
/// the same thing will inevitably classify the same suffix two different ways.
pub(super) fn split_fork_suffixes(parent: &str) -> (&str, Vec<&str>) {
    let mut segments = Vec::new();
    let mut rest = parent;
    while let Some(start) = rest.rfind(FORK_MARK) {
        let head = &rest[..start];
        if fork_sibling_number(head, rest).is_none() {
            break;
        }
        // `start` points at the leading space of `FORK_MARK` (1 byte); +1 is the `(`.
        segments.push(&rest[start + 1..]);
        rest = head;
    }
    segments.reverse();
    (rest, segments)
}


/// Strips the elision marker at the **end** of the root name, returning
/// `(root name, did it have the marker)`.
///
/// Only a trailing `…` is recognized: this module only ever inserts the marker between the
/// root and the suffix chain. Stripping it keeps things idempotent — forking an already-elided
/// branch does not produce `A … … (fork #…)`; and "did it have the marker" must be carried
/// back, otherwise further forks would silently erase "earlier segments were dropped" from the
/// name.
pub(super) fn strip_elision_marker(root: &str) -> (&str, bool) {
    let trimmed = root.trim_end();
    match trimmed.strip_suffix(FORK_ELISION_MARK) {
        Some(rest) => (rest.trim_end(), true),
        None => (trimmed, false),
    }
}


/// Builds one candidate title within the caps: `<root> [ … ] <suffix chain> (fork #N)`.
///
/// Both product rules live here (`next_fork_title` only picks N):
/// - **Segment cap**: after appending the new segment, if the suffix chain exceeds 5 segments
///   only the **newest** 5 are kept, older ones are dropped, and a `…` is inserted after the
///   root to make the elision visible. Capping the segment count is what guarantees
///   `MAX_FORK_TITLE_CHARS` a fixed minimum left for the root name.
/// - **Character budget**: the whole title is at most 80 characters (including the elision
///   marker and the whole suffix chain); any excess is absorbed by the **root name**. Under the
///   segment cap the suffix chain is at most 5 segments (about 11 characters each) and always
///   fits, so only the root can be cut; the `…` and the suffix chain form the **fixed tail**,
///   and truncation only touches the root — a marker that gets cut off would have been
///   inserted for nothing.
///
/// **When the root is truncated a visible `…` must be left** (same convention as `git.rs`
/// inserting an explicit truncation marker when cutting a diff: every truncation leaves a
/// trace). `history::truncate_chars` itself is silent (`chars().take(max)`, no hint at all);
/// calling only that would cut `Math Problems (Vol. 1)` down to `Math Problems` — which reads
/// as a complete title, and the user cannot tell it was cut.
///
/// But when the tail **already** carries a `…` (earlier segments were dropped) another one
/// **must not** be added: two ellipses in one title make it unclear which part was elided. In
/// that case the 1 character is **not reserved** either — reserving it without inserting the
/// marker would leave the string exactly 1 character short of the budget (only 79 of 80 used),
/// so budget and actual length would disagree. So whether to reserve depends only on
/// `add_marker`: deduct it only when actually inserting.
///
/// Truncates by **characters** (reusing `history::truncate_chars`), not bytes: titles are often
/// CJK, and cutting by bytes would split a character in half.
pub(super) fn capped_fork_title(parent: &str, number: u32) -> String {
    // Splitting and appending segments both operate on the **full parent name**, the same
    // string the sibling criterion (`next_fork_title`) looks at; this only decides "what the
    // built candidate looks like".
    let (root, mut segments) = split_fork_suffixes(parent);
    let (root, had_marker) = strip_elision_marker(root);
    let new_segment = fork_suffix_segment(number);
    segments.push(new_segment.as_str());
    let elided = segments.len() > MAX_FORK_SUFFIX_SEGMENTS;
    if elided {
        // The **oldest** segments are dropped (`drain` starts from the front); the new segment
        // is always kept.
        segments.drain(..segments.len() - MAX_FORK_SUFFIX_SEGMENTS);
    }
    // Whether to insert the marker: segments were dropped this time, or were already dropped
    // before (the parent's root carries a `…`). Both mean "earlier branch segments are no longer
    // in the name"; otherwise no marker, so the name never gains a stray ellipsis.
    let marker = elided || had_marker;
    // Tail = elision marker + whole suffix chain. **Build** it first, then measure it: the
    // character budget minus the tail all goes to the root (`saturating_sub` is just defensive;
    // under the segment cap the tail is at most about 62 characters).
    let mut tail = String::new();
    if marker {
        tail.push(FORK_SUFFIX_SEP);
        tail.push(FORK_ELISION_MARK);
    }
    for segment in segments.iter().copied() {
        tail.push(FORK_SUFFIX_SEP);
        tail.push_str(segment);
    }
    let budget = MAX_FORK_TITLE_CHARS.saturating_sub(tail.chars().count());
    // Will the budget cut the root: `truncate_chars` trims first and then compares lengths, so
    // measure with the **same yardstick** here (it gives no hint itself; only the caller can
    // tell whether it cut). Note this step depends only on the budget and is separate from
    // "should a marker be inserted" — that also depends on whether the tail has a marker.
    let root_cut = root.trim().chars().count() > budget;
    // The root's own `…` is inserted only when "the root really was cut and the tail has no
    // marker yet" (inserting another one when the tail already has it would put two ellipses in
    // one title, making it unclear which part was elided). **The reserved 1 character goes with
    // it**: reserving without inserting would leave the string exactly 1 character short (only
    // 79 of 80 used).
    let add_marker = root_cut && !marker;
    let root_budget = budget.saturating_sub(usize::from(add_marker));
    let root = crate::history::truncate_chars(root, root_budget);
    let root = root.trim_end();
    // If the budget squeezes the root down to nothing (only possible with absurdly long
    // user-made numbers), the concatenation above would leave a leading space — such a name is
    // unrecognizable in the sidebar, same reasoning as the empty-name fallback.
    if root.is_empty() {
        return tail.trim_start().to_string();
    }
    if add_marker {
        return format!("{root}{FORK_ELISION_MARK}{tail}");
    }
    format!("{root}{tail}")
}


/// Branch number of `name` relative to the source session's current name `source_name`: `name`
/// counts as a sibling only if it is **exactly equal** to `<source_name> (fork #k)`; otherwise
/// returns `None`.
///
/// ⚠️ **Never turn this into a prefix check** (`name.starts_with("<source name> (fork #")`). The
/// grandchild `A (fork #1) (fork #1)` also starts with `A (fork #`; a prefix check would count
/// grandchildren as siblings of `A`, so `A`'s next branch would get `(fork #3)` instead of
/// `(fork #2)`. Another instance of "two criteria for the same thing", which is why a test pins
/// it down (`fork_numbers_do_not_count_grandchildren_as_siblings`).
pub(super) fn fork_sibling_number(source_name: &str, name: &str) -> Option<u32> {
    let digits = name
        .strip_prefix(source_name)?
        .strip_prefix(FORK_MARK)?
        .strip_suffix(FORK_MARK_END)?;
    // Empty strings, signs and non-ASCII digits never count: `from_str` itself only accepts
    // digits but also takes a leading `+` (`"+1".parse::<u32>()` succeeds), and `+1` is not a
    // shape we ever build ourselves.
    if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    digits.parse().ok()
}


/// **Effective names** of all sessions for this engine (`custom_title` if non-empty, otherwise
/// the derived title; each session contributes at most one value).
///
/// The numbering rule consumes only this set: the name is the session's current **identity**,
/// so the two columns must first be folded into one name by the same criterion (the one
/// `resolve_fork_plan` uses to pick the source name). Inserting both columns separately would
/// give one session two names in the set, and a branch number left over in `title` would
/// reserve numbers on the user's behalf (showing up as `#1 → #3 → #4`).
pub(super) fn taken_titles(
    db: &crate::db::Db,
    engine: &str,
) -> Result<std::collections::HashSet<String>, String> {
    let conn = db.0.lock();
    let mut stmt = conn
        .prepare("SELECT custom_title, title FROM sessions WHERE engine = ?1")
        .map_err(|e| format!("Could not read the session titles: {e}"))?;
    let rows = stmt
        .query_map([engine], |row| {
            Ok((
                row.get::<_, Option<String>>(0)?,
                row.get::<_, Option<String>>(1)?,
            ))
        })
        .map_err(|e| format!("Could not read the session titles: {e}"))?;
    let mut out = std::collections::HashSet::new();
    for row in rows {
        let (custom, derived) = row.map_err(|e| format!("Could not read the session titles: {e}"))?;
        // Each row contributes **one** effective name, by exactly the same criterion
        // `resolve_fork_plan` uses for the source name (an empty / whitespace-only
        // `custom_title` does not count as a rename).
        let name = custom
            .filter(|t| !t.trim().is_empty())
            .or(derived)
            .unwrap_or_default();
        out.insert(name);
    }
    Ok(out)
}

