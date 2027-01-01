//! Claude in Chrome: the user's own browser in Claude Code turns. The CLI does
//! the work (`--chrome`) and talks to its browser extension through a native
//! messaging manifest. It writes that manifest only for the browsers it knows,
//! so a Chromium browser it does not (Brave Origin) has the extension and no
//! link. [`link`] copies the CLI's own manifest there; it never writes one from
//! scratch, never changes an existing one and reads nothing else of a profile.

use std::io::Write;
use std::path::{Path, PathBuf};

const EXTENSION_ID: &str = "fcoeoabgfenejglbffodgkkbkcdhcgfn";
const MANIFEST: &str = "com.anthropic.claude_code_browser_extension.json";

/// Data folders of Chromium browsers under the user's config folder.
/// Brave keeps one folder per edition, listed at run time.
const BROWSERS: &[&str] = if cfg!(target_os = "macos") {
    &["Google/Chrome", "Google/Chrome Beta", "Chromium", "Microsoft Edge", "Vivaldi", "com.operasoftware.Opera"]
} else {
    &["google-chrome", "google-chrome-beta", "chromium", "microsoft-edge", "vivaldi", "opera"]
};
const BRAVE: &str = "BraveSoftware";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BrowserLink {
    /// At least one browser has the extension and the manifest.
    Ready,
    /// No browser has the extension.
    NoExtension,
    /// The CLI never wrote its manifest: `claude --chrome` was never run.
    NoManifest,
    /// Windows keeps the manifests in the registry, which is left to the CLI.
    Unknown,
}

/// Connects every browser that has the extension. Runs only when the user
/// turns the browser on.
pub fn link() -> Result<BrowserLink, String> {
    if cfg!(windows) {
        return Ok(BrowserLink::Unknown);
    }
    let config = dirs::config_dir().ok_or("no config folder")?;
    link_in(&config)
}

fn link_in(config: &Path) -> Result<BrowserLink, String> {
    let browsers = browsers(config);
    let with_extension: Vec<_> = browsers.iter().filter(|dir| has_extension(dir)).collect();
    if with_extension.is_empty() {
        return Ok(BrowserLink::NoExtension);
    }
    let missing: Vec<_> =
        with_extension.iter().map(|dir| manifest_of(dir)).filter(|path| !path.exists()).collect();
    if missing.is_empty() {
        return Ok(BrowserLink::Ready);
    }
    let Some(manifest) = browsers.iter().find_map(|dir| cli_manifest(&manifest_of(dir))) else {
        return Ok(if missing.len() < with_extension.len() {
            BrowserLink::Ready
        } else {
            BrowserLink::NoManifest
        });
    };
    for path in missing {
        write_new(&path, &manifest).map_err(|e| format!("{}: {e}", path.display()))?;
    }
    Ok(BrowserLink::Ready)
}

fn browsers(config: &Path) -> Vec<PathBuf> {
    let mut found: Vec<_> = BROWSERS.iter().map(|name| config.join(name)).collect();
    found.extend(subdirs(&config.join(BRAVE)));
    found.retain(|dir| dir.is_dir());
    found
}

fn subdirs(dir: &Path) -> Vec<PathBuf> {
    let mut dirs: Vec<_> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| path.is_dir())
        .collect();
    dirs.sort();
    dirs
}

/// In any profile ("Default", "Profile 1", …).
fn has_extension(browser: &Path) -> bool {
    subdirs(browser).iter().any(|profile| profile.join("Extensions").join(EXTENSION_ID).is_dir())
}

fn manifest_of(browser: &Path) -> PathBuf {
    browser.join("NativeMessagingHosts").join(MANIFEST)
}

/// The text of a manifest written by the CLI, if it is for this extension and
/// the program it starts is still there.
fn cli_manifest(path: &Path) -> Option<String> {
    let text = std::fs::read_to_string(path).ok()?;
    let value: serde_json::Value = serde_json::from_str(&text).ok()?;
    let origin = format!("chrome-extension://{EXTENSION_ID}/");
    let ours = value["allowed_origins"].as_array()?.iter().any(|o| o.as_str() == Some(&origin));
    let program = Path::new(value["path"].as_str()?);
    (ours && program.is_absolute() && program.is_file()).then_some(text)
}

/// Never over an existing file: one that appeared meanwhile is the CLI's.
fn write_new(path: &Path, text: &str) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    match std::fs::OpenOptions::new().write(true).create_new(true).open(path) {
        Ok(mut file) => file.write_all(text.as_bytes()),
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => Ok(()),
        Err(error) => Err(error),
    }
}

#[cfg(all(test, not(windows)))]
mod tests {
    use super::*;

    struct Config(PathBuf);
    impl Config {
        fn new() -> Self {
            let dir = std::env::temp_dir().join(format!("kitsubi-browser-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }
        fn extension(&self, browser: &str, profile: &str) {
            let dir = self.0.join(browser).join(profile).join("Extensions").join(EXTENSION_ID);
            std::fs::create_dir_all(dir).unwrap();
        }
        fn manifest(&self, browser: &str, program: &Path) -> String {
            let text = serde_json::json!({
                "path": program,
                "allowed_origins": [format!("chrome-extension://{EXTENSION_ID}/")],
            })
            .to_string();
            write_new(&manifest_of(&self.0.join(browser)), &text).unwrap();
            text
        }
        fn program(&self) -> PathBuf {
            let path = self.0.join("host");
            std::fs::write(&path, "").unwrap();
            path
        }
        fn read(&self, browser: &str) -> Option<String> {
            std::fs::read_to_string(manifest_of(&self.0.join(browser))).ok()
        }
    }
    impl Drop for Config {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    const ORIGIN: &str = "BraveSoftware/Brave-Origin";
    const BROWSER: &str = "BraveSoftware/Brave-Browser";

    #[test]
    fn a_browser_the_cli_does_not_know_gets_its_manifest() {
        let config = Config::new();
        config.extension(ORIGIN, "Profile 2");
        let text = config.manifest(BROWSER, &config.program());
        std::fs::create_dir_all(config.0.join("BraveSoftware/Brave-Nightly/Default")).unwrap();
        assert_eq!(link_in(&config.0), Ok(BrowserLink::Ready));
        assert_eq!(config.read(ORIGIN), Some(text));
        // Without the extension nothing is written.
        assert_eq!(config.read("BraveSoftware/Brave-Nightly"), None);
        assert_eq!(link_in(&config.0), Ok(BrowserLink::Ready));
    }

    #[test]
    fn an_existing_manifest_is_never_changed() {
        let config = Config::new();
        config.extension(ORIGIN, "Default");
        config.manifest(BROWSER, &config.program());
        let own = config.manifest(ORIGIN, Path::new("/elsewhere"));
        assert_eq!(link_in(&config.0), Ok(BrowserLink::Ready));
        assert_eq!(config.read(ORIGIN), Some(own));
    }

    #[test]
    fn says_what_is_missing() {
        let config = Config::new();
        assert_eq!(link_in(&config.0), Ok(BrowserLink::NoExtension));
        config.extension(ORIGIN, "Default");
        assert_eq!(link_in(&config.0), Ok(BrowserLink::NoManifest));
        // One that starts a program that is gone is not worth copying.
        config.manifest(BROWSER, &config.0.join("gone"));
        assert_eq!(link_in(&config.0), Ok(BrowserLink::NoManifest));
        assert_eq!(config.read(ORIGIN), None);
    }
}
