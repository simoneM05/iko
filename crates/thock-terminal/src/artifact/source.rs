//! The file being published: validation and the private staged copy.

use std::io::Read;
use std::path::{Path, PathBuf};

use super::PublishError;

/// Claude's own limit for the rendered page.
pub const MAX_PAGE_BYTES: u64 = 23 * 1024 * 1024;
/// The Artifact tool makes Claude read a file it did not write in full before
/// publishing it, so the page has to fit in the model's context. Past this
/// size the run would burn hundreds of thousands of tokens and then fail.
pub const MAX_READABLE_BYTES: u64 = 400 * 1024;

const EXTENSIONS: [&str; 3] = ["html", "htm", "md"];

#[derive(Debug)]
pub struct Source {
    /// File name for the staged copy: no character with a meaning for a
    /// shell, a prompt or the terminal.
    pub staged_name: String,
    pub bytes: Vec<u8>,
}

fn extension(path: &Path) -> Option<String> {
    let ext = path.extension()?.to_str()?.to_ascii_lowercase();
    EXTENSIONS.contains(&ext.as_str()).then_some(ext)
}

/// Checks that need no content. `path` must already be canonical: the
/// extension is the one of the real file, so a `page.html` symlink to a
/// private key is refused.
pub fn check(path: &Path) -> Result<u64, PublishError> {
    if extension(path).is_none() {
        return Err(PublishError::InvalidFile("type".into()));
    }
    let meta = std::fs::metadata(path).map_err(|e| PublishError::InvalidFile(e.to_string()))?;
    if !meta.is_file() {
        return Err(PublishError::InvalidFile("type".into()));
    }
    check_size(meta.len())?;
    Ok(meta.len())
}

fn check_size(len: u64) -> Result<(), PublishError> {
    match len {
        0 => Err(PublishError::InvalidFile("empty".into())),
        n if n > MAX_PAGE_BYTES => Err(PublishError::FileTooLarge),
        n if n > MAX_READABLE_BYTES => Err(PublishError::FileTooLargeToRead),
        _ => Ok(()),
    }
}

pub fn load(path: &Path) -> Result<Source, PublishError> {
    check(path)?;
    let ext = extension(path).ok_or_else(|| PublishError::InvalidFile("type".into()))?;
    let file = std::fs::File::open(path).map_err(|e| PublishError::InvalidFile(e.to_string()))?;
    let mut bytes = Vec::new();
    // Bounded: the file may grow between the check and the read.
    file.take(MAX_READABLE_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| PublishError::InvalidFile(e.to_string()))?;
    check_size(bytes.len() as u64)?;
    let text =
        std::str::from_utf8(&bytes).map_err(|_| PublishError::InvalidFile("encoding".into()))?;
    if text.contains('\u{FFFD}') {
        return Err(PublishError::InvalidFile("encoding".into()));
    }
    let stem = path.file_stem().unwrap_or_default().to_string_lossy();
    Ok(Source {
        staged_name: format!("{}.{ext}", safe_stem(&stem)),
        bytes,
    })
}

/// Markdown pages are titled after their file name, so the name is kept as
/// far as it is harmless.
fn safe_stem(stem: &str) -> String {
    let mut out = String::new();
    for ch in stem.chars().take(80) {
        if ch.is_alphanumeric() || ch == '_' {
            out.push(ch);
        } else if !out.ends_with('-') {
            out.push('-');
        }
    }
    let out = out.trim_matches('-');
    if out.is_empty() {
        "page".into()
    } else {
        out.into()
    }
}

/// The only file the hidden session can read. Removed on drop.
pub struct Staged {
    pub dir: PathBuf,
    pub file: PathBuf,
}

impl Staged {
    pub fn create(dir: &Path, source: &Source) -> Result<Self, PublishError> {
        let fail = |e: std::io::Error| PublishError::Failed(format!("staging: {e}"));
        std::fs::create_dir_all(dir).map_err(fail)?;
        let meta = std::fs::symlink_metadata(dir).map_err(fail)?;
        if !meta.is_dir() {
            return Err(PublishError::Failed("staging: not a directory".into()));
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700)).map_err(fail)?;
        }
        // Leftovers of a run that ended with the app being killed. Only plain
        // files are ever written here.
        for entry in std::fs::read_dir(dir).map_err(fail)?.flatten() {
            if entry.file_type().is_ok_and(|kind| !kind.is_dir()) {
                let _ = std::fs::remove_file(entry.path());
            }
        }
        let dir = strip_verbatim(std::fs::canonicalize(dir).map_err(fail)?);
        let staged = Staged {
            file: dir.join(&source.staged_name),
            dir,
        };
        let mut options = std::fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options.open(&staged.file).map_err(fail)?;
        std::io::Write::write_all(&mut file, &source.bytes).map_err(fail)?;
        Ok(staged)
    }

    /// The name a page has among the files of its artifact.
    pub fn page_name(&self) -> &'static str {
        let markdown = self.file.extension().is_some_and(|ext| ext == "md");
        if markdown { "index.md" } else { "index.html" }
    }

    /// Whether a path named by the tool call is the staged file.
    pub fn is_file(&self, path: &str) -> bool {
        let candidate = self.dir.join(path);
        candidate == self.file
            || std::fs::canonicalize(candidate).is_ok_and(|p| strip_verbatim(p) == self.file)
    }
}

impl Drop for Staged {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.file);
    }
}

fn strip_verbatim(path: PathBuf) -> PathBuf {
    match path.to_str().and_then(|s| s.strip_prefix(r"\\?\")) {
        Some(rest) if !rest.starts_with("UNC\\") => PathBuf::from(rest),
        _ => path,
    }
}

#[cfg(test)]
mod tests {
    use super::super::test_util::Scratch;
    use super::*;

    #[test]
    fn file_names_lose_everything_that_could_be_an_instruction_or_syntax() {
        assert_eq!(safe_stem("Città note_1"), "Città-note_1");
        assert_eq!(safe_stem("a\"; rm -rf $HOME\n`x`"), "a-rm-rf-HOME-x");
        assert_eq!(safe_stem("..."), "page");
        assert!(safe_stem(&"x".repeat(500)).len() <= 80);
    }

    #[test]
    fn rejects_unsupported_empty_large_and_undecodable_files() {
        let dir = Scratch::new();
        let write = |name: &str, bytes: &[u8]| {
            let path = dir.0.join(name);
            std::fs::write(&path, bytes).unwrap();
            path
        };
        let invalid = |what: &str| PublishError::InvalidFile(what.into());
        assert_eq!(load(&write("a.txt", b"x")).unwrap_err(), invalid("type"));
        assert_eq!(load(&write("a.html", b"")).unwrap_err(), invalid("empty"));
        assert_eq!(load(&write("b.html", b"\xff\xfe\0")).unwrap_err(), invalid("encoding"));
        assert_eq!(load(&write("c.md", "a\u{FFFD}".as_bytes())).unwrap_err(), invalid("encoding"));
        let big = vec![b'x'; MAX_READABLE_BYTES as usize + 1];
        assert_eq!(load(&write("d.html", &big)).unwrap_err(), PublishError::FileTooLargeToRead);
        let huge = dir.0.join("e.html");
        std::fs::File::create(&huge).unwrap().set_len(MAX_PAGE_BYTES + 1).unwrap();
        assert_eq!(load(&huge).unwrap_err(), PublishError::FileTooLarge);
        assert_eq!(load(&write("My Page.HTM", b"<p>")).unwrap().staged_name, "My-Page.htm");
    }

    #[test]
    fn staging_is_private_holds_one_file_and_cleans_up() {
        let root = Scratch::new();
        let dir = root.0.join("stage");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("old.html"), "old").unwrap();
        let source = Source { staged_name: "p.html".into(), bytes: b"<p>".to_vec() };
        let staged = Staged::create(&dir, &source).unwrap();
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
        assert!(staged.is_file("p.html"));
        assert!(staged.is_file(staged.file.to_str().unwrap()));
        assert!(!staged.is_file("/etc/hostname"));
        assert!(!staged.is_file("../x.html"));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = |p: &Path| std::fs::metadata(p).unwrap().permissions().mode() & 0o777;
            assert_eq!((mode(&dir), mode(&staged.file)), (0o700, 0o600));
        }
        drop(staged);
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0);
    }
}
