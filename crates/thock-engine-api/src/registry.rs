//! Live engine child-process registry: session/run-id keyed entries,
//! interrupt routing, and teardown sweeps.

use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};
use tokio::io::AsyncWriteExt;
use tokio::process::Child;
use tokio::sync::{oneshot, Mutex as TokioMutex};

// ==================== Process registry ====================

/// Grace between a Stop kill and force-aborting the reader task. A healthy
/// settle (kill → EOF → wait → terminal event) finishes in milliseconds;
/// the abort only fires when a killed child still won't die and the reader
/// would otherwise park on `wait()` forever.
pub const READER_SETTLE_GRACE: std::time::Duration = std::time::Duration::from_secs(10);

/// An engine child parked between turns (idle pool, `ProcessRegistry.4`).
pub struct IdleProcess {
    pub entry: ChildEntry,
    pub signature: [u8; 32],
    /// `Engine::history_mark` when the turn ended: the process answers from
    /// its own memory, so it is stale once the stored session moved on.
    pub history: [u8; 32],
    pub resume: Option<tokio::sync::oneshot::Sender<ResumeTurn>>,
    pub exited: tokio::sync::watch::Receiver<()>,
    pub parked_at: std::time::Instant,
}

pub struct ResumeTurn {
    pub run_id: String,
    pub session_id: String,
    pub payload: String,
    pub killed: std::sync::Arc<std::sync::atomic::AtomicBool>,
    pub reader_abort: std::sync::Arc<std::sync::OnceLock<tokio::task::AbortHandle>>,
    pub comparison_model: Option<Option<String>>,
    pub followup: Option<FollowupPrefs>,
    pub accept: tokio::sync::oneshot::Sender<()>,
}

pub const IDLE_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(600);
/// An idle CLI holds about 370 MB, so only the most recently used few stay parked.
pub const MAX_IDLE_PROCESSES: usize = 3;

/// Retire the longest-idle parked process when the pool is full. Dropping its
/// resume sender makes its reader kill the child; entries already being handed
/// off or retired (resume taken) do not count.
pub fn make_room_for_idle(pool: &mut std::collections::HashMap<String, IdleProcess>) {
    if pool.values().filter(|process| process.resume.is_some()).count() < MAX_IDLE_PROCESSES {
        return;
    }
    if let Some(oldest) = pool
        .values_mut()
        .filter(|process| process.resume.is_some())
        .min_by_key(|process| process.parked_at)
    {
        oldest.resume.take();
    }
}


/// Live engine child processes keyed by session key (native session id once
/// known, otherwise the run id). Drop kills everything synchronously. Clone
/// is a refcount bump: the registry keys the same child under BOTH keys —
/// its run id and its session id (preassigned at spawn, or adopted via
/// `rekey`) — so either route can interrupt it.
#[derive(Clone)]
pub struct ChildEntry {
    /// The child process. `None` for virtual runs (host-stream engines): the
    /// entry then only routes interrupt to the transport task via `killed` /
    /// `reader_abort`, and `pid` is a synthetic identity token (see
    /// `next_virtual_pid`), never a real process id.
    pub child: Option<Arc<TokioMutex<Child>>>,
    pub pid: u32,
    /// The run id this entry started under; after a rekey the map key is the
    /// native session id, but the frontend may still cancel by run id.
    pub run_id: String,
    /// Set by `kill()`: a user-initiated stop is not an error — at EOF the
    /// runner commits the partial turn as done instead of pushing a bogus
    /// "exited with status …" error.
    pub killed: Arc<std::sync::atomic::AtomicBool>,
    /// Abort handle for this run's detached stdout-reader task, set by
    /// send_message right after spawn (a OnceLock so registry insertion
    /// still happens before the task starts). A child that closed stdout
    /// but refuses to die would park the reader on `wait()` forever,
    /// pinning the registry/EventSink/engine Arcs it owns: kill() aborts
    /// the reader after a settle grace, kill_all() aborts immediately.
    pub reader_abort: Arc<std::sync::OnceLock<tokio::task::AbortHandle>>,
    /// Interactive stdin kept open past the payload (`keep_stdin_open`):
    /// control responses (question answers) are written on it. Shared by the
    /// run-id and session-id entries; `None` for one-shot runs.
    pub stdin: Option<Arc<TokioMutex<Option<tokio::process::ChildStdin>>>>,
    /// Pending question requests (request_id -> full tool input) awaiting the
    /// user's answer; shared by both registry keys of the run.
    pub questions: Arc<Mutex<HashMap<String, Value>>>,
    /// Native reply context of parked plan approvals (plan_id -> {revision, context}):
    /// backend only, never sent to the frontend; consumed by respond_plan_review via
    /// planId+revision,
    /// and expired together with the process when the run ends (same lifetime as
    /// questions).
    pub plans: Arc<Mutex<HashMap<String, Value>>>,
}

/// Launch-time settings of a run parked for a background follow-up turn.
/// A live process cannot accept new launch flags, so a send whose settings
/// differ must not be written into it — it falls back to a fresh process.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FollowupPrefs {
    pub model: Option<String>,
    pub effort: Option<String>,
    pub permission: Option<String>,
    pub provider_id: Option<String>,
    pub memory_bot: Option<String>,
    pub allowed_tools: Option<Vec<String>>,
    pub context_off: crate::request::ContextOff,
    /// Signature of everything else the launch depends on: granted folders,
    /// app switches, the CLI's own config files. `None`: unknown, or the
    /// process left its launch state; it never matches.
    pub context: Option<[u8; 32]>,
}
/// A settled run kept alive for the CLI's self-started follow-up turn.
#[derive(Debug, Clone)]
pub struct AwaitingFollowup {
    pub run_id: String,
    pub prefs: FollowupPrefs,
}

#[derive(Default)]
pub struct ProcessRegistry(
    pub Mutex<HashMap<String, ChildEntry>>,
    Mutex<HashMap<(String, String), oneshot::Sender<Result<Value, String>>>>,
    /// native session id -> settled-but-parked run waiting for a background
    /// task's self-started follow-up turn.
    Mutex<HashMap<String, AwaitingFollowup>>,
    /// Sessions being saved; leases never hold the live-process map across I/O.
    Mutex<HashSet<String>>,
    /// Children between turns, excluded from active-run accounting.
    pub Mutex<HashMap<String, IdleProcess>>,
    pub Mutex<HashMap<String, tokio::sync::mpsc::Sender<ToolPermissionDecision>>>,
    /// Run ids whose process must exit after its turn instead of being parked.
    Mutex<HashSet<String>>,
    /// Sub-agents and background commands of the runs.
    crate::tasks::TaskBook,
);

pub struct ToolPermissionDecision {
    pub request_id: String,
    pub allow: bool,
    pub reply: oneshot::Sender<Result<(), String>>,
}

pub struct SessionEditGuard<'a> {
    registry: &'a ProcessRegistry,
    session_id: &'a str,
}

impl Drop for SessionEditGuard<'_> {
    fn drop(&mut self) {
        self.registry.3.lock().unwrap_or_else(|e| e.into_inner()).remove(self.session_id);
    }
}
/// Count in-flight runs, not map entries: one run is keyed twice (run id +
/// session alias), so `map.len()` would halve the real concurrency limit.
/// Reservations (pid 0, pre-spawn) count too — a spawn storm must not slip
/// past the limit before the children register.
pub fn active_run_count(map: &HashMap<String, ChildEntry>) -> usize {
    map.values()
        .map(|entry| entry.run_id.as_str())
        .collect::<std::collections::HashSet<_>>()
        .len()
}

/// Two concurrent runs of one session must never evict each other's entries:
/// an evicted child leaks (no key routes an interrupt to it).
impl ProcessRegistry {
    /// Atomically exclude existing/launching turns and new sends to this session.
    pub fn begin_session_edit<'a>(&'a self, session_id: &'a str) -> Result<SessionEditGuard<'a>, String> {
        let map = self.0.lock().map_err(|_| "native session process registry is unavailable".to_string())?;
        if map.contains_key(session_id) {
            return Err("native session cannot be edited while a turn is running or launching".into());
        }
        let mut edits = self.3.lock().map_err(|_| "native session edit registry is unavailable".to_string())?;
        if !edits.insert(session_id.to_string()) {
            return Err("native session save is already in progress".into());
        }
        Ok(SessionEditGuard { registry: self, session_id })
    }

    /// Call under the launch map lock, before inserting the run reservation.
    pub fn ensure_session_not_editing(&self, session_id: Option<&str>) -> Result<(), String> {
        let Some(session_id) = session_id else { return Ok(()); };
        let edits = self.3.lock().map_err(|_| "native session edit registry is unavailable".to_string())?;
        if edits.contains(session_id) {
            return Err("native session is being saved; wait for the save to finish".into());
        }
        Ok(())
    }

    /// Register the JSON-RPC replies that answer commands must wait for, isolating
    /// app-server connections by run id.
    pub fn register_pending_rpc_reply(
        &self,
        run_id: &str,
        request_id: &str,
    ) -> Result<oneshot::Receiver<Result<Value, String>>, String> {
        let (sender, receiver) = oneshot::channel();
        let mut pending = self
            .1
            .lock()
            .map_err(|_| "pending RPC reply state is poisoned".to_string())?;
        let key = (run_id.to_string(), request_id.to_string());
        if pending.contains_key(&key) {
            return Err("a reply is already pending for this RPC request".to_string());
        }
        pending.insert(key, sender);
        Ok(receiver)
    }

    /// Handle a reply received by the app-server read loop.
    pub fn resolve_pending_rpc_reply(
        &self,
        run_id: &str,
        request_id: &str,
        result: Result<Value, String>,
    ) -> bool {
        let sender = self
            .1
            .lock()
            .ok()
            .and_then(|mut pending| pending.remove(&(run_id.to_string(), request_id.to_string())));
        match sender {
            Some(sender) => sender.send(result).is_ok(),
            None => false,
        }
    }

    /// Remove answer requests whose write failed or whose wait timed out.
    pub fn remove_pending_rpc_reply(&self, run_id: &str, request_id: &str) {
        if let Ok(mut pending) = self.1.lock() {
            pending.remove(&(run_id.to_string(), request_id.to_string()));
        }
    }

    /// When an app-server turn ends before replying, wake answer commands still waiting.
    pub fn settle_pending_rpc_replies(&self, run_id: &str) {
        let pending = match self.1.lock() {
            Ok(mut pending) => {
                let keys: Vec<_> = pending
                    .keys()
                    .filter(|(pending_run, _)| pending_run.as_str() == run_id)
                    .cloned()
                    .collect();
                keys.into_iter()
                    .filter_map(|key| pending.remove(&key))
                    .collect::<Vec<_>>()
            }
            Err(_) => return,
        };
        for sender in pending {
            let _ = sender.send(Err(
                "Codex turn ended before the answer was acknowledged".to_string(),
            ));
        }
    }

    pub fn tasks(&self) -> &crate::tasks::TaskBook {
        &self.7
    }

    /// Clone the entry registered under `key` (run id or session id).
    pub fn get(&self, key: &str) -> Option<ChildEntry> {
        self.0.lock().ok().and_then(|map| map.get(key).cloned())
    }

    /// Number of in-flight runs, ignoring the run-id/session-id alias
    /// duplication. The macOS quit guard asks this before letting Cmd+Q /
    /// AppleScript `quit` take the app down mid-turn.
    pub fn active_run_count(&self) -> usize {
        match self.0.lock() {
            Ok(map) => active_run_count(&map),
            Err(poisoned) => active_run_count(&poisoned.into_inner()),
        }
    }

    /// The subset of `run_ids` still mid-turn. Matched on the entry's run
    /// id, not the map key: after a rekey a run may be keyed only by its
    /// session id, while the frontend still routes it by run id. A run parked
    /// for a background follow-up keeps its process but already sent done,
    /// so it is not live; its follow-up arrives as `turn_resumed`.
    pub fn live_run_ids(&self, run_ids: &[String]) -> Vec<String> {
        // One lock at a time: the parked set is read and released before the
        // process map, so no lock order is introduced between the two.
        let parked: HashSet<String> = self
            .2
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .values()
            .map(|waiting| waiting.run_id.clone())
            .collect();
        let map = self
            .0
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let live: HashSet<&str> = map
            .values()
            .map(|entry| entry.run_id.as_str())
            .filter(|run_id| !parked.contains(*run_id))
            .collect();
        run_ids
            .iter()
            .filter(|run_id| live.contains(run_id.as_str()))
            .cloned()
            .collect()
    }

    pub async fn answer_tool_permission(
        &self,
        run_id: &str,
        request_id: String,
        answer: Option<&Value>,
    ) -> Result<(), String> {
        let allow = match answer {
            None => false,
            Some(value) if *value == serde_json::json!({ "decision": "allow" }) => true,
            Some(_) => return Err("invalid tool permission decision".into()),
        };
        let sender = self.5.lock()
            .map_err(|_| "tool permission state is poisoned".to_string())?
            .get(run_id).cloned()
            .ok_or_else(|| "tool permission request has ended".to_string())?;
        let (reply, response) = oneshot::channel();
        sender.send(ToolPermissionDecision { request_id, allow, reply }).await
            .map_err(|_| "tool permission request has ended".to_string())?;
        response.await.map_err(|_| "tool permission request has ended".to_string())?
    }

    /// Write one NDJSON control line to a live run's interactive stdin.
    /// Err when the run is unknown, its stdin is already closed, or the
    /// pipe refuses the write — a swallowed failure would leave the CLI
    /// parked while the caller believes the answer landed.
    pub async fn write_line(&self, key: &str, line: String) -> Result<(), String> {
        let stdin = self
            .get(key)
            .and_then(|entry| entry.stdin)
            .ok_or_else(|| "the session is no longer accepting input".to_string())?;
        let mut guard = stdin.lock().await;
        let handle = guard
            .as_mut()
            .ok_or_else(|| "the session's stdin is already closed".to_string())?;
        handle
            .write_all(line.as_bytes())
            .await
            .map_err(|e| format!("write to the session's stdin: {e}"))?;
        handle
            .write_all(b"\n")
            .await
            .map_err(|e| format!("write to the session's stdin: {e}"))
    }

    /// Close a run's interactive stdin: the CLI treats EOF as the end of the
    /// session and exits once the current turn is done.
    pub fn close_stdin(&self, key: &str) {
        let Some(stdin) = self.get(key).and_then(|entry| entry.stdin) else {
            return;
        };
        tokio::spawn(async move {
            *stdin.lock().await = None;
        });
    }
    /// Hand a host-stream driver's interactive stdin to the registry. Those
    /// drivers spawn their own child (the entry has `child: None`), but an
    /// answer to a parked question still rides that child's stdin, so
    /// `write_line` has to find it. One run is keyed twice (run id + session
    /// alias) and the alias was cloned before the child existed: both copies
    /// get the same handle or answering by session id would miss.
    pub fn set_stdin(
        &self,
        key: &str,
        stdin: Arc<TokioMutex<Option<tokio::process::ChildStdin>>>,
    ) {
        if let Ok(mut map) = self.0.lock() {
            let Some(run_id) = map.get(key).map(|entry| entry.run_id.clone()) else {
                return;
            };
            for entry in map.values_mut().filter(|entry| entry.run_id == run_id) {
                entry.stdin = Some(Arc::clone(&stdin));
            }
        }
    }

    /// Drain and return the request ids of a run's pending questions.
    pub fn take_questions(&self, key: &str) -> Vec<String> {
        let Some(entry) = self.get(key) else {
            return Vec::new();
        };
        let Ok(mut questions) = entry.questions.lock() else {
            return Vec::new();
        };
        let ids: Vec<String> = questions.keys().cloned().collect();
        questions.clear();
        ids
    }
    /// Drain and return a run's parked plan-review contexts as
    /// (plan_id, revision, context): the native request dies with the run, so
    /// the settle path expires every record still open for approval.
    pub fn take_plans(&self, key: &str) -> Vec<(String, i64, Value)> {
        let Some(entry) = self.get(key) else {
            return Vec::new();
        };
        let Ok(mut plans) = entry.plans.lock() else {
            return Vec::new();
        };
        plans
            .drain()
            .map(|(plan_id, context)| {
                let revision = context
                    .get("revision")
                    .and_then(Value::as_i64)
                    .unwrap_or(0);
                (plan_id, revision, context)
            })
            .collect()
    }

    /// Record that `run_id` settled its turn but still waits for the CLI's
    /// follow-up turn on `session_id`, snapshotting its launch settings so a
    /// later send can tell whether the live process still matches them.
    pub fn set_awaiting_followup(
        &self,
        session_id: &str,
        run_id: &str,
        prefs: FollowupPrefs,
    ) {
        if let Ok(mut map) = self.2.lock() {
            map.insert(
                session_id.to_string(),
                AwaitingFollowup {
                    run_id: run_id.to_string(),
                    prefs,
                },
            );
        }
    }

    /// Whether `run_id` settled its turn but stays for a background task's
    /// follow-up turn (see `set_awaiting_followup`).
    pub fn is_awaiting_followup(&self, run_id: &str) -> bool {
        self.2
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .values()
            .any(|waiting| waiting.run_id == run_id)
    }

    /// The run no longer waits (follow-up arrived, run settled or exited).
    pub fn clear_awaiting_followup(&self, run_id: &str) {
        if let Ok(mut map) = self.2.lock() {
            map.retain(|_, waiting| waiting.run_id != run_id);
        }
    }

    /// Take the run idling on `session_id` for a follow-up turn, if any. The
    /// caller either writes the new prompt into that live process or — when
    /// its settings no longer match or it is unwritable — kills it and falls
    /// back to a fresh `--resume` launch, which must not race the idle one.
    pub fn take_awaiting_followup(&self, session_id: &str) -> Option<AwaitingFollowup> {
        self.2.lock().ok().and_then(|mut map| map.remove(session_id))
    }

    pub fn close_idle_process(&self, session_id: &str) {
        let Ok(active) = self.0.lock() else { return };
        if let Some(running) = active.get(session_id) {
            self.forbid_parking(&running.run_id);
            return;
        }
        if let Ok(mut idle) = self.4.lock() {
            if let Some(parked) = idle.get_mut(session_id) {
                parked.resume.take();
            }
        }
    }

    /// The process of `run_id` ends with its turn: its tab is closed, or it has
    /// a message queued that a parked process would mistake for its own work.
    pub fn forbid_parking(&self, run_id: &str) {
        self.6.lock().unwrap_or_else(|e| e.into_inner()).insert(run_id.to_string());
    }

    pub fn may_park(&self, run_id: &str) -> bool {
        !self.6.lock().unwrap_or_else(|e| e.into_inner()).contains(run_id)
    }

    pub fn forget_parking(&self, run_id: &str) {
        self.6.lock().unwrap_or_else(|e| e.into_inner()).remove(run_id);
    }

    pub fn session_awaits_followup(&self, session_id: &str) -> bool {
        self.2.lock().is_ok_and(|map| map.contains_key(session_id))
    }

    /// End the process parked on `session_id` and wait until it is gone: it
    /// keeps the conversation in memory, so the stored session must not be
    /// edited or deleted under it. Blocking; no-op without a parked process.
    pub fn retire_idle(&self, session_id: &str) -> Result<(), String> {
        let exited = {
            let mut pool = self.4.lock().unwrap_or_else(|e| e.into_inner());
            pool.get_mut(session_id).map(|parked| {
                parked.resume.take();
                parked.exited.clone()
            })
        };
        let Some(exited) = exited else { return Ok(()) };
        let deadline = std::time::Instant::now() + READER_SETTLE_GRACE;
        // The reader drops its sender once the child is reaped.
        while exited.has_changed().is_ok() {
            if std::time::Instant::now() >= deadline {
                return Err("Timed out waiting for the idle engine process to exit".into());
            }
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        Ok(())
    }

    /// Move a parked child into the reserved run while both maps are locked.
    /// Shutdown and interrupt can always find the child in one of the maps.
    pub fn activate_idle(&self, run_id: &str, session_id: &str, child: &ChildEntry) -> bool {
        let mut active = self.0.lock().unwrap_or_else(|e| e.into_inner());
        let mut idle = self.4.lock().unwrap_or_else(|e| e.into_inner());
        let Some(reserved) = active.get(run_id).cloned() else {
            return false;
        };
        if !idle.get(session_id).is_some_and(|parked| parked.entry.pid == child.pid) {
            return false;
        }
        let entry = ChildEntry {
            child: child.child.clone(),
            pid: child.pid,
            stdin: child.stdin.clone(),
            ..reserved
        };
        for key in [run_id, session_id] {
            if let Some(reserved) = active.get_mut(key).filter(|entry| entry.run_id == run_id) {
                *reserved = entry.clone();
            }
        }
        idle.remove(session_id);
        true
    }

    pub fn insert(&self, key: String, entry: ChildEntry) {
        if let Ok(mut map) = self.0.lock() {
            for reserved in map.values_mut().filter(|reserved| reserved.pid == 0 && reserved.run_id == entry.run_id) {
                *reserved = entry.clone();
            }
            map.insert(key, entry);
        }
    }

    #[cfg(test)]
    fn len(&self) -> usize {
        self.0.lock().map(|map| map.len()).unwrap_or(0)
    }

    /// Register a second lookup key for the same live child without
    /// replacing an unrelated concurrent run. A resumed session is keyed
    /// here at spawn: its id is preassigned, so the engine's own session
    /// announcement equals it and never triggers a rekey.
    pub fn insert_alias(&self, key: String, entry: ChildEntry) {
        if let Ok(mut map) = self.0.lock() {
            if !map.contains_key(&key) {
                map.insert(key, entry);
            }
        }
    }

    /// Copy the entry to the native-session key once known. The run_id key
    /// STAYS: the frontend interrupts by session id and by run id (a resume
    /// whose session-id announcement never arrives leaves run id as the only
    /// route), and a moving rekey closed exactly that path — the user hit
    /// Stop, the by-run-id lookup found nothing, and the CLI kept streaming.
    /// `kill` de-duplicates by pid: hitting both keys kills the tree once.
    /// A colliding target key belongs to another live run — never overwrite.
    pub fn rekey(&self, from: &str, to: String) {
        if from == to {
            return;
        }
        if let Ok(mut map) = self.0.lock() {
            if map.contains_key(&to) {
                return;
            }
            if let Some(entry) = map.get(from).cloned() {
                map.insert(to, entry);
            }
        }
    }

    /// Drop a failed launch's reservation and its preassigned session aliases.
    /// Registered real/virtual runs must remain interruptible.
    pub fn remove_reservation(&self, key: &str) {
        if let Ok(mut map) = self.0.lock() {
            let reserved = map
                .get(key)
                .map(|entry| entry.child.is_none() && entry.pid == 0)
                .unwrap_or(false);
            if reserved {
                map.retain(|_, entry| entry.run_id != key || entry.pid != 0 || entry.child.is_some());
            }
        }
    }

    /// Remove only if the entry is still the same child (pid match): a run
    /// that lost its session key to nothing must not evict another run's
    /// entry that now lives under that key.
    pub fn remove_if_pid(&self, key: &str, pid: u32) {
        if let Ok(mut map) = self.0.lock() {
            if map.get(key).map(|entry| entry.pid) == Some(pid) {
                map.remove(key);
            }
        }
    }
    /// Backstop for the abort path in `kill`: an aborted reader never
    /// reaches its `remove_if_pid` calls, so its entries would pin a run
    /// slot forever (no sweeper walks dead pids). Drop every entry still
    /// owned by this run here. Run id AND pid must both match — a client
    /// retry that reused the run id, or an OS-recycled pid, must not evict
    /// the live successor.
    pub fn remove_run_if_pid(&self, run_id: &str, pid: u32) {
        if let Ok(mut map) = self.0.lock() {
            map.retain(|_, entry| entry.run_id != run_id || entry.pid != pid);
        }
    }

    /// Kill one entry (pid-reuse guarded). Returns false when the child was
    /// already reaped — nothing left to signal. Virtual runs (no child) only
    /// raise the killed flag: the transport task observes it on its next
    /// loop tick, cancels the host-side turn, and settles the turn itself.
    fn kill_entry(
        child: Option<&Arc<TokioMutex<tokio::process::Child>>>,
        pid: u32,
        killed: &Arc<std::sync::atomic::AtomicBool>,
    ) -> bool {
        killed.store(true, std::sync::atomic::Ordering::SeqCst);
        let Some(child) = child else {
            return true;
        };
        if let Ok(mut guard) = child.try_lock() {
            // Pid-reuse guard: a reaped child's pid may already belong to
            // someone else — never signal a group we no longer own.
            match guard.try_wait() {
                Ok(Some(_)) => false,
                _ => {
                    kill_process_group(pid);
                    let _ = guard.start_kill();
                    true
                }
            }
        } else {
            // The runner holds the lock only while reaping post-EOF; that
            // window is tiny and the kill flag already settles the turn.
            kill_process_group(pid);
            true
        }
    }

    /// Kill **every** entry matching `key`: the map key (native session id or
    /// run id) and the recorded run id both match. One session resumed into
    /// several parallel runs must all die on a single stop, or the survivors
    /// keep streaming and fight the next run over the session file.
    pub fn kill(self: &Arc<Self>, key: &str) -> bool {
        let mut entries: Vec<(
            u32,
            String,
            Option<Arc<TokioMutex<tokio::process::Child>>>,
            Arc<std::sync::atomic::AtomicBool>,
            Arc<std::sync::OnceLock<tokio::task::AbortHandle>>,
        )> = match self.0.lock() {
            Ok(map) => {
                let mut idle = self.4.lock().unwrap_or_else(|e| e.into_inner());
                let parked = idle.iter_mut().filter_map(|(session, process)| {
                    if session != key && process.entry.run_id != key {
                        return None;
                    }
                    process.resume.take();
                    Some(&process.entry)
                });
                let mut seen_pids = std::collections::HashSet::new();
                map.iter()
                    .filter(|(k, e)| *k == key || e.run_id == key)
                    .map(|(_, entry)| entry)
                    .chain(parked)
                    .filter(|entry| {
                        // A parked child may be handing off to a pid-0 reservation.
                        // Mark both before releasing the registry locks.
                        entry.killed.store(true, std::sync::atomic::Ordering::SeqCst);
                        seen_pids.insert(entry.pid)
                    })
                    .map(|e| {
                        (
                            e.pid,
                            e.run_id.clone(),
                            e.child.clone(),
                            Arc::clone(&e.killed),
                            Arc::clone(&e.reader_abort),
                        )
                    })
                    .collect()
            }
            Err(_) => Vec::new(),
        };
        // The registry keys one child under BOTH its session id and run id
        // (rekey copies): de-duplicate by pid so one stop fires one
        // taskkill, not one per key.
        entries.sort_by_key(|(pid, _, _, _, _)| *pid);
        entries.dedup_by_key(|(pid, _, _, _, _)| *pid);
        // No Iterator::any here: it short-circuits on the first true, which
        // would leave every later parallel run alive — the exact bug this
        // aggregate kill exists to fix.
        let mut killed_any = false;
        for (pid, _, child, killed, _) in &entries {
            killed_any |= Self::kill_entry(child.as_ref(), *pid, killed);
        }
        // Backstop for a child that ignores SIGKILL (uninterruptible
        // sleep): its reader parks on wait() after EOF, pinning the Arcs it
        // owns. Abort it after a grace long enough for a healthy settle
        // (kill → EOF → wait → terminal event, milliseconds in practice) —
        // on an already-finished task abort is a no-op, so normal stop
        // semantics are unchanged. kill() only runs inside a runtime
        // (spawn_blocking callers), so tokio::spawn is safe here.
        for (pid, run_id, _, _, reader_abort) in &entries {
            if let Some(handle) = reader_abort.get() {
                let handle = handle.clone();
                // The abort skips the reader's own remove_if_pid cleanup:
                // drain the run's entries here or its slots stay pinned
                // until app exit. On a healthy settle this is a no-op.
                let registry = Arc::clone(self);
                let run_id = run_id.clone();
                let pid = *pid;
                tokio::spawn(async move {
                    tokio::time::sleep(READER_SETTLE_GRACE).await;
                    handle.abort();
                    registry.remove_run_if_pid(&run_id, pid);
                });
            }
        }
        killed_any
    }

    pub fn kill_all(&self) {
        // Blocking lock on the teardown path: skipping children because the
        // lock was briefly contended would leak engine processes.
        let mut entries: Vec<ChildEntry> = {
            let mut map = self.0.lock().unwrap_or_else(|e| e.into_inner());
            let mut idle = self.4.lock().unwrap_or_else(|e| e.into_inner());
            for entry in map.values() {
                entry.killed.store(true, std::sync::atomic::Ordering::SeqCst);
            }
            map.drain().map(|(_, entry)| entry)
                .chain(idle.drain().map(|(_, process)| process.entry))
                .collect()
        };
        // rekey keys one child under BOTH its session id and run id:
        // de-duplicate by pid or the sweep signals the same process group
        // twice (a second, doomed taskkill on Windows).
        entries.sort_by_key(|e| e.pid);
        entries.dedup_by_key(|e| e.pid);
        for entry in entries {
            // Virtual runs own no process group; their task aborts below/via
            // the abort handle.
            if let Some(child) = entry.child.as_ref() {
                kill_process_group(entry.pid);
                if let Ok(mut guard) = child.try_lock() {
                    let _ = guard.start_kill();
                }
            }
            // Teardown: abort the reader outright so it drops its
            // registry/sink Arcs now instead of parking on wait() past
            // exit. Settle events would go nowhere anyway (the window is
            // being destroyed).
            if let Some(handle) = entry.reader_abort.get() {
                handle.abort();
            }
        }
    }
}

impl Drop for ProcessRegistry {
    fn drop(&mut self) {
        // &mut self makes locking unnecessary; poisoning must not skip the
        // kill sweep either (a panicked run leaves live children).
        let map = self.0.get_mut().unwrap_or_else(|e| e.into_inner());
        let idle = self.4.get_mut().unwrap_or_else(|e| e.into_inner());
        let mut entries: Vec<ChildEntry> = map.drain().map(|(_, entry)| entry)
            .chain(idle.drain().map(|(_, process)| process.entry))
            .collect();
        // Same double-keying as kill_all: signal each process group once.
        entries.sort_by_key(|e| e.pid);
        entries.dedup_by_key(|e| e.pid);
        for entry in entries {
            // Virtual runs own no process group; their task aborts below/via
            // the abort handle.
            if let Some(child) = entry.child.as_ref() {
                kill_process_group(entry.pid);
                if let Ok(mut guard) = child.try_lock() {
                    let _ = guard.start_kill();
                }
            }
        }
    }
}

pub use thock_core::process::kill_process_group;

/// Synthetic registry identity for virtual (host-stream) runs: they own no
/// process, but the registry's dedup/remove paths are pid-keyed, so each run
/// gets a unique token well above any real pid. Never passed to an OS call.
pub fn next_virtual_pid() -> u32 {
    static NEXT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(u32::MAX / 2);
    NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
}

#[cfg(test)]
mod registry_tests {
    use super::*;

    /// A send on a session whose process idles for a background follow-up
    /// retires that process exactly once; any other session is untouched, and
    /// a run that settled or resumed no longer counts as idle.
    #[test]
    fn awaiting_followup_is_taken_once_per_session_and_cleared_by_run() {
        let registry = ProcessRegistry::default();
        let prefs = || FollowupPrefs {
            model: None,
            effort: None,
            permission: None,
            provider_id: None,
            memory_bot: None,
            allowed_tools: None,
            context_off: Default::default(),
            context: Some([0; 32]),
        };
        registry.set_awaiting_followup("s-1", "run-1", prefs());
        registry.set_awaiting_followup("s-2", "run-2", prefs());

        assert_eq!(
            registry.take_awaiting_followup("s-1").map(|a| a.run_id).as_deref(),
            Some("run-1")
        );
        assert!(registry.take_awaiting_followup("s-1").is_none());
        assert!(registry.take_awaiting_followup("unknown").is_none());

        registry.clear_awaiting_followup("run-2");
        assert!(registry.take_awaiting_followup("s-2").is_none());
    }

    /// rekey must COPY (not move) so both the session-id and run-id keys
    /// route an interrupt to the same process. A resume whose
    /// thread.started never arrives leaves run id as the only route — a
    /// moving rekey leaked the child (user pressed Stop, nothing died).
    #[tokio::test]
    async fn rekey_keeps_both_keys_and_kill_routes_by_either() {
        let child = tokio::process::Command::new(if cfg!(windows) { "cmd" } else { "sh" })
            .args(if cfg!(windows) {
                ["/c", "ping -n 30 127.0.0.1"]
            } else {
                ["-c", "sleep 30"]
            })
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
            .expect("spawn sleep child");
        let pid = child.id().unwrap_or(0);
        let entry = ChildEntry {
            child: Some(Arc::new(TokioMutex::new(child))),
            pid,
            run_id: "run-1".to_string(),
            killed: Arc::new(std::sync::atomic::AtomicBool::new(false)),
            reader_abort: Arc::new(std::sync::OnceLock::new()),
            stdin: None,
            questions: Arc::new(Mutex::new(HashMap::new())),
            plans: Arc::new(Mutex::new(HashMap::new())),
        };
        let registry = Arc::new(ProcessRegistry::default());
        registry.insert("run-1".to_string(), entry);

        // Simulate the engine adopting the native session id mid-run.
        registry.rekey("run-1", "session-9".to_string());

        // Both keys route to the same pid; killing by the RUN id (the
        // fallback route when the session announcement never arrived) must
        // still find it, and the session key must survive the by-run-id
        // kill so a second stop also lands (idempotent, pid-deduped).
        assert!(registry.kill("run-1"));
        // kill does not drain: both keys still map to the (now dying)
        // child, so a second stop via the session id still lands on the
        // same entry. Its boolean result is racy (the child may already be
        // reaped, in which case kill_entry reports false on a SUCCESSFUL
        // interrupt), so assert the routing — not the return value.
        assert_eq!(registry.len(), 2);
        let _ = registry.kill("session-9");

        // The registry drains the entry from both keys on exit.
        registry.remove_if_pid("session-9", pid);
        registry.remove_if_pid("run-1", pid);
        assert_eq!(registry.len(), 0);
    }

    /// A resumed session is registered under its preassigned id at spawn:
    /// the engine's own announcement of that same id equals it, so
    /// adopt_session_id early-returns and never rekeys. Without the alias a
    /// by-session-id Stop found nothing.
    #[tokio::test]
    async fn preassigned_session_alias_routes_stop_before_session_event() {
        let child = tokio::process::Command::new(if cfg!(windows) { "cmd" } else { "sh" })
            .args(if cfg!(windows) {
                ["/c", "ping -n 30 127.0.0.1"]
            } else {
                ["-c", "sleep 30"]
            })
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
            .expect("spawn sleep child");
        let pid = child.id().unwrap_or(0);
        let entry = ChildEntry {
            child: Some(Arc::new(TokioMutex::new(child))),
            pid,
            run_id: "run-preassigned".to_string(),
            killed: Arc::new(std::sync::atomic::AtomicBool::new(false)),
            reader_abort: Arc::new(std::sync::OnceLock::new()),
            stdin: None,
            questions: Arc::new(Mutex::new(HashMap::new())),
            plans: Arc::new(Mutex::new(HashMap::new())),
        };
        let registry = Arc::new(ProcessRegistry::default());
        registry.insert("run-preassigned".to_string(), entry.clone());
        registry.insert_alias("session-preassigned".to_string(), entry);

        assert!(registry.kill("session-preassigned"));
        registry.remove_if_pid("session-preassigned", pid);
        registry.remove_if_pid("run-preassigned", pid);
        assert_eq!(registry.len(), 0);
    }

    /// The real Windows stop bug: engine CLIs run as `cmd /c shim.cmd` and
    /// the model process is a grandchild. Killing must take the WHOLE tree
    /// down synchronously — a fire-and-forget taskkill that raced the direct
    /// child's start_kill orphaned the grandchild (it kept streaming and
    /// burning tokens after the user pressed Stop). This spawns a cmd whose
    /// grandchild outlives it and asserts the grandchild is gone after kill.
    #[cfg(windows)]
    #[tokio::test]
    async fn kill_reaps_windows_grandchild_process_tree() {
        use std::collections::HashSet;
        use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System};

        let child = tokio::process::Command::new("cmd")
            .args(["/c", "ping -n 60 127.0.0.1 > NUL"])
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
            .expect("spawn cmd child");
        let cmd_pid = child.id().unwrap_or(0);

        // Let cmd spawn its ping grandchild.
        tokio::time::sleep(std::time::Duration::from_millis(600)).await;
        let mut sys = System::new();
        sys.refresh_processes_specifics(
            ProcessesToUpdate::All,
            true,
            ProcessRefreshKind::nothing(),
        );
        let grandchildren: Vec<Pid> = sys
            .processes()
            .iter()
            .filter(|(_, p)| p.parent() == Some(Pid::from_u32(cmd_pid)))
            .map(|(pid, _)| *pid)
            .collect();
        assert!(
            !grandchildren.is_empty(),
            "expected cmd to have spawned a ping grandchild"
        );

        let entry = ChildEntry {
            child: Some(Arc::new(TokioMutex::new(child))),
            pid: cmd_pid,
            run_id: "run-tree".to_string(),
            killed: Arc::new(std::sync::atomic::AtomicBool::new(false)),
            reader_abort: Arc::new(std::sync::OnceLock::new()),
            stdin: None,
            questions: Arc::new(Mutex::new(HashMap::new())),
            plans: Arc::new(Mutex::new(HashMap::new())),
        };
        let registry = Arc::new(ProcessRegistry::default());
        registry.insert("run-tree".to_string(), entry);
        assert!(registry.kill("run-tree"));

        // Poll: process teardown is observable only after the kernel reaps.
        let targets: HashSet<Pid> = grandchildren
            .iter()
            .copied()
            .chain(std::iter::once(Pid::from_u32(cmd_pid)))
            .collect();
        let mut alive = targets.clone();
        for _ in 0..50 {
            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
            sys.refresh_processes_specifics(
                ProcessesToUpdate::All,
                true,
                ProcessRefreshKind::nothing(),
            );
            alive.retain(|pid| sys.process(*pid).is_some());
            if alive.is_empty() {
                break;
            }
        }
        assert!(
            alive.is_empty(),
            "stop left process-tree survivors alive: {alive:?}"
        );
    }
    #[cfg(unix)]
    #[tokio::test]
    async fn stop_kills_an_idle_child_during_handoff() {
        let registry = Arc::new(ProcessRegistry::default());
        let child = tokio::process::Command::new("/bin/sleep")
            .arg("30")
            .process_group(0)
            .kill_on_drop(true)
            .spawn()
            .unwrap();
        let mut parked = stub_entry("parked", child.id().unwrap());
        let child = Arc::new(TokioMutex::new(child));
        parked.child = Some(Arc::clone(&child));
        let (_, exited) = tokio::sync::watch::channel(());
        registry.4.lock().unwrap().insert(
            "session".into(),
            super::IdleProcess {
                entry: parked,
                signature: [0; 32],
                history: [0; 32],
                resume: None,
                exited,
                parked_at: std::time::Instant::now(),
            },
        );
        let reservation = stub_entry("next", 0);
        registry.insert("next".into(), reservation.clone());
        registry.insert_alias("session".into(), reservation.clone());

        assert!(registry.kill("session"));
        assert!(reservation.killed.load(std::sync::atomic::Ordering::SeqCst));
        let status = tokio::time::timeout(
            std::time::Duration::from_secs(2),
            async { child.lock().await.wait().await.unwrap() },
        )
        .await
        .expect("the parked child must exit before the handoff finishes");
        assert!(!status.success());
        registry.4.lock().unwrap().clear();
    }

    #[test]
    fn closing_a_tab_does_not_cancel_an_active_or_reserved_run() {
        let registry = ProcessRegistry::default();
        let active = stub_entry("run", 0);
        registry.insert("run".into(), active.clone());
        registry.insert_alias("session".into(), active.clone());
        let (resume, _next) = tokio::sync::oneshot::channel();
        let (_, exited) = tokio::sync::watch::channel(());
        registry.4.lock().unwrap().insert(
            "session".into(),
            super::IdleProcess {
                entry: stub_entry("parked", 1),
                signature: [0; 32],
                history: [0; 32],
                resume: Some(resume),
                exited,
                parked_at: std::time::Instant::now(),
            },
        );
        registry.close_idle_process("session");
        assert!(!active.killed.load(std::sync::atomic::Ordering::SeqCst));
        assert!(registry.4.lock().unwrap()["session"].resume.is_some());
        registry.remove_run_if_pid("run", 0);
        registry.close_idle_process("session");
        assert!(registry.4.lock().unwrap().remove("session").unwrap().resume.is_none());
    }

    #[test]
    fn full_idle_pool_retires_only_the_longest_idle_process() {
        
        let start = std::time::Instant::now();
        let mut receivers = Vec::new();
        let mut pool = HashMap::new();
        let mut park = |pool: &mut HashMap<String, IdleProcess>, session: &str, age: u64, live: bool| {
            let (resume, next) = tokio::sync::oneshot::channel();
            receivers.push(next);
            let (_, exited) = tokio::sync::watch::channel(());
            pool.insert(session.to_string(), IdleProcess {
                entry: stub_entry(session, 1),
                signature: [0; 32],
                history: [0; 32],
                resume: live.then_some(resume),
                exited,
                parked_at: start - std::time::Duration::from_secs(age),
            });
        };
        // Already handed off: older than all, but no longer counts or gets picked.
        park(&mut pool, "handing-off", 99, false);
        for (index, session) in ["old", "mid", "new"].into_iter().enumerate() {
            park(&mut pool, session, 30 - index as u64 * 10, true);
        }
        assert_eq!(MAX_IDLE_PROCESSES, 3);
        make_room_for_idle(&mut pool);
        let live = ["handing-off", "old", "mid", "new"].map(|session| pool[session].resume.is_some());
        assert_eq!(live, [false, false, true, true]);
        // Below the cap nothing else is retired.
        make_room_for_idle(&mut pool);
        assert!(pool["mid"].resume.is_some() && pool["new"].resume.is_some());
    }

    fn stub_entry(run_id: &str, pid: u32) -> ChildEntry {
        ChildEntry {
            child: None,
            pid,
            run_id: run_id.to_string(),
            killed: Arc::new(std::sync::atomic::AtomicBool::new(false)),
            reader_abort: Arc::new(std::sync::OnceLock::new()),
            stdin: None,
            questions: Arc::new(Mutex::new(HashMap::new())),
            plans: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    #[test]
    fn live_run_ids_answers_by_run_id_under_either_key() {
        let registry = ProcessRegistry::default();
        registry.insert("run-a".into(), stub_entry("run-a", 101));
        // After a rekey only the session alias remains; it still carries the
        // run id the frontend routes by.
        registry.insert_alias("session-b".into(), stub_entry("run-b", 102));
        let asked = ["run-a", "run-b", "run-gone"].map(String::from);
        assert_eq!(registry.live_run_ids(&asked), ["run-a", "run-b"]);
        registry.remove_run_if_pid("run-a", 101);
        assert_eq!(registry.live_run_ids(&asked), ["run-b"]);
        // Parked for a background follow-up: the process lives on, but its
        // turn already sent done — an observer that missed it must recover.
        let prefs = FollowupPrefs {
            model: None,
            effort: None,
            permission: None,
            provider_id: None,
            memory_bot: None,
            allowed_tools: None,
            context_off: Default::default(),
            context: Some([0; 32]),
        };
        registry.set_awaiting_followup("session-b", "run-b", prefs);
        assert!(registry.live_run_ids(&asked).is_empty());
        registry.clear_awaiting_followup("run-b");
        assert_eq!(registry.live_run_ids(&asked), ["run-b"]);
    }

    #[test]
    fn session_edit_lease_blocks_only_its_session_until_dropped() {
        let registry = ProcessRegistry::default();
        registry.insert("other-run".into(), stub_entry("other-run", 101));
        let edit = registry.begin_session_edit("edited").unwrap();
        assert!(registry.ensure_session_not_editing(Some("edited")).is_err());
        assert!(registry.begin_session_edit("edited").is_err());
        registry.ensure_session_not_editing(Some("other")).unwrap();
        registry.ensure_session_not_editing(None).unwrap();
        assert!(registry.get("other-run").is_some());
        assert!(registry.0.try_lock().is_ok(), "remote I/O must not hold the process map lock");
        drop(edit);
        registry.ensure_session_not_editing(Some("edited")).unwrap();
        assert!(registry.begin_session_edit("edited").is_ok());
    }

    #[test]
    fn session_edit_lease_rejects_live_and_launching_turns() {
        let registry = ProcessRegistry::default();
        registry.insert_alias("edited".into(), stub_entry("live-run", 101));
        assert!(registry.begin_session_edit("edited").is_err());
        registry.remove_run_if_pid("live-run", 101);
        registry.insert("launching-run".into(), stub_entry("launching-run", 0));
        registry.insert_alias("edited".into(), stub_entry("launching-run", 0));
        assert!(registry.begin_session_edit("edited").is_err());
        registry.remove_reservation("launching-run");
        assert!(registry.begin_session_edit("edited").is_ok());
    }

    #[test]
    fn unrelated_launch_does_not_block_editing_a_stopped_session() {
        let registry = ProcessRegistry::default();
        registry.insert("other-run".into(), stub_entry("other-run", 0));
        registry.insert_alias("other-session".into(), stub_entry("other-run", 0));
        let edit = registry.begin_session_edit("edited").unwrap();
        assert!(registry.begin_session_edit("other-session").is_err());
        assert!(registry.ensure_session_not_editing(Some("edited")).is_err());
        registry.ensure_session_not_editing(Some("another-session")).unwrap();
        drop(edit);
        assert!(registry.begin_session_edit("edited").is_ok());
    }

    #[test]
    fn launch_session_alias_upgrades_and_failed_launch_releases_its_edit_block() {
        let registry = ProcessRegistry::default();
        registry.insert("launch".into(), stub_entry("launch", 0));
        registry.insert_alias("edited".into(), stub_entry("launch", 0));
        registry.insert("launch".into(), stub_entry("launch", 101));
        assert_eq!(registry.get("edited").unwrap().pid, 101);
        registry.remove_run_if_pid("launch", 101);
        registry.insert("failed".into(), stub_entry("failed", 0));
        registry.insert_alias("edited".into(), stub_entry("failed", 0));
        registry.remove_reservation("failed");
        assert!(registry.get("edited").is_none());
        assert!(registry.begin_session_edit("edited").is_ok());
    }

    /// The concurrency limit counts RUNS, not map entries: a run keyed
    /// under both its run id and its session alias is one run — an entry
    /// count halved the real ceiling (16 felt like 8).
    #[test]
    fn active_run_count_dedupes_session_alias_keys() {
        let registry = ProcessRegistry::default();
        registry.insert("run-1".to_string(), stub_entry("run-1", 101));
        registry.insert_alias("session-1".to_string(), stub_entry("run-1", 101));
        registry.insert("run-2".to_string(), stub_entry("run-2", 102));
        // A pre-spawn reservation (pid 0) is an in-flight run too.
        registry.insert("run-3".to_string(), stub_entry("run-3", 0));
        let map = registry.0.lock().expect("lock registry");
        assert_eq!(map.len(), 4);
        assert_eq!(active_run_count(&map), 3);
    }

    /// The kill() abort backstop skips the reader's remove_if_pid cleanup;
    /// remove_run_if_pid must drain BOTH keys of the run so its slots do
    /// not stay pinned until app exit.
    #[test]
    fn remove_run_if_pid_drains_every_key_of_the_run() {
        let registry = ProcessRegistry::default();
        registry.insert("run-1".to_string(), stub_entry("run-1", 101));
        registry.insert_alias("session-1".to_string(), stub_entry("run-1", 101));
        registry.insert("run-2".to_string(), stub_entry("run-2", 102));
        registry.remove_run_if_pid("run-1", 101);
        assert!(registry.get("run-1").is_none());
        assert!(registry.get("session-1").is_none());
        assert!(registry.get("run-2").is_some());
    }

    /// A client retry that reused the run id registers a NEW child with a
    /// different pid; the backstop for the old run must not evict it (same
    /// guard class as remove_if_pid's pid match).
    #[test]
    fn remove_run_if_pid_spares_same_id_successor() {
        let registry = ProcessRegistry::default();
        registry.insert("run-1".to_string(), stub_entry("run-1", 101));
        registry.remove_run_if_pid("run-1", 999);
        assert!(registry.get("run-1").is_some());
    }
}
