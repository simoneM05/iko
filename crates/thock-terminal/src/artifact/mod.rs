//! "Publish as artifact": one HTML or Markdown file to a private page on
//! claude.ai, through a hidden interactive Claude Code session.
//!
//! Why a child process in a hidden terminal: the `Artifact` tool is off in
//! `claude -p` by design, and Claude Code has no command or API to publish a
//! file. The session exists only for one file, which the user confirmed in
//! the dialog or asked an agent to publish (SECURITY.md), does one
//! task and is always killed at the end.
//!
//! Limits placed on it, since the page is untrusted text that may try to
//! instruct the model:
//! - it runs in a private folder holding a copy of that single file;
//! - `--restricted` confines reads to the folder, ignores user, project and
//!   local settings (hooks, allow rules) and refuses `bypassPermissions`;
//! - the only tools are `Read` and `Artifact`, with no MCP server but the one
//!   Claude Code itself has in place of `Artifact` for some logins;
//! - the CLI stops before every call to them (`ask` rule), and only the call
//!   that publishes that file to the confirmed page is let through: anything
//!   else ends the session before it runs (`transcript.rs`, `session.rs`);
//! - sharing cannot be changed by the tool at all.
//!
//! Login state is what `claude auth status` reports; no credential is read.

mod env;
mod links;
mod screen;
mod session;
mod source;
mod transcript;

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::Value;

pub use source::{check, check_outside, MAX_READABLE_BYTES};

pub const PROGRESS_EVENT: &str = "artifact://progress";

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "code", content = "detail", rename_all = "camelCase")]
pub enum PublishError {
    ClaudeNotFound,
    /// The CLI does not know an option the restrictions depend on.
    CliTooOld,
    /// The CLI shows or does something this code does not recognise, most
    /// likely after an update. Nothing was approved.
    UnknownCli,
    NotLoggedIn,
    ArtifactsDisabled,
    /// `type`, `empty`, `encoding`, or the system's message.
    InvalidFile(String),
    /// Without the numbers when claude.ai says it.
    FileTooLarge(Option<TooLarge>),
    FileTooLargeToRead(TooLarge),
    /// What was asked or refused, in the CLI's words.
    PermissionDenied(String),
    Timeout,
    UrlNotFound,
    Cancelled,
    Busy,
    /// Claude ended its turn without publishing; its own words.
    Declined(String),
    /// The session tried something other than publishing the file: the tool and
    /// the names of its inputs.
    UnexpectedAction(String),
    Failed(String),
}

/// How much too large, and what in the page weighs the most.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TooLarge {
    pub bytes: u64,
    pub limit: u64,
    /// The heaviest `data:` contents, largest first.
    pub embedded: Vec<Embedded>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Embedded {
    pub mime: String,
    /// From 1.
    pub line: usize,
    pub bytes: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Stage {
    /// Another page is being published.
    Waiting,
    Starting,
    Reading,
    Publishing,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Published {
    pub url: String,
    pub title: Option<String>,
    pub updated: bool,
    /// False when the link could not be remembered: the page exists, but the
    /// next publish would create another one.
    pub remembered: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileInfo {
    /// Canonical path: what is really published when the row was a symlink.
    pub path: String,
    pub name: String,
    pub bytes: u64,
    pub existing_url: Option<String>,
}

/// Where Thock keeps the folder and the links.
#[derive(Clone)]
pub struct Home(pub PathBuf);

impl Home {
    fn stage(&self) -> PathBuf {
        self.0.join("artifact-publish")
    }
    fn links(&self) -> PathBuf {
        self.0.join("artifact-links.json")
    }
}

/// `path` must be canonical and already allowed by the caller.
pub fn inspect(home: &Home, path: &Path) -> Result<FileInfo, PublishError> {
    let bytes = source::check(path)?;
    Ok(FileInfo {
        path: path.to_string_lossy().into_owned(),
        name: path.file_name().unwrap_or_default().to_string_lossy().into_owned(),
        bytes,
        existing_url: links::get(&home.links(), path)
            .map_err(PublishError::Failed)?
            .map(|url| screen::browser_url(&url)),
    })
}

/// The claude.ai page this file was published to, if any.
pub fn published_url(home: &Home, path: &Path) -> Option<String> {
    links::get(&home.links(), path).ok().flatten().map(|url| screen::browser_url(&url))
}

#[derive(Clone)]
pub struct Timeouts {
    pub auth: Duration,
    pub total: Duration,
    /// Without anything recognisable on screen or in the transcript.
    pub stall: Duration,
    /// Waiting for the page before this one.
    pub turn: Duration,
    /// All of it, the wait included: the session gets what is left. Less than
    /// an agent's call waits for (`app_control::PUBLISH_TIMEOUT`).
    pub whole: Duration,
}

impl Default for Timeouts {
    fn default() -> Self {
        // Measured: about 10 s for a small page. A page near the size limit
        // is read in several steps.
        Self {
            auth: Duration::from_secs(20),
            total: Duration::from_secs(240),
            stall: Duration::from_secs(45),
            turn: Duration::from_secs(100),
            whole: Duration::from_secs(265),
        }
    }
}

/// One page at a time, the user's and the agents' alike: the others wait.
#[derive(Default)]
pub struct Publisher {
    jobs: Mutex<Vec<(String, Arc<Job>)>>,
    line: tokio::sync::Mutex<()>,
}

/// Cancellation flag plus the live child, so quitting the app can kill it
/// without waiting for the polling loop.
#[derive(Default)]
pub(crate) struct Job {
    cancelled: AtomicBool,
    pid: Mutex<Option<u32>>,
}

impl Job {
    fn is_cancelled(&self) -> bool {
        self.cancelled.load(Ordering::SeqCst)
    }

    async fn cancelled(&self) {
        while !self.is_cancelled() {
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    }

    fn cancel(&self) {
        self.cancelled.store(true, Ordering::SeqCst);
        // Held across the kill: the owner clears the pid under the same lock
        // before reaping the child, so it cannot have been reused.
        let pid = self.pid.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(pid) = *pid {
            thock_core::process::kill_process_group(pid);
        }
    }
}

/// A page on its way: `cancel` finds it from here on, also while it waits.
pub struct Ticket<'a> {
    publisher: &'a Publisher,
    id: String,
    job: Arc<Job>,
    timeouts: Timeouts,
    since: Instant,
    turn: Option<tokio::sync::MutexGuard<'a, ()>>,
}

impl Drop for Ticket<'_> {
    fn drop(&mut self) {
        self.publisher.lock().retain(|(_, job)| !Arc::ptr_eq(job, &self.job));
    }
}

pub struct PublishRequest {
    /// Resolved `claude` binary.
    pub bin: String,
    /// Canonical and already allowed by the caller.
    pub path: PathBuf,
    /// Forget the remembered page and create another.
    pub as_new: bool,
}

impl Publisher {
    fn lock(&self) -> std::sync::MutexGuard<'_, Vec<(String, Arc<Job>)>> {
        self.jobs.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn cancel(&self, job_id: &str) {
        for (_, job) in self.lock().iter().filter(|(id, _)| id == job_id) {
            job.cancel();
        }
    }

    /// App teardown: the ones waiting stop too.
    pub fn kill_all(&self) {
        for (_, job) in self.lock().iter() {
            job.cancel();
        }
    }

    /// `job_id` is chosen by the caller: it names the run in progress events
    /// and `cancel`. To be called before anything slow.
    pub fn enter(&self, job_id: &str, timeouts: Timeouts) -> Ticket<'_> {
        let job = Arc::new(Job::default());
        self.lock().push((job_id.into(), job.clone()));
        Ticket { publisher: self, id: job_id.into(), job, timeouts, since: Instant::now(), turn: None }
    }
}

impl Ticket<'_> {
    pub fn id(&self) -> &str {
        &self.id
    }

    /// Waits for the pages before this one. What the caller checked before may
    /// have changed when it returns.
    pub async fn turn(&mut self, on_stage: &impl Fn(Stage)) -> Result<(), PublishError> {
        let line = &self.publisher.line;
        let turn = match line.try_lock() {
            Ok(turn) => turn,
            Err(_) => {
                on_stage(Stage::Waiting);
                tokio::select! {
                    turn = tokio::time::timeout(self.timeouts.turn, line.lock()) => turn.map_err(|_| PublishError::Busy)?,
                    () = self.job.cancelled() => return Err(PublishError::Cancelled),
                }
            }
        };
        self.turn = Some(turn);
        Ok(())
    }

    pub async fn publish(
        self,
        home: &Home,
        request: PublishRequest,
        on_stage: impl Fn(Stage) + Send + 'static,
    ) -> Result<Published, PublishError> {
        self.publish_checked(home, request, on_stage, |_, _| Ok(())).await
    }

    pub async fn publish_checked(
        mut self,
        home: &Home,
        request: PublishRequest,
        on_stage: impl Fn(Stage) + Send + 'static,
        check: impl FnOnce(&[u8], Option<&str>) -> Result<(), PublishError>,
    ) -> Result<Published, PublishError> {
        if self.turn.is_none() {
            self.turn(&on_stage).await?;
        }
        let job = self.job.clone();
        if job.is_cancelled() {
            return Err(PublishError::Cancelled);
        }

        let bin = Path::new(&request.bin);
        if !bin.is_absolute() || !bin.exists() {
            return Err(PublishError::ClaudeNotFound);
        }
        let source = source::load(&request.path)?;
        if env::project_turns_artifacts_off(&request.path) {
            return Err(PublishError::ArtifactsDisabled);
        }
        let store = home.links();
        let existing_url = match request.as_new {
            true => None,
            false => links::get(&store, &request.path).map_err(PublishError::Failed)?,
        };
        on_stage(Stage::Starting);

        let auth = auth_status(&request.bin, &job, self.timeouts.auth).await?;
        let settings = env::read_settings(&auth.config_dir.join("settings.json"));
        if env::turns_artifacts_off(&settings) {
            return Err(PublishError::ArtifactsDisabled);
        }
        let destination = existing_url.as_deref().map(screen::browser_url);
        check(&source.bytes, destination.as_deref())?;
        let staged = source::Staged::create(&home.stage(), &source)?;
        let run = session::Session {
            bin: request.bin.clone(),
            env: child_env(&settings),
            staged,
            existing_url,
            projects_dir: auth.projects_dir,
            timeout: self.timeouts.total.min(self.timeouts.whole.saturating_sub(self.since.elapsed())),
            stall: self.timeouts.stall,
            #[cfg(test)]
            stop_at_approval: false,
            job: job.clone(),
        };
        let page = thock_core::process::runtime_handle()
            .spawn_blocking(move || run.run(&on_stage))
            .await
            .map_err(|e| PublishError::Failed(e.to_string()))??;

        let remembered = links::set(&store, &request.path, &page.url)
            .inspect_err(|e| eprintln!("[artifact] link not saved: {e}"))
            .is_ok();
        Ok(Published { url: screen::browser_url(&page.url), title: page.title, updated: page.updated, remembered })
    }
}

fn child_env(settings: &Value) -> Vec<(OsString, OsString)> {
    env::child_env(
        thock_core::process::appimage::outside_vars(),
        settings,
        thock_core::process::resolve::cli_search_path(),
        &crate::resolve_locale(),
    )
}

struct Auth {
    projects_dir: PathBuf,
    config_dir: PathBuf,
}

/// The CLI's own answer on who is signed in and where it keeps its files.
async fn auth_status(bin: &str, job: &Job, limit: Duration) -> Result<Auth, PublishError> {
    let mut command = thock_core::process::command_for_binary(bin);
    command
        .args(["auth", "status"])
        .env_clear()
        .envs(child_env(&Value::Null))
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null())
        .kill_on_drop(true);
    #[cfg(windows)]
    thock_core::process::hide_console(&mut command);
    let output = tokio::select! {
        output = tokio::time::timeout(limit, command.output()) => output
            .map_err(|_| PublishError::Timeout)?
            .map_err(|e| PublishError::Failed(format!("claude auth status: {e}")))?,
        () = job.cancelled() => return Err(PublishError::Cancelled),
    };
    let Ok(status) = serde_json::from_slice::<Value>(&output.stdout) else {
        return Err(PublishError::CliTooOld);
    };
    if status["loggedIn"].as_bool() != Some(true) || status["authMethod"] != "claude.ai" {
        return Err(PublishError::NotLoggedIn);
    }
    let config_dir = status["configDirectory"].as_str().map(PathBuf::from).unwrap_or_else(|| {
        thock_core::homes::engine_home(Some("CLAUDE_CONFIG_DIR"), ".claude")
    });
    let projects_dir = status["projectsDirectory"]
        .as_str()
        .map(PathBuf::from)
        .unwrap_or_else(|| config_dir.join("projects"));
    Ok(Auth { projects_dir, config_dir })
}

#[cfg(test)]
pub(crate) mod test_util {
    use std::path::PathBuf;

    pub struct Scratch(pub PathBuf);

    impl Scratch {
        pub fn new() -> Self {
            let dir = std::env::temp_dir().join(format!("thock-artifact-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir_all(&dir).unwrap();
            Self(std::fs::canonicalize(dir).unwrap())
        }
    }

    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
}

#[cfg(all(test, unix))]
mod tests;
