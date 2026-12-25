//! Search in a workspace: file names by fuzzy match (nucleo) over the file
//! index, and the lines that contain a text (ripgrep's libraries). Paths come
//! back relative to the folder searched, with "/" separators, like the index:
//! the frontend joins them to its own root, so a file reached through a
//! symlinked root keeps one identity.

use std::cmp::Reverse;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use grep_matcher::Matcher as _;
use grep_regex::{RegexMatcher, RegexMatcherBuilder};
use grep_searcher::{BinaryDetection, Searcher, SearcherBuilder, Sink, SinkMatch};
use nucleo_matcher::pattern::{AtomKind, CaseMatching, Normalization, Pattern};
use nucleo_matcher::{Config, Matcher, Utf32Str};
use parking_lot::Mutex;
use serde::Serialize;

use crate::files::{ensure_allowed, list_file_index_blocking};

const MAX_HITS: usize = 200;
/// One file (a lock file, a log) must not take every place in the list.
const MAX_HITS_PER_FILE: usize = 20;
const MAX_MATCHES_PER_LINE: usize = 20;
const MAX_FILE_BYTES: u64 = 4 * 1024 * 1024;
const MAX_FILES: usize = 200_000;
const MAX_NAMES: usize = 30;
/// Characters of a line sent to the UI, and kept before its first match.
const SNIPPET_CHARS: usize = 200;
const SNIPPET_LEAD: usize = 24;
/// Every key typed asks for names: the index is walked once per burst.
const NAME_INDEX_TTL: Duration = Duration::from_secs(5);
/// What a search answers when a newer one of the same client replaced it.
pub const CANCELLED: &str = "SEARCH_CANCELLED";

/// A piece of a string to highlight, in UTF-16 units: `[from, to)`.
type Span = [u32; 2];

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub rel: String,
    pub line: u64,
    pub text: String,
    pub matches: Vec<Span>,
}

#[derive(Serialize, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TextSearch {
    pub hits: Vec<SearchHit>,
    /// There are more lines than the ones listed.
    pub more: bool,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NameHit {
    pub rel: String,
    pub matches: Vec<Span>,
}

// ── One text search at a time per client ────────────────────────────────

struct Running {
    turn: u64,
    cancelled: Arc<AtomicBool>,
}
static RUNNING: Mutex<BTreeMap<String, Running>> = Mutex::new(BTreeMap::new());

/// A client's place in `RUNNING`; leaves it when dropped.
pub struct Turn {
    client: String,
    cancelled: Arc<AtomicBool>,
}

impl Turn {
    /// Cancels the client's running search. `turn` grows with every query:
    /// commands can start out of order, and an older one must not stop a
    /// newer one, so it starts cancelled instead.
    pub fn start(client: String, turn: u64) -> Self {
        let mut running = RUNNING.lock();
        let late = running.get(&client).is_some_and(|other| other.turn > turn);
        let cancelled = Arc::new(AtomicBool::new(late));
        if !late {
            let mine = Running { turn, cancelled: Arc::clone(&cancelled) };
            if let Some(old) = running.insert(client.clone(), mine) {
                old.cancelled.store(true, Ordering::Relaxed);
            }
        }
        Self { client, cancelled }
    }
}

impl Drop for Turn {
    fn drop(&mut self) {
        let mut running = RUNNING.lock();
        if running
            .get(&self.client)
            .is_some_and(|other| Arc::ptr_eq(&other.cancelled, &self.cancelled))
        {
            running.remove(&self.client);
        }
    }
}

// ── Lines ───────────────────────────────────────────────────────────────

/// Low on purpose: a search runs while the user types.
fn threads() -> usize {
    std::thread::available_parallelism().map_or(2, |n| n.get().clamp(1, 6))
}

/// The files worth reading, sorted by path. `.gitignore`d and hidden ones,
/// node_modules/target and the very large ones are left out.
fn searchable_files(root: &Path, cancelled: &AtomicBool) -> (Vec<PathBuf>, bool) {
    let found = Mutex::new(Vec::new());
    let files = &found;
    ignore::WalkBuilder::new(root)
        .hidden(true)
        .require_git(false)
        .follow_links(false)
        .max_filesize(Some(MAX_FILE_BYTES))
        .threads(threads())
        .filter_entry(|e| {
            !(e.file_type().is_some_and(|t| t.is_dir())
                && (e.file_name() == "node_modules" || e.file_name() == "target"))
        })
        .build_parallel()
        .run(|| {
            Box::new(move |entry| {
                if cancelled.load(Ordering::Relaxed) {
                    return ignore::WalkState::Quit;
                }
                let Ok(entry) = entry else { return ignore::WalkState::Continue };
                if entry.file_type().is_some_and(|t| t.is_file()) {
                    let mut files = files.lock();
                    if files.len() >= MAX_FILES {
                        return ignore::WalkState::Quit;
                    }
                    files.push(entry.into_path());
                }
                ignore::WalkState::Continue
            })
        });
    let mut files = found.into_inner();
    let capped = files.len() >= MAX_FILES;
    files.sort_unstable();
    (files, capped)
}

fn relative(root: &Path, path: &Path) -> String {
    path.strip_prefix(root).unwrap_or(path).to_string_lossy().replace('\\', "/")
}

fn utf16_len(text: &str) -> usize {
    text.encode_utf16().count()
}

/// The part of `line` around its first match, and where the matches are in it.
fn snippet(line: &str, found: &[(usize, usize)]) -> (String, Vec<Span>) {
    let line = line.trim_end();
    let indent = line.len() - line.trim_start().len();
    let first = found.first().map_or(indent, |m| m.0).max(indent);
    let start = line[indent..first]
        .char_indices()
        .rev()
        .nth(SNIPPET_LEAD)
        .map_or(indent, |(i, c)| indent + i + c.len_utf8());
    let end = line[start..]
        .char_indices()
        .nth(SNIPPET_CHARS)
        .map_or(line.len(), |(i, _)| start + i);
    let mut text = String::new();
    if start > indent {
        text.push('…');
    }
    let lead = utf16_len(&text);
    text.push_str(&line[start..end]);
    if end < line.len() {
        text.push('…');
    }
    let matches = found
        .iter()
        .filter(|(from, to)| *from >= start && *to <= end)
        .map(|(from, to)| {
            let at = lead + utf16_len(&line[start..*from]);
            [at as u32, (at + utf16_len(&line[*from..*to])) as u32]
        })
        .collect();
    (text, matches)
}

/// Collects the matching lines of one file.
struct FileHits<'a> {
    matcher: &'a RegexMatcher,
    rel: String,
    hits: Vec<SearchHit>,
    more: bool,
    binary: bool,
}

impl Sink for FileHits<'_> {
    type Error = std::io::Error;

    fn matched(&mut self, _: &Searcher, found: &SinkMatch<'_>) -> Result<bool, Self::Error> {
        if self.hits.len() >= MAX_HITS_PER_FILE {
            self.more = true;
            return Ok(false);
        }
        let line = String::from_utf8_lossy(found.bytes());
        let mut spans = Vec::new();
        // The matcher itself never fails (its error type is NoError).
        let _ = self.matcher.find_iter(line.as_bytes(), |m| {
            spans.push((m.start(), m.end()));
            spans.len() < MAX_MATCHES_PER_LINE
        });
        let (text, matches) = snippet(&line, &spans);
        self.hits.push(SearchHit {
            rel: self.rel.clone(),
            line: found.line_number().unwrap_or(1),
            text,
            matches,
        });
        Ok(true)
    }

    fn binary_data(&mut self, _: &Searcher, _: u64) -> Result<bool, Self::Error> {
        self.binary = true;
        Ok(false)
    }
}

/// The lines under `path` that contain `query`: literal text, any case unless
/// the query has a capital. Files in path order, whatever thread read them.
pub fn search_text_blocking(
    db: &crate::db::Db,
    path: &str,
    query: &str,
    cancelled: &AtomicBool,
) -> Result<TextSearch, String> {
    let root = ensure_allowed(path, db)?;
    let query = query.trim();
    if query.is_empty() {
        return Ok(TextSearch::default());
    }
    let matcher = RegexMatcherBuilder::new()
        .fixed_strings(true)
        .case_smart(true)
        .line_terminator(Some(b'\n'))
        .build(query)
        .map_err(|e| e.to_string())?;
    let (files, capped) = searchable_files(&root, cancelled);

    // Files are taken in order and a taken one is always finished: when the
    // workers stop, what was read is the beginning of the list, whole.
    let next = AtomicUsize::new(0);
    let count = AtomicUsize::new(0);
    let read = Mutex::new(Vec::<(usize, Vec<SearchHit>, bool)>::new());
    std::thread::scope(|scope| {
        for _ in 0..threads().min(files.len()) {
            scope.spawn(|| {
                let mut searcher = SearcherBuilder::new()
                    .line_number(true)
                    .binary_detection(BinaryDetection::quit(0))
                    .build();
                while !cancelled.load(Ordering::Relaxed) && count.load(Ordering::Relaxed) < MAX_HITS {
                    let at = next.fetch_add(1, Ordering::Relaxed);
                    let Some(file) = files.get(at) else { break };
                    let mut sink = FileHits {
                        matcher: &matcher,
                        rel: relative(&root, file),
                        hits: Vec::new(),
                        more: false,
                        binary: false,
                    };
                    // A file that went away or cannot be read has no lines.
                    if searcher.search_path(&matcher, file, &mut sink).is_err()
                        || sink.binary
                        || sink.hits.is_empty()
                    {
                        continue;
                    }
                    count.fetch_add(sink.hits.len(), Ordering::Relaxed);
                    read.lock().push((at, sink.hits, sink.more));
                }
            });
        }
    });
    if cancelled.load(Ordering::Relaxed) {
        return Err(CANCELLED.to_string());
    }
    let unread = next.load(Ordering::Relaxed) < files.len();
    let mut read = read.into_inner();
    read.sort_unstable_by_key(|(at, ..)| *at);
    let mut more = capped || unread || read.iter().any(|(_, _, more)| *more);
    let mut hits: Vec<SearchHit> = read.into_iter().flat_map(|(_, hits, _)| hits).collect();
    if hits.len() > MAX_HITS {
        hits.truncate(MAX_HITS);
        more = true;
    }
    Ok(TextSearch { hits, more })
}

// ── Names ───────────────────────────────────────────────────────────────

struct NameIndex {
    root: PathBuf,
    read_at: Instant,
    files: Arc<Vec<String>>,
}
static NAME_INDEX: Mutex<Option<NameIndex>> = Mutex::new(None);

fn indexed_files(db: &crate::db::Db, path: &str) -> Result<Arc<Vec<String>>, String> {
    // Checked on every call: a cached index must not outlive the permission.
    let root = ensure_allowed(path, db)?;
    if let Some(index) = NAME_INDEX.lock().as_ref() {
        if index.root == root && index.read_at.elapsed() < NAME_INDEX_TTL {
            return Ok(Arc::clone(&index.files));
        }
    }
    let files: Arc<Vec<String>> = Arc::new(
        list_file_index_blocking(db, path, false)?
            .into_iter()
            .filter(|entry| !entry.is_dir)
            .map(|entry| entry.rel)
            .collect(),
    );
    *NAME_INDEX.lock() = Some(NameIndex { root, read_at: Instant::now(), files: Arc::clone(&files) });
    Ok(files)
}

/// `text` for the matcher, one position per character (its own conversion
/// counts graphemes, which cannot be mapped back to the string).
fn haystack<'a>(text: &'a str, buffer: &'a mut Vec<char>) -> Utf32Str<'a> {
    if text.is_ascii() {
        return Utf32Str::Ascii(text.as_bytes());
    }
    buffer.clear();
    buffer.extend(text.chars());
    Utf32Str::Unicode(buffer)
}

/// Sorted character positions as UTF-16 ranges, neighbours joined.
fn spans(text: &str, positions: &[u32]) -> Vec<Span> {
    let mut out: Vec<Span> = Vec::new();
    let mut wanted = positions.iter().peekable();
    let mut at = 0u32;
    for (i, c) in text.chars().enumerate() {
        let next = at + c.len_utf16() as u32;
        if wanted.next_if(|p| **p as usize == i).is_some() {
            match out.last_mut() {
                Some(last) if last[1] == at => last[1] = next,
                _ => out.push([at, next]),
            }
        }
        at = next;
    }
    out
}

/// The files that match `query` best. A match inside the name always comes
/// before one that needs the folders: `readme` means README.md, not a file in
/// a folder whose letters happen to fit.
fn rank_names(files: &[String], query: &str) -> Vec<NameHit> {
    let pattern = Pattern::new(query, CaseMatching::Smart, Normalization::Smart, AtomKind::Fuzzy);
    if pattern.atoms.is_empty() {
        return Vec::new();
    }
    let mut matcher = Matcher::new(Config::DEFAULT.match_paths());
    let mut buffer = Vec::new();
    let mut ranked = Vec::new();
    for rel in files {
        let name_at = rel.rfind('/').map_or(0, |i| i + 1);
        let name = &rel[name_at..];
        let in_name = pattern.score(haystack(name, &mut buffer), &mut matcher);
        let score = match in_name {
            Some(score) => score,
            None => match pattern.score(haystack(rel, &mut buffer), &mut matcher) {
                Some(score) => score,
                None => continue,
            },
        };
        let from = if in_name.is_some() { name_at } else { 0 };
        ranked.push((in_name.is_none(), Reverse(score), name.len(), rel.len(), rel.as_str(), from));
    }
    ranked.sort_unstable();
    ranked.truncate(MAX_NAMES);
    ranked
        .into_iter()
        .map(|(_, _, _, _, rel, from)| {
            let mut positions = Vec::new();
            pattern.indices(haystack(&rel[from..], &mut buffer), &mut matcher, &mut positions);
            positions.sort_unstable();
            positions.dedup();
            let skipped = utf16_len(&rel[..from]) as u32;
            let matches = spans(&rel[from..], &positions)
                .into_iter()
                .map(|[a, b]| [a + skipped, b + skipped])
                .collect();
            NameHit { rel: rel.to_string(), matches }
        })
        .collect()
}

pub fn search_names_blocking(
    db: &crate::db::Db,
    path: &str,
    query: &str,
) -> Result<Vec<NameHit>, String> {
    if query.trim().is_empty() {
        return Ok(Vec::new());
    }
    Ok(rank_names(&indexed_files(db, path)?, query))
}

// ── Commands ────────────────────────────────────────────────────────────

/// An empty `query` only stops the client's running search.
#[cfg(feature = "tauri")]
#[tauri::command]
pub async fn search_text(
    db: tauri::State<'_, Arc<crate::db::Db>>,
    path: String,
    query: String,
    client: String,
    turn: u64,
) -> Result<TextSearch, String> {
    let db = Arc::clone(db.inner());
    let turn = Turn::start(client, turn);
    thock_core::process::runtime_handle()
        .spawn_blocking(move || search_text_blocking(&db, &path, &query, &turn.cancelled))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(feature = "tauri")]
#[tauri::command]
pub async fn search_names(
    db: tauri::State<'_, Arc<crate::db::Db>>,
    path: String,
    query: String,
) -> Result<Vec<NameHit>, String> {
    let db = Arc::clone(db.inner());
    thock_core::process::runtime_handle()
        .spawn_blocking(move || search_names_blocking(&db, &path, &query))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Workspace {
        dir: PathBuf,
        db: crate::db::Db,
    }

    impl Workspace {
        fn new(files: &[(&str, &[u8])]) -> Self {
            let dir = std::env::temp_dir().join(format!("thock-search-test-{}", uuid::Uuid::new_v4()));
            for (rel, bytes) in files {
                let file = dir.join("ws").join(rel);
                std::fs::create_dir_all(file.parent().unwrap()).unwrap();
                std::fs::write(file, bytes).unwrap();
            }
            let db = crate::db::Db::open_at(&dir.join("test.db")).unwrap();
            let this = Self { dir, db };
            this.db.add_granted_root(&this.root()).unwrap();
            this
        }
        fn root(&self) -> String {
            self.dir.join("ws").to_string_lossy().into_owned()
        }
        fn search(&self, query: &str) -> TextSearch {
            search_text_blocking(&self.db, &self.root(), query, &AtomicBool::new(false)).unwrap()
        }
        fn places(&self, query: &str) -> Vec<(String, u64)> {
            self.search(query).hits.into_iter().map(|hit| (hit.rel, hit.line)).collect()
        }
    }

    impl Drop for Workspace {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    fn at(rel: &str, line: u64) -> (String, u64) {
        (rel.to_string(), line)
    }

    #[test]
    fn finds_lines_in_path_order_and_skips_what_is_not_source() {
        let ws = Workspace::new(&[
            (".gitignore", b"dist/\n"),
            ("src/b.ts", b"one\nlink\ntwo Link\n"),
            ("src/a.ts", b"link"),
            ("dist/out.js", b"link"),
            ("node_modules/x/i.js", b"link"),
            ("target/t.rs", b"link"),
            (".hidden/h.ts", b"link"),
            ("image.bin", b"link\n\0\x01"),
            ("huge.txt", &vec![b'l'; MAX_FILE_BYTES as usize + 1]),
        ]);
        assert_eq!(ws.places("link"), [at("src/a.ts", 1), at("src/b.ts", 2), at("src/b.ts", 3)]);
        assert!(ws.places("lll").is_empty());
        assert_eq!(ws.search("  "), TextSearch::default());
    }

    #[test]
    fn a_capital_makes_case_count_and_symbols_are_plain_text() {
        let ws = Workspace::new(&[("a.ts", b"Order\norder\nf(x) + [y].*\nPERCH\xc3\x89")]);
        assert_eq!(ws.places("order"), [at("a.ts", 1), at("a.ts", 2)]);
        assert_eq!(ws.places("Order"), [at("a.ts", 1)]);
        assert_eq!(ws.places("(x) + [y].*"), [at("a.ts", 3)]);
        assert_eq!(ws.places("perché"), [at("a.ts", 4)]);
        assert!(ws.places(".*z").is_empty());
    }

    #[test]
    fn a_match_far_into_a_line_is_shown_with_what_surrounds_it() {
        let line = format!("    {}🦀 link and link{}", "é".repeat(300), "z".repeat(400));
        let ws = Workspace::new(&[("a.txt", line.as_bytes())]);
        let hit = ws.search("link").hits.remove(0);
        let units: Vec<u16> = hit.text.encode_utf16().collect();
        assert!(hit.text.starts_with('…') && hit.text.ends_with('…'));
        assert!(hit.text.chars().count() <= SNIPPET_CHARS + 2);
        assert_eq!(hit.matches.len(), 2);
        for [from, to] in hit.matches {
            assert_eq!(String::from_utf16(&units[from as usize..to as usize]).unwrap(), "link");
        }
    }

    #[test]
    fn results_are_bounded_and_the_same_every_time() {
        let many = "link\n".repeat(MAX_HITS);
        let names: Vec<String> = (0..60).map(|i| format!("d{}/f{i:02}.txt", i % 7)).collect();
        let files: Vec<(&str, &[u8])> = names.iter().map(|n| (n.as_str(), many.as_bytes())).collect();
        let ws = Workspace::new(&files);
        let first = ws.search("link");
        assert_eq!(first.hits.len(), MAX_HITS);
        assert!(first.more);
        assert_eq!(first.hits.iter().filter(|hit| hit.rel == first.hits[0].rel).count(), MAX_HITS_PER_FILE);
        for _ in 0..5 {
            assert_eq!(ws.search("link"), first);
        }
    }

    #[test]
    fn refuses_a_folder_that_was_not_granted() {
        let ws = Workspace::new(&[("a.ts", b"link")]);
        let outside = Workspace::new(&[("b.ts", b"link")]);
        let never = AtomicBool::new(false);
        assert!(search_text_blocking(&ws.db, &outside.root(), "link", &never).is_err());
        assert!(search_names_blocking(&ws.db, &outside.root(), "b").is_err());
    }

    #[test]
    fn a_new_query_cancels_the_running_one_of_the_same_client() {
        let ws = Workspace::new(&[("a.ts", b"link")]);
        let first = Turn::start("one".into(), 1);
        let other = Turn::start("two".into(), 1);
        let second = Turn::start("one".into(), 2);
        // Asked before the second, started after it.
        let late = Turn::start("one".into(), 1);
        let run = |turn: &Turn| search_text_blocking(&ws.db, &ws.root(), "link", &turn.cancelled);
        assert_eq!(run(&first), Err(CANCELLED.to_string()));
        assert_eq!(run(&late), Err(CANCELLED.to_string()));
        drop(first);
        drop(late);
        assert_eq!(run(&second).unwrap().hits.len(), 1);
        assert_eq!(run(&other).unwrap().hits.len(), 1);
        let third = Turn::start("one".into(), 3);
        assert!(second.cancelled.load(Ordering::Relaxed));
        assert!(!third.cancelled.load(Ordering::Relaxed));
    }

    fn ranked(files: &[&str], query: &str) -> Vec<String> {
        let files: Vec<String> = files.iter().map(|f| f.to_string()).collect();
        rank_names(&files, query).into_iter().map(|hit| hit.rel).collect()
    }

    #[test]
    fn names_come_before_folders_and_the_closest_first() {
        let files = ["open-reverselab/admin/DISCLAIMER.md", "docs/README.md", "README", "src/readme-parser.ts", "x.ts"];
        assert_eq!(
            ranked(&files, "readme"),
            ["README", "docs/README.md", "src/readme-parser.ts", "open-reverselab/admin/DISCLAIMER.md"]
        );
        assert_eq!(ranked(&files, "docs/read"), ["docs/README.md"]);
        assert!(ranked(&files, "zzz").is_empty());
    }

    #[test]
    fn matched_letters_are_given_in_utf16_units() {
        let files = vec!["🦀/né store.ts".to_string()];
        let hit = rank_names(&files, "store").remove(0);
        let units: Vec<u16> = hit.rel.encode_utf16().collect();
        assert_eq!(hit.matches.len(), 1);
        let [from, to] = hit.matches[0];
        assert_eq!(String::from_utf16(&units[from as usize..to as usize]).unwrap(), "store");
    }

    #[test]
    fn only_files_are_offered() {
        let ws = Workspace::new(&[("store/index.ts", b""), ("store.ts", b"")]);
        let names = search_names_blocking(&ws.db, &ws.root(), "store").unwrap();
        assert_eq!(names.iter().map(|n| n.rel.as_str()).collect::<Vec<_>>(), ["store.ts", "store/index.ts"]);
    }
}
