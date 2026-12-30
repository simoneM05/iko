//! What a local model can do in the open folder: list, read, search, and
//! create a new file. Outside it, only reading in the folders the user granted
//! to the agents; no command, no change to a file that exists. Creating is only prepared here: the turn asks the user
//! first (`NewFile::create` is called after a yes).

use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};

use serde_json::{json, Value};

/// Characters one tool may give back: a small model reads slowly and forgets.
const MAX_RESULT: usize = 12_000;
const MAX_READ_BYTES: u64 = 20 * 1024 * 1024;
const MAX_SEARCH_FILE_BYTES: u64 = 1024 * 1024;
const MAX_NEW_FILE_BYTES: usize = 1024 * 1024;
const MAX_WALK: usize = 5_000;
const MAX_LISTED: usize = 300;
const MAX_MATCHES: usize = 40;
const MAX_MATCH_CHARS: usize = 200;
const OVERVIEW_FILES: usize = 60;
/// Folders made by tools: long, and never what the question is about.
const SKIPPED: &[&str] = &["node_modules", "target", "dist", "build", "__pycache__", "venv"];

pub(crate) fn tool(name: &str, description: &str, properties: Value, required: &[&str]) -> Value {
    json!({
        "type": "function",
        "function": {
            "name": name,
            "description": description,
            "parameters": { "type": "object", "properties": properties, "required": required },
        },
    })
}

pub(crate) fn text(description: &str) -> Value {
    json!({ "type": "string", "description": description })
}

pub fn definitions(italian: bool) -> Vec<Value> {
    let pick = |it: &'static str, en: &'static str| if italian { it } else { en };
    vec![
        tool(
            "list_files",
            pick("Elenca i file della cartella", "List the files of the folder"),
            json!({ "path": text(pick("cartella, facoltativa", "folder, optional")) }),
            &[],
        ),
        tool(
            "read_file",
            pick("Legge un file di testo della cartella", "Read a text file of the folder"),
            json!({
                "path": text(pick("percorso relativo", "relative path")),
                "start_line": {
                    "type": "integer",
                    "description": pick("prima riga da leggere, facoltativa", "first line to read, optional"),
                },
            }),
            &["path"],
        ),
        tool(
            "search_text",
            pick("Cerca una parola in tutti i file", "Search a word in all the files"),
            json!({
                "query": text(pick("parola da cercare", "word to search")),
                "path": text(pick("cartella, facoltativa", "folder, optional")),
            }),
            &["query"],
        ),
        tool(
            "write_file",
            pick(
                "Crea un file nuovo con tutto il suo contenuto. L'utente conferma prima.",
                "Create a new file with all its content. The user confirms first.",
            ),
            json!({
                "path": text(pick("percorso relativo del file nuovo", "relative path of the new file")),
                "content": text(pick("contenuto completo", "complete content")),
            }),
            &["path", "content"],
        ),
    ]
}

/// The open folder, resolved once: every path is checked against it.
#[derive(Clone)]
pub struct Folder {
    root: PathBuf,
    /// Other folders the user lets the agents read.
    granted: Vec<PathBuf>,
}

/// A file that may be created if the user agrees.
#[derive(Debug, Clone, PartialEq)]
pub struct NewFile {
    /// As shown to the user.
    pub shown: String,
    pub content: String,
}

impl Folder {
    pub fn open(path: &Path, granted: &[String]) -> Result<Self, String> {
        let root = std::fs::canonicalize(path)
            .map_err(|e| format!("The folder {} cannot be opened: {e}", path.display()))?;
        // One that is gone gives nothing to read.
        let granted = granted
            .iter()
            .filter_map(|dir| std::fs::canonicalize(dir).ok())
            .filter(|dir| dir.is_dir() && !dir.starts_with(&root))
            .collect();
        Ok(Self { root, granted })
    }

    /// The other folders, one per line, as the tools want them.
    pub fn others(&self) -> String {
        self.names(&self.granted, false)
    }

    /// An existing path the model may read, links followed.
    fn existing(&self, path: &str) -> Result<PathBuf, String> {
        let asked = path.trim();
        let full = std::fs::canonicalize(self.root.join(asked))
            .map_err(|_| format!("{asked}: no such file"))?;
        if full.starts_with(&self.root) || self.granted.iter().any(|dir| full.starts_with(dir)) {
            Ok(full)
        } else {
            Err(format!("{asked}: outside the open folder"))
        }
    }

    /// Relative in the open folder, whole anywhere else.
    fn relative(&self, path: &Path) -> String {
        let Ok(inside) = path.strip_prefix(&self.root) else {
            return path.to_string_lossy().into_owned();
        };
        inside
            .iter()
            .map(|part| part.to_string_lossy())
            .collect::<Vec<_>>()
            .join("/")
    }

    /// Files under `dir`, in a fixed order, without hidden ones and links.
    /// The flag says that there are more.
    fn walk(&self, dir: &Path, limit: usize) -> (Vec<PathBuf>, bool) {
        let mut files = Vec::new();
        let mut dirs = std::collections::VecDeque::from([dir.to_path_buf()]);
        let mut visited = 0;
        while let Some(dir) = dirs.pop_front() {
            let Ok(entries) = std::fs::read_dir(&dir) else { continue };
            let mut entries: Vec<_> = entries.flatten().take(MAX_WALK).collect();
            entries.sort_by_key(|entry| entry.file_name());
            for entry in entries {
                visited += 1;
                if visited > MAX_WALK {
                    return (files, true);
                }
                let name = entry.file_name();
                let name = name.to_string_lossy();
                let Ok(kind) = entry.file_type() else { continue };
                if name.starts_with('.') {
                    continue;
                }
                if kind.is_dir() {
                    if !SKIPPED.contains(&name.as_ref()) {
                        dirs.push_back(entry.path());
                    }
                } else if kind.is_file() {
                    if files.len() == limit {
                        return (files, true);
                    }
                    files.push(entry.path());
                }
            }
        }
        (files, false)
    }

    /// The files named in the instructions, so the model knows where to look.
    pub fn overview(&self) -> String {
        let (files, more) = self.walk(&self.root, OVERVIEW_FILES);
        self.names(&files, more)
    }

    fn names(&self, files: &[PathBuf], more: bool) -> String {
        let mut names: Vec<_> = files.iter().map(|file| self.relative(file)).collect();
        if more {
            names.push("…".to_string());
        }
        names.join("\n")
    }

    /// The folder a call names; the open one when it names none.
    fn dir_arg(&self, args: &Value) -> Result<PathBuf, String> {
        let path = args.get("path").and_then(Value::as_str).unwrap_or("");
        let dir = self.existing(path)?;
        if !dir.is_dir() {
            return Err(format!("{path}: not a folder"));
        }
        Ok(dir)
    }

    pub fn list(&self, args: &Value) -> Result<String, String> {
        let dir = self.dir_arg(args)?;
        let (files, more) = self.walk(&dir, MAX_LISTED);
        if files.is_empty() {
            return Ok("no files".to_string());
        }
        Ok(clip(&self.names(&files, more), MAX_RESULT))
    }

    pub fn read(&self, args: &Value) -> Result<String, String> {
        let path = text_arg(args, "path")?;
        let file = self.existing(path)?;
        if !file.is_file() {
            return Err(format!("{path}: not a file"));
        }
        let first = args
            .get("start_line")
            .and_then(|v| v.as_u64().or_else(|| v.as_str()?.trim().parse().ok()))
            .unwrap_or(1)
            .max(1) as usize;
        let text = read_text(&file, MAX_READ_BYTES).map_err(|e| format!("{path}: {e}"))?;
        let mut out = String::new();
        let mut chars = 0;
        for (number, line) in text.lines().enumerate().skip(first - 1) {
            let length = line.chars().count() + 1;
            if chars + length > MAX_RESULT {
                if out.is_empty() {
                    out = clip(line, MAX_RESULT);
                }
                out.push_str(&format!("\n[cut here: go on with start_line {}]", number + 1 + usize::from(chars == 0)));
                return Ok(out);
            }
            chars += length;
            out.push_str(line);
            out.push('\n');
        }
        Ok(if out.is_empty() { "empty".to_string() } else { out })
    }

    pub fn search(&self, args: &Value) -> Result<String, String> {
        let query = text_arg(args, "query")?.to_lowercase();
        let (files, more) = self.walk(&self.dir_arg(args)?, MAX_WALK);
        let mut found = Vec::new();
        'files: for file in &files {
            let Ok(text) = read_text(file, MAX_SEARCH_FILE_BYTES) else { continue };
            for (number, line) in text.lines().enumerate() {
                if line.to_lowercase().contains(&query) {
                    found.push(format!(
                        "{}:{}: {}",
                        self.relative(file),
                        number + 1,
                        clip(line.trim(), MAX_MATCH_CHARS)
                    ));
                    if found.len() == MAX_MATCHES {
                        break 'files;
                    }
                }
            }
        }
        if found.is_empty() {
            return Ok(if more { "nothing found in the first files" } else { "nothing found" }.to_string());
        }
        Ok(clip(&found.join("\n"), MAX_RESULT))
    }

    /// Check a `write_file` call before the user is asked about it.
    pub fn prepare(&self, args: &Value) -> Result<NewFile, String> {
        let path = text_arg(args, "path")?;
        let content = args
            .get("content")
            .and_then(Value::as_str)
            .ok_or("content is missing")?;
        if content.len() > MAX_NEW_FILE_BYTES {
            return Err("the content is too long for one file".to_string());
        }
        let target = self.new_path(path)?;
        Ok(NewFile {
            shown: self.relative(&target),
            content: content.to_string(),
        })
    }

    /// Where a new file would go: inside the folder, not hidden (`.git`,
    /// `.claude` and the like decide what programs do), not taken.
    fn new_path(&self, path: &str) -> Result<PathBuf, String> {
        let asked = Path::new(path);
        let relative = asked.strip_prefix(&self.root).unwrap_or(asked);
        let mut target = self.root.clone();
        let mut empty = true;
        for part in relative.components() {
            match part {
                Component::CurDir => continue,
                Component::Normal(name) => {
                    let name = name.to_str().ok_or("the name is not valid text")?;
                    if name.starts_with('.') || name.contains(':') || name.chars().any(char::is_control) {
                        return Err(format!("{path}: this name is not allowed"));
                    }
                    // A link on the way would lead somewhere else.
                    if std::fs::symlink_metadata(&target).is_ok_and(|m| !m.is_dir()) {
                        return Err(format!("{path}: not a folder on the way"));
                    }
                    target.push(name);
                    empty = false;
                }
                _ => return Err(format!("{path}: outside the open folder")),
            }
        }
        if empty {
            return Err("path is missing".to_string());
        }
        if std::fs::symlink_metadata(&target).is_ok() {
            return Err(format!(
                "{path}: already exists, and existing files cannot be changed. Choose another name."
            ));
        }
        Ok(target)
    }

    /// Create the file the user agreed to. The checks run again: the folder
    /// may have changed while the question was open.
    pub fn create(&self, file: &NewFile) -> Result<String, String> {
        let target = self.new_path(&file.shown)?;
        let fail = |e: std::io::Error| format!("{}: {e}", file.shown);
        let parent = target.parent().unwrap_or(&self.root);
        std::fs::create_dir_all(parent).map_err(fail)?;
        if !std::fs::canonicalize(parent).map_err(fail)?.starts_with(&self.root) {
            return Err(format!("{}: outside the open folder", file.shown));
        }
        // `create_new` never opens a file that is already there.
        let mut handle = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&target)
            .map_err(fail)?;
        handle.write_all(file.content.as_bytes()).map_err(fail)?;
        Ok(format!("created {}", file.shown))
    }
}

fn text_arg<'a>(args: &'a Value, key: &str) -> Result<&'a str, String> {
    args.get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|text| !text.is_empty())
        .ok_or_else(|| format!("{key} is missing"))
}

fn read_text(path: &Path, limit: u64) -> Result<String, String> {
    let file = std::fs::File::open(path).map_err(|e| e.to_string())?;
    if file.metadata().map_err(|e| e.to_string())?.len() > limit {
        return Err("the file is too big".to_string());
    }
    let mut bytes = Vec::new();
    file.take(limit).read_to_end(&mut bytes).map_err(|e| e.to_string())?;
    if bytes.contains(&0) {
        return Err("not a text file".to_string());
    }
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

/// At most `max` characters, never half of one.
pub fn clip(text: &str, max: usize) -> String {
    match text.char_indices().nth(max) {
        Some((end, _)) => format!("{}…", &text[..end]),
        None => text.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Scratch(PathBuf);
    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    /// `<scratch>/secret.txt` stays outside, `<scratch>/work` is opened.
    fn scratch() -> (Scratch, Folder) {
        let base = std::env::temp_dir().join(format!("local-tools-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(base.join("work/sub")).unwrap();
        std::fs::write(base.join("secret.txt"), "secret").unwrap();
        std::fs::write(base.join("work/a.txt"), "uno\nDue città\ntre\n").unwrap();
        std::fs::write(base.join("work/sub/b.md"), "due\n").unwrap();
        std::fs::write(base.join("work/.env"), "KEY=due\n").unwrap();
        std::fs::write(base.join("work/image.bin"), b"due\0due").unwrap();
        let folder = Folder::open(&base.join("work"), &[]).unwrap();
        (Scratch(base), folder)
    }

    #[test]
    fn lists_reads_and_searches_inside_the_folder() {
        let (_scratch, folder) = scratch();
        assert_eq!(folder.list(&json!({})).unwrap(), "a.txt\nimage.bin\nsub/b.md");
        assert_eq!(folder.list(&json!({ "path": "sub" })).unwrap(), "sub/b.md");
        assert_eq!(folder.read(&json!({ "path": "a.txt", "start_line": 2 })).unwrap(), "Due città\ntre\n");
        assert_eq!(
            folder.search(&json!({ "query": "DUE" })).unwrap(),
            "a.txt:2: Due città\nsub/b.md:1: due"
        );
        assert!(folder.read(&json!({ "path": "image.bin" })).is_err());
        assert!(folder.read(&json!({})).is_err());
    }

    #[test]
    fn nothing_outside_the_folder_is_reachable() {
        let (scratch, folder) = scratch();
        let secret = scratch.0.join("secret.txt");
        let mut paths = vec!["../secret.txt".to_string(), "sub/../../secret.txt".into(), secret.to_string_lossy().into_owned()];
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&secret, scratch.0.join("work/link.txt")).unwrap();
            std::os::unix::fs::symlink(&scratch.0, scratch.0.join("work/up")).unwrap();
            paths.extend(["link.txt".into(), "up/secret.txt".into()]);
        }
        for path in &paths {
            assert!(folder.read(&json!({ "path": path })).is_err(), "read {path}");
        }
        assert_eq!(folder.search(&json!({ "query": "secret" })).unwrap(), "nothing found");
        for path in ["../new.txt", "sub/../../new.txt", "/etc/new.txt", "up/new.txt", "link.txt"] {
            assert!(folder.prepare(&json!({ "path": path, "content": "x" })).is_err(), "write {path}");
        }
        assert!(!scratch.0.join("new.txt").exists());
        assert_eq!(std::fs::read_to_string(secret).unwrap(), "secret");
    }

    #[test]
    fn a_granted_folder_can_be_read_and_nothing_beside_it() {
        let (scratch, _) = scratch();
        let base = std::fs::canonicalize(&scratch.0).unwrap();
        std::fs::create_dir(base.join("notes")).unwrap();
        std::fs::write(base.join("notes/n.txt"), "due note\n").unwrap();
        let path = |name: &str| base.join(name).to_string_lossy().into_owned();
        let folder = Folder::open(&base.join("work"), &[path("notes"), path("gone")]).unwrap();
        assert_eq!(folder.others(), path("notes"));
        let note = base.join("notes").join("n.txt").to_string_lossy().into_owned();
        assert_eq!(folder.list(&json!({ "path": path("notes") })).unwrap(), note);
        assert_eq!(folder.read(&json!({ "path": note })).unwrap(), "due note\n");
        assert_eq!(
            folder.search(&json!({ "query": "due", "path": path("notes") })).unwrap(),
            format!("{note}:1: due note")
        );
        // Without a folder the search stays in the project.
        assert!(!folder.search(&json!({ "query": "due" })).unwrap().contains("note"));
        assert!(folder.read(&json!({ "path": path("secret.txt") })).is_err());
        assert!(folder.read(&json!({ "path": format!("{}/../secret.txt", path("notes")) })).is_err());
        // Reading only.
        assert!(folder.prepare(&json!({ "path": format!("{note}.new"), "content": "x" })).is_err());
    }

    #[test]
    fn a_new_file_never_replaces_one_and_is_never_hidden() {
        let (scratch, folder) = scratch();
        let args = |path: &str| json!({ "path": path, "content": "x;y\n" });
        for path in ["a.txt", "./a.txt", "sub", ".env2", ".git/hooks/pre-commit", "sub/.x", "a.txt/b", "c:evil", "", "."] {
            assert!(folder.prepare(&args(path)).is_err(), "{path}");
        }
        let file = folder.prepare(&args("out/orders.csv")).unwrap();
        assert!(!scratch.0.join("work/out").exists(), "nothing happens before the yes");
        assert_eq!(folder.create(&file).unwrap(), "created out/orders.csv");
        assert_eq!(std::fs::read_to_string(scratch.0.join("work/out/orders.csv")).unwrap(), "x;y\n");
        // Taken while the question was open.
        assert!(folder.create(&file).is_err());
        // An absolute path inside the folder is the same file.
        let inside = scratch.0.join("work/new.txt");
        let inside = Folder::open(&scratch.0.join("work"), &[]).unwrap().root.join(inside.file_name().unwrap());
        assert_eq!(folder.prepare(&args(inside.to_str().unwrap())).unwrap().shown, "new.txt");
    }

    /// Following the notes about where to go on reads every line once.
    #[test]
    fn a_long_file_is_read_in_pages_without_losing_lines() {
        let (scratch, folder) = scratch();
        let all: String = (1..=3000).map(|n| format!("riga è {n}\n")).collect();
        std::fs::write(scratch.0.join("work/long.txt"), &all).unwrap();
        let (mut start, mut seen, mut pages) = (1u64, String::new(), 0);
        loop {
            let page = folder.read(&json!({ "path": "long.txt", "start_line": start })).unwrap();
            pages += 1;
            assert!(page.chars().count() < MAX_RESULT + 100);
            match page.rsplit_once("\n[cut here: go on with start_line ") {
                Some((text, next)) => {
                    seen.push_str(text);
                    seen.push('\n');
                    start = next.trim_end_matches(']').parse().unwrap();
                }
                None => {
                    seen.push_str(&page);
                    break;
                }
            }
        }
        assert!(pages > 1);
        assert_eq!(seen.replace("\n\n", "\n"), all);
    }
}
