//! Tracker access through the GitHub CLI's own login: private repositories,
//! organizations, relations between issues, and every edit. The sidebar's panels
//! read the user's pull requests and issues with it too.
//!
//! - Off until the desktop user agrees in a confirmation dialog that names the
//!   command run and the only host the token goes to (AGENTS.md, rules on
//!   other programs' credentials). The answer lives in
//!   `<app home>/gh-login-consent.json`; the web bridge has no route to set it.
//! - The token is asked from `gh auth token` each time one of them reads or edits
//!   and is never stored, logged or returned to the frontend. An external
//!   process is needed because `gh` keeps the token in the system keyring or in
//!   its own config, and Thock must not open the keyring itself.
//! - Nothing here runs on focus or a timer: only when the user opens, refreshes
//!   or edits something in the Tracker, or opens or refreshes a sidebar panel (one
//!   left open is read once when the app starts).

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use serde::{Deserialize, Serialize};

const CONSENT_FILE: &str = "gh-login-consent.json";
/// The token is sent here and nowhere else.
pub const HOST: &str = "api.github.com";
const TIMEOUT: Duration = Duration::from_secs(10);

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Record {
    granted: bool,
    /// Epoch ms of the grant, for support.
    at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GhLogin {
    /// The user allowed Thock to use the `gh` login.
    pub enabled: bool,
    /// `gh` was found on this machine. Says nothing about its login state.
    pub available: bool,
    /// What runs, as shown in the consent dialog.
    pub command: String,
    pub host: &'static str,
}

fn consent_path() -> PathBuf {
    thock_core::paths::app_home().join(CONSENT_FILE)
}

fn granted_at(path: &Path) -> bool {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str::<Record>(&raw).ok())
        .is_some_and(|r| r.granted)
}

fn set_at(path: &Path, enabled: bool, now_ms: i64) -> Result<(), String> {
    if !enabled {
        return match std::fs::remove_file(path) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err("github.err.storage".into()),
            _ => Ok(()),
        };
    }
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|_| "github.err.storage".to_string())?;
    }
    let text = serde_json::to_string(&Record { granted: true, at: now_ms })
        .map_err(|_| "github.err.storage".to_string())?;
    let tmp = path.with_extension(format!("tmp-{}", uuid::Uuid::new_v4()));
    let written = std::fs::write(&tmp, text).and_then(|_| std::fs::rename(&tmp, path));
    if written.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    written.map_err(|_| "github.err.storage".to_string())
}

fn gh_binary() -> Option<PathBuf> {
    thock_core::process::resolve::find_cli_binary("gh", None)
}

const ARGS: [&str; 4] = ["auth", "token", "--hostname", "github.com"];

/// A plausible GitHub token: one line of `[A-Za-z0-9_]`, nothing else. Anything
/// else (a prompt, an error text) is not used.
fn token_of(stdout: &[u8]) -> Option<String> {
    let text = std::str::from_utf8(stdout).ok()?.trim();
    let ok = (20..=512).contains(&text.len())
        && text.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_');
    ok.then(|| text.to_string())
}

#[cfg_attr(feature = "tauri", tauri::command)]
pub fn gh_login_get() -> GhLogin {
    GhLogin {
        enabled: granted_at(&consent_path()),
        available: gh_binary().is_some(),
        command: format!("gh {}", ARGS.join(" ")),
        host: HOST,
    }
}

/// Desktop only on purpose: the web bridge has no route for it, so a remote
/// client cannot make the host read the `gh` login.
#[cfg_attr(feature = "tauri", tauri::command)]
pub fn gh_login_set(enabled: bool) -> Result<(), String> {
    let now_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);
    set_at(&consent_path(), enabled, now_ms)
}

/// The `gh` token when the user allowed it and `gh` has a login, else `None`.
pub(crate) async fn token() -> Option<String> {
    if !granted_at(&consent_path()) {
        return None;
    }
    let bin = gh_binary()?;
    let mut command = thock_core::process::command_for_binary(&bin.to_string_lossy());
    command
        .args(ARGS)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        // Never prompt: gh only prints a stored token.
        .env("GH_PROMPT_DISABLED", "1")
        .kill_on_drop(true);
    #[cfg(windows)]
    thock_core::process::hide_console(&mut command);
    let output = tokio::time::timeout(TIMEOUT, command.output()).await.ok()?.ok()?;
    if !output.status.success() {
        return None;
    }
    token_of(&output.stdout)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn consent_is_off_until_granted_and_removable() {
        let dir = std::env::temp_dir().join(format!("thock-gh-{}", uuid::Uuid::new_v4()));
        let path = dir.join(CONSENT_FILE);
        assert!(!granted_at(&path));
        set_at(&path, true, 1).unwrap();
        assert!(granted_at(&path));
        set_at(&path, false, 2).unwrap();
        assert!(!granted_at(&path));
        // Revoking twice is fine.
        set_at(&path, false, 3).unwrap();
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn only_a_plain_token_is_used() {
        assert_eq!(
            token_of(b"gho_abcdefghijklmnopqrstuvwxyz0123\n").as_deref(),
            Some("gho_abcdefghijklmnopqrstuvwxyz0123")
        );
        assert_eq!(token_of(b""), None);
        assert_eq!(token_of(b"short"), None);
        assert_eq!(token_of(b"no oauth token found for github.com"), None);
        assert_eq!(token_of(b"gho_abc\ngho_def_ghijklmnopqrstuvwxyz"), None);
    }
}
