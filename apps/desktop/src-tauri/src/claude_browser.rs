//! Settings › Engines › Claude: use the user's own browser in chats. Desktop
//! only, never in web/dispatch.rs: a remote client must not be able to hand a
//! turn the browser of this computer.

use tauri::{AppHandle, Emitter};
use thock_engine_claude::browser::{link, BrowserLink};

use crate::settings::{persist_settings_committed, read_settings, settings_write_lock};

/// Saves the choice. Turned on, it first connects the browsers and answers how
/// that went: "ready", "noExtension", "noManifest" or "unknown".
#[tauri::command(async)]
pub fn claude_browser_set(app: AppHandle, on: bool) -> Result<&'static str, String> {
    let state = if on { link()? } else { BrowserLink::Unknown };
    {
        let _guard = settings_write_lock();
        let mut settings = read_settings()?;
        settings.claude_browser = on;
        // A warning is about some other field; ours is on disk by then.
        if let Some(warning) = persist_settings_committed(&mut settings)? {
            eprintln!("[claude-browser] settings saved with a warning: {warning}");
        }
    }
    let _ = app.emit("settings://changed", ());
    Ok(match state {
        BrowserLink::Ready => "ready",
        BrowserLink::NoExtension => "noExtension",
        BrowserLink::NoManifest => "noManifest",
        BrowserLink::Unknown => "unknown",
    })
}
