//! The `llama-server` process.
//!
//! Why an external process: running a model is what llama.cpp does, and its
//! server is the interface it ships. The app starts it only when the user
//! sends a message to a local model (never at launch, on a page opening or on
//! a timer), on 127.0.0.1, on a free port, with a key made for that process,
//! so no web page or other program can use it. It holds one model at a time,
//! ends after `IDLE` without use, when another model is asked for and when the
//! app closes. Only this process is ever ended.

use std::collections::{HashMap, VecDeque};
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::{Arc, Mutex, Weak};
use std::time::Duration;

use thock_core::process::{command_for_binary, kill_process_group, leftover};
use tokio::io::{AsyncBufReadExt, AsyncRead, BufReader};
use tokio::process::Child;
use tokio::sync::{oneshot, OwnedMutexGuard};
use tokio::time::{sleep, timeout, Instant};

use crate::models::ModelFile;

/// Text the model can keep in mind, question and answer together.
pub const CONTEXT_TOKENS: u64 = 32_768;
/// Unused for this long, the model leaves the memory.
const IDLE: Duration = Duration::from_secs(10 * 60);
const IDLE_CHECK: Duration = Duration::from_secs(30);
/// A large model read from a slow disk takes minutes.
const READY_TIMEOUT: Duration = Duration::from_secs(10 * 60);
const READY_POLL: Duration = Duration::from_millis(250);
const DEVICES_TIMEOUT: Duration = Duration::from_secs(15);
/// Megabytes of old conversations the server may keep in RAM. Its own default
/// is 8192, more than a small computer has to spare.
const CACHE_RAM_MIB: &str = "512";
const LEFTOVER_NAME: &str = "local-model";
const LOG_LINES: usize = 40;

/// Where a request goes.
#[derive(Clone)]
pub struct Endpoint {
    pub origin: String,
    pub key: String,
}

#[derive(Clone, PartialEq, Eq)]
struct Launch {
    bin: String,
    model: PathBuf,
}

struct Spawned {
    child: Child,
    /// Kept apart: a child that has exited no longer tells its own.
    pid: Option<u32>,
    launch: Launch,
    endpoint: Endpoint,
    log: Arc<Mutex<VecDeque<String>>>,
    #[cfg(windows)]
    _tree_guard: Option<Arc<thock_core::process::job::KillOnCloseJob>>,
}

impl Drop for Spawned {
    fn drop(&mut self) {
        // Only while it is still ours: after the exit the number may be
        // somebody else's.
        if let Some(pid) = self.child.id() {
            kill_process_group(pid);
        }
        if let Some(pid) = self.pid {
            leftover::forget(LEFTOVER_NAME, pid);
        }
        let _ = self.child.start_kill();
    }
}

/// Held by the engine host state.
#[derive(Default)]
pub struct LocalServerState {
    spawned: Mutex<Option<Spawned>>,
    /// One request at a time: a second chat waits instead of loading a second
    /// model next to the first.
    turn: Arc<tokio::sync::Mutex<()>>,
    last_used: Mutex<Option<Instant>>,
    /// Questions shown to the user, by request id.
    answers: Mutex<HashMap<String, oneshot::Sender<bool>>>,
    #[cfg(test)]
    pub(crate) fixed: Mutex<Option<Endpoint>>,
}

/// The running model, for the length of one request.
pub struct Lease {
    pub endpoint: Endpoint,
    state: Arc<LocalServerState>,
    _turn: OwnedMutexGuard<()>,
}

impl Drop for Lease {
    fn drop(&mut self) {
        *lock(&self.state.last_used) = Some(Instant::now());
    }
}

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

impl LocalServerState {
    /// End the server this app started, if any.
    pub fn kill_spawned(&self) -> bool {
        lock(&self.spawned).take().is_some()
    }

    /// The server with `model` loaded: the one running, or a new one. Dropping
    /// the future (the user pressed stop) leaves the server loading; the next
    /// request picks it up where it is.
    pub async fn lease(self: &Arc<Self>, bin: &str, model: &ModelFile) -> Result<Lease, String> {
        let turn = Arc::clone(&self.turn).lock_owned().await;
        #[cfg(test)]
        if let Some(endpoint) = lock(&self.fixed).clone() {
            return Ok(Lease { endpoint, state: Arc::clone(self), _turn: turn });
        }
        let launch = Launch {
            bin: bin.to_string(),
            model: model.path.clone(),
        };
        if !self.runs(&launch) {
            if !self.kill_spawned() {
                leftover::end_leftover(LEFTOVER_NAME);
            }
            self.spawn(launch, model.bytes).await?;
        }
        let endpoint = self.wait_ready().await?;
        Ok(Lease { endpoint, state: Arc::clone(self), _turn: turn })
    }

    fn runs(&self, launch: &Launch) -> bool {
        lock(&self.spawned)
            .as_mut()
            .is_some_and(|s| s.launch == *launch && matches!(s.child.try_wait(), Ok(None)))
    }

    async fn spawn(self: &Arc<Self>, launch: Launch, bytes: u64) -> Result<(), String> {
        let on_gpu = fits_on_gpu(&launch.bin, bytes).await;
        let port = free_port()?;
        let key = uuid::Uuid::new_v4().simple().to_string();
        let mut command = command_for_binary(&launch.bin);
        command
            .arg("--model")
            .arg(&launch.model)
            .args(["--host", "127.0.0.1", "--port", &port.to_string()])
            .args(["--ctx-size", &CONTEXT_TOKENS.to_string()])
            .args(["--parallel", "1", "--cache-ram", CACHE_RAM_MIB])
            .args(["--jinja", "--reasoning-budget", "0"])
            .args(["--offline", "--no-webui"]);
        if !on_gpu {
            command.args(["--device", "none"]);
        }
        // In the environment, not in the arguments: those are readable by
        // every user of the computer.
        command.env("LLAMA_API_KEY", &key);
        command
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        #[cfg(unix)]
        command.process_group(0);
        #[cfg(windows)]
        thock_core::process::hide_console(&mut command);
        let mut child = command.spawn().map_err(|e| {
            format!(
                "Could not start llama-server ({}): {e}. Check its path in Settings → Engines → Local AI.",
                launch.bin
            )
        })?;
        if let Some(pid) = child.id() {
            leftover::remember(LEFTOVER_NAME, pid);
        }
        let log = Arc::new(Mutex::new(VecDeque::new()));
        if let Some(stderr) = child.stderr.take() {
            keep_last_lines(stderr, Arc::clone(&log));
        }
        #[cfg(windows)]
        let tree_guard = thock_core::process::job::assign_kill_on_close(&child);
        let pid = child.id();
        // Tracked before it is ready: a stop or an exit while the model loads
        // must still find it.
        *lock(&self.spawned) = Some(Spawned {
            child,
            pid,
            launch,
            endpoint: Endpoint {
                origin: format!("http://127.0.0.1:{port}"),
                key,
            },
            log,
            #[cfg(windows)]
            _tree_guard: tree_guard,
        });
        *lock(&self.last_used) = Some(Instant::now());
        tokio::spawn(end_when_idle(Arc::downgrade(self), pid));
        Ok(())
    }

    async fn wait_ready(&self) -> Result<Endpoint, String> {
        let client = http_client()?;
        let deadline = Instant::now() + READY_TIMEOUT;
        loop {
            if let Some(error) = self.exit_reason() {
                return Err(error);
            }
            let endpoint = lock(&self.spawned)
                .as_ref()
                .map(|s| s.endpoint.clone())
                .ok_or("The local model was stopped")?;
            // 503 while the model loads, 200 when it can answer.
            let health = client
                .get(format!("{}/health", endpoint.origin))
                .timeout(Duration::from_secs(3))
                .send()
                .await;
            if health.is_ok_and(|r| r.status().is_success()) {
                return Ok(endpoint);
            }
            if Instant::now() >= deadline {
                self.kill_spawned();
                return Err("The local model took too long to load".to_string());
            }
            sleep(READY_POLL).await;
        }
    }

    /// Why the server is gone, when it ended by itself.
    pub fn exit_reason(&self) -> Option<String> {
        let mut spawned = lock(&self.spawned);
        let server = spawned.as_mut()?;
        let Ok(Some(status)) = server.child.try_wait() else {
            return None;
        };
        let detail = error_lines(&lock(&server.log));
        *spawned = None;
        let mut text = format!(
            "The local model stopped ({status}). If the computer is short of memory, choose a smaller model."
        );
        if !detail.is_empty() {
            text.push('\n');
            text.push_str(&detail);
        }
        Some(text)
    }

    /// Wait point for a question about to be shown.
    pub(crate) fn expect_answer(&self, request_id: &str) -> oneshot::Receiver<bool> {
        let (sender, receiver) = oneshot::channel();
        lock(&self.answers).insert(request_id.to_string(), sender);
        receiver
    }

    pub(crate) fn forget_answer(&self, request_id: &str) {
        lock(&self.answers).remove(request_id);
    }

    /// The user's choice on a question card. Only the option that allows the
    /// action allows it; a dismissed card is a no.
    pub fn answer(
        &self,
        parked: &serde_json::Value,
        request_id: &str,
        answers: Option<&serde_json::Value>,
    ) -> Result<(), String> {
        let label = |key: &str| parked.get(key).and_then(serde_json::Value::as_str);
        let allow = match answers {
            None => false,
            Some(answers) => {
                let chosen = answers
                    .as_object()
                    .and_then(|map| map.values().find_map(serde_json::Value::as_str))
                    .ok_or("the answer carries no choice")?;
                if Some(chosen) == label("allow") {
                    true
                } else if Some(chosen) == label("deny") {
                    false
                } else {
                    return Err(format!("unknown choice: {chosen}"));
                }
            }
        };
        lock(&self.answers)
            .remove(request_id)
            .and_then(|sender| sender.send(allow).ok())
            .ok_or_else(|| "question is no longer pending".to_string())
    }
}

async fn end_when_idle(state: Weak<LocalServerState>, pid: Option<u32>) {
    loop {
        sleep(IDLE_CHECK).await;
        let Some(state) = state.upgrade() else { return };
        let same = lock(&state.spawned)
            .as_ref()
            .is_some_and(|s| s.pid == pid);
        if !same {
            return;
        }
        // Held by a request: in use.
        let Ok(_turn) = state.turn.try_lock() else { continue };
        let idle = lock(&state.last_used).is_none_or(|at| at.elapsed() >= IDLE);
        if idle {
            state.kill_spawned();
            return;
        }
    }
}

/// A client that never goes through the proxy of the app: the server is here.
pub(crate) fn http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .no_proxy()
        .connect_timeout(Duration::from_secs(5))
        .build()
        .map_err(|e| format!("http client: {e}"))
}

fn free_port() -> Result<u16, String> {
    std::net::TcpListener::bind(("127.0.0.1", 0))
        .and_then(|listener| listener.local_addr())
        .map(|address| address.port())
        .map_err(|e| format!("no free port for the local model: {e}"))
}

/// Whether the whole model fits in what a graphics card has free, asked to the
/// same program that will load it. A model that fits only in part runs on the
/// processor: on the shared memory of a small computer, half and half is
/// slower and can fill the RAM.
async fn fits_on_gpu(bin: &str, bytes: u64) -> bool {
    let mut command = command_for_binary(bin);
    command
        .arg("--list-devices")
        .stdin(Stdio::null())
        .kill_on_drop(true);
    #[cfg(windows)]
    thock_core::process::hide_console(&mut command);
    match timeout(DEVICES_TIMEOUT, command.output()).await {
        Ok(Ok(output)) => {
            let text = String::from_utf8_lossy(&output.stdout).into_owned()
                + &String::from_utf8_lossy(&output.stderr);
            most_free_mib(&text).is_some_and(|free| fits(bytes, free))
        }
        _ => false,
    }
}

/// Room for the text being read, next to the model.
fn fits(bytes: u64, free_mib: u64) -> bool {
    bytes / (1024 * 1024) + 1024 <= free_mib
}

/// `  Vulkan0: AMD Radeon Graphics (8695 MiB, 4846 MiB free)` → 4846.
fn most_free_mib(devices: &str) -> Option<u64> {
    devices
        .lines()
        .filter_map(|line| {
            let head = line.trim_end().strip_suffix(" MiB free)")?;
            head.rsplit_once(", ")?.1.trim().parse().ok()
        })
        .max()
}

fn keep_last_lines<R: AsyncRead + Unpin + Send + 'static>(
    pipe: R,
    log: Arc<Mutex<VecDeque<String>>>,
) {
    tokio::spawn(async move {
        let mut reader = BufReader::new(pipe);
        let mut line = Vec::new();
        while matches!(reader.read_until(b'\n', &mut line).await, Ok(n) if n > 0) {
            let text = String::from_utf8_lossy(&line).trim_end().to_string();
            line.clear();
            let mut log = lock(&log);
            if log.len() == LOG_LINES {
                log.pop_front();
            }
            log.push_back(text);
        }
    });
}

/// The lines worth showing when the server fails: the ones that say so.
fn error_lines(log: &VecDeque<String>) -> String {
    let failing: Vec<&str> = log
        .iter()
        .map(|line| line.trim())
        .filter(|line| {
            let lower = line.to_ascii_lowercase();
            lower.contains("error") || lower.contains("failed") || lower.contains("unable")
        })
        .collect();
    failing[failing.len().saturating_sub(3)..].join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn the_gpu_takes_only_a_model_that_fits_whole() {
        let devices = "Available devices:\n  Vulkan0: AMD Radeon Graphics (RADV RENOIR) (8695 MiB, 4846 MiB free)\n  Vulkan1: x (1 MiB, 12 MiB free)\n";
        assert_eq!(most_free_mib(devices), Some(4846));
        assert_eq!(most_free_mib("Available devices:\n"), None);
        assert!(fits(2_700_000_000, 4846));
        assert!(!fits(24_900_000_000, 4846));
    }

    #[tokio::test]
    async fn only_the_allowing_choice_allows() {
        let state = LocalServerState::default();
        let parked = json!({ "allow": "Create", "deny": "Do not create" });
        let chosen = |label: &str| Some(json!({ "Create a.csv?": label }));
        for (answers, expected) in [
            (chosen("Create"), true),
            (chosen("Do not create"), false),
            (None, false),
        ] {
            let receiver = state.expect_answer("q");
            state.answer(&parked, "q", answers.as_ref()).unwrap();
            assert_eq!(receiver.await, Ok(expected));
        }
        // Anything else is refused and the question stays answerable.
        let receiver = state.expect_answer("q");
        assert!(state.answer(&parked, "q", chosen("yes").as_ref()).is_err());
        assert!(state.answer(&parked, "q", Some(&json!({}))).is_err());
        state.answer(&parked, "q", None).unwrap();
        assert_eq!(receiver.await, Ok(false));
        assert!(state.answer(&parked, "q", None).is_err());
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_server_that_dies_while_loading_is_an_error_not_a_wait() {
        let dir = std::env::temp_dir().join(format!("local-server-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let bin = dir.join("server.sh");
        std::fs::write(&bin, "#!/bin/sh\n[ \"$1\" = --list-devices ] && exit 0\necho 'error: out of memory' >&2\nexit 3\n").unwrap();
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&bin, std::fs::Permissions::from_mode(0o755)).unwrap();
        let state = Arc::new(LocalServerState::default());
        let model = ModelFile { id: "a.gguf".into(), name: "a".into(), path: dir.join("a.gguf"), bytes: 1 };
        let result = timeout(Duration::from_secs(20), state.lease(bin.to_str().unwrap(), &model))
            .await
            .expect("no endless wait");
        let error = result.err().expect("the lease fails");
        assert!(error.contains("The local model stopped"), "{error}");
        assert!(!state.kill_spawned(), "a dead server is not tracked");
        std::fs::remove_dir_all(dir).unwrap();
    }
}
