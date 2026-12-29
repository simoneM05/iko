//! Integrated terminal: one PTY session per frontend terminal tab.
//! The Tauri commands are thin wrappers in the app (terminal.rs) that hand
//! over the session registry and the output sink they hold in `TerminalState`.
//!
//! Output is pushed through the terminal `EventSink` (32ms / 64KB batching)
//! as `terminal://output` arrays of `{ id, data }` so output floods (e.g.
//! `cat` of a large file) never swamp the IPC channel with one event per
//! 8KB read.

pub mod artifact;
mod integration;

use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::Arc;

use portable_pty::{native_pty_system, CommandBuilder, PtySize};
use serde::Serialize;
use tokio::sync::Mutex;

use thock_core::event_sink::EventSink;

pub const TERMINAL_OUTPUT_EVENT: &str = "terminal://output";

pub struct TerminalSession {
    pub master: Mutex<Box<dyn portable_pty::MasterPty + Send>>,
    pub writer: Mutex<Box<dyn Write + Send>>,
    pub child: Mutex<Box<dyn portable_pty::Child + Send>>,
    /// Whether the shell was started with our marks (integration.rs).
    pub integrated: bool,
}

/// Sessions keyed by frontend-generated terminal id (globally unique).
pub type TerminalRegistry = Arc<Mutex<HashMap<String, Arc<TerminalSession>>>>;

/// Stato del terminale integrato, gestito dall'app come stato Tauri a sé.
pub struct TerminalState {
    pub terminals: TerminalRegistry,
    /// Sink dell'output (`terminal://output`), separato da quello della chat.
    pub output: Arc<EventSink>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct TerminalOutput {
    id: String,
    data: String,
    /// The shell ended by itself; nothing more comes from this session.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    exited: bool,
}

/// How the program in the foreground reads what is typed.
#[derive(Serialize, Debug, PartialEq, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub struct TerminalInputMode {
    /// Off while a program asks for a password.
    pub echo: bool,
    /// Line by line; off when it wants every key (an editor, a menu).
    pub canonical: bool,
}

fn default_shell_path() -> String {
    #[cfg(windows)]
    {
        std::env::var("COMSPEC").unwrap_or_else(|_| "cmd.exe".to_string())
    }
    #[cfg(not(windows))]
    {
        std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".to_string())
    }
}
/// Settings "terminalShellPath" wins when set and valid; anything else (unset,
/// blank, hand-edited junk) falls back to the auto-detected shell so a bad
/// value can never wedge every terminal spawn.
pub fn resolve_shell_path() -> String {
    let configured = thock_settings::settings::read_settings()
        .ok()
        .and_then(|s| s.terminal_shell_path)
        .map(|p| p.trim().to_string())
        .filter(|p| !p.is_empty());
    match configured {
        Some(path) => match thock_settings::settings::validate_bin_override(&path) {
            Ok(canonical) => canonical.to_string_lossy().into_owned(),
            Err(_) => default_shell_path(),
        },
        None => default_shell_path(),
    }
}

/// Host facts needed to quote input for the shell that actually owns the PTY.
/// This deliberately comes from the native host: web-access renderers may run
/// on a different OS from the terminal.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalHostInfo {
    platform: &'static str,
    shell_path: String,
}

pub fn terminal_host_info() -> TerminalHostInfo {
    TerminalHostInfo {
        platform: std::env::consts::OS,
        shell_path: resolve_shell_path(),
    }
}

/// A shell the terminal can open.
#[derive(Debug, PartialEq, Serialize)]
pub struct TerminalShell {
    name: String,
    path: String,
}

/// The usual shells found on this computer, in the order Settings lists them:
/// a look at known paths, nothing is started.
pub fn terminal_shells() -> Vec<TerminalShell> {
    #[cfg(windows)]
    let candidates = {
        let system = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".to_string());
        let programs = std::env::var("ProgramFiles").unwrap_or_else(|_| r"C:\Program Files".to_string());
        vec![
            ("PowerShell 7", format!(r"{programs}\PowerShell\7\pwsh.exe")),
            ("Windows PowerShell", format!(r"{system}\System32\WindowsPowerShell\v1.0\powershell.exe")),
            ("cmd", format!(r"{system}\System32\cmd.exe")),
        ]
    };
    #[cfg(not(windows))]
    let candidates = {
        let mut list = Vec::new();
        for (name, file) in [("Bash", "bash"), ("Zsh", "zsh"), ("Fish", "fish")] {
            for dir in ["/bin", "/usr/bin", "/usr/local/bin", "/opt/homebrew/bin"] {
                list.push((name, format!("{dir}/{file}")));
            }
        }
        list
    };
    existing_shells(candidates, |path| std::path::Path::new(path).is_file())
}

/// The first path that exists for each name.
fn existing_shells(
    candidates: Vec<(&str, String)>,
    exists: impl Fn(&str) -> bool,
) -> Vec<TerminalShell> {
    let mut found: Vec<TerminalShell> = Vec::new();
    for (name, path) in candidates {
        if !found.iter().any(|shell| shell.name == name) && exists(&path) {
            found.push(TerminalShell { name: name.to_string(), path });
        }
    }
    found
}

/// Force a UTF-8 locale so tools emitting non-ASCII (git, ls, CLIs) don't
/// fall back to garbled C-locale output.
fn resolve_locale() -> String {
    let candidate = std::env::var("LC_ALL")
        .or_else(|_| std::env::var("LANG"))
        .unwrap_or_else(|_| "en_US.UTF-8".to_string());
    let lower = candidate.to_lowercase();
    if lower.contains("utf-8") || lower.contains("utf8") {
        return candidate;
    }
    "en_US.UTF-8".to_string()
}

/// Blocking PTY reads run on their own thread; decoded chunks go to the
/// batching sink. Splits only on UTF-8 boundaries so multibyte characters
/// straddling two reads survive intact.
fn spawn_reader(
    sink: Arc<EventSink>,
    registry: TerminalRegistry,
    id: String,
    session: Arc<TerminalSession>,
    mut reader: Box<dyn Read + Send>,
) {
    std::thread::spawn(move || {
        // sink.push schedules its flush via tokio::spawn; this std thread has
        // no runtime of its own, so enter the app runtime for the thread's
        // lifetime (plain Handle::enter, no block_on: reads must not block
        // the runtime).
        let runtime = thock_core::process::runtime_handle();
        let _runtime_guard = runtime.enter();
        let emit = |data: String| {
            if data.is_empty() {
                return;
            }
            let payload = serde_json::to_value(TerminalOutput {
                id: id.clone(),
                data,
                exited: false,
            })
            .unwrap_or(serde_json::Value::Null);
            sink.push(payload);
        };
        let mut buffer = [0u8; 8192];
        let mut pending: Vec<u8> = Vec::new();
        let mut read_failed = false;
        loop {
            match reader.read(&mut buffer) {
                Ok(0) => break,
                Ok(count) => {
                    pending.extend_from_slice(&buffer[..count]);
                    loop {
                        match std::str::from_utf8(&pending) {
                            Ok(decoded) => {
                                emit(decoded.to_string());
                                pending.clear();
                                break;
                            }
                            Err(error) => {
                                let valid_up_to = error.valid_up_to();
                                if valid_up_to > 0 {
                                    emit(
                                        String::from_utf8_lossy(&pending[..valid_up_to])
                                            .into_owned(),
                                    );
                                    pending.drain(..valid_up_to);
                                }
                                // Incomplete trailing sequence: wait for more bytes.
                                if error.error_len().is_none() {
                                    break;
                                }
                                // Invalid bytes: drop them and resync.
                                let invalid_len = error.error_len().unwrap_or(1);
                                pending.drain(..invalid_len.min(pending.len()));
                            }
                        }
                    }
                }
                Err(_) => {
                    read_failed = true;
                    break;
                }
            }
        }
        // Shell exited (or read failed): drop the session so a later write
        // fails with "not found" and the frontend respawns on demand. A read
        // FAILURE with the shell still alive is different from a clean EOF:
        // kill the shell too, or it leaks as an ownerless process.
        let ended = runtime.block_on(async {
            if read_failed {
                kill_session(Arc::clone(&session)).await;
            }
            let mut sessions = registry.lock().await;
            let ours = sessions
                .get(&id)
                .is_some_and(|current| Arc::ptr_eq(current, &session));
            if ours {
                sessions.remove(&id);
            }
            ours
        });
        // Not for a session closed or replaced from the app: it knows already.
        if ended {
            let last = TerminalOutput { id: id.clone(), data: String::new(), exited: true };
            sink.push(serde_json::to_value(last).unwrap_or(serde_json::Value::Null));
        }
    });
}

async fn kill_session(session: Arc<TerminalSession>) {
    let mut child = session.child.lock().await;
    let _ = child.kill();
}

/// Kill every session; called when the window is destroyed.
pub async fn kill_all(registry: &TerminalRegistry) {
    let sessions: Vec<Arc<TerminalSession>> = {
        let mut sessions = registry.lock().await;
        sessions.drain().map(|(_, session)| session).collect()
    };
    for session in sessions {
        kill_session(session).await;
    }
}

/// Global cap on live PTY sessions — each one owns a shell process and a
/// reader thread, so unbounded tabs would leak real resources.
const MAX_TERMINAL_SESSIONS: usize = 32;

/// Starts a shell, or finds the one already open under `id`. With a `nonce` a
/// shell we know prints the marks of its commands; true when it does.
pub async fn terminal_open(
    terminals: &TerminalRegistry,
    sink: &Arc<EventSink>,
    id: String,
    cwd: String,
    cols: u16,
    rows: u16,
    nonce: Option<String>,
) -> Result<bool, String> {
    if id.is_empty() {
        return Err("terminal id is required".to_string());
    }
    {
        let sessions = terminals.lock().await;
        if let Some(session) = sessions.get(&id) {
            return Ok(session.integrated);
        }
        if sessions.len() >= MAX_TERMINAL_SESSIONS {
            return Err(format!(
                "terminal session limit ({MAX_TERMINAL_SESSIONS}) reached; close one first"
            ));
        }
    }
    let cwd_path = std::path::Path::new(&cwd);
    if !cwd_path.is_dir() {
        return Err(format!("terminal cwd does not exist: {cwd}"));
    }

    // Read before the PTY exists so a wait for the login shell (startup
    // only, capped) holds nothing open.
    let login_path = thock_core::process::login_path::path_async().await;
    let pty_system = native_pty_system();
    let pair = pty_system
        .openpty(PtySize {
            rows: rows.max(2),
            cols: cols.max(2),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| format!("failed to open pty: {e}"))?;

    let shell_path = resolve_shell_path();
    let integration = nonce.and_then(|nonce| integration::prepare(&shell_path, &nonce));
    let integrated = integration.is_some();
    let mut cmd = CommandBuilder::new(shell_path);
    cmd.cwd(cwd_path);
    for (key, value) in thock_core::process::appimage::outside_env() {
        match value {
            Some(value) => cmd.env(key, value),
            None => cmd.env_remove(key),
        }
    }
    // The shell is interactive but not a login shell: without this it would
    // miss the PATH the login rc files add (homebrew's .zprofile).
    if let Some(path) = login_path {
        cmd.env("PATH", path);
    }
    if let Some(integration) = integration {
        cmd.args(integration.args);
        for (key, value) in integration.env {
            cmd.env(key, value);
        }
    }
    // `-i` for an interactive shell (aliases, prompt). N/A for cmd.exe.
    #[cfg(not(windows))]
    cmd.arg("-i");
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    let locale = resolve_locale();
    cmd.env("LANG", &locale);
    cmd.env("LC_ALL", &locale);
    cmd.env("LC_CTYPE", &locale);

    let child = pair
        .slave
        .spawn_command(cmd)
        .map_err(|e| format!("failed to spawn shell: {e}"))?;
    let reader = pair
        .master
        .try_clone_reader()
        .map_err(|e| format!("failed to open pty reader: {e}"))?;
    let writer = pair
        .master
        .take_writer()
        .map_err(|e| format!("failed to open pty writer: {e}"))?;

    let session = Arc::new(TerminalSession {
        master: Mutex::new(pair.master),
        writer: Mutex::new(writer),
        child: Mutex::new(child),
        integrated,
    });

    {
        let mut sessions = terminals.lock().await;
        // Lost a concurrent open race: keep the existing session.
        if let Some(integrated) = sessions.get(&id).map(|current| current.integrated) {
            drop(sessions);
            kill_session(session).await;
            return Ok(integrated);
        }
        sessions.insert(id.clone(), Arc::clone(&session));
    }
    spawn_reader(
        Arc::clone(sink),
        Arc::clone(terminals),
        id,
        session,
        reader,
    );
    Ok(integrated)
}

/// Read from our own pseudo-terminal; nothing is asked to the program.
pub async fn terminal_input_mode(
    terminals: &TerminalRegistry,
    id: String,
) -> Result<TerminalInputMode, String> {
    let session = {
        let sessions = terminals.lock().await;
        sessions
            .get(&id)
            .cloned()
            .ok_or_else(|| "Terminal session not found".to_string())?
    };
    let master = session.master.lock().await;
    Ok(input_mode(&**master))
}

#[cfg(unix)]
fn input_mode(master: &(dyn portable_pty::MasterPty + Send)) -> TerminalInputMode {
    let Some(termios) = master.get_termios() else {
        return TerminalInputMode { echo: true, canonical: true };
    };
    let flags = termios.local_flags.bits();
    TerminalInputMode {
        echo: flags & libc::ECHO != 0,
        canonical: flags & libc::ICANON != 0,
    }
}

/// The Windows console does not tell; its shells keep the plain terminal.
#[cfg(not(unix))]
fn input_mode(_master: &(dyn portable_pty::MasterPty + Send)) -> TerminalInputMode {
    TerminalInputMode { echo: true, canonical: true }
}

pub async fn terminal_write(
    terminals: &TerminalRegistry,
    id: String,
    data: String,
) -> Result<(), String> {
    let session = {
        let sessions = terminals.lock().await;
        sessions
            .get(&id)
            .cloned()
            .ok_or_else(|| "Terminal session not found".to_string())?
    };
    // A large paste can exceed the PTY buffer and block mid-write; keep that
    // off the async worker threads.
    thock_core::process::runtime_handle().spawn_blocking(move || {
        thock_core::process::runtime_handle().block_on(async move {
            let mut writer = session.writer.lock().await;
            writer
                .write_all(data.as_bytes())
                .and_then(|()| writer.flush())
                .map_err(|e| format!("failed to write to pty: {e}"))
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

pub async fn terminal_resize(
    terminals: &TerminalRegistry,
    id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let session = {
        let sessions = terminals.lock().await;
        sessions
            .get(&id)
            .cloned()
            .ok_or_else(|| "Terminal session not found".to_string())?
    };
    let master = session.master.lock().await;
    master
        .resize(PtySize {
            rows: rows.max(2),
            cols: cols.max(2),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| format!("failed to resize pty: {e}"))?;
    Ok(())
}

pub async fn terminal_close(terminals: &TerminalRegistry, id: String) -> Result<(), String> {
    let session = {
        let mut sessions = terminals.lock().await;
        sessions.remove(&id)
    };
    // Closing an already-dead session is a no-op, not an error.
    if let Some(session) = session {
        kill_session(session).await;
    }
    Ok(())
}

#[cfg(all(test, unix))]
mod input_mode_tests {
    use super::*;

    /// A program that hides what is typed is seen from our side of the terminal.
    #[test]
    fn sees_echo_and_raw_mode_from_the_master() {
        let pair = native_pty_system()
            .openpty(PtySize { rows: 24, cols: 80, pixel_width: 0, pixel_height: 0 })
            .unwrap();
        let mode_after = |args: &[&str]| {
            let mut cmd = CommandBuilder::new("stty");
            cmd.args(args);
            pair.slave.spawn_command(cmd).unwrap().wait().unwrap();
            input_mode(&*pair.master)
        };
        assert_eq!(mode_after(&["sane"]), TerminalInputMode { echo: true, canonical: true });
        assert_eq!(mode_after(&["-echo"]), TerminalInputMode { echo: false, canonical: true });
        assert_eq!(mode_after(&["raw"]), TerminalInputMode { echo: false, canonical: false });
    }
}

#[cfg(test)]
mod shell_list_tests {
    use super::existing_shells;

    #[test]
    fn lists_each_shell_once_at_the_first_path_that_exists() {
        let candidates = vec![
            ("Bash", "/bin/bash".to_string()),
            ("Bash", "/usr/bin/bash".to_string()),
            ("Zsh", "/bin/zsh".to_string()),
            ("Fish", "/bin/fish".to_string()),
            ("Fish", "/usr/bin/fish".to_string()),
        ];
        let found = existing_shells(candidates, |path| path != "/bin/zsh" && path != "/bin/fish");
        let found: Vec<_> = found.iter().map(|s| (s.name.as_str(), s.path.as_str())).collect();
        assert_eq!(found, [("Bash", "/bin/bash"), ("Fish", "/usr/bin/fish")]);
    }
}
