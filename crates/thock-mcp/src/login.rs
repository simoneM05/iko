//! Sign-in to a remote MCP server, and out of it, through the user's own Claude
//! CLI (`claude mcp login -- <name>`, `claude mcp logout -- <name>`). The CLI
//! does the OAuth, opens the browser and keeps the token; this app only learns
//! how it ended.
//!
//! Why a pseudo-terminal: the CLI refuses to sign in without an interactive
//! terminal. The child runs only after the user pressed "sign in", has a hard
//! time limit and never outlives the app.
//!
//! What the CLI prints holds the authorization URL (state, challenge): it stays
//! in memory and is never logged. It reaches the UI only when the user asks for
//! it because no browser opened ([`link`]); the address they paste back holds
//! the access code and goes straight to the CLI ([`answer`]). Anything else
//! shown is one short cleaned line ([`clean`]).
//!
//! A server that came with the project signs in only with the fingerprint of
//! the address the user confirmed, like a connection check (`probe`).

use super::{launch, sources, McpConfigEntry, McpError};
use portable_pty::{native_pty_system, CommandBuilder, PtySize};
use reqwest::Url;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, LazyLock};
use std::time::{Duration, Instant};

pub const TIMEOUT: Duration = Duration::from_secs(5 * 60);
const LOGOUT_TIMEOUT: Duration = Duration::from_secs(30);
/// How long the CLI may take to print its link.
const LINK_WAIT: Duration = Duration::from_secs(10);
/// No address of an authorization is longer.
const MAX_ADDRESS: usize = 8 * 1024;
const POLL: Duration = Duration::from_millis(50);
/// How long the CLI may take to leave by itself after ^C.
const STOP_GRACE: Duration = Duration::from_millis(1500);
/// How long the last output may take to arrive after the CLI left.
const DRAIN: Duration = Duration::from_millis(300);
const MAX_OUTPUT: usize = 32 * 1024;
const MAX_MESSAGE: usize = 200;
/// Wide enough that the authorization URL is never wrapped over lines.
const SIZE: PtySize = PtySize { rows: 24, cols: 4000, pixel_width: 0, pixel_height: 0 };

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpLoginRequest {
    pub entry_id: String,
    #[serde(default)]
    pub workspace: Option<String>,
    /// `McpProbePlan.fingerprint` of what the user confirmed; required for a
    /// server that came with the project.
    #[serde(default)]
    pub plan_fingerprint: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpLoginResult {
    /// connected | signedOut | cancelled | failed
    pub status: &'static str,
    pub message: Option<String>,
}

impl McpLoginResult {
    fn cancelled() -> Self {
        Self { status: "cancelled", message: None }
    }
    fn failed(message: Option<String>) -> Self {
        Self { status: "failed", message }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Action {
    Login,
    Logout,
}

/// What a sign-in runs, resolved from the config.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Plan {
    action: Action,
    /// One sign-in at a time per key.
    key: String,
    name: String,
    cwd: PathBuf,
}

fn unsupported(reason: &str) -> McpError {
    McpError::new("unsupported", format!("sign-in unavailable: {reason}"))
}

/// The CLI takes a name, not a scope, and picks the entry that wins in its
/// folder: a user entry signs in from the app's own folder, so a project
/// cannot put its own server behind the same name. A project entry whose name
/// is also someone else's is refused: the CLI could pick the other one.
fn plan(action: Action, request: &McpLoginRequest, workspace: Option<&str>) -> Result<Plan, McpError> {
    let entry_id = request.entry_id.as_str();
    let app_home = crate::paths::app_home();
    let entries = |dir: Option<&str>| {
        let mut section = super::read_config_entries(dir);
        sources::append_entries(&mut section, dir);
        section.entries
    };
    let known = entries(workspace);
    let entry: McpConfigEntry =
        known.iter().find(|entry| entry.id == entry_id).cloned().ok_or_else(|| McpError::not_found("MCP entry not found"))?;
    let another = |other: &McpConfigEntry| other.engine == "claude" && other.name == entry.name && other.id != entry.id;
    if entry.engine != "claude" {
        return Err(unsupported("engine"));
    }
    let remote = entry.url.is_some()
        && entry.command.is_none()
        && matches!(entry.transport.as_deref(), None | Some("http" | "sse" | "streamable-http"));
    if !remote {
        return Err(unsupported("transport"));
    }
    if !safe_name(&entry.name) {
        return Err(unsupported("name"));
    }
    if super::source_in_workspace(&entry.source) {
        if known.iter().any(another) {
            return Err(unsupported("shadowed"));
        }
        super::probe::require_confirmed_entry(entry_id, workspace, request.plan_fingerprint.as_deref())?;
    }
    let key = launch::mode_key(&entry.id, &entry.scope, workspace)
        .ok_or_else(|| McpError::invalid("project MCP entries need a workspace"))?;
    let cwd = match (entry.scope.as_str(), workspace) {
        ("project", Some(workspace)) => PathBuf::from(workspace),
        _ => {
            let shadowed = app_home.ancestors().any(|dir| entries(dir.to_str()).iter().any(another));
            if shadowed {
                return Err(unsupported("shadowed"));
            }
            app_home
        }
    };
    Ok(Plan { action, key, name: entry.name, cwd })
}

/// A Windows `.cmd` shim passes its arguments through cmd.exe: no character
/// with a meaning there.
fn safe_name(name: &str) -> bool {
    !name.trim().is_empty()
        && name.len() <= 200
        && name.chars().all(|c| c.is_alphanumeric() || " -_.:/@".contains(c))
}

/// `--` keeps a name that starts with a dash from being read as an option.
fn args(plan: &Plan) -> [&str; 4] {
    let action = match plan.action {
        Action::Login => "login",
        Action::Logout => "logout",
    };
    ["mcp", action, "--", &plan.name]
}

fn command(bin: &str, plan: &Plan) -> CommandBuilder {
    // Reuses the resolver's wrapper for Windows `.cmd` shims and its PATH.
    let resolved = thock_core::process::command_for_binary(bin);
    let resolved = resolved.as_std();
    let mut command = CommandBuilder::new(resolved.get_program());
    command.args(resolved.get_args());
    command.args(args(plan));
    for (key, value) in thock_core::process::appimage::outside_env() {
        match value {
            Some(value) => command.env(key, value),
            None => command.env_remove(key),
        }
    }
    for (key, value) in resolved.get_envs() {
        if let Some(value) = value {
            command.env(key, value);
        }
    }
    command.env("TERM", "dumb");
    command.env("NO_COLOR", "1");
    command.cwd(&plan.cwd);
    // The browser may start as a child of the CLI. Without a controlling
    // terminal it does not get the hangup when the CLI ends.
    command.set_controlling_tty(false);
    command
}

#[derive(Default)]
struct Job {
    cancelled: AtomicBool,
    /// The running CLI; emptied before it is reaped, so a kill can never reach
    /// a reused pid.
    child: parking_lot::Mutex<Option<Box<dyn portable_pty::Child + Send + Sync>>>,
    /// What the CLI printed last, link included: never logged.
    output: parking_lot::Mutex<Vec<u8>>,
    /// The keyboard of the CLI.
    keys: parking_lot::Mutex<Option<Box<dyn Write + Send>>>,
}

impl Job {
    fn printed(&self) -> String {
        String::from_utf8_lossy(&self.output.lock()).into_owned()
    }

    fn type_keys(&self, keys: &[u8]) -> bool {
        self.keys.lock().as_mut().is_some_and(|terminal| terminal.write_all(keys).and_then(|()| terminal.flush()).is_ok())
    }

    /// `Some(success)` once the CLI has left.
    fn exited(&self) -> Option<bool> {
        let mut slot = self.child.lock();
        let Some(child) = slot.as_mut() else { return Some(false) };
        let done = match child.try_wait() {
            Ok(None) => return None,
            Ok(Some(status)) => status.success(),
            Err(_) => false,
        };
        *slot = None;
        Some(done)
    }

    /// Ends the CLI process only. The browser it opened may be in the same
    /// process group, and holds the user's own windows.
    fn kill(&self) {
        if let Some(mut child) = self.child.lock().take() {
            #[cfg(unix)]
            if let Some(pid) = child.process_id() {
                // SAFETY: plain numbers; the child is not reaped yet.
                unsafe { libc::kill(pid as i32, libc::SIGKILL) };
            }
            #[cfg(not(unix))]
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

static JOBS: LazyLock<parking_lot::Mutex<HashMap<String, Arc<Job>>>> = LazyLock::new(Default::default);

/// Holds the entry's place among the running sign-ins and ends the CLI on
/// every way out.
struct Running {
    key: String,
    job: Arc<Job>,
}

impl Running {
    fn begin(key: &str) -> Result<Self, McpError> {
        let mut jobs = JOBS.lock();
        if jobs.contains_key(key) {
            return Err(McpError::conflict("a sign-in to this server is already under way"));
        }
        let job = Arc::new(Job::default());
        jobs.insert(key.to_string(), Arc::clone(&job));
        Ok(Self { key: key.to_string(), job })
    }
}

impl Drop for Running {
    fn drop(&mut self) {
        self.job.kill();
        self.job.keys.lock().take();
        JOBS.lock().remove(&self.key);
    }
}

/// Sign in to one server; answers when it is over. Blocks: call it off the
/// async threads.
pub fn login(db: &crate::db::Db, request: &McpLoginRequest, bin: &str) -> Result<McpLoginResult, McpError> {
    let workspace = super::validate_workspace(request.workspace.as_deref(), db)?;
    let plan = plan(Action::Login, request, workspace.as_deref())?;
    crate::paths::ensure_dirs().map_err(|e| McpError::internal(e.to_string()))?;
    run(&plan, bin, TIMEOUT)
}

/// Sign out of one server: the CLI forgets the token it kept. Blocks.
pub fn logout(db: &crate::db::Db, request: &McpLoginRequest, bin: &str) -> Result<McpLoginResult, McpError> {
    let workspace = super::validate_workspace(request.workspace.as_deref(), db)?;
    let plan = plan(Action::Logout, request, workspace.as_deref())?;
    crate::paths::ensure_dirs().map_err(|e| McpError::internal(e.to_string()))?;
    let result = run(&plan, bin, LOGOUT_TIMEOUT)?;
    if result.status == "signedOut" {
        super::runtime::record_signed_out(&plan.name);
    }
    Ok(result)
}

/// The name the engine knows the server of a request by.
pub fn server_name(request: &McpLoginRequest) -> Option<&str> {
    let (source, name) = request.entry_id.split_once(':')?;
    Some(sources::entry_name_for_source(source, name))
}

/// The address the CLI wanted to open, for when no browser did. None: there is
/// no sign-in under way, or it printed no link. Blocks.
pub fn link(db: &crate::db::Db, request: &McpLoginRequest) -> Result<Option<String>, McpError> {
    let Some(job) = under_way(db, request)? else { return Ok(None) };
    let deadline = Instant::now() + LINK_WAIT;
    loop {
        if let Some(link) = printed_link(&job.printed()) {
            return Ok(Some(link.into()));
        }
        if job.child.lock().is_none() || Instant::now() >= deadline {
            return Ok(None);
        }
        std::thread::sleep(POLL);
    }
}

/// Hand the CLI the address the browser ended on: what it would have received
/// by itself. Only one that belongs to this sign-in reaches it.
pub fn answer(db: &crate::db::Db, request: &McpLoginRequest, address: &str) -> Result<(), McpError> {
    let job = under_way(db, request)?.ok_or_else(|| McpError::not_found("no sign-in is under way"))?;
    let address = printed_link(&job.printed())
        .and_then(|link| return_address(&link, address))
        .ok_or_else(|| McpError::invalid("not the return address of this sign-in"))?;
    if job.type_keys(format!("{address}\r").as_bytes()) {
        Ok(())
    } else {
        Err(McpError::not_found("no sign-in is under way"))
    }
}

/// The authorization link in what the CLI printed: the one that says where to
/// come back. Only a whole one: more of it may be on its way.
fn printed_link(output: &str) -> Option<Url> {
    let text = strip_escapes(output);
    let start = text.rfind("redirect_uri=").and_then(|at| text[..at].rfind(char::is_whitespace).map(|space| space + 1).or(Some(0)))?;
    let link = &text[start..];
    let link = Url::parse(&link[..link.find(char::is_whitespace)?]).ok()?;
    matches!(link.scheme(), "https" | "http").then_some(link)
}

fn parameter(url: &Url, name: &str) -> Option<String> {
    url.query_pairs().find(|(key, _)| key == name).map(|(_, value)| value.into_owned())
}

/// `pasted` when it is where `link` comes back to, with its own state and a
/// code. Parsed again, so no control character reaches the terminal.
fn return_address(link: &Url, pasted: &str) -> Option<String> {
    let pasted = pasted.trim();
    if pasted.len() > MAX_ADDRESS {
        return None;
    }
    let pasted = Url::parse(pasted).ok()?;
    let expected = Url::parse(&parameter(link, "redirect_uri")?).ok()?;
    let place = |url: &Url| (url.origin(), url.path().to_string());
    let ours = place(&pasted) == place(&expected)
        && parameter(&pasted, "state") == parameter(link, "state")
        && parameter(&pasted, "code").is_some_and(|code| !code.is_empty());
    ours.then(|| pasted.into())
}

/// Stop the sign-in of one entry. Nothing under way is not an error.
pub fn cancel(db: &crate::db::Db, request: &McpLoginRequest) -> Result<(), McpError> {
    if let Some(job) = under_way(db, request)? {
        job.cancelled.store(true, Ordering::SeqCst);
    }
    Ok(())
}

fn under_way(db: &crate::db::Db, request: &McpLoginRequest) -> Result<Option<Arc<Job>>, McpError> {
    let workspace = super::validate_workspace(request.workspace.as_deref(), db)?;
    let source = request.entry_id.split_once(':').map_or("", |(source, _)| source);
    let scope = sources::source_spec(source).map_or("project", |spec| spec.scope);
    let key = launch::mode_key(&request.entry_id, scope, workspace.as_deref());
    Ok(key.and_then(|key| JOBS.lock().get(&key).cloned()))
}

/// App exit: end every CLI started here at once.
pub fn cancel_all() {
    let jobs: Vec<_> = JOBS.lock().values().cloned().collect();
    for job in jobs {
        job.cancelled.store(true, Ordering::SeqCst);
        job.kill();
    }
}

fn run(plan: &Plan, bin: &str, timeout: Duration) -> Result<McpLoginResult, McpError> {
    let running = Running::begin(&plan.key)?;
    let job = &running.job;
    let deadline = Instant::now() + timeout;
    let internal = |what: &str| McpError::internal(format!("sign-in terminal: {what}"));
    let pair = native_pty_system().openpty(SIZE).map_err(|_| internal("open"))?;
    let mut reader = pair.master.try_clone_reader().map_err(|_| internal("read"))?;
    *job.keys.lock() = Some(pair.master.take_writer().map_err(|_| internal("write"))?);
    let command = command(bin, plan);
    {
        // Under the lock: an app exit arriving now either stops the spawn or
        // finds the child to end.
        let mut slot = job.child.lock();
        if job.cancelled.load(Ordering::SeqCst) {
            return Ok(McpLoginResult::cancelled());
        }
        match pair.slave.spawn_command(command) {
            Ok(child) => *slot = Some(child),
            Err(_) => return Ok(McpLoginResult::failed(Some("Claude Code could not be started".into()))),
        }
    }
    drop(pair.slave);

    let (closed, drained) = std::sync::mpsc::channel::<()>();
    {
        let job = Arc::clone(job);
        // Ends when the terminal closes; a browser started by the CLI may keep
        // it open, so nobody waits for this thread.
        std::thread::spawn(move || {
            let _closed = closed;
            let mut buffer = [0u8; 4096];
            while let Ok(count @ 1..) = reader.read(&mut buffer) {
                let mut output = job.output.lock();
                output.extend_from_slice(&buffer[..count]);
                let excess = output.len().saturating_sub(MAX_OUTPUT);
                output.drain(..excess);
            }
        });
    }

    loop {
        let exited = job.exited();
        if exited == Some(true) {
            return Ok(McpLoginResult {
                status: if plan.action == Action::Login { "connected" } else { "signedOut" },
                message: None,
            });
        }
        if job.cancelled.load(Ordering::SeqCst) {
            if exited.is_none() {
                stop(job);
            }
            return Ok(McpLoginResult::cancelled());
        }
        match exited {
            Some(_) => {
                let _ = drained.recv_timeout(DRAIN);
                return Ok(McpLoginResult::failed(clean(&job.printed())));
            }
            None if Instant::now() >= deadline => {
                stop(job);
                return Ok(McpLoginResult::failed(Some("The sign-in was not completed in time".into())));
            }
            None => std::thread::sleep(POLL),
        }
    }
}

/// ^C first: the CLI leaves by itself, also behind a wrapper script.
fn stop(job: &Job) {
    job.type_keys(b"\x03");
    let deadline = Instant::now() + STOP_GRACE;
    while Instant::now() < deadline {
        if job.exited().is_some() {
            return;
        }
        std::thread::sleep(POLL);
    }
    job.kill();
}

/// The CLI's reason in one short line, without URLs, codes or tokens. Lines
/// around the authorization link are never shown.
fn clean(output: &str) -> Option<String> {
    let text = strip_escapes(output);
    let line = text
        .split(['\n', '\r'])
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.contains("://"))
        .filter(|line| {
            !["Starting authentication", "Opening browser", "If the browser", "Waiting for", "Or paste"]
                .iter()
                .any(|noise| line.starts_with(noise))
        })
        .next_back()?;
    let words: Vec<String> = line.split_whitespace().map(clean_word).collect();
    let line = thock_engine_api::redact::redact_secrets(&words.join(" "));
    Some(match line.char_indices().nth(MAX_MESSAGE) {
        Some((end, _)) => format!("{}…", line[..end].trim_end()),
        None => line,
    })
}

fn clean_word(word: &str) -> String {
    let lower = word.to_lowercase();
    let named = [
        "code=", "state=", "token=", "secret=", "challenge=", "verifier=", "code:", "token:", "secret:", "state:",
    ];
    // Long runs of token characters: words of a sentence are shorter.
    let opaque = word
        .split(|c: char| !(c.is_ascii_alphanumeric() || "-_.~+/=%".contains(c)))
        .any(|run| run.len() >= 24 || (run.len() >= 12 && run.bytes().any(|b| b.is_ascii_digit())));
    if opaque || named.iter().any(|name| lower.contains(name)) {
        "***".to_string()
    } else {
        word.to_string()
    }
}

/// Terminal sequences: colours, cursor moves, and links with their target.
fn strip_escapes(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if c != '\u{1b}' {
            if !c.is_control() || matches!(c, '\n' | '\r') {
                out.push(c);
            }
            continue;
        }
        match chars.next() {
            Some('[') => {
                for c in chars.by_ref() {
                    if ('@'..='~').contains(&c) {
                        break;
                    }
                }
            }
            Some(']') => {
                while let Some(c) = chars.next() {
                    if c == '\u{7}' {
                        break;
                    }
                    if c == '\u{1b}' {
                        chars.next_if_eq(&'\\');
                        break;
                    }
                }
            }
            _ => {}
        }
    }
    out
}

#[cfg(all(test, unix))]
mod tests;
