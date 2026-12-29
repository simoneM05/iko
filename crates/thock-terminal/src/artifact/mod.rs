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
//! - the only tools are `Read` and `Artifact`, with no MCP server;
//! - the CLI stops before every Artifact call (`ask` rule), and only the call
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
use std::time::Duration;

use serde::Serialize;
use serde_json::Value;

pub use source::MAX_READABLE_BYTES;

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
    FileTooLarge,
    FileTooLargeToRead,
    PermissionDenied,
    Timeout,
    UrlNotFound,
    Cancelled,
    Busy,
    /// Claude ended its turn without publishing; its own words.
    Declined(String),
    /// The session tried something other than publishing the file.
    UnexpectedAction,
    Failed(String),
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Stage {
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
}

impl Default for Timeouts {
    fn default() -> Self {
        // Measured: about 10 s for a small page. A page near the size limit
        // is read in several steps.
        Self {
            auth: Duration::from_secs(20),
            total: Duration::from_secs(240),
            stall: Duration::from_secs(45),
        }
    }
}

#[derive(Default)]
pub struct Publisher {
    active: Mutex<Option<(String, Arc<Job>)>>,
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

struct ActiveGuard<'a>(&'a Publisher);

impl Drop for ActiveGuard<'_> {
    fn drop(&mut self) {
        *self.0.lock() = None;
    }
}

pub struct PublishRequest {
    /// Chosen by the caller: names the run in progress events and `cancel`.
    pub job_id: String,
    /// Resolved `claude` binary.
    pub bin: String,
    /// Canonical and already allowed by the caller.
    pub path: PathBuf,
    /// Forget the remembered page and create another.
    pub as_new: bool,
    pub timeouts: Timeouts,
}

impl Publisher {
    fn lock(&self) -> std::sync::MutexGuard<'_, Option<(String, Arc<Job>)>> {
        self.active.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn cancel(&self, job_id: &str) {
        let job = self.lock().as_ref().filter(|(id, _)| id == job_id).map(|(_, job)| job.clone());
        if let Some(job) = job {
            job.cancel();
        }
    }

    /// App teardown.
    pub fn kill_all(&self) {
        let job = self.lock().as_ref().map(|(_, job)| job.clone());
        if let Some(job) = job {
            job.cancel();
        }
    }

    pub async fn publish(
        &self,
        home: &Home,
        request: PublishRequest,
        on_stage: impl Fn(Stage) + Send + 'static,
    ) -> Result<Published, PublishError> {
        let job = Arc::new(Job::default());
        {
            let mut active = self.lock();
            if active.is_some() {
                return Err(PublishError::Busy);
            }
            *active = Some((request.job_id.clone(), job.clone()));
        }
        let _active = ActiveGuard(self);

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

        let auth = auth_status(&request.bin, &job, request.timeouts.auth).await?;
        let settings = env::read_settings(&auth.config_dir.join("settings.json"));
        if env::turns_artifacts_off(&settings) {
            return Err(PublishError::ArtifactsDisabled);
        }
        let staged = source::Staged::create(&home.stage(), &source)?;
        let run = session::Session {
            bin: request.bin.clone(),
            env: child_env(&settings),
            staged,
            existing_url,
            projects_dir: auth.projects_dir,
            timeout: request.timeouts.total,
            stall: request.timeouts.stall,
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
    let cancelled = async {
        while !job.is_cancelled() {
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    };
    let output = tokio::select! {
        output = tokio::time::timeout(limit, command.output()) => output
            .map_err(|_| PublishError::Timeout)?
            .map_err(|e| PublishError::Failed(format!("claude auth status: {e}")))?,
        () = cancelled => return Err(PublishError::Cancelled),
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
