//! The file being published: validation and the private staged copy.

use std::io::Read;
use std::path::{Path, PathBuf};

use super::{Embedded, PublishError, TooLarge};

/// Claude's own limit for the rendered page.
pub const MAX_PAGE_BYTES: u64 = 23 * 1024 * 1024;
/// The Artifact tool makes Claude read a file it did not write in full before
/// publishing it, so the page has to fit in the model's context. Past this
/// size the run would burn hundreds of thousands of tokens and then fail.
pub const MAX_READABLE_BYTES: u64 = 400 * 1024;

/// Looked through for what weighs the most, in a page that is too large.
const MAX_SCAN_BYTES: u64 = 64 * 1024 * 1024;
/// Smaller ones are not worth naming.
const HEAVY_BYTES: u64 = 10 * 1024;
const MAX_NAMED: usize = 5;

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
    check_with(path, embedded_in)
}

/// The same for a file the user has not allowed yet: nothing of it is read.
pub fn check_outside(path: &Path) -> Result<(), PublishError> {
    check_with(path, |_| Vec::new()).map(|_| ())
}

fn check_with(path: &Path, embedded: fn(&Path) -> Vec<Embedded>) -> Result<u64, PublishError> {
    if extension(path).is_none() {
        return Err(PublishError::InvalidFile("type".into()));
    }
    let meta = std::fs::metadata(path).map_err(|e| PublishError::InvalidFile(e.to_string()))?;
    if !meta.is_file() {
        return Err(PublishError::InvalidFile("type".into()));
    }
    check_size(path, meta.len(), embedded)?;
    Ok(meta.len())
}

fn check_size(path: &Path, len: u64, embedded: fn(&Path) -> Vec<Embedded>) -> Result<(), PublishError> {
    let too_large = |limit| TooLarge { bytes: len, limit, embedded: embedded(path) };
    match len {
        0 => Err(PublishError::InvalidFile("empty".into())),
        n if n > MAX_PAGE_BYTES => Err(PublishError::FileTooLarge(Some(too_large(MAX_PAGE_BYTES)))),
        n if n > MAX_READABLE_BYTES => Err(PublishError::FileTooLargeToRead(too_large(MAX_READABLE_BYTES))),
        _ => Ok(()),
    }
}

/// Only to say what to cut: a file that cannot be read has nothing to name.
fn embedded_in(path: &Path) -> Vec<Embedded> {
    let mut bytes = Vec::new();
    match std::fs::File::open(path).and_then(|file| file.take(MAX_SCAN_BYTES).read_to_end(&mut bytes)) {
        Ok(_) => heaviest(&bytes),
        Err(_) => Vec::new(),
    }
}

fn heaviest(page: &[u8]) -> Vec<Embedded> {
    const START: &[u8] = b"data:";
    let (mut found, mut line, mut at) = (Vec::new(), 1, 0);
    while at < page.len() {
        if page[at] == b'\n' {
            line += 1;
        }
        if !page[at..].starts_with(START) {
            at += 1;
            continue;
        }
        let rest = &page[at + START.len()..];
        let mime_len = rest.iter().take(100).position(|b| !(b.is_ascii_alphanumeric() || b"/+-.".contains(b))).unwrap_or(0);
        let mime = &rest[..mime_len];
        if !mime.contains(&b'/') || !matches!(rest.get(mime_len), Some(b';' | b',')) {
            at += START.len();
            continue;
        }
        let len = rest.iter().position(|b| b.is_ascii_whitespace() || b"\"'`<>)".contains(b)).unwrap_or(rest.len());
        if len as u64 >= HEAVY_BYTES {
            found.push(Embedded { mime: String::from_utf8_lossy(mime).into_owned(), line, bytes: len as u64 });
        }
        at += START.len() + len;
    }
    found.sort_by_key(|each| std::cmp::Reverse(each.bytes));
    found.truncate(MAX_NAMED);
    found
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
    check_size(path, bytes.len() as u64, embedded_in)?;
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
        assert!(matches!(load(&write("d.html", &big)).unwrap_err(), PublishError::FileTooLargeToRead(size) if size.embedded.is_empty() && size.bytes == MAX_READABLE_BYTES + 1));
        let huge = dir.0.join("e.html");
        std::fs::File::create(&huge).unwrap().set_len(MAX_PAGE_BYTES + 1).unwrap();
        assert!(matches!(load(&huge).unwrap_err(), PublishError::FileTooLarge(Some(size)) if size.limit == MAX_PAGE_BYTES));
        assert_eq!(load(&write("My Page.HTM", b"<p>")).unwrap().staged_name, "My-Page.htm");
    }

    #[test]
    fn a_file_not_allowed_yet_is_measured_and_not_read() {
        let dir = Scratch::new();
        let path = dir.0.join("a.html");
        std::fs::write(&path, format!("<img src=\"data:image/png;base64,{}\">", "A".repeat(MAX_READABLE_BYTES as usize))).unwrap();
        let named = |checked: Result<(), PublishError>| match checked.unwrap_err() {
            PublishError::FileTooLargeToRead(size) => size.embedded.len(),
            other => panic!("{other:?}"),
        };
        assert_eq!(named(check(&path).map(|_| ())), 1);
        assert_eq!(named(check_outside(&path)), 0);
    }

    #[test]
    fn names_what_weighs_the_most() {
        let image = |mime: &str, size: usize| format!("data:{mime};base64,{}", "A".repeat(size));
        let page = format!(
            "<p>data: none</p>\n<img src=\"{}\">\n<style>a{{background:url({})}}</style>\n<img src='{}'><script>const data:x</script>",
            image("image/png", 20_000),
            image("image/svg+xml", 90_000),
            image("image/gif", 50),
        );
        let found = heaviest(page.as_bytes());
        let named: Vec<_> = found.iter().map(|each| (each.mime.as_str(), each.line, each.bytes / 1000)).collect();
        assert_eq!(named, [("image/svg+xml", 3, 90), ("image/png", 2, 20)]);
        assert_eq!(heaviest(image("image/png", 20_000).as_bytes()).len(), 1);
        assert_eq!(heaviest(image("font/woff2", 20_000).repeat(9).as_bytes()).len(), 1);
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
