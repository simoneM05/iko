//! Stdout reader of engine child processes: spawns the per-run reader task,
//! routes each stdout line through `Engine::parse_line` into the shared turn
//! core (`thock_engine_api::turn`), then settles the run (registry cleanup,
//! temp-file cleanup, terminal done/error, CodeBuddy idle parking).

use thock_engine_api::permission::ToolDenial;
use super::codex_usage;
use super::events::EngineEvent;
#[cfg(test)]
use super::grok;
#[cfg(windows)]
use super::job;
#[cfg(test)]
use super::plan_review;
use super::registry::kill_process_group;
#[cfg(test)]
use super::registry::ProcessRegistry;
use super::Engine;
#[cfg(test)]
use crate::event_sink;
use serde_json::Value;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tokio::io::{AsyncWriteExt, BufReader};
#[cfg(test)]
use tokio::process::Command;
use tokio::process::{Child, ChildStdout};
use tokio::sync::Mutex as TokioMutex;

pub(crate) use super::registry::READER_SETTLE_GRACE;
/// Silence timeout for draining the stdout pipe after the child exits. The
/// bytes the CLI wrote before dying are already buffered by the OS, so a
/// read either completes immediately or never will: a background
/// grandchild that inherited the pipe keeps it open with nothing to say.
/// Bounded by silence rather than EOF, the reader settles the run instead
/// of parking on the grandchild forever (which leaked the run's registry
/// entries — ps shows no process, yet the concurrency gate stays full).
pub(crate) const POST_EXIT_DRAIN: std::time::Duration = std::time::Duration::from_millis(200);
pub(crate) use thock_core::process::io::{
    read_line_capped, ring_push, spawn_reusable_stderr_capture, spawn_stderr_capture,
    spawn_stdin_writer, LineRead, StderrReset, MAX_LINE_BYTES,
};
pub(crate) use thock_engine_api::redact::redact_secrets;
// Stato e smistamento dei turni: thock-engine-api::turn (usato anche dai motori).
pub(crate) use thock_engine_api::turn::{
    expire_parked_plans, TurnCore, TurnState, VirtualRunGuard,
};
#[cfg(test)]
use thock_engine_api::turn::selection_payload;
async fn reset_process_diagnostics(ctx: &RunContext, reset: Option<&StderrReset>) -> bool {
    if let Ok(mut ring) = ctx.stdout_plain_buf.lock() {
        ring.clear();
    }
    if let Some(reset) = reset {
        let (ack, done) = tokio::sync::oneshot::channel();
        if reset.send(ack).await.is_ok() {
            match tokio::time::timeout(READER_SETTLE_GRACE, done).await {
                Ok(Ok(())) => return true,
                Ok(Err(_)) => {} // The capture task has already exited.
                Err(_) => return false,
            }
        }
    }
    if let Ok(mut ring) = ctx.stderr_buf.lock() {
        ring.clear();
    }
    true
}

/// Everything the stdout reader task needs (moved in at spawn).
pub(crate) struct RunContext {
    pub(crate) core: TurnCore,
    pub(crate) engine_impl: Box<dyn Engine>,
    pub(crate) pid: u32,
    /// Session id fixed before spawn (grok `-s`); seeds TurnState.
    pub(crate) preassigned_session_id: Option<String>,
    pub(crate) initial_model: Option<String>,
    pub(crate) comparison_model: Option<Option<String>>,
    pub(crate) initial_effort: Option<String>,
    pub(crate) child: Arc<TokioMutex<Child>>,
    pub(crate) killed: Arc<std::sync::atomic::AtomicBool>,
    pub(crate) cleanup_files: Vec<PathBuf>,
    /// omp workspace `.omp/mcp.json` injection; restored with the same
    /// lifetime as cleanup_files (every exit path funnels through here).
    pub(crate) mcp_restore: Option<crate::mcp_inject::McpRestore>,
    pub(crate) stderr_buf: Arc<Mutex<String>>,
    /// Off-protocol stdout lines (plain text from CLI startup failures,
    /// wrapper errors, node crashes): parse_line drops non-JSON lines, so
    /// without this ring a failed run with empty stderr surfaces as a bare
    /// "exited with status" banner.
    pub(crate) stdout_plain_buf: Arc<Mutex<String>>,
    /// Kill-on-close job guard: drops with this context at settle, sweeping
    /// any grandchild the CLI orphaned (Windows pwsh.exe/conhost.exe).
    #[cfg(windows)]
    pub(crate) _tree_guard: Option<Arc<job::KillOnCloseJob>>,
}
impl Drop for RunContext {
    fn drop(&mut self) {
        // Also runs when the reader is aborted during interrupt or shutdown.
        super::activity::end(&self.core.run_id);
        if self.core.engine_id == "claude" && self.core.sink.is_chat() {
            if let Ok(mut senders) = self.core.registry.5.lock() {
                senders.remove(&self.core.run_id);
            }
        }
        cleanup_staged_files(&self.cleanup_files);
        if let Some(restore) = &self.mcp_restore {
            restore.restore();
        }
        // Last line of defence for the run's concurrency slot. The settle
        // path removes keys by name and `kill`'s abort backstop drains them
        // by run id, but a reader that dies any other way (a panic inside
        // dispatch, a task dropped without either path running) never
        // reaches those — and nothing sweeps dead pids, so the slot would
        // stay pinned until app exit and sending would eventually wedge on
        // "too many concurrent runs". Idempotent: on a healthy settle the
        // keys are already gone and this finds nothing.
        self.core
            .registry
            .remove_run_if_pid(&self.core.run_id, self.pid);
        if self.core.engine_id == "codebuddy" {
            self.core.registry.4.lock().unwrap_or_else(|e| e.into_inner())
                .retain(|_, idle| idle.entry.run_id != self.core.run_id || idle.entry.pid != self.pid);
        }
    }
}
impl RunContext {
    fn dispatch_event(&self, state: &mut TurnState, event: EngineEvent) {
        self.core.dispatch_event(state, event);
    }
}
/// Remove leftover staging dirs (`claude-staging`/`grok-staging`/
/// `codex-plan-staging`/`codebuddy-staging` under app_home) from a crashed
/// run: they hold per-send credentials and must not linger on disk. Live runs
/// recreate them per send, so sweeping at startup is safe. Only these known
/// names are touched.
pub fn sweep_staging_dirs() {
    let home = crate::paths::app_home();
    for name in [
        "claude-staging",
        "grok-staging",
        "codex-plan-staging",
        "codebuddy-staging",
    ] {
        let dir = home.join(name);
        if dir.exists() {
            if let Err(error) = std::fs::remove_dir_all(&dir) {
                eprintln!(
                    "[engine] failed to sweep staging dir {}: {error}",
                    dir.display()
                );
            }
        }
    }
}
use thock_engine_api::request::cleanup_staged_files;
type ParkedCodeBuddy = (
    super::registry::ChildEntry,
    tokio::sync::oneshot::Receiver<super::registry::ResumeTurn>,
    tokio::sync::watch::Sender<()>,
);

fn park_codebuddy(
    ctx: &RunContext,
    session_id: &str,
    signature: [u8; 32],
) -> Option<ParkedCodeBuddy> {
    let registry = &ctx.core.registry;
    let mut runs = registry.0.lock().ok()?;
    let entry = runs.get(&ctx.core.run_id)?.clone();
    if entry.killed.load(std::sync::atomic::Ordering::SeqCst)
        || !entry.questions.lock().ok()?.is_empty()
        || !entry.plans.lock().ok()?.is_empty()
        || runs
            .get(session_id)
            .is_some_and(|run| run.run_id != entry.run_id)
    {
        return None;
    }
    let mut idle = registry.4.lock().ok()?;
    if idle.contains_key(session_id) {
        return None;
    }
    let (resume, next) = tokio::sync::oneshot::channel();
    let (exited, exit) = tokio::sync::watch::channel(());
    super::registry::make_room_for_idle(&mut idle);
    idle.insert(
        session_id.to_string(),
        super::registry::IdleProcess {
            entry: entry.clone(),
            signature,
            resume: Some(resume),
            exited: exit,
            parked_at: std::time::Instant::now(),
        },
    );
    runs.retain(|_, run| run.run_id != entry.run_id);
    Some((entry, next, exited))
}

/// None means no bytes were written and a fresh process may safely retry.
async fn write_codebuddy_prompt(entry: &super::registry::ChildEntry, payload: String) -> Option<bool> {
    let mut guard = entry.stdin.as_ref()?.lock().await;
    let stdin = guard.as_mut()?;
    let mut frame = payload.into_bytes();
    frame.push(b'\n');
    let deadline = tokio::time::Instant::now() + READER_SETTLE_GRACE;
    let written = tokio::time::timeout_at(deadline, stdin.write(&frame)).await.ok()?.ok()?;
    if written == 0 {
        return None;
    }
    Some(matches!(
        tokio::time::timeout_at(deadline, stdin.write_all(&frame[written..])).await,
        Ok(Ok(()))
    ))
}

fn begin_process_turn(ctx: &RunContext) -> TurnState {
    super::activity::begin(&ctx.core.run_id, &ctx.core.engine_id, ctx.pid);
    let mut state = TurnState::new(ctx.preassigned_session_id.clone());
    // The launch selection is one `launch` event, not `model`/`effort`
    // reports: the response check compares it against what the stream later
    // reports as served, and neither side may be read as the other.
    if ctx.initial_model.is_some() || ctx.initial_effort.is_some() {
        ctx.dispatch_event(
            &mut state,
            EngineEvent::Launch {
                comparison_model: ctx.comparison_model.clone(),
                model: ctx.initial_model.clone(),
                effort: ctx.initial_effort.clone(),
                reports_served: ctx.engine_impl.reports_served(),
            },
        );
    }
    state
}

/// Read NDJSON stdout until EOF, dispatch events, then settle the turn:
/// registry cleanup, temp-file cleanup, and the terminal done/error event.
#[cfg(test)]
pub(crate) async fn run_reader(stdout: ChildStdout, ctx: RunContext) {
    run_process_reader(stdout, ctx, None, None).await;
}

pub(crate) async fn run_process_reader(
    stdout: ChildStdout,
    mut ctx: RunContext,
    signature: Option<([u8; 32], String)>,
    stderr_reset: Option<StderrReset>,
) {
    let (signature, workspace) = signature.unzip();
    // codex reports usage into its own session log instead of the stdout
    // stream (the stream only carries it with `turn.completed`), so a long
    // turn would otherwise show nothing until it ended. Poll that log
    // alongside the stream once the thread id is known. `read_line_capped`
    // is what makes the select safe: partial bytes stay in the caller-owned
    // buffer across polls, so a tick landing mid-line consumes and drops
    // nothing, and one runaway line can't grow without bound.
    let mut reader = BufReader::new(stdout);
    let mut line_buf = Vec::new();
    let is_codex = ctx.core.engine_id == "codex";
    let mut usage_tail: Option<codex_usage::UsageTail> = None;
    // Only the stream's own thread id (thread.started) may open the log: a
    // resumed run's preassigned id can name a thread the CLI is no longer
    // writing to, and tailing that file would miss this run's reports.
    let mut stream_session_id = false;
    // The CLI writes the rollout at thread start, so the open normally
    // succeeds on the first tick. Bound the retries anyway: each one walks
    // the whole `sessions/**` tree, and a run whose home is not the one being
    // written would walk it every tick for the length of the turn.
    let mut tail_attempts = 0u32;
    let mut poll = tokio::time::interval(std::time::Duration::from_millis(500));
    poll.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    // Pipe EOF alone cannot settle a run: a background grandchild that
    // inherited stdout keeps the pipe open after the CLI's death and parked
    // this loop forever — wait()/registry cleanup never ran and the run's
    // slots leaked. Watch the child directly; once it exits, reads are
    // bounded by POST_EXIT_DRAIN silence and the settle path below runs as
    // usual (its process-group sweep also kills the pipe-holding grandchild).
    // The watcher reaps the child early, so the post-loop wait() returns the
    // cached status; kill()/kill_all() signal the process group directly
    // when try_lock finds this waiter holding the child lock.
    let (exit_tx, mut exit_rx) = tokio::sync::oneshot::channel::<()>();
    {
        let child = Arc::clone(&ctx.child);
        tokio::spawn(async move {
            let mut guard = child.lock().await;
            let _ = guard.wait().await;
            let _ = exit_tx.send(());
        });
    }
    let mut child_exited = false;
    let mut idle_exit = None;
    let mut state = begin_process_turn(&ctx);
    let mut decisions = if ctx.core.engine_id == "claude" && ctx.core.sink.is_chat() {
        let (sender, receiver) = tokio::sync::mpsc::channel(8);
        if let Ok(mut senders) = ctx.core.registry.5.lock() {
            senders.insert(ctx.core.run_id.clone(), sender);
        }
        Some(receiver)
    } else {
        None
    };
    'read: loop {
        let deadline = state
            .permission_deadlines
            .iter()
            .min_by_key(|(_, deadline)| **deadline)
            .map(|(id, deadline)| (id.clone(), *deadline));
        let read = tokio::select! {
            line = read_line_capped(&mut reader, &mut line_buf) => line,
            Some(decision) = async { decisions.as_mut()?.recv().await }, if !child_exited => {
                let verdict = if decision.allow { Ok(()) } else { Err(ToolDenial::User) };
                let result = ctx.core.resolve_tool_permission(
                    &mut state, &decision.request_id, verdict,
                ).await;
                let _ = decision.reply.send(result);
                continue;
            }
            Some(request_id) = async {
                let (id, deadline) = deadline?;
                tokio::time::sleep_until(deadline).await;
                Some(id)
            }, if !child_exited => {
                if let Err(error) = ctx.core.resolve_tool_permission(&mut state, &request_id, Err(ToolDenial::Timeout)).await {
                    ctx.dispatch_event(&mut state, EngineEvent::Error(error));
                    break;
                }
                continue;
            },
            _ = &mut exit_rx, if !child_exited => {
                child_exited = true;
                continue;
            }
            _ = poll.tick(), if is_codex && !state.saw_done && !state.saw_error => {
                if let Some(tail) = usage_tail.as_mut() {
                    for usage in tail.poll() {
                        ctx.dispatch_event(&mut state, EngineEvent::Usage(usage));
                    }
                } else if stream_session_id && tail_attempts < 20 {
                    // The CLI creates the log a moment after the thread
                    // id arrives. Attempt every tick rather than backing
                    // off: the tail starts at the file's end, so any wait
                    // here is a window in which a record lands unread.
                    tail_attempts += 1;
                    usage_tail = state
                        .native_session_id
                        .as_deref()
                        .and_then(codex_usage::UsageTail::open);
                }
                continue;
            }
            _ = tokio::time::sleep(POST_EXIT_DRAIN), if child_exited => break,
        };
        let line = match read {
            Ok(LineRead::Line(bytes)) => bytes,
            Ok(LineRead::Eof) => break,
            Ok(LineRead::TooLong) => {
                // A line this large is never a real event — the engine is
                // stuck writing garbage. Settle the turn as a terminal
                // error; dispatch also kills the process tree off-thread.
                ctx.dispatch_event(
                    &mut state,
                    EngineEvent::Error(format!(
                        "{} emitted a line over {} MiB without a newline; run terminated",
                        ctx.core.engine_id,
                        MAX_LINE_BYTES / (1024 * 1024),
                    )),
                );
                break;
            }
            Err(_) => break,
        };
        let text = String::from_utf8_lossy(&line);
        let trimmed = text.trim();
        if trimmed.is_empty() {
            continue;
        }
        state.saw_any_output = true;
        super::activity::output(&ctx.core.run_id, &ctx.core.engine_id);
        if serde_json::from_str::<Value>(trimmed).is_err() {
            // Every engine protocol here is NDJSON: a non-JSON line is
            // off-protocol diagnostics (clap usage errors, shell wrapper
            // complaints, node crashes) that no parse_line would keep.
            ring_push(&ctx.stdout_plain_buf, &format!("{trimmed}\n"));
        }
        let mut events = Vec::new();
        ctx.engine_impl.parse_line(trimmed, &mut events);
        stream_session_id |= events
            .iter()
            .any(|event| matches!(event, EngineEvent::SessionId(_)));
        for mut event in events {
            // Flush the final rollout records BEFORE done/error. Sending them
            // afterwards made observers adopt the already-finished run again.
            if matches!(event, EngineEvent::Done { .. } | EngineEvent::Error(_))
                && !state.saw_done
                && !state.saw_error
            {
                if let Some(tail) = usage_tail.as_mut() {
                    for usage in tail.poll() {
                        ctx.dispatch_event(&mut state, EngineEvent::Usage(usage));
                    }
                    if let EngineEvent::Done {
                        usage: Some(usage), ..
                    } = &mut event
                    {
                        *usage = tail.with_window(usage);
                    }
                }
            }
            // A parked Claude turn keeps stdin alive for its background tasks.
            // Finish their pending callbacks before publishing the visible Done.
            if matches!(event, EngineEvent::Done { .. })
                && !child_exited
                && state.pending_background_tasks > 0
                && ctx.core.followup.is_some()
            {
                while let Some(request_id) = state.permission_deadlines.keys().next().cloned() {
                    if let Err(error) = ctx
                        .core
                        .resolve_tool_permission(&mut state, &request_id, Err(ToolDenial::Unshown))
                        .await
                    {
                        ctx.dispatch_event(&mut state, EngineEvent::Error(error));
                        break 'read;
                    }
                }
            }
            let idle = match (&event, signature) {
                (EngineEvent::Done { session_id, .. }, Some(signature))
                    if !child_exited
                        && !state.saw_done
                        && !state.saw_error
                        && state.pending_background_tasks == 0 =>
                {
                    session_id
                        .as_ref()
                        .or(state.native_session_id.as_ref())
                        .and_then(|id| park_codebuddy(&ctx, id, signature))
                }
                _ => None,
            };
            ctx.core.dispatch(&mut state, event, idle.is_some());
            let Some((entry, mut resume, exited)) = idle else {
                continue;
            };
            idle_exit = Some(exited);
            let deadline = tokio::time::sleep(super::registry::IDLE_TIMEOUT);
            tokio::pin!(deadline);
            let next = loop {
                tokio::select! {
                    biased;
                    _ = &mut deadline => break None,
                    _ = &mut exit_rx, if !child_exited => {
                        child_exited = true;
                        break None;
                    }
                    next = &mut resume => break next.ok(),
                    line = read_line_capped(&mut reader, &mut line_buf) => {
                        if !matches!(line, Ok(LineRead::Line(_))) {
                            break None;
                        }
                    }
                }
            };
            if let Some(next) = next {
                if !next.killed.load(std::sync::atomic::Ordering::SeqCst)
                    && reset_process_diagnostics(&ctx, stderr_reset.as_ref()).await
                    && !next.killed.load(std::sync::atomic::Ordering::SeqCst)
                {
                    if let Some(complete) = write_codebuddy_prompt(&entry, next.payload).await {
                        if ctx.core.registry.activate_codebuddy(&next.run_id, &next.session_id, &entry) {
                            idle_exit = None;
                            super::activity::end(&ctx.core.run_id);
                            ctx.core.run_id = next.run_id;
                            ctx.killed = next.killed;
                            ctx.preassigned_session_id = Some(next.session_id);
                            ctx.comparison_model = next.comparison_model;
                            if let Some(handle) = entry.reader_abort.get() {
                                let _ = next.reader_abort.set(handle.clone());
                            }
                            if let Some(workspace) = workspace.as_deref() {
                                crate::mcp::register_run(&ctx.core.run_id, workspace);
                            }
                            let _ = next.accept.send(());
                            state = begin_process_turn(&ctx);
                            if complete && !ctx.killed.load(std::sync::atomic::Ordering::SeqCst) {
                                continue 'read;
                            }
                            crate::mcp::mark_run_ended(&ctx.core.run_id);
                        }
                    }
                }
            }
            if let Some(stdin) = entry.stdin {
                stdin.lock().await.take();
            }
            if !child_exited {
                let pid = ctx.pid;
                #[cfg(unix)]
                if pid != 0 {
                    kill_process_group(pid);
                }
                #[cfg(windows)]
                if let Some(job) = ctx._tree_guard.take() {
                    drop(job);
                } else if pid != 0 {
                    let _ = tokio::task::spawn_blocking(move || kill_process_group(pid)).await;
                }
            }
            break 'read;
        }
    }

    // Last look at the session log: the final response's record may have
    // landed after the last poll tick.
    if let Some(tail) = usage_tail.as_mut() {
        for usage in tail.poll() {
            ctx.dispatch_event(&mut state, EngineEvent::Usage(usage));
        }
    }

    // Wait for exit
    let status = {
        let mut guard = ctx.child.lock().await;
        guard.wait().await.ok()
    };
    // Unix mirror of the Windows kill-on-close job guard: grandchildren the
    // CLI orphaned (background shells that outlived the turn) are still in
    // the run's process group — sweep them so a settled turn leaks nothing.
    // Clean exit → empty group → ESRCH no-op; a pid-reuse hit would need a
    // fresh process to take the just-reaped pid AND lead a new group within
    // microseconds. pid 0 is never signalled: kill(0, …) targets OUR group.
    #[cfg(unix)]
    if ctx.pid != 0 {
        kill_process_group(ctx.pid);
    }
    // The parked turn already emitted Done and released its active registry
    // entries. Drop cleans staged files and the idle entry without emitting events.
    if idle_exit.is_some() {
        drop(ctx);
        return;
    }

    for path in &ctx.cleanup_files {
        let _ = std::fs::remove_file(path);
    }
    ctx.core.registry.clear_awaiting_followup(&ctx.core.run_id);
    if state.awaiting_followup {
        crate::mcp::mark_run_ended(&ctx.core.run_id);
    }
    // The provider-model sidecar belongs to this run only.
    let _ = std::fs::remove_file(crate::engine::pi_family::served_models_path(
        &ctx.core.run_id,
    ));
    // Pending questions die with the run: settle their cards so the UI never
    // leaves an answerable question pointing at a dead process.
    for key in [
        state.native_session_id.clone(),
        Some(ctx.core.run_id.clone()),
    ]
    .into_iter()
    .flatten()
    {
        for request_id in ctx.core.registry.take_questions(&key) {
            ctx.dispatch_event(&mut state, EngineEvent::QuestionSettled { request_id });
        }
        expire_parked_plans(&ctx.core, &mut state, &key);
    }
    // Drain this run's registry entries: under the native session id after
    // rekey, and under the run id when the session id never arrived.
    if let Some(key) = state.native_session_id.clone() {
        ctx.core.registry.remove_if_pid(&key, ctx.pid);
    }
    ctx.core.registry.remove_if_pid(&ctx.core.run_id, ctx.pid);
    // Also clean up the preassigned session id alias if one was registered
    // at spawn (grok/codex resume): a resumed session was keyed under
    // ctx.preassigned_session_id, so we must remove that alias even if the
    // native id differs or never arrived.
    if let Some(key) = ctx.preassigned_session_id.as_deref() {
        ctx.core.registry.remove_if_pid(key, ctx.pid);
    }
    // omp writes some failures (upstream 403/5xx, quota exhaustion) to
    // stderr and then exits — sometimes cleanly, after a normal turn_end.
    // A non-empty stderr on a failed exit must reach the user even when a
    // done/error event already settled the turn; dropping it hides exactly
    // the errors the user cannot otherwise see.
    let stderr_tail = ctx
        .stderr_buf
        .lock()
        .map(|g| redact_secrets(g.trim()))
        .unwrap_or_default();
    let failed = status.map(|s| !s.success()).unwrap_or(true);
    if failed && !state.saw_error && !stderr_tail.is_empty() {
        state.push(
            &ctx.core.sink,
            &ctx.core.run_id,
            &ctx.core.engine_id,
            "warn",
            Value::String(format!("engine stderr: {stderr_tail}")),
        );
    }

    if !state.saw_done && !state.saw_error && !state.awaiting_followup {
        let killed = ctx.killed.load(std::sync::atomic::Ordering::SeqCst);
        if killed {
            // User-initiated stop: commit whatever streamed so far as a
            // normal turn end — a SIGKILL'd child is not a failure.
            state.push(
                &ctx.core.sink,
                &ctx.core.run_id,
                &ctx.core.engine_id,
                "done",
                serde_json::json!({ "usage": null }),
            );
        } else if failed || !state.saw_any_output || state.attempt_error.is_some() {
            let mut message = state.attempt_error.take().unwrap_or_else(|| {
                format!(
                    "{} exited with status {}",
                    ctx.core.engine_id,
                    status
                        .map(|s| s.to_string())
                        .unwrap_or_else(|| "unknown".to_string())
                )
            });
            if !stderr_tail.is_empty() {
                message.push_str(&format!(": {stderr_tail}"));
            } else {
                // Startup failures of old/odd CLIs often land on stdout as
                // plain text instead of stderr; without this fallback the
                // banner is a bare exit code.
                let stdout_tail = ctx
                    .stdout_plain_buf
                    .lock()
                    .map(|g| redact_secrets(g.trim()))
                    .unwrap_or_default();
                if !stdout_tail.is_empty() {
                    message.push_str(&format!(": {stdout_tail}"));
                }
            }
            state.push(
                &ctx.core.sink,
                &ctx.core.run_id,
                &ctx.core.engine_id,
                "error",
                Value::String(message),
            );
        } else {
            // Clean EOF without an explicit done line (kimi).
            state.push(
                &ctx.core.sink,
                &ctx.core.run_id,
                &ctx.core.engine_id,
                "done",
                serde_json::json!({ "usage": null }),
            );
        }
    }
    if status.is_some() {
        state.confirm_exit(&ctx.core);
    }
    ctx.core.sink.flush();
    drop(ctx);
    drop(idle_exit);
}
#[cfg(test)]
mod staging_tests {
    use super::*;
    use crate::engine::ChildEntry;
    use std::collections::HashMap;

    /// The ring truncates by byte count: a naive drain start can land
    /// mid-CJK and panic (killing the stderr capture task silently).
    #[test]
    fn ring_push_snaps_truncation_to_char_boundary() {
        let buf = Arc::new(Mutex::new(String::new()));
        ring_push(&buf, &"引擎错误".repeat(1000));
        // std Mutex stays: ring buffers are deliberately poison-tolerant
        // (a panicked capture task must not take down error reporting).
        let kept = buf.lock().unwrap_or_else(|p| p.into_inner());
        assert!(kept.len() <= 4096);
        assert!(kept.ends_with("引擎错误"));
    }

    /// Absent sides stay absent: a sparse report must never read as an
    /// authoritative empty one.
    #[test]
    fn selection_payload_omits_unreported_sides() {
        assert_eq!(
            selection_payload(Some("claude-opus-5-5".to_string()), None),
            serde_json::json!({ "model": "claude-opus-5-5" })
        );
        assert_eq!(
            selection_payload(None, Some("xhigh".to_string())),
            serde_json::json!({ "effort": "xhigh" })
        );
        assert_eq!(
            selection_payload(Some(" ".to_string()), Some(String::new())),
            serde_json::json!({})
        );
    }

    #[tokio::test]
    async fn launch_event_preserves_resolved_and_unresolved_alias_evidence() {
        struct Capture(Mutex<Vec<Value>>);
        impl event_sink::Emit for Capture {
            fn emit_json(&self, _: &str, payload: &str) {
                self.0
                    .lock()
                    .unwrap()
                    .push(serde_json::from_str(payload).unwrap());
            }
        }
        let capture = Arc::new(Capture(Mutex::new(Vec::new())));
        let sink = event_sink::EventSink::new(capture.clone());
        let core = TurnCore {
            sink,
            registry: Arc::new(ProcessRegistry::default()),
            engine_id: "claude".into(),
            run_id: "test".into(),
            plans: None,
            followup: None,
        };
        let mut state = TurnState::new(None);
        for (model, reports_served) in [(Some("claude-opus-5-5".to_string()), true), (None, false)]
        {
            core.dispatch_event(
                &mut state,
                EngineEvent::Launch {
                    model: Some("opus".into()),
                    effort: Some("high".into()),
                    comparison_model: Some(model),
                    reports_served,
                },
            );
        }
        core.sink.flush();
        let emitted = capture.0.lock().unwrap();
        let events: Vec<_> = emitted
            .iter()
            .flat_map(|batch| batch.as_array().unwrap())
            .collect();
        assert_eq!(
            events[0]["data"],
            serde_json::json!({"model":"opus", "effort":"high", "comparisonModel":"claude-opus-5-5", "reportsServed":true})
        );
        assert_eq!(
            events[1]["data"],
            serde_json::json!({"model":"opus", "effort":"high", "comparisonModel":null})
        );
    }

    struct Noop;
    impl event_sink::Emit for Noop {
        fn emit_json(&self, _: &str, _: &str) {}
    }

    #[tokio::test]
    async fn reader_context_cleans_private_configs_on_completion_and_abort() {
        for abort in [false, true] {
            let directory =
                std::env::temp_dir().join(format!("thock-reader-cleanup-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir_all(&directory).unwrap();
            std::fs::write(directory.join("config.toml"), "temporary credential").unwrap();
            let mut command = Command::new(if cfg!(windows) { "cmd.exe" } else { "sh" });
            command.args(if cfg!(windows) {
                ["/c", "exit 0"]
            } else {
                ["-c", "exit 0"]
            });
            let mut child = command.spawn().unwrap();
            child.wait().await.unwrap();
            let ctx = RunContext {
                core: TurnCore {
                    sink: event_sink::EventSink::new(Arc::new(Noop)),
                    registry: Arc::new(ProcessRegistry::default()),
                    engine_id: "grok".into(),
                    run_id: "test".into(),
                    plans: None,
                    followup: None,
                },
                engine_impl: Box::new(grok::GrokEngine),
                pid: 0,
                preassigned_session_id: None,
                initial_model: None,
                comparison_model: None,
                initial_effort: None,
                child: Arc::new(TokioMutex::new(child)),
                killed: Arc::new(std::sync::atomic::AtomicBool::new(false)),
                cleanup_files: vec![directory.clone()],
                mcp_restore: None,
                stderr_buf: Arc::new(Mutex::new(String::new())),
                stdout_plain_buf: Arc::new(Mutex::new(String::new())),
                // Upstream's own constructor omits this Windows-only guard
                // field (E0063 on Windows); a plain test child owns no job.
                #[cfg(windows)]
                _tree_guard: None,
            };
            let task = tokio::spawn(async move {
                if abort {
                    std::future::pending::<()>().await;
                }
                drop(ctx);
            });
            if abort {
                task.abort();
            }
            let result = task.await;
            assert_eq!(result.is_err(), abort);
            assert!(!directory.exists());
        }
    }

    /// Slot accounting must survive a reader that dies without reaching
    /// either settle path (abort here; a panic inside dispatch is the same
    /// shape). Nothing sweeps dead pids, so a stranded key pins a
    /// concurrency slot until app exit and sending eventually wedges on
    /// "too many concurrent runs".
    #[tokio::test]
    async fn dropping_a_run_context_frees_the_runs_concurrency_slot() {
        let mut command = Command::new(if cfg!(windows) { "cmd.exe" } else { "sh" });
        command.args(if cfg!(windows) {
            ["/c", "exit 0"]
        } else {
            ["-c", "exit 0"]
        });
        let mut child = command.spawn().unwrap();
        child.wait().await.unwrap();
        let registry = Arc::new(ProcessRegistry::default());
        let entry = ChildEntry {
            child: None,
            pid: 4242,
            run_id: "run-abort".into(),
            killed: Arc::new(std::sync::atomic::AtomicBool::new(false)),
            reader_abort: Arc::new(std::sync::OnceLock::new()),
            stdin: None,
            questions: Arc::new(Mutex::new(HashMap::new())),
            plans: Arc::new(Mutex::new(HashMap::new())),
        };
        registry.insert("run-abort".into(), entry.clone());
        registry.insert_alias("session-abort".into(), entry);
        let ctx = RunContext {
            core: TurnCore {
                sink: event_sink::EventSink::new(Arc::new(Noop)),
                registry: Arc::clone(&registry),
                engine_id: "grok".into(),
                run_id: "run-abort".into(),
                plans: None,
                followup: None,
            },
            engine_impl: Box::new(grok::GrokEngine),
            pid: 4242,
            preassigned_session_id: None,
            initial_model: None,
            comparison_model: None,
            initial_effort: None,
            child: Arc::new(TokioMutex::new(child)),
            killed: Arc::new(std::sync::atomic::AtomicBool::new(false)),
            cleanup_files: Vec::new(),
            mcp_restore: None,
            stderr_buf: Arc::new(Mutex::new(String::new())),
            stdout_plain_buf: Arc::new(Mutex::new(String::new())),
            #[cfg(windows)]
            _tree_guard: None,
        };
        let task = tokio::spawn(async move {
            let _held = ctx;
            std::future::pending::<()>().await;
        });
        task.abort();
        assert!(task.await.is_err());

        assert!(
            registry.get("run-abort").is_none(),
            "run-id key survived the abort"
        );
        assert!(
            registry.get("session-abort").is_none(),
            "session alias survived the abort"
        );
    }

    /// Virtual (host-stream) runs own no RunContext: the guard is what frees
    /// their keys when the transport task is aborted instead of settling.
    #[tokio::test]
    async fn dropping_a_virtual_run_guard_frees_every_key_of_that_run() {
        let registry = Arc::new(ProcessRegistry::default());
        let entry = ChildEntry {
            child: None,
            pid: 5150,
            run_id: "run-v".into(),
            killed: Arc::new(std::sync::atomic::AtomicBool::new(false)),
            reader_abort: Arc::new(std::sync::OnceLock::new()),
            stdin: None,
            questions: Arc::new(Mutex::new(HashMap::new())),
            plans: Arc::new(Mutex::new(HashMap::new())),
        };
        registry.insert("run-v".into(), entry.clone());
        registry.insert_alias("session-v".into(), entry);
        // Another run's entry must be left alone.
        registry.insert(
            "run-other".into(),
            ChildEntry {
                child: None,
                pid: 5151,
                run_id: "run-other".into(),
                killed: Arc::new(std::sync::atomic::AtomicBool::new(false)),
                reader_abort: Arc::new(std::sync::OnceLock::new()),
                stdin: None,
                questions: Arc::new(Mutex::new(HashMap::new())),
                plans: Arc::new(Mutex::new(HashMap::new())),
            },
        );

        {
            let _guard = VirtualRunGuard::new(Arc::clone(&registry), "run-v".into(), 5150);
            assert!(registry.get("run-v").is_some());
        }

        assert!(registry.get("run-v").is_none());
        assert!(registry.get("session-v").is_none());
        assert!(
            registry.get("run-other").is_some(),
            "unrelated run was swept"
        );
    }
}
#[cfg(test)]
mod terminal_event_tests {
    use super::*;

    #[derive(Default)]
    struct Collector(Mutex<Vec<Value>>);
    impl event_sink::Emit for Collector {
        fn emit_json(&self, _: &str, raw: &str) {
            self.0
                .lock()
                .unwrap()
                .extend(serde_json::from_str::<Vec<Value>>(raw).unwrap());
        }
    }

    #[tokio::test]
    async fn settled_cards_are_emitted_after_a_terminal_error() {
        let collector = Arc::new(Collector::default());
        let core = TurnCore {
            sink: event_sink::EventSink::new(collector.clone()),
            registry: Arc::new(ProcessRegistry::default()),
            engine_id: "claude".into(),
            run_id: "card-settlement-after-error".into(),
            plans: None,
            followup: None,
        };
        let mut state = TurnState::new(Some("session".into()));
        core.dispatch_event(
            &mut state,
            EngineEvent::Question {
                request_id: "question".into(),
                tool_use_id: None,
                input: serde_json::json!({"questions": [{"question": "Continue?"}]}),
            },
        );
        core.dispatch_event(&mut state, EngineEvent::Error("stream failed".into()));
        core.dispatch_event(
            &mut state,
            EngineEvent::QuestionSettled {
                request_id: "question".into(),
            },
        );
        core.sink.flush();
        let events = collector.0.lock().unwrap();
        let kinds: Vec<_> = events
            .iter()
            .filter_map(|event| event["kind"].as_str())
            .collect();
        assert_eq!(kinds, ["question", "error", "question_settled"]);
    }

    #[tokio::test]
    async fn plugin_pi_and_codex_terminals_wait_for_confirmed_exit() {
        for engine in ["pi", "codex"] {
            for fail in [false, true] {
                let collector = Arc::new(Collector::default());
                let core = TurnCore {
                    sink: event_sink::EventSink::with_name(
                        collector.clone(),
                        "test://event",
                    ),
                    registry: Arc::new(ProcessRegistry::default()),
                    engine_id: engine.into(),
                    run_id: "pa-relay-test".into(),
                    plans: None,
                    followup: None,
                };
                let mut state = TurnState::new(None);
                core.dispatch_event(
                    &mut state,
                    if fail {
                        EngineEvent::Error("failed".into())
                    } else {
                        EngineEvent::Done {
                            session_id: None,
                            usage: None,
                        }
                    },
                );
                core.sink.flush();
                assert!(collector.0.lock().unwrap().is_empty());
                state.confirm_exit(&core);
                state.confirm_exit(&core);
                core.sink.flush();
                let events = collector.0.lock().unwrap();
                assert_eq!(events.len(), 1);
                assert_eq!(events[0]["kind"], if fail { "error" } else { "done" });
            }
        }
    }

    #[tokio::test]
    async fn usage_reports_carry_the_measured_generation_window() {
        let collector = Arc::new(Collector::default());
        let core = TurnCore {
            sink: event_sink::EventSink::new(collector.clone()),
            registry: Arc::new(ProcessRegistry::default()),
            engine_id: "pi".into(),
            run_id: "gen-ms-test".into(),
            plans: None,
            followup: None,
        };
        let mut state = TurnState::new(Some("session".into()));
        let tool_start = || EngineEvent::Message {
            role: "tool".into(),
            text: "read".into(),
            path: None,
            todos: None,
            args: None,
            result: None,
            patch: false,
            tool_call_id: None,
        };

        // Explicit window: a mid-response tool row (claude streams tool args
        // inside the same message) must not close it.
        core.dispatch_event(&mut state, EngineEvent::Generation { active: true });
        core.dispatch_event(&mut state, EngineEvent::Delta("hi".into()));
        tokio::time::sleep(std::time::Duration::from_millis(30)).await;
        core.dispatch_event(&mut state, tool_start());
        tokio::time::sleep(std::time::Duration::from_millis(200)).await;
        core.dispatch_event(
            &mut state,
            EngineEvent::Usage(serde_json::json!({"output_tokens": 3})),
        );

        // Implicit (delta-opened) window: the tool row closes it, so the
        // next usage report only measures what ran before the tool.
        core.dispatch_event(&mut state, EngineEvent::Delta("mid".into()));
        tokio::time::sleep(std::time::Duration::from_millis(30)).await;
        core.dispatch_event(&mut state, tool_start());
        tokio::time::sleep(std::time::Duration::from_millis(200)).await;
        core.dispatch_event(
            &mut state,
            EngineEvent::Usage(serde_json::json!({"output_tokens": 3})),
        );

        core.sink.flush();
        let events = collector.0.lock().unwrap();
        let usages: Vec<u64> = events
            .iter()
            .filter(|event| event["kind"] == "usage")
            .filter_map(|event| event.get("genMs").and_then(Value::as_u64))
            .collect();
        assert_eq!(usages.len(), 2, "both usage reports carry genMs");
        assert!(usages[0] >= 200, "explicit window ignored the tool row: {usages:?}");
        assert!(usages[1] < 200, "implicit window closed at the tool row: {usages:?}");
    }

    #[tokio::test]
    async fn live_tool_result_images_leave_as_store_references() {
        // The image store is the app's side of the turn (TurnObserver, see
        // the app's turn_observer.rs): the same externalization here.
        struct ImageObserver;
        impl thock_engine_api::turn::TurnObserver for ImageObserver {
            fn externalize_images(&self, value: &mut Value) {
                crate::history::images::externalize_value(value);
            }
        }
        thock_engine_api::turn::install_observer(Box::new(ImageObserver));
        let collector = Arc::new(Collector::default());
        let core = TurnCore {
            sink: event_sink::EventSink::new(collector.clone()),
            registry: Arc::new(ProcessRegistry::default()),
            engine_id: "claude".into(),
            run_id: "image-payload-test".into(),
            plans: None,
            followup: None,
        };
        let mut state = TurnState::new(None);
        core.dispatch_event(
            &mut state,
            EngineEvent::Message {
                role: "tool".into(),
                text: "screenshot".into(),
                path: None,
                todos: None,
                args: None,
                result: Some(serde_json::json!([
                    {"type": "text", "text": "ready"},
                    {"type": "image", "source": {
                        "type": "base64", "media_type": "image/png", "data": "aGk="
                    }}
                ])),
                patch: true,
                tool_call_id: Some("tool-1".into()),
            },
        );
        core.sink.flush();
        let events = collector.0.lock().unwrap();
        let message = events
            .iter()
            .find(|event| event["kind"] == "message")
            .expect("tool event");
        let rendered = message.to_string();
        assert!(!rendered.contains("\"data\":\"aGk=\""), "base64 leaked: {rendered}");
        assert!(rendered.contains("thock-image:"), "{rendered}");
    }

    #[tokio::test]
    async fn terminal_runs_do_not_emit_late_usage_text_or_duplicate_completion() {
        for fail in [false, true] {
            let collector = Arc::new(Collector::default());
            let core = TurnCore {
                sink: event_sink::EventSink::new(collector.clone()),
                registry: Arc::new(ProcessRegistry::default()),
                engine_id: "codex".into(),
                run_id: "terminal-test".into(),
                plans: None,
                followup: None,
            };
            let mut state = TurnState::new(Some("session".into()));
            core.dispatch_event(&mut state, EngineEvent::Delta("done with unicode and emoji 🐎".into()));
            core.dispatch_event(
                &mut state,
                EngineEvent::Usage(
                    serde_json::json!({"input_tokens": 90000, "model_context_window":1000000}),
                ),
            );
            core.dispatch_event(
                &mut state,
                if fail {
                    EngineEvent::Error("failed".into())
                } else {
                    EngineEvent::Done {
                        session_id: None,
                        usage: None,
                    }
                },
            );
            core.dispatch_event(
                &mut state,
                EngineEvent::Usage(serde_json::json!({"input_tokens":90000})),
            );
            core.dispatch_event(&mut state, EngineEvent::Delta("late".into()));
            core.dispatch_event(
                &mut state,
                EngineEvent::Done {
                    session_id: None,
                    usage: None,
                },
            );
            core.sink.flush();
            let events = collector.0.lock().unwrap();
            let kinds: Vec<_> = events
                .iter()
                .map(|event| event["kind"].as_str().unwrap())
                .collect();
            assert_eq!(
                kinds,
                ["delta", "usage", if fail { "error" } else { "done" }]
            );
            assert_eq!(events[0]["data"], "done with unicode and emoji 🐎");
        }
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn plugin_pi_interrupt_emits_terminal_only_after_child_exit() {
        for early_done in [false, true] {
            let mut command = Command::new("sh");
            let delta = r#"{"type":"message_update","assistantMessageEvent":{"type":"text_delta","delta":"ready"}}"#;
            let done = if early_done {
                r#"printf '%s\n' '{"type":"agent_end","messages":[{"role":"assistant","stopReason":"stop"}]}';"#
            } else {
                ""
            };
            command.args([
                "-c",
                &format!("printf '%s\\n' '{delta}'; {done} exec sleep 30"),
            ]);
            command
                .stdout(std::process::Stdio::piped())
                .process_group(0)
                .kill_on_drop(true);
            let mut child = command.spawn().unwrap();
            let pid = child.id().unwrap();
            let stdout = child.stdout.take().unwrap();
            let child = Arc::new(TokioMutex::new(child));
            let collector = Arc::new(Collector::default());
            let sink = event_sink::EventSink::with_name(
                collector.clone(),
                "test://event",
            );
            let registry = Arc::new(ProcessRegistry::default());
            let killed = Arc::new(std::sync::atomic::AtomicBool::new(false));
            let run_id = "pa-relay-interrupt";
            registry.insert(
                run_id.into(),
                crate::engine::ChildEntry {
                    child: Some(child.clone()),
                    pid,
                    run_id: run_id.into(),
                    killed: killed.clone(),
                    reader_abort: Arc::new(std::sync::OnceLock::new()),
                    stdin: None,
                    questions: Arc::new(Mutex::new(std::collections::HashMap::new())),
                    plans: Arc::new(Mutex::new(std::collections::HashMap::new())),
                },
            );
            let context = RunContext {
                core: TurnCore {
                    sink: sink.clone(),
                    registry: registry.clone(),
                    engine_id: "pi".into(),
                    run_id: run_id.into(),
                    plans: None,
                    followup: None,
                },
                engine_impl: Box::new(crate::engine::pi_family::pi()),
                pid,
                preassigned_session_id: None,
                initial_model: None,
                comparison_model: None,
                initial_effort: None,
                child: child.clone(),
                killed,
                cleanup_files: vec![],
                mcp_restore: None,
                stderr_buf: Arc::new(Mutex::new(String::new())),
                stdout_plain_buf: Arc::new(Mutex::new(String::new())),
            };
            let reader = tokio::spawn(run_reader(stdout, context));
            tokio::time::timeout(std::time::Duration::from_secs(3), async {
                loop {
                    sink.flush();
                    if !collector.0.lock().unwrap().is_empty() {
                        break;
                    }
                    tokio::time::sleep(std::time::Duration::from_millis(10)).await;
                }
            })
            .await
            .unwrap();
            tokio::time::sleep(std::time::Duration::from_millis(30)).await;
            sink.flush();
            assert!(!collector
                .0
                .lock()
                .unwrap()
                .iter()
                .any(|event| matches!(event["kind"].as_str(), Some("done" | "error"))));
            assert!(registry.kill(run_id));
            tokio::time::timeout(std::time::Duration::from_secs(3), reader)
                .await
                .unwrap()
                .unwrap();
            assert!(child.lock().await.try_wait().unwrap().is_some());
            assert_eq!(registry.active_run_count(), 0);
            let events = collector.0.lock().unwrap();
            assert_eq!(
                events
                    .iter()
                    .filter(|event| matches!(event["kind"].as_str(), Some("done" | "error")))
                    .count(),
                1
            );
            assert_eq!(events.last().unwrap()["kind"], "done");
        }
    }
}
#[cfg(test)]
mod plan_dispatch_tests {
    //! Dispatch contract of PlanReviewReady: persisting assigns the revision, the
    //! parked context is flattened at the top level as {revision, route, frames,
    //! ...} (respond_plan_review reads it that way), and the event payload never
    //! carries the native context; if writing the approval source of truth fails
    //! it settles as Error and nothing is parked.
    use super::*;
    use crate::engine::ChildEntry;
    use std::collections::HashMap;

    #[derive(Default)]
    struct Collector(Mutex<Vec<Value>>);
    impl event_sink::Emit for Collector {
        fn emit_json(&self, _: &str, raw: &str) {
            self.0
                .lock()
                .unwrap()
                .extend(serde_json::from_str::<Vec<Value>>(raw).unwrap());
        }
    }

    fn ready_core(
        tag: &str,
        drop_table: bool,
    ) -> (TurnCore, Arc<Collector>, Arc<crate::db::Db>) {
        let dir = std::env::temp_dir().join(format!(
            "thock-plan-dispatch-{tag}-{}-{}",
            std::process::id(),
            plan_review::now_ms()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let db = Arc::new(crate::db::Db::open_at(&dir.join("app.db")).unwrap());
        if drop_table {
            db.0.lock()
                .execute("DROP TABLE plan_reviews", [])
                .unwrap();
        }
        let collector = Arc::new(Collector::default());
        let core = TurnCore {
            sink: event_sink::EventSink::new(collector.clone()),
            registry: Arc::new(ProcessRegistry::default()),
            engine_id: "dsh".into(),
            run_id: "run-plan".into(),
            plans: Some(crate::engine::plan_review::plan_store(&db)),
            followup: None,
        };
        core.registry.insert(
            "run-plan".into(),
            ChildEntry {
                child: None,
                pid: 4242,
                run_id: "run-plan".into(),
                killed: Arc::new(std::sync::atomic::AtomicBool::new(false)),
                reader_abort: Arc::new(std::sync::OnceLock::new()),
                stdin: None,
                questions: Arc::new(Mutex::new(HashMap::new())),
                plans: Arc::new(Mutex::new(HashMap::new())),
            },
        );
        (core, collector, db)
    }

    fn review(plan_id: &str) -> plan_review::PlanReview {
        plan_review::PlanReview {
            plan_id: plan_id.into(),
            engine: "dsh".into(),
            session_id: "sess-plan".into(),
            workspace_path: "/tmp/thock-plan-dispatch-ws".into(),
            run_id: Some("run-plan".into()),
            revision: 0,
            title: "Dispatch plan".into(),
            content: "# Plan\n\nbody".into(),
            content_hash: plan_review::content_hash("# Plan\n\nbody"),
            complete: true,
            review_kind: plan_review::PlanReviewKind::NativeRequest,
            native_plan_id: Some("native-1".into()),
            exec_permission: "auto".into(),
            status: plan_review::PlanStatus::AwaitingReview,
            execution: plan_review::PlanExecution::NotStarted,
            decision: None,
            decision_intent_at: None,
            applied_at: None,
            created_at: 0,
            updated_at: 0,
            superseded_by: None,
        }
    }

    #[tokio::test]
    async fn plan_review_ready_persists_parks_flat_and_emits_without_context() {
        let (core, collector, db) = ready_core("ok", false);
        let mut state = TurnState::new(Some("sess-plan".into()));
        core.dispatch_event(
            &mut state,
            EngineEvent::PlanReviewReady {
                record: Box::new(review("plan-x")),
                context: serde_json::json!({
                    "route": "stdin",
                    "frames": {"approve": {"ok": true}},
                }),
            },
        );
        core.sink.flush();

        // Persisted: the backend assigns the revision.
        let stored = plan_review::get_review(&db, "plan-x", 1)
            .unwrap()
            .expect("record persisted");
        assert_eq!(stored.revision, 1);
        assert_eq!(stored.status, plan_review::PlanStatus::AwaitingReview);

        // Parked: context flattened at the top level + the backend-injected revision, read directly by respond.
        let entry = core.registry.get("run-plan").unwrap();
        let parked = entry.plans.lock().unwrap().get("plan-x").cloned().unwrap();
        assert_eq!(parked["revision"], 1);
        assert_eq!(parked["route"], "stdin");
        assert!(parked["frames"]["approve"]["ok"].as_bool().unwrap());

        // Event: camelCase record, never containing the native reply context.
        let events = collector.0.lock().unwrap();
        let payload = events
            .iter()
            .find(|event| event["kind"].as_str() == Some("plan_review"))
            .expect("plan_review event emitted");
        assert_eq!(payload["data"]["planId"], "plan-x");
        assert_eq!(payload["data"]["revision"], 1);
        assert_eq!(payload["sessionId"], "sess-plan");
        assert!(payload["data"].get("context").is_none(), "{payload}");
        assert!(payload["data"].get("frames").is_none(), "{payload}");
    }

    #[tokio::test]
    async fn a_persistence_failure_settles_as_error_without_parking() {
        let (core, collector, _db) = ready_core("fail", true);
        let mut state = TurnState::new(Some("sess-plan".into()));
        core.dispatch_event(
            &mut state,
            EngineEvent::PlanReviewReady {
                record: Box::new(review("plan-y")),
                context: serde_json::json!({"route": "stdin"}),
            },
        );
        core.sink.flush();

        // The approval source of truth cannot be written: do not park, do not
        // emit plan_review, settle as Error — never pretend this plan can be approved.
        let entry = core.registry.get("run-plan").unwrap();
        assert!(entry.plans.lock().unwrap().is_empty());
        let events = collector.0.lock().unwrap();
        assert!(
            events
                .iter()
                .all(|event| event["kind"].as_str() != Some("plan_review")),
            "{events:?}"
        );
        let error = events
            .iter()
            .find(|event| event["kind"].as_str() == Some("error"))
            .expect("persistence failure surfaces as error");
        assert!(
            error["data"]
                .as_str()
                .unwrap()
                .contains("could not be persisted"),
            "{error}"
        );
    }
}
