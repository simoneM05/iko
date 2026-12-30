//! Artifacts: the HTML pages made in conversations, with their versions.
//!
//! The file in the workspace stays the only original: the AI and the user
//! edit it as usual. Here we keep the list of pages and a copy of each
//! content the page has had, so a change can be undone. Everything lives in
//! `<app home>/artifacts`: `index.json` plus `<id>/<n>.html`.
//!
//! Paths given to this module are canonical and already checked against the
//! workspace boundary (`files::ensure_allowed`).

use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

/// Oldest versions are dropped past this.
const MAX_VERSIONS: usize = 50;
/// Oldest entries are dropped past this (the files themselves stay).
const MAX_ARTIFACTS: usize = 500;
/// A larger page is listed and previewed, without versions.
const MAX_VERSIONED_BYTES: u64 = 5 * 1024 * 1024;
/// How much of the page is searched for its `<title>`.
const TITLE_WINDOW: usize = 64 * 1024;

/// Serializes every read-modify-write of the index and of the copies.
static LOCK: parking_lot::Mutex<()> = parking_lot::Mutex::new(());

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Version {
    pub n: u32,
    /// Unix milliseconds.
    pub at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Entry {
    id: String,
    path: String,
    title: String,
    /// Conversation that made the page, as `<engine>/<session id>`.
    session: Option<String>,
    workspace: Option<String>,
    created_at: u64,
    updated_at: u64,
    versions: Vec<Version>,
    /// Written by an agent in the chat, start to end.
    #[serde(default)]
    made: bool,
    #[serde(default)]
    sync: Option<PageSync>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PageSync {
    pub url: String,
    pub version: u32,
}

#[derive(Default, Serialize, Deserialize)]
struct Index {
    artifacts: Vec<Entry>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Artifact {
    pub id: String,
    pub sync: Option<PageSync>,
    pub path: String,
    pub name: String,
    pub title: String,
    pub session: Option<String>,
    pub workspace: Option<String>,
    pub created_at: u64,
    pub updated_at: u64,
    pub versions: Vec<Version>,
    /// The version the file holds now; none when it was never saved here.
    pub current: Option<u32>,
    pub has_scripts: bool,
    /// An agent wrote the whole page in the user's chat: its scripts start by
    /// themselves. Any other page (one that was already in a project, one a
    /// command produced) asks first.
    pub made: bool,
    /// A template waiting for a build to fill it (`/*BUNDLE*/`, `{{…}}`):
    /// the panel shows its code, not a broken page.
    pub placeholder: bool,
    pub missing: bool,
    /// claude.ai page this file was published to; filled by the app.
    pub published_url: Option<String>,
}

/// A page found by [`scan`]: one a command may have made during the turn.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Found {
    pub path: String,
    /// Unix milliseconds; `None` where the file system keeps no birth time.
    pub created: Option<u64>,
    pub modified: u64,
    /// Inside the conversation's `artifacts/` folder, at any depth.
    pub in_artifacts: bool,
}

/// At most this many folders per quick look.
const MAX_SCAN_FOLDERS: usize = 32;
/// At most this many pages per answer.
const MAX_FOUND: usize = 200;
/// The full search stops after this many entries or this deep, whatever
/// time is left.
const MAX_TREE_ENTRIES: usize = 100_000;
const MAX_TREE_DEPTH: usize = 16;

/// Folders the full search never enters: hidden ones (`.git` and the like
/// hold most of a project's files), dependencies and Rust builds.
fn skipped(name: &std::ffi::OsStr) -> bool {
    let name = name.to_string_lossy();
    name.starts_with('.') || name == "node_modules" || name == "target"
}

/// Pages changed or born since `since` (Unix ms) inside `root`, the
/// conversation's folder, which the caller has checked and canonicalized.
///
/// - `deep == false`: only the pages directly inside `folders` (no
///   subfolders), after a command. Folders that are not inside `root` are
///   ignored.
/// - `deep == true`: one walk of the whole folder at the end of a turn,
///   without hidden folders, `node_modules` and `target`, stopping at
///   `budget`.
///
/// Symbolic links are never followed, so nothing outside `root` is read.
/// Only names and dates are read, never contents.
pub fn scan(root: &Path, folders: &[String], since: u64, deep: bool, budget: Duration) -> Vec<Found> {
    let mut found = Vec::new();
    if deep {
        walk(root, root, since, budget, &mut found);
    } else {
        let mut seen: Vec<PathBuf> = Vec::new();
        for folder in folders {
            let Ok(folder) = thock_core::paths::canonicalize_lenient(Path::new(folder)) else {
                continue;
            };
            if !folder.starts_with(root) || !folder.is_dir() || seen.contains(&folder) {
                continue;
            }
            if seen.len() == MAX_SCAN_FOLDERS {
                break;
            }
            seen.push(folder);
        }
        for folder in seen {
            let Ok(entries) = std::fs::read_dir(&folder) else { continue };
            for entry in entries.flatten() {
                if found.len() == MAX_FOUND {
                    break;
                }
                if let Some(page) = found_page(root, &entry, since) {
                    found.push(page);
                }
            }
        }
    }
    found
}

fn walk(root: &Path, start: &Path, since: u64, budget: Duration, found: &mut Vec<Found>) {
    let deadline = Instant::now() + budget;
    let mut queue = std::collections::VecDeque::from([(start.to_path_buf(), 0usize)]);
    let mut seen = 0usize;
    while let Some((folder, depth)) = queue.pop_front() {
        let Ok(entries) = std::fs::read_dir(&folder) else { continue };
        for entry in entries.flatten() {
            seen += 1;
            if seen > MAX_TREE_ENTRIES || found.len() == MAX_FOUND || Instant::now() > deadline {
                return;
            }
            // `file_type` does not follow links: a linked folder is skipped.
            let Ok(kind) = entry.file_type() else { continue };
            if kind.is_dir() {
                if depth < MAX_TREE_DEPTH && !skipped(&entry.file_name()) {
                    queue.push_back((entry.path(), depth + 1));
                }
            } else if let Some(page) = found_page(root, &entry, since) {
                found.push(page);
            }
        }
    }
}

fn found_page(root: &Path, entry: &std::fs::DirEntry, since: u64) -> Option<Found> {
    // Not a link to a file elsewhere: only real files count.
    if !entry.file_type().ok()?.is_file() {
        return None;
    }
    let path = entry.path();
    if !is_page(&path) {
        return None;
    }
    let meta = entry.metadata().ok()?;
    let ms = |time: SystemTime| time.duration_since(UNIX_EPOCH).ok().map(|d| d.as_millis() as u64);
    let modified = meta.modified().ok().and_then(ms)?;
    let created = meta.created().ok().and_then(ms);
    if modified < since && !created.is_some_and(|created| created >= since) {
        return None;
    }
    let in_artifacts = path
        .strip_prefix(root)
        .ok()
        .and_then(|inside| inside.components().next())
        .is_some_and(|first| first.as_os_str() == "artifacts");
    Some(Found { path: path.to_string_lossy().into_owned(), created, modified, in_artifacts })
}

pub fn is_page(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("html") || ext.eq_ignore_ascii_case("htm"))
}

pub struct Store {
    dir: PathBuf,
}

impl Store {
    pub fn new(app_home: &Path) -> Self {
        Self { dir: app_home.join("artifacts") }
    }

    /// Most recently changed first. Pages are not read here: `current` and
    /// `has_scripts` come from `track`, when one is opened.
    pub fn list(&self) -> Result<Vec<Artifact>, String> {
        let _guard = LOCK.lock();
        let mut entries = self.read()?.artifacts;
        entries.sort_by_key(|entry| std::cmp::Reverse(entry.updated_at));
        Ok(entries.into_iter().map(|entry| self.view(entry, false)).collect())
    }

    /// Adds the page if it is new and saves its content as a version when it
    /// differs from every saved one. `session` and `workspace` are set once:
    /// the page belongs to the conversation that made it. `made` never goes
    /// back to false.
    pub fn track(
        &self,
        path: &Path,
        session: Option<String>,
        workspace: Option<String>,
        made: bool,
    ) -> Result<Artifact, String> {
        if !is_page(path) {
            return Err("artifact: not an HTML page".into());
        }
        let _guard = LOCK.lock();
        let mut index = self.read()?;
        let content = read_page(path)?;
        let key = path.to_string_lossy().into_owned();
        let now = now_ms();
        let at = match index.artifacts.iter().position(|entry| entry.path == key) {
            Some(at) => at,
            None => {
                index.artifacts.push(Entry {
                    id: uuid::Uuid::new_v4().simple().to_string(),
                    path: key,
                    title: String::new(),
                    session: None,
                    workspace: None,
                    created_at: now,
                    updated_at: now,
                    versions: Vec::new(),
                    made: false,
                    sync: None,
                });
                index.artifacts.len() - 1
            }
        };
        let entry = &mut index.artifacts[at];
        entry.session = entry.session.take().or(session);
        entry.workspace = entry.workspace.take().or(workspace);
        entry.made |= made;
        if let Some(bytes) = &content {
            entry.title = title_of(bytes).unwrap_or_default();
            self.save_version(entry, bytes, now)?;
        }
        let entry = entry.clone();
        self.trim(&mut index, &entry.id);
        self.write(&index)?;
        Ok(self.view(entry, true))
    }

    /// Puts version `n` back into the file. What the file held is saved
    /// first, so going back never loses anything.
    pub fn restore(&self, path: &Path, n: u32) -> Result<Artifact, String> {
        let _guard = LOCK.lock();
        let mut index = self.read()?;
        let key = path.to_string_lossy();
        let entry = index
            .artifacts
            .iter_mut()
            .find(|entry| entry.path == key)
            .ok_or("artifact: unknown page")?;
        if !entry.versions.iter().any(|version| version.n == n) {
            return Err("artifact: unknown version".into());
        }
        // Read before saving: saving may drop the oldest version.
        let wanted = std::fs::read(self.copy_path(&entry.id, n))
            .map_err(|e| format!("artifact version {n}: {e}"))?;
        let now = now_ms();
        match read_page(path) {
            Ok(Some(bytes)) => self.save_version(entry, &bytes, now)?,
            // Too large to have a copy: replacing it would lose it.
            Ok(None) => return Err("artifact: the file is too large to be saved first".into()),
            Err(_) if !path.exists() => {}
            Err(error) => return Err(error),
        }
        // Same inode and permissions, like `write_file`.
        std::fs::write(path, &wanted).map_err(|e| format!("write {}: {e}", path.display()))?;
        entry.title = title_of(&wanted).unwrap_or_default();
        entry.updated_at = now;
        let entry = entry.clone();
        self.write(&index)?;
        Ok(self.view(entry, true))
    }

    /// The saved copy of version `n`, to look at it.
    pub fn copy_of(&self, path: &str, n: u32) -> Result<PathBuf, String> {
        let _guard = LOCK.lock();
        let index = self.read()?;
        let entry = index.artifacts.iter().find(|entry| entry.path == path).ok_or("artifact: unknown page")?;
        if !entry.versions.iter().any(|version| version.n == n) {
            return Err("artifact: unknown version".into());
        }
        Ok(self.copy_path(&entry.id, n))
    }

    /// Called after waiting for the publisher, on the bytes about to be staged.
    /// A forgotten page, even recreated at the same path, has a different id.
    pub fn check_sync(&self, path: &str, id: &str, session: &str, version: u32,
                      bytes: &[u8], destination: Option<&str>, confirm: bool) -> Result<(), String> {
        let _guard = LOCK.lock();
        let index = self.read()?;
        let entry = index.artifacts.iter().find(|e| e.path == path && e.id == id)
            .ok_or("artifact: unknown page")?;
        if !entry.made || entry.session.as_deref() != Some(session) || has_placeholder(bytes)
            || self.version_of(entry, bytes) != Some(version) {
            return Err("artifact: page changed".into());
        }
        if !confirm && !entry.sync.as_ref().is_some_and(|sync|
            Some(sync.url.as_str()) == destination && sync.version != version) {
            return Err("artifact: automatic update not authorized or already published".into());
        }
        Ok(())
    }

    pub fn record_sync(&self, path: &str, id: &str, version: u32, url: &str, confirm: bool) -> Result<(), String> {
        let _guard = LOCK.lock();
        let mut index = self.read()?;
        let entry = index.artifacts.iter_mut().find(|e| e.path == path && e.id == id)
            .ok_or("artifact: unknown page")?;
        if !confirm && !entry.sync.as_ref().is_some_and(|sync| sync.url == url) {
            return Err("artifact: automatic updates stopped".into());
        }
        entry.sync = Some(PageSync { url: url.into(), version });
        self.write(&index)
    }

    pub fn stop_sync(&self, path: &str, id: &str) -> Result<(), String> {
        let _guard = LOCK.lock();
        let mut index = self.read()?;
        let entry = index.artifacts.iter_mut().find(|e| e.path == path && e.id == id)
            .ok_or("artifact: unknown page")?;
        entry.sync = None;
        self.write(&index)
    }

    /// Takes the page off the list and deletes its copies. The file stays.
    pub fn forget(&self, path: &str) -> Result<(), String> {
        let _guard = LOCK.lock();
        let mut index = self.read()?;
        let Some(at) = index.artifacts.iter().position(|entry| entry.path == path) else {
            return Ok(());
        };
        let entry = index.artifacts.remove(at);
        self.write(&index)?;
        self.delete_copies(&entry.id);
        Ok(())
    }

    fn save_version(&self, entry: &mut Entry, bytes: &[u8], now: u64) -> Result<(), String> {
        if self.version_of(entry, bytes).is_some() {
            return Ok(());
        }
        let n = entry.versions.last().map_or(1, |version| version.n + 1);
        let copy = self.copy_path(&entry.id, n);
        let fail = |e: std::io::Error| format!("artifact version: {e}");
        std::fs::create_dir_all(copy.parent().expect("copy in a folder")).map_err(fail)?;
        std::fs::write(&copy, bytes).map_err(fail)?;
        entry.versions.push(Version { n, at: now });
        entry.updated_at = now;
        while entry.versions.len() > MAX_VERSIONS {
            let old = entry.versions.remove(0);
            let _ = std::fs::remove_file(self.copy_path(&entry.id, old.n));
        }
        Ok(())
    }

    /// The newest saved version with exactly this content.
    fn version_of(&self, entry: &Entry, bytes: &[u8]) -> Option<u32> {
        entry
            .versions
            .iter()
            .rev()
            .find(|version| {
                let copy = self.copy_path(&entry.id, version.n);
                std::fs::metadata(&copy).is_ok_and(|meta| meta.len() == bytes.len() as u64)
                    && std::fs::read(&copy).is_ok_and(|saved| saved == bytes)
            })
            .map(|version| version.n)
    }

    fn view(&self, entry: Entry, read: bool) -> Artifact {
        let path = PathBuf::from(&entry.path);
        let name = path.file_name().unwrap_or_default().to_string_lossy().into_owned();
        let content = if read { read_page(&path) } else { Ok(None) };
        let current = match &content {
            Ok(Some(bytes)) => self.version_of(&entry, bytes),
            _ => None,
        };
        let has_scripts = match &content {
            Ok(Some(bytes)) => has_scripts(bytes),
            // Not read: say so rather than hide it.
            _ => true,
        };
        let placeholder = matches!(&content, Ok(Some(bytes)) if has_placeholder(bytes));
        Artifact {
            id: entry.id,
            sync: entry.sync,
            title: if entry.title.is_empty() { name.clone() } else { entry.title },
            name,
            path: entry.path,
            session: entry.session,
            workspace: entry.workspace,
            created_at: entry.created_at,
            updated_at: entry.updated_at,
            versions: entry.versions,
            current,
            has_scripts,
            made: entry.made,
            placeholder,
            missing: !path.is_file(),
            published_url: None,
        }
    }

    fn trim(&self, index: &mut Index, keep: &str) {
        while index.artifacts.len() > MAX_ARTIFACTS {
            let Some(oldest) = index
                .artifacts
                .iter()
                .enumerate()
                .filter(|(_, entry)| entry.id != keep)
                .min_by_key(|(_, entry)| entry.updated_at)
                .map(|(at, _)| at)
            else {
                return;
            };
            let entry = index.artifacts.remove(oldest);
            self.delete_copies(&entry.id);
        }
    }

    fn delete_copies(&self, id: &str) {
        if valid_id(id) {
            let _ = std::fs::remove_dir_all(self.dir.join(id));
        }
    }

    fn copy_path(&self, id: &str, n: u32) -> PathBuf {
        self.dir.join(id).join(format!("{n}.html"))
    }

    fn index_path(&self) -> PathBuf {
        self.dir.join("index.json")
    }

    /// An unreadable index is an error, never replaced by an empty one.
    fn read(&self) -> Result<Index, String> {
        let path = self.index_path();
        let mut index: Index = match std::fs::read_to_string(&path) {
            Ok(text) => {
                serde_json::from_str(&text).map_err(|e| format!("{}: {e}", path.display()))?
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Index::default(),
            Err(e) => return Err(format!("{}: {e}", path.display())),
        };
        // The id becomes a folder name: a hand-edited one must not lead out.
        index.artifacts.retain(|entry| valid_id(&entry.id));
        Ok(index)
    }

    fn write(&self, index: &Index) -> Result<(), String> {
        std::fs::create_dir_all(&self.dir).map_err(|e| format!("artifacts: {e}"))?;
        let text = serde_json::to_string_pretty(index).map_err(|e| e.to_string())?;
        thock_settings::settings::atomic_write(&self.index_path(), &text)
    }
}

fn valid_id(id: &str) -> bool {
    id.len() == 32 && id.bytes().all(|byte| byte.is_ascii_hexdigit())
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_millis() as u64)
}

/// The page's bytes; `None` when it is too large for versions.
fn read_page(path: &Path) -> Result<Option<Vec<u8>>, String> {
    let fail = |e: std::io::Error| format!("read {}: {e}", path.display());
    let meta = std::fs::metadata(path).map_err(fail)?;
    if !meta.is_file() {
        return Err("artifact: not a file".into());
    }
    let mut bytes = Vec::new();
    // Bounded: the file may grow between the check and the read.
    std::fs::File::open(path)
        .map_err(fail)?
        .take(MAX_VERSIONED_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(fail)?;
    Ok((bytes.len() as u64 <= MAX_VERSIONED_BYTES).then_some(bytes))
}

fn title_of(bytes: &[u8]) -> Option<String> {
    let text = String::from_utf8_lossy(&bytes[..bytes.len().min(TITLE_WINDOW)]);
    // ASCII lowering keeps every byte offset.
    let lower = text.to_ascii_lowercase();
    let open = lower.find("<title")?;
    let start = open + lower[open..].find('>')? + 1;
    let end = start + lower[start..].find("</title")?;
    let decoded = text[start..end]
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&amp;", "&");
    let title: String = decoded.split_whitespace().collect::<Vec<_>>().join(" ");
    (!title.is_empty()).then(|| title.chars().take(120).collect())
}

/// Whether the page is a template a build fills in: a `/*BUNDLE*/` comment
/// (spaces and case aside) or a `{{name}}` slot. Only decides whether the
/// panel shows the code with "waiting for the build"; the user can still
/// show the page.
fn has_placeholder(bytes: &[u8]) -> bool {
    let text = String::from_utf8_lossy(bytes);
    let squeezed: String = text
        .chars()
        .filter(|c| !c.is_whitespace())
        .map(|c| c.to_ascii_uppercase())
        .collect();
    if squeezed.contains("/*BUNDLE*/") || squeezed.contains("<!--BUNDLE-->") {
        return true;
    }
    // `{{ name }}`: short, on one line, a plain name or path inside.
    let mut rest = text.as_ref();
    while let Some(open) = rest.find("{{") {
        let after = &rest[open + 2..];
        let Some(close) = after.find("}}") else { break };
        let inside = after[..close].trim();
        if !inside.is_empty()
            && inside.len() <= 64
            && inside
                .chars()
                .all(|c| c.is_alphanumeric() || matches!(c, '_' | '-' | '.' | ' '))
        {
            return true;
        }
        rest = &after[close + 2..];
    }
    false
}

/// Whether the page needs scripts to work. Only decides if the preview shows
/// "Run": scripts stay off until then whatever this says.
fn has_scripts(bytes: &[u8]) -> bool {
    let lower = String::from_utf8_lossy(bytes).to_ascii_lowercase();
    lower.contains("<script")
        || lower.contains("javascript:")
        || [" onclick=", " onload=", " oninput=", " onchange=", " onsubmit=", " onerror="]
            .iter()
            .any(|attribute| lower.contains(attribute))
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Scratch(PathBuf);

    impl Scratch {
        fn new() -> Self {
            let dir = std::env::temp_dir().join(format!("thock-artifacts-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }
        fn store(&self) -> Store {
            Store::new(&self.0.join("home"))
        }
        fn page(&self, name: &str, text: &str) -> PathBuf {
            let path = self.0.join(name);
            std::fs::write(&path, text).unwrap();
            path
        }
    }

    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn numbers(artifact: &Artifact) -> Vec<u32> {
        artifact.versions.iter().map(|version| version.n).collect()
    }

    #[test]
    fn publishing_is_scoped_to_the_confirmed_page_destination_and_version() {
        let root = Scratch::new();
        let store = root.store();
        let path = root.page("a.html", "first");
        let page = store.track(&path, Some("claude/s".into()), None, true).unwrap();
        let url = "https://claude.ai/artifact/example";
        let check = |version, bytes: &[u8], destination, confirm| {
            store.check_sync(&page.path, &page.id, "claude/s", version, bytes, destination, confirm)
        };
        assert!(check(1, b"first", None, false).is_err());
        assert!(check(1, b"first", None, true).is_ok());
        store.record_sync(&page.path, &page.id, 1, url, true).unwrap();
        assert!(check(1, b"first", Some(url), false).is_err());
        std::fs::write(&path, "second").unwrap();
        store.track(&path, None, None, false).unwrap();
        assert!(check(2, b"second", Some(url), false).is_ok());
        assert!(check(2, b"other", Some(url), false).is_err());
        assert!(check(2, b"second", Some("other"), false).is_err());
        assert!(store.check_sync(&page.path, &page.id, "claude/other", 2, b"second", Some(url), false).is_err());
        store.stop_sync(&page.path, &page.id).unwrap();
        assert!(check(2, b"second", Some(url), false).is_err());
        assert!(store.record_sync(&page.path, &page.id, 2, url, false).is_err());
        store.forget(&page.path).unwrap();
        store.track(&path, Some("claude/s".into()), None, true).unwrap();
        assert!(check(1, b"second", Some(url), true).is_err());
    }

    #[test]
    fn every_new_content_is_a_version_and_going_back_loses_nothing() {
        let root = Scratch::new();
        let store = root.store();
        let page = root.page("a.html", "<title>One &amp; two</title>");
        let first = store.track(&page, Some("claude/s1".into()), Some("/ws".into()), false).unwrap();
        assert_eq!((first.title.as_str(), first.current), ("One & two", Some(1)));
        // Same content: no version. Another conversation does not take it over.
        let same = store.track(&page, Some("claude/s2".into()), None, false).unwrap();
        assert_eq!(numbers(&same), [1]);
        assert_eq!(same.session.as_deref(), Some("claude/s1"));

        std::fs::write(&page, "<title>B</title>").unwrap();
        assert_eq!(store.track(&page, None, None, false).unwrap().current, Some(2));

        // An edit nobody recorded is saved before the older version returns.
        std::fs::write(&page, "by hand").unwrap();
        let back = store.restore(&page, 1).unwrap();
        assert_eq!(std::fs::read_to_string(&page).unwrap(), "<title>One &amp; two</title>");
        assert_eq!((numbers(&back), back.current), (vec![1, 2, 3], Some(1)));
        store.restore(&page, 3).unwrap();
        assert_eq!(std::fs::read_to_string(&page).unwrap(), "by hand");
        assert!(store.restore(&page, 9).is_err());
    }

    #[test]
    fn a_page_an_agent_wrote_stays_its_own_and_its_copies_can_be_looked_at() {
        let root = Scratch::new();
        let store = root.store();
        let page = root.page("a.html", "one");
        assert!(!store.track(&page, None, None, false).unwrap().made);
        assert!(store.track(&page, None, None, true).unwrap().made);
        std::fs::write(&page, "two").unwrap();
        assert!(store.track(&page, None, None, false).unwrap().made);
        let key = page.to_string_lossy();
        assert_eq!(std::fs::read_to_string(store.copy_of(&key, 1).unwrap()).unwrap(), "one");
        assert_eq!(std::fs::read_to_string(&page).unwrap(), "two");
        assert!(store.copy_of(&key, 9).is_err());
        assert!(store.copy_of("/etc/passwd", 1).is_err());
    }

    #[test]
    fn versions_are_bounded_and_restoring_the_oldest_still_works() {
        let root = Scratch::new();
        let store = root.store();
        let page = root.page("a.html", "v");
        for i in 0..MAX_VERSIONS + 3 {
            std::fs::write(&page, format!("v{i}")).unwrap();
            store.track(&page, None, None, false).unwrap();
        }
        let full = store.list().unwrap().remove(0);
        assert_eq!(full.versions.len(), MAX_VERSIONS);
        let copies = std::fs::read_dir(store.dir.join(&store.read().unwrap().artifacts[0].id));
        assert_eq!(copies.unwrap().count(), MAX_VERSIONS);
        // Saving the current text drops the version being restored.
        std::fs::write(&page, "new").unwrap();
        store.restore(&page, full.versions[0].n).unwrap();
        assert_eq!(std::fs::read_to_string(&page).unwrap(), "v3");
    }

    #[test]
    fn a_deleted_page_is_listed_as_missing_and_can_come_back() {
        let root = Scratch::new();
        let store = root.store();
        let page = root.page("a.html", "x");
        store.track(&page, None, None, false).unwrap();
        std::fs::remove_file(&page).unwrap();
        assert!(store.list().unwrap()[0].missing);
        assert!(store.track(&page, None, None, false).is_err());
        assert!(!store.restore(&page, 1).unwrap().missing);
    }

    #[test]
    fn forgetting_deletes_the_copies_and_keeps_the_file() {
        let root = Scratch::new();
        let store = root.store();
        let page = root.page("a.html", "x");
        store.track(&page, None, None, false).unwrap();
        store.forget(&page.to_string_lossy()).unwrap();
        assert!(store.list().unwrap().is_empty());
        assert!(page.exists());
        assert_eq!(std::fs::read_dir(&store.dir).unwrap().count(), 1, "only the index is left");
    }

    #[test]
    fn refuses_other_files_and_tampered_or_broken_indexes() {
        let root = Scratch::new();
        let store = root.store();
        assert!(store.track(&root.page("key.pem", "x"), None, None, false).is_err());
        store.track(&root.page("a.html", "x"), None, None, false).unwrap();
        let index = std::fs::read_to_string(store.index_path()).unwrap();
        let id = store.read().unwrap().artifacts[0].id.clone();
        std::fs::write(store.index_path(), index.replace(&id, "../../../../etc")).unwrap();
        assert!(store.list().unwrap().is_empty());
        std::fs::write(store.index_path(), "{broken").unwrap();
        assert!(store.list().is_err());
        assert!(store.track(&root.0.join("a.html"), None, None, false).is_err());
        assert_eq!(std::fs::read_to_string(store.index_path()).unwrap(), "{broken");
    }

    #[test]
    fn a_large_page_has_no_versions_and_is_never_overwritten() {
        let root = Scratch::new();
        let store = root.store();
        let page = root.page("a.html", "small");
        store.track(&page, None, None, false).unwrap();
        std::fs::File::create(&page).unwrap().set_len(MAX_VERSIONED_BYTES + 1).unwrap();
        let large = store.track(&page, None, None, false).unwrap();
        assert_eq!((numbers(&large), large.current, large.has_scripts), (vec![1], None, true));
        assert!(store.restore(&page, 1).is_err());
    }

    fn names(found: &[Found], root: &Path) -> Vec<String> {
        let mut names: Vec<String> = found
            .iter()
            .map(|page| Path::new(&page.path).strip_prefix(root).unwrap().to_string_lossy().replace('\\', "/"))
            .collect();
        names.sort();
        names
    }

    fn put(root: &Path, name: &str) {
        let path = root.join(name);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, "<p>x</p>").unwrap();
    }

    const BUDGET: Duration = Duration::from_secs(5);

    #[test]
    fn a_quick_look_reads_only_the_named_folders_inside_the_conversation() {
        let scratch = Scratch::new();
        let base = std::fs::canonicalize(&scratch.0).unwrap();
        let root = base.join("casco-3d");
        for name in ["casco.html", "build.mjs", "src/index.html", "dist/app.html", "dist/assets/deep.html"] {
            put(&root, name);
        }
        put(&base, "outside/elsewhere.html");
        let folders: Vec<String> = [
            root.clone(),
            root.join("dist"),
            root.join("dist"),
            root.join("missing"),
            base.join("outside"),
            root.join("../outside"),
        ]
        .iter()
        .map(|path| path.to_string_lossy().into_owned())
        .collect();
        let found = scan(&root, &folders, 0, false, BUDGET);
        assert_eq!(names(&found, &root), ["casco.html", "dist/app.html"]);
        assert!(found.iter().all(|page| !page.in_artifacts && page.modified > 0));
    }

    #[test]
    fn the_full_search_skips_hidden_folders_dependencies_builds_and_links() {
        let scratch = Scratch::new();
        let base = std::fs::canonicalize(&scratch.0).unwrap();
        let root = base.join("project");
        for name in [
            "page.html",
            "artifacts/charts/chart.HTM",
            ".git/hooks/a.html",
            ".cache/b.html",
            "node_modules/pkg/c.html",
            "target/doc/d.html",
            "notes.md",
        ] {
            put(&root, name);
        }
        put(&base, "outside/secret.html");
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(base.join("outside"), root.join("linked")).unwrap();
            std::os::unix::fs::symlink(base.join("outside/secret.html"), root.join("link.html")).unwrap();
        }
        let found = scan(&root, &[], 0, true, BUDGET);
        assert_eq!(names(&found, &root), ["artifacts/charts/chart.HTM", "page.html"]);
        let chart = found.iter().find(|page| page.path.ends_with("chart.HTM")).unwrap();
        assert!(chart.in_artifacts);
    }

    #[test]
    fn only_pages_changed_or_born_since_the_turn_began_count() {
        let scratch = Scratch::new();
        let root = std::fs::canonicalize(&scratch.0).unwrap();
        put(&root, "old.html");
        let later = now_ms() + 60 * 60 * 1000;
        assert!(scan(&root, &[], later, true, BUDGET).is_empty());
        let folders = [root.to_string_lossy().into_owned()];
        assert!(scan(&root, &folders, later, false, BUDGET).is_empty());
        assert_eq!(scan(&root, &folders, 0, false, BUDGET).len(), 1);
    }

    #[test]
    fn a_template_waiting_for_its_build_is_told_apart() {
        assert!(has_placeholder(b"<script>/*BUNDLE*/</script>"));
        assert!(has_placeholder(b"<script>/* bundle */</script>"));
        assert!(has_placeholder(b"<!-- BUNDLE -->"));
        assert!(has_placeholder(b"<p>{{ title }}</p>"));
        assert!(has_placeholder(b"<p>{{page.title}}</p>"));
        assert!(!has_placeholder(b"<p>Casco</p><script>const a = {b: {c: 1}};</script>"));
        assert!(!has_placeholder(b"<script>if (a) {{ run(); }}</script>"));
        assert!(!has_placeholder(b"<p>{{}}</p>"));

        let root = Scratch::new();
        let store = root.store();
        let template = root.page("index.html", "<script>/*BUNDLE*/</script>");
        assert!(store.track(&template, None, None, false).unwrap().placeholder);
        std::fs::write(&template, "<script>const three = 1;</script>").unwrap();
        assert!(!store.track(&template, None, None, false).unwrap().placeholder);
    }

    #[test]
    fn finds_titles_and_scripts() {
        assert_eq!(title_of(b"<TITLE lang=it>\n Citt\xc3\xa0  mia </TITLE>").unwrap(), "Città mia");
        assert_eq!(title_of(b"<title></title>"), None);
        assert_eq!(title_of(b"<title>open"), None);
        assert!(has_scripts(b"<SCRIPT>1</SCRIPT>"));
        assert!(has_scripts(b"<b onclick=\"x()\">"));
        assert!(!has_scripts(b"<p>one = two</p>"));
    }
}
