//! The login shell's PATH, delivered without holding up startup (#106).
//!
//! A GUI launch (Finder, Dock, a `.desktop` file) inherits a PATH without the
//! dirs the user's shell rc files add (homebrew, nvm, volta, npm-global), so
//! engine CLIs would not be found. The app asks the user's shell once:
//! `$SHELL -l -i -c "echo <marker>$PATH"` (`-l` sources .zprofile, `-i`
//! .zshrc). That is 150–400 ms with oh-my-zsh, and startup used to wait for
//! it; now [`start`] runs it on a thread of its own and the window does not.
//!
//! The process environment is never changed: `set_var` is unsound once other
//! threads may call libc `getenv` (GTK, WebKit, tokio workers), and they exist
//! by the time the shell answers. Every spawn of a user tool asks [`path`]
//! (or [`apply`] / [`apply_std`]) and sets PATH on the child explicitly; CLI
//! discovery (`resolve::find_cli_binary`, `cli_search_path`) searches it too.
//!
//! What a caller of [`path`] gets:
//! - no probe started (Windows, tests, helper modes such as `--memory-mcp`):
//!   `None` at once. The inherited PATH is all there is.
//! - probe running: the caller blocks until the shell answers, at most until
//!   the probe's own deadline ([`PROBE_TIMEOUT`] from its start) plus
//!   [`WAIT_GRACE`]. Any number of callers wait together and wake together.
//!   A caller that reaches the cap ends the wait for everyone: the outcome
//!   becomes "timed out" (logged) and a later answer is dropped, so two spawns
//!   never see different PATHs because of timing.
//! - shell answered: `Some(login PATH)`, the same value for every caller.
//! - no usable answer (spawn failed, non-zero exit, no marker line, empty
//!   PATH, timeout, app exit): `None`. Callers keep the inherited PATH and
//!   discovery still adds the well-known install dirs. Logged once with the
//!   reason; the PATH itself never goes to the log (it names the user's
//!   directories).
//!
//! No new process: it is the same shell probe startup ran before, moved off
//! the startup path. It is the app's own child; [`cancel`] (app exit) kills it
//! and reaps it, nothing else is ever signalled.

use std::ffi::OsString;
use std::fmt;
use std::sync::{Condvar, Mutex, MutexGuard};
use std::time::{Duration, Instant};

/// Cap on the shell probe, from its start. Interactive rc files can block on
/// network fetches or keychain prompts; a hung shell must never hold a CLI
/// spawn longer than this.
pub const PROBE_TIMEOUT: Duration = Duration::from_secs(3);

/// Extra time a waiter gives the probe thread past its deadline to publish
/// the outcome (it kills and reaps the shell first).
pub const WAIT_GRACE: Duration = Duration::from_millis(250);

/// Shell rc files may print noise; only the line starting with this is read.
#[cfg_attr(not(unix), allow(dead_code))]
const MARKER: &str = "__OMP_GUI_PATH__";

/// Why the login shell gave no PATH. Kinds and exit codes only: nothing the
/// shell printed is kept.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Unavailable {
    /// The shell (or the thread running it) could not be started.
    Spawn(std::io::ErrorKind),
    /// The shell exited unsuccessfully (`None`: killed by a signal).
    Exit(Option<i32>),
    /// The shell exited cleanly but printed no marker line.
    NoMarker,
    /// The marker line carried an empty PATH.
    Empty,
    /// No answer within the cap.
    TimedOut,
    /// The app is exiting.
    Cancelled,
}

impl fmt::Display for Unavailable {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Spawn(kind) => write!(f, "could not start the shell: {kind}"),
            Self::Exit(Some(code)) => write!(f, "the shell exited with status {code}"),
            Self::Exit(None) => write!(f, "the shell was killed by a signal"),
            Self::NoMarker => write!(f, "the shell printed no PATH line"),
            Self::Empty => write!(f, "the shell reported an empty PATH"),
            Self::TimedOut => write!(f, "no answer in time"),
            Self::Cancelled => write!(f, "the app is exiting"),
        }
    }
}

#[derive(Debug)]
enum State {
    Idle,
    Pending { started: Instant, deadline: Instant },
    Ready(OsString),
    Unavailable(Unavailable),
}

/// One probe's outcome, shared by every waiter. States only move forward:
/// Idle → Pending → Ready | Unavailable; a final state never changes.
pub struct Gate {
    state: Mutex<State>,
    changed: Condvar,
    /// The running shell, so app exit can kill it. Whoever takes it out
    /// (the probe thread or [`Gate::cancel`]) is the only one to reap it, so a
    /// reused pid is never signalled.
    child: Mutex<Option<std::process::Child>>,
}

impl Default for Gate {
    fn default() -> Self {
        Self::new()
    }
}

impl Gate {
    pub const fn new() -> Self {
        Self {
            state: Mutex::new(State::Idle),
            changed: Condvar::new(),
            child: Mutex::new(None),
        }
    }

    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn child_slot(&self) -> MutexGuard<'_, Option<std::process::Child>> {
        self.child.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Idle → Pending. Returns the probe's deadline, or `None` when a probe
    /// already started or finished (a second start is ignored).
    pub fn begin(&self, timeout: Duration) -> Option<Instant> {
        let mut state = self.lock();
        if !matches!(*state, State::Idle) {
            return None;
        }
        let started = Instant::now();
        let deadline = started + timeout;
        *state = State::Pending { started, deadline };
        Some(deadline)
    }

    /// Pending → Ready / Unavailable, waking every waiter. Returns whether the
    /// outcome was taken: once the gate is final (cancelled, or a waiter hit
    /// the cap) a late outcome is dropped and only that fact is logged.
    pub fn finish(&self, outcome: Result<OsString, Unavailable>) -> bool {
        let mut state = self.lock();
        let started = match *state {
            State::Pending { started, .. } => started,
            State::Idle => return false,
            State::Ready(_) | State::Unavailable(_) => {
                if !matches!(outcome, Err(Unavailable::Cancelled)) {
                    eprintln!("[path] login shell answered after the wait had ended; answer ignored");
                }
                return false;
            }
        };
        let elapsed = started.elapsed().as_millis();
        *state = match outcome {
            Ok(path) => {
                eprintln!("[path] login shell PATH ready after {elapsed} ms");
                State::Ready(path)
            }
            Err(reason) => {
                eprintln!(
                    "[path] login shell PATH unavailable after {elapsed} ms ({reason}); \
                     CLIs use the inherited PATH plus the well-known install dirs"
                );
                State::Unavailable(reason)
            }
        };
        self.changed.notify_all();
        true
    }

    /// App exit: end the wait for everyone and kill the shell if it still runs.
    pub fn cancel(&self) {
        self.finish(Err(Unavailable::Cancelled));
        let child = self.child_slot().take();
        if let Some(mut child) = child {
            let _ = child.kill();
            let _ = child.wait();
        }
    }

    /// The login PATH, waiting for the probe if it is still running (capped,
    /// see the module docs). `None`: keep the inherited PATH.
    pub fn wait(&self) -> Option<OsString> {
        let mut state = self.lock();
        loop {
            let (started, cap) = match &*state {
                State::Idle | State::Unavailable(_) => return None,
                State::Ready(path) => return Some(path.clone()),
                State::Pending { started, deadline } => (*started, *deadline + WAIT_GRACE),
            };
            let now = Instant::now();
            if now >= cap {
                eprintln!(
                    "[path] still no login shell PATH after {} ms; \
                     CLIs use the inherited PATH plus the well-known install dirs",
                    started.elapsed().as_millis()
                );
                *state = State::Unavailable(Unavailable::TimedOut);
                self.changed.notify_all();
                return None;
            }
            state = self
                .changed
                .wait_timeout(state, cap - now)
                .unwrap_or_else(|poisoned| poisoned.into_inner())
                .0;
        }
    }

    /// Ready / not yet / never, without waiting. For tests and diagnostics.
    pub fn peek(&self) -> Peek {
        match &*self.lock() {
            State::Idle => Peek::NotStarted,
            State::Pending { .. } => Peek::Pending,
            State::Ready(_) => Peek::Ready,
            State::Unavailable(reason) => Peek::Unavailable(reason.clone()),
        }
    }
}

/// A snapshot of the gate, without the PATH.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Peek {
    NotStarted,
    Pending,
    Ready,
    Unavailable(Unavailable),
}

static GATE: Gate = Gate::new();

/// Start the login shell probe on a thread of its own and return at once.
/// Call once, early in startup; later calls do nothing. No-op off Unix.
pub fn start() {
    #[cfg(unix)]
    {
        let shell = std::env::var_os("SHELL").unwrap_or_else(|| OsString::from("/bin/zsh"));
        start_with(&GATE, shell, PROBE_TIMEOUT);
    }
}

/// App exit: waiters return `None` at once and the shell, if still running,
/// is killed. Safe to call when no probe was started.
pub fn cancel() {
    GATE.cancel();
}

/// The login shell's PATH for a child process; see the module docs for when
/// this waits and what `None` means.
pub fn path() -> Option<OsString> {
    GATE.wait()
}

/// [`path`] for async callers: while the probe runs, the wait happens on the
/// blocking pool, not on a runtime worker.
pub async fn path_async() -> Option<OsString> {
    if GATE.peek() != Peek::Pending {
        return path();
    }
    tokio::task::spawn_blocking(path).await.ok().flatten()
}

/// Set the login shell's PATH on a child, if there is one, and take away what
/// an AppImage added to the environment. Call before any caller-specific `env`
/// so an explicit PATH of the caller still wins.
/// Blocks while the probe runs: from async code prefer [`path_async`].
pub fn apply(command: &mut tokio::process::Command) {
    apply_std(command.as_std_mut());
}

/// [`apply`] for `std::process::Command`.
pub fn apply_std(command: &mut std::process::Command) {
    super::appimage::clean_std(command);
    if let Some(path) = path() {
        command.env("PATH", path);
    }
}

/// Run the probe for `gate` on its own thread. Returns the thread, or `None`
/// when the gate had already started (or the thread could not be started,
/// which finishes the gate as unavailable).
#[cfg(unix)]
pub fn start_with(
    gate: &'static Gate,
    shell: OsString,
    timeout: Duration,
) -> Option<std::thread::JoinHandle<()>> {
    let deadline = gate.begin(timeout)?;
    let spawned = std::thread::Builder::new()
        .name("login-shell-path".into())
        .spawn(move || {
            let outcome = probe(gate, &shell, deadline);
            gate.finish(outcome);
        });
    match spawned {
        Ok(handle) => Some(handle),
        Err(error) => {
            gate.finish(Err(Unavailable::Spawn(error.kind())));
            None
        }
    }
}

/// Run the shell, read its marker line, and make sure it is gone by the
/// deadline. The child sits in `gate.child` while it runs so that
/// [`Gate::cancel`] can kill it; whoever takes it out reaps it.
#[cfg(unix)]
fn probe(gate: &Gate, shell: &std::ffi::OsStr, deadline: Instant) -> Result<OsString, Unavailable> {
    use std::process::{Command, Stdio};

    let script = format!("echo '{MARKER}'\"$PATH\"");
    let mut command = Command::new(shell);
    super::appimage::clean_std(&mut command);
    let mut child = command
        .args(["-l", "-i", "-c", &script])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|error| Unavailable::Spawn(error.kind()))?;
    let stdout = child.stdout.take();
    {
        let mut slot = gate.child_slot();
        if matches!(gate.peek(), Peek::Unavailable(Unavailable::Cancelled)) {
            drop(slot);
            let _ = child.kill();
            let _ = child.wait();
            return Err(Unavailable::Cancelled);
        }
        *slot = Some(child);
    }
    let Some(mut stdout) = stdout else {
        kill_taken(gate);
        return Err(Unavailable::NoMarker);
    };
    // read_to_string ends at pipe EOF, i.e. when the shell (and anything it
    // left holding stdout) is done. A helper thread keeps the read under the
    // deadline. It touches no environment variable.
    let (tx, rx) = std::sync::mpsc::channel::<String>();
    std::thread::Builder::new()
        .name("login-shell-path-read".into())
        .spawn(move || {
            use std::io::Read;
            let mut out = String::new();
            let _ = stdout.read_to_string(&mut out);
            let _ = tx.send(out);
        })
        .map_err(|error| {
            kill_taken(gate);
            Unavailable::Spawn(error.kind())
        })?;
    let remaining = deadline.saturating_duration_since(Instant::now());
    let out = match rx.recv_timeout(remaining) {
        Ok(out) => out,
        Err(_) => {
            // Timed out (or the reader died): the shell must not outlive us.
            return Err(if kill_taken(gate) {
                Unavailable::TimedOut
            } else {
                Unavailable::Cancelled
            });
        }
    };
    let status = loop {
        let mut slot = gate.child_slot();
        let Some(child) = slot.as_mut() else {
            return Err(Unavailable::Cancelled);
        };
        match child.try_wait() {
            Ok(Some(status)) => {
                slot.take();
                break status;
            }
            Ok(None) if Instant::now() < deadline => {}
            _ => {
                drop(slot);
                kill_taken(gate);
                return Err(Unavailable::TimedOut);
            }
        }
        drop(slot);
        std::thread::sleep(Duration::from_millis(5));
    };
    if !status.success() {
        return Err(Unavailable::Exit(status.code()));
    }
    parse_marker(&out)
}

/// Kill and reap the shell if it is still in the slot. False when someone
/// else (app exit) already took it.
#[cfg(unix)]
fn kill_taken(gate: &Gate) -> bool {
    let child = gate.child_slot().take();
    match child {
        Some(mut child) => {
            let _ = child.kill();
            let _ = child.wait();
            true
        }
        None => false,
    }
}

/// The PATH on the last marker line of the shell's output.
#[cfg_attr(not(unix), allow(dead_code))]
fn parse_marker(out: &str) -> Result<OsString, Unavailable> {
    for line in out.lines().rev() {
        if let Some(path) = line.trim().strip_prefix(MARKER) {
            if path.is_empty() {
                return Err(Unavailable::Empty);
            }
            return Ok(OsString::from(path));
        }
    }
    Err(Unavailable::NoMarker)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    fn leaked() -> &'static Gate {
        Box::leak(Box::new(Gate::new()))
    }

    #[test]
    fn not_started_answers_none_at_once() {
        let gate = Gate::new();
        let started = Instant::now();
        assert_eq!(gate.wait(), None);
        assert!(started.elapsed() < Duration::from_millis(50));
        assert_eq!(gate.peek(), Peek::NotStarted);
    }

    #[test]
    fn ready_before_the_request_answers_at_once() {
        let gate = Gate::new();
        gate.begin(Duration::from_secs(3)).unwrap();
        assert!(gate.finish(Ok(OsString::from("/login/bin:/usr/bin"))));
        let started = Instant::now();
        assert_eq!(gate.wait(), Some(OsString::from("/login/bin:/usr/bin")));
        assert!(started.elapsed() < Duration::from_millis(50));
        // A second read gets the same value.
        assert_eq!(gate.wait(), Some(OsString::from("/login/bin:/usr/bin")));
    }

    #[test]
    fn a_request_before_ready_waits_for_the_answer() {
        let gate = leaked();
        gate.begin(Duration::from_secs(3)).unwrap();
        let waiter = std::thread::spawn(move || {
            let started = Instant::now();
            (gate.wait(), started.elapsed())
        });
        std::thread::sleep(Duration::from_millis(100));
        assert_eq!(gate.peek(), Peek::Pending);
        gate.finish(Ok(OsString::from("/login/bin")));
        let (path, waited) = waiter.join().unwrap();
        assert_eq!(path, Some(OsString::from("/login/bin")));
        assert!(waited >= Duration::from_millis(90), "returned too early: {waited:?}");
        assert!(waited < Duration::from_secs(1), "woke too late: {waited:?}");
    }

    #[test]
    fn the_wait_is_capped_and_a_late_answer_is_dropped() {
        let gate = leaked();
        gate.begin(Duration::from_millis(100)).unwrap();
        let started = Instant::now();
        assert_eq!(gate.wait(), None);
        let waited = started.elapsed();
        assert!(waited >= Duration::from_millis(100) + WAIT_GRACE - Duration::from_millis(5));
        assert!(waited < Duration::from_millis(100) + WAIT_GRACE + Duration::from_millis(500));
        assert_eq!(gate.peek(), Peek::Unavailable(Unavailable::TimedOut));
        // The probe answering afterwards must not change what spawns see.
        assert!(!gate.finish(Ok(OsString::from("/late/bin"))));
        assert_eq!(gate.wait(), None);
    }

    #[test]
    fn concurrent_requests_all_get_the_same_answer() {
        let gate = leaked();
        gate.begin(Duration::from_secs(3)).unwrap();
        let barrier = Arc::new(std::sync::Barrier::new(9));
        let waiters: Vec<_> = (0..8)
            .map(|_| {
                let barrier = Arc::clone(&barrier);
                std::thread::spawn(move || {
                    barrier.wait();
                    gate.wait()
                })
            })
            .collect();
        barrier.wait();
        std::thread::sleep(Duration::from_millis(50));
        gate.finish(Ok(OsString::from("/same/bin")));
        for waiter in waiters {
            assert_eq!(waiter.join().unwrap(), Some(OsString::from("/same/bin")));
        }
    }

    #[test]
    fn concurrent_requests_hitting_the_cap_all_fall_back() {
        let gate = leaked();
        gate.begin(Duration::from_millis(50)).unwrap();
        let waiters: Vec<_> = (0..8).map(|_| std::thread::spawn(move || gate.wait())).collect();
        for waiter in waiters {
            assert_eq!(waiter.join().unwrap(), None);
        }
        assert_eq!(gate.peek(), Peek::Unavailable(Unavailable::TimedOut));
    }

    #[test]
    fn failure_is_final_and_answers_none() {
        let gate = Gate::new();
        gate.begin(Duration::from_secs(3)).unwrap();
        assert!(gate.finish(Err(Unavailable::Exit(Some(1)))));
        assert_eq!(gate.wait(), None);
        assert!(!gate.finish(Ok(OsString::from("/x"))));
        assert_eq!(gate.peek(), Peek::Unavailable(Unavailable::Exit(Some(1))));
    }

    #[test]
    fn cancel_wakes_waiters_at_once() {
        let gate = leaked();
        gate.begin(Duration::from_secs(3)).unwrap();
        let waiter = std::thread::spawn(move || {
            let started = Instant::now();
            (gate.wait(), started.elapsed())
        });
        std::thread::sleep(Duration::from_millis(50));
        gate.cancel();
        let (path, waited) = waiter.join().unwrap();
        assert_eq!(path, None);
        assert!(waited < Duration::from_secs(1), "cancel did not wake: {waited:?}");
        assert_eq!(gate.peek(), Peek::Unavailable(Unavailable::Cancelled));
    }

    #[test]
    fn a_second_start_is_ignored() {
        let gate = Gate::new();
        assert!(gate.begin(Duration::from_secs(3)).is_some());
        assert!(gate.begin(Duration::from_secs(3)).is_none());
        gate.finish(Ok(OsString::from("/a")));
        assert!(gate.begin(Duration::from_secs(3)).is_none());
        assert_eq!(gate.wait(), Some(OsString::from("/a")));
    }

    #[test]
    fn marker_parsing_takes_the_last_marker_and_ignores_noise() {
        let out = "welcome to zsh\n__OMP_GUI_PATH__/old\nnoise\n  __OMP_GUI_PATH__/a:/b  \nbye\n";
        assert_eq!(parse_marker(out), Ok(OsString::from("/a:/b")));
        assert_eq!(parse_marker("no marker here\n"), Err(Unavailable::NoMarker));
        assert_eq!(parse_marker("__OMP_GUI_PATH__\n"), Err(Unavailable::Empty));
    }

    /// A fake `$SHELL`: a script that ignores `-l -i -c …` and runs `body`.
    #[cfg(unix)]
    fn fake_shell(body: &str) -> (std::path::PathBuf, OsString) {
        use std::os::unix::fs::PermissionsExt;
        let root = std::env::temp_dir().join(format!("thock-login-shell-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let shell = root.join("shell");
        std::fs::write(&shell, format!("#!/bin/sh\n{body}\n")).unwrap();
        std::fs::set_permissions(&shell, std::fs::Permissions::from_mode(0o700)).unwrap();
        (root, shell.into_os_string())
    }

    #[cfg(unix)]
    #[test]
    fn probe_reads_the_path_from_a_noisy_shell() {
        let (root, shell) = fake_shell("echo 'motd'; echo '__OMP_GUI_PATH__/login/bin:/usr/bin'; echo bye");
        let gate = leaked();
        let thread = start_with(gate, shell, Duration::from_secs(3)).unwrap();
        assert_eq!(gate.wait(), Some(OsString::from("/login/bin:/usr/bin")));
        thread.join().unwrap();
        std::fs::remove_dir_all(root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn start_returns_before_a_slow_shell_answers() {
        let (root, shell) = fake_shell("/bin/sleep 0.3; echo '__OMP_GUI_PATH__/slow/bin'");
        let gate = leaked();
        let started = Instant::now();
        let thread = start_with(gate, shell, Duration::from_secs(3)).unwrap();
        assert!(started.elapsed() < Duration::from_millis(100), "start blocked");
        assert_eq!(gate.wait(), Some(OsString::from("/slow/bin")));
        assert!(started.elapsed() >= Duration::from_millis(250));
        thread.join().unwrap();
        std::fs::remove_dir_all(root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn probe_failure_is_explicit() {
        let (root, shell) = fake_shell("echo '__OMP_GUI_PATH__/x'; exit 3");
        let gate = leaked();
        start_with(gate, shell, Duration::from_secs(3)).unwrap().join().unwrap();
        assert_eq!(gate.peek(), Peek::Unavailable(Unavailable::Exit(Some(3))));
        assert_eq!(gate.wait(), None);
        std::fs::remove_dir_all(root).unwrap();

        let gate = leaked();
        let missing = OsString::from("/definitely/not/a/shell");
        start_with(gate, missing, Duration::from_secs(3)).unwrap().join().unwrap();
        assert_eq!(gate.peek(), Peek::Unavailable(Unavailable::Spawn(std::io::ErrorKind::NotFound)));

        let (root, shell) = fake_shell("echo 'nothing useful'");
        let gate = leaked();
        start_with(gate, shell, Duration::from_secs(3)).unwrap().join().unwrap();
        assert_eq!(gate.peek(), Peek::Unavailable(Unavailable::NoMarker));
        std::fs::remove_dir_all(root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn a_hung_shell_times_out_and_is_killed() {
        let (root, shell) = fake_shell("echo $$ > \"$0.pid\"; exec /bin/sleep 30");
        let gate = leaked();
        let started = Instant::now();
        let thread = start_with(gate, shell.clone(), Duration::from_millis(200)).unwrap();
        assert_eq!(gate.wait(), None);
        thread.join().unwrap();
        let elapsed = started.elapsed();
        assert!(elapsed < Duration::from_secs(2), "probe took {elapsed:?}");
        assert_eq!(gate.peek(), Peek::Unavailable(Unavailable::TimedOut));
        let pid: i32 = std::fs::read_to_string(format!("{}.pid", shell.to_string_lossy()))
            .unwrap()
            .trim()
            .parse()
            .unwrap();
        // Reaped, not just signalled: the pid is no longer our child.
        let mut status = 0;
        let waited = unsafe { libc::waitpid(pid, &mut status, libc::WNOHANG) };
        assert_eq!(waited, -1);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn app_exit_during_the_probe_kills_the_shell_and_wakes_waiters() {
        let (root, shell) = fake_shell("echo $$ > \"$0.pid\"; exec /bin/sleep 30");
        let gate = leaked();
        let thread = start_with(gate, shell.clone(), Duration::from_secs(3)).unwrap();
        let waiter = std::thread::spawn(move || gate.wait());
        let pid_file = format!("{}.pid", shell.to_string_lossy());
        let until = Instant::now() + Duration::from_secs(2);
        while !std::path::Path::new(&pid_file).exists() && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(10));
        }
        let started = Instant::now();
        gate.cancel();
        assert_eq!(waiter.join().unwrap(), None);
        thread.join().unwrap();
        assert!(started.elapsed() < Duration::from_secs(1), "exit waited for the shell");
        assert_eq!(gate.peek(), Peek::Unavailable(Unavailable::Cancelled));
        std::fs::remove_dir_all(root).unwrap();
    }
}
