//! DSH host-session turn driver: one Thock send = one host turn, streamed
//! over the gateway mux.
//!
//! Wire (verified live against dsh 0.1.2):
//! - RPC is plain HTTP ([`crate::dsh_host::host_call`], cookie-authenticated):
//!   `workspace/create` → (`session/create` for a new conversation only) →
//!   `session/selectModel`? → `session/prompt` (mode "queue"); interrupt sends
//!   `session/cancel`. An existing conversation is resumed implicitly by
//!   `session/prompt`: `session/create` only reuses a Session while it is
//!   blank, and otherwise mints a replacement, dropping the context.
//!   Attachments ride the prompt as base64 image content parts, after
//!   [`super::dsh_images`] declares the input modality on hand-declared
//!   `llm-pi-ai` routes (`settings/mutate`).
//! - Streams share one WebSocket, `ws://<origin>/api/remote.mux` with the
//!   auth cookie: open `$events` (the ready frame yields the events clientId;
//!   waterfall frames are approval/question calls, answered via
//!   `$events/result`) and `session/follow` with **`assistantStream: true`** —
//!   the opt-in that adds live `assistant-stream` frames (start / chunk
//!   {block-start, text-delta, reasoning-delta, usage, finish, block-end} /
//!   end committed). Without the opt-in only durable session events flow
//!   (assistant/message lands whole — that is tmd-cli's subscription).
//! - Durable follow events project to tool rows; durable `assistant/message`
//!   renders only when an attempt streamed no deltas (fallback), so live
//!   text never doubles.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::Message;

use super::{dsh_images, EngineEvent, SendRequest, TurnCore, TurnState, VirtualRunGuard};
use crate::dsh_host::host_call;

/// Extracts and normalizes the context-window fields. DSH's `TokenUsage` carries no window; the window only appears in
/// the `request/context` event (`RequestContext.contextWindow`), so the caller passes
/// the value cached from that event in as `fallback`: when the usage report carries its own window, that wins,
/// otherwise fill in the real window the host announced; without it the frontend only has the assumed 200k.
fn attach_context_window(mut usage: Value, fallback: Option<i64>) -> Value {
    if usage.get("model_context_window").is_some() {
        return usage;
    }

    let window = usage
        .get("context_window")
        .or_else(|| usage.get("contextWindow"))
        .or_else(|| usage.get("model_context_window"))
        .and_then(|v| match v {
            Value::Number(n) => n.as_i64(),
            Value::String(s) => s.parse().ok(),
            _ => None,
        })
        .filter(|&w| w > 0)
        .or(fallback.filter(|&w| w > 0));

    if let Some(w) = window {
        if let Some(obj) = usage.as_object_mut() {
            obj.insert("model_context_window".to_string(), Value::Number(w.into()));
        }
    }

    usage
}

/// The window announcement of `request/context` (`RequestContext { provider, model,
/// contextWindow? }`): the only window source among DSH's published events. It is read and cached on the view
/// to fill in the window for this turn's usage events and done payload.
fn context_window_of(data: &Value) -> Option<i64> {
    data.get("contextWindow")
        .or_else(|| data.get("context_window"))
        .and_then(|v| match v {
            Value::Number(n) => n.as_i64(),
            Value::String(s) => s.parse().ok(),
            _ => None,
        })
        .filter(|&w| w > 0)
}

const STREAM_EVENTS: &str = "events";
const STREAM_FOLLOW: &str = "follow";
/// Follow history replay is useless here (Thock renders its own stored
/// conversation); the smallest window keeps the opening snapshot light.
const FOLLOW_MAX_MESSAGES: u32 = 1;
/// The killed-flag poll cadence inside the WS select loop.
const KILL_POLL: Duration = Duration::from_millis(150);
/// Wait for the follow snapshot (proof the subscription is live) at most
/// this long before dispatching the prompt.
const FOLLOW_READY_TIMEOUT: Duration = Duration::from_secs(5);
/// Upper bound for waiting for the host to read back plan/mode{active:true} under plan permission: with no open turn
/// /plan commits immediately and appends that log event; a timeout means the host did not confirm.
const PLAN_MODE_CONFIRM_TIMEOUT: Duration = Duration::from_secs(10);
/// Upper bound for waiting for this send's `turn/start` after the turn still open at subscription time ends.
const QUEUED_TURN_START_TIMEOUT: Duration = Duration::from_secs(15);
/// Upper bound for waiting, before a follow-up, for the previous thock run on the same session to wrap up (after sending `session/cancel`).
const PREVIOUS_RUN_WAIT: Duration = Duration::from_secs(5);

type Ws =
    tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

/// Per-turn view state: live deltas arrive per assistant attempt, and the
/// durable `assistant/message` settlement must not double-render them.
#[derive(Default)]
struct TurnView {
    attempt_streamed_text: bool,
    last_usage: Option<Value>,
    turn_ended: bool,
    /// This send's turn has started (`turn/start` was seen in the follow deltas). Follow-ups reuse the same
    /// session, and at subscription time a turn may still be unfinished (e.g. the previous one just cancelled): in-turn
    /// events arriving before it, especially that turn's `turn/end`, do not belong to this send. When follow is not ready
    /// before the prompt, or the snapshot arrives late, they cannot be told apart, so set it true directly and fall back to no filtering.
    turn_started: bool,
    /// When that turn's leftover `turn/end` was dropped. DSH starts the next queued turn right after one ends;
    /// if there is still no `turn/start` after [`QUEUED_TURN_START_TIMEOUT`], this
    /// message was left in DSH's queue, and the main loop reports an error instead of waiting forever.
    stale_turn_ended_at: Option<std::time::Instant>,
    /// Context window announced by `request/context` (valid within this turn). Used as a fallback when the usage report
    /// carries no window, and also carried in the done payload, otherwise the frontend drops back to the assumed 200k at turn end.
    context_window: Option<i64>,
    /// `$events` clientId from the ready frame; required on every answer.
    events_client_id: Option<String>,
    /// callId → tool name from dispatched `tool/call` rows, so the matching
    /// `tool/result` patch can find the row it belongs to.
    tool_names: HashMap<String, String>,
    /// Workspace path: the identity field of the plan-review record (record.workspace_path).
    workspace: String,
}

/// Drive one send as a host turn. Mirrors `run_reader`'s settle contract:
/// dispatch events until a terminal done/error, then drain this run's
/// registry entries. Transport/rpc failures surface as `EngineEvent::Error`.
pub async fn run_host_turn(
    core: TurnCore,
    req: SendRequest,
    host: Arc<crate::dsh_host::DshHostState>,
    killed: Arc<AtomicBool>,
    virtual_pid: u32,
) {
    let mut state = TurnState::new(req.session_id.clone());
    let mut view = TurnView::default();
    let preassigned_session_id = req.session_id.clone();
    view.workspace = req.workspace.to_string_lossy().into_owned();
    // Abort-safe backstop: the by-name removals below only run when the task
    // finishes normally. An abort or a panic would otherwise leave this run's
    // keys pinning a concurrency slot until app exit.
    let _registry_guard =
        VirtualRunGuard::new(Arc::clone(&core.registry), core.run_id.clone(), virtual_pid);
    let result = turn_inner(&core, &mut state, &mut view, &req, &host, &killed).await;
    // Pending questions die with the turn: settle their cards BEFORE any
    // terminal dispatch, or the monotonic saw_done/saw_error guard in
    // dispatch_event would drop these and leave answerable cards pointing at
    // a settled turn.
    for key in [
        state.native_session_id.clone(),
        Some(core.run_id.clone()),
        preassigned_session_id.clone(),
    ]
    .into_iter()
    .flatten()
    {
        for request_id in core.registry.take_questions(&key) {
            core.dispatch_event(&mut state, EngineEvent::QuestionSettled { request_id });
        }
        // Parked plan reviews expire when the run dies (P1 wrap-up duty, PRD §8 defense line 3).
        thock_engine_api::turn::expire_parked_plans(&core, &mut state, &key);
    }
    if let Err(error) = result {
        core.dispatch_event(&mut state, EngineEvent::Error(error));
    }
    // An interrupted run commits its partial output as a normal turn end —
    // the same contract as the SIGKILL'd process path.
    if !state.saw_done && !state.saw_error {
        let usage = if killed.load(Ordering::SeqCst) {
            None
        } else {
            // With no usage chunk but a window announced by the host, done must still carry the window,
            // otherwise the frontend falls back to the assumed 200k at turn end.
            view.last_usage
                .clone()
                .or_else(|| view.context_window.map(|window| json!({ "contextWindow": window })))
                .map(|usage| attach_context_window(usage, view.context_window))
        };
        let session_id = state.native_session_id.clone();
        core.dispatch_event(&mut state, EngineEvent::Done { session_id, usage });
    }
    core.registry.remove_if_pid(&core.run_id, virtual_pid);
    // Clean up both the native session id (if the engine reported one) and
    // the preassigned session id (if we resumed an existing conversation).
    // A resumed session was keyed at spawn under req.session_id, so we must
    // remove that alias even if the native id differs or never arrived.
    if let Some(session_id) = state.native_session_id.clone() {
        core.registry.remove_if_pid(&session_id, virtual_pid);
    }
    if let Some(session_id) = preassigned_session_id {
        core.registry.remove_if_pid(&session_id, virtual_pid);
    }
    core.sink.flush();
}

/// Whether this turn starts a new DSH conversation or continues one.
///
/// `session/create` intentionally reuses a named Session only while it is
/// blank. Once that Session has a turn, it mints a new identity instead. An
/// existing conversation is resumed by `session/prompt`, so a stored id must
/// bypass create entirely.
#[derive(Debug, PartialEq)]
enum SessionStart<'a> {
    Create,
    Resume(&'a str),
}

fn session_start(session_id: Option<&str>) -> SessionStart<'_> {
    match session_id.map(str::trim).filter(|id| !id.is_empty()) {
        Some(session_id) => SessionStart::Resume(session_id),
        None => SessionStart::Create,
    }
}

/// Sessions with a thock run in flight, counted per id. "Send now" stops the
/// running turn and sends at once, but the stopped run only issues
/// `session/cancel` on its next poll. DSH leaves a prompt it admitted behind
/// a live turn in its queue, without a turn, once that turn is cancelled (it
/// latches the wake only for an already-aborted driver). So a send first
/// waits for the previous run on its session to finish.
static SESSION_RUNS: std::sync::LazyLock<std::sync::Mutex<HashMap<String, usize>>> =
    std::sync::LazyLock::new(Default::default);

fn session_runs() -> std::sync::MutexGuard<'static, HashMap<String, usize>> {
    SESSION_RUNS
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// One run's hold on [`SESSION_RUNS`], released on drop (return, abort or
/// panic alike).
struct SessionRun(String);

impl SessionRun {
    /// Wait (bounded by [`PREVIOUS_RUN_WAIT`], cut short by a stop) until no
    /// other run holds `session_id`, then hold it.
    async fn enter(session_id: &str, killed: &AtomicBool) -> Self {
        let deadline = tokio::time::Instant::now() + PREVIOUS_RUN_WAIT;
        loop {
            let busy = session_runs().contains_key(session_id);
            if !busy || killed.load(Ordering::SeqCst) || tokio::time::Instant::now() >= deadline {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        *session_runs().entry(session_id.to_string()).or_insert(0) += 1;
        Self(session_id.to_string())
    }
}

impl Drop for SessionRun {
    fn drop(&mut self) {
        let mut runs = session_runs();
        if let Some(count) = runs.get_mut(&self.0) {
            *count -= 1;
            if *count == 0 {
                runs.remove(&self.0);
            }
        }
    }
}

/// Read-only existence probe: `session/page` cut at `throughSeq: -1` returns
/// an empty page for a stored Session and `session/not-found` otherwise
/// (same contract from 0.1.2 through 0.2.2). Any other failure is left for
/// `session/prompt` to report.
async fn session_missing(origin: &str, session_id: &str) -> bool {
    let probe = crate::dsh_host::host_call_rpc(
        origin,
        "session/page",
        json!({ "request": {
            "address": { "kind": "session", "sessionId": session_id },
            "throughSeq": -1,
            "maxMessages": 1,
        } }),
    )
    .await;
    matches!(probe, Err(error) if error.code == "session/not-found")
}

async fn turn_inner(
    core: &TurnCore,
    state: &mut TurnState,
    view: &mut TurnView,
    req: &SendRequest,
    host: &Arc<crate::dsh_host::DshHostState>,
    killed: &Arc<AtomicBool>,
) -> Result<(), String> {
    // The host must be up before anything else: ensure adopts or spawns it
    // (serialized internally, so a chat send racing autostart is safe).
    let settings = crate::settings::read_settings().unwrap_or_default();
    let origin = crate::dsh_host::configured_origin(&settings);
    crate::dsh_host::ensure_host(host, &settings).await?;
    let cookie = crate::dsh_host::host_cookie(&origin);

    // Workspace: registered by path so resumed sessions keep their identity.
    let workspace = host_call(
        &origin,
        "workspace/create",
        json!({ "request": { "path": req.workspace.to_string_lossy() } }),
    )
    .await?
    .pointer("/workspace/workspaceId")
    .and_then(Value::as_str)
    .map(str::to_string)
    .ok_or("workspace/create did not return a workspaceId")?;

    // Session continuity: Thock passes back the native id it received via
    // the "session" event. DSH's `session/create` is a new-conversation API:
    // it reuses a named Session only while it is still blank, then mints a
    // replacement once a turn has started. `session/prompt` already resolves
    // (and resumes) an existing id, so calling create here would silently
    // switch conversations on every follow-up turn.
    let mut start = session_start(req.session_id.as_deref());
    if let SessionStart::Resume(session_id) = start {
        if session_missing(&origin, session_id).await {
            // The host no longer has this session (data wiped, host address changed): prompt would return
            // session/not-found and every later turn of this conversation would fail. Open a new session and say clearly
            // that the context was not carried over, instead of leaving the user stuck on an error.
            core.dispatch_event(
                state,
                EngineEvent::Warn(
                    "The original session for this conversation no longer exists in DSH; started a new session without the previous context"
                        .to_string(),
                ),
            );
            start = SessionStart::Create;
        }
    }
    let session_id = match start {
        SessionStart::Resume(session_id) => session_id.to_string(),
        SessionStart::Create => host_call(
            &origin,
            "session/create",
            json!({ "request": { "workspaceId": workspace } }),
        )
        .await?
        .pointer("/sessionId")
        .and_then(Value::as_str)
        .map(str::to_string)
        .ok_or("session/create did not return a sessionId")?,
    };
    core.dispatch_event(state, EngineEvent::SessionId(session_id.clone()));
    let _session_run = SessionRun::enter(&session_id, killed).await;
    if killed.load(Ordering::SeqCst) {
        return Ok(()); // stopped while waiting: nothing reached the host
    }
    // Plan approval mode (PRD §5-DSH.2): first probe via commands/list whether the host includes
    // the plan-mode plugin; if missing, return a controlled error. HTTP 200 does not mean the command exists; never downgrade
    // to auto execution.
    let plan_mode = req.permission.as_deref() == Some("plan");
    if plan_mode {
        ensure_plan_command(&origin, &session_id).await?;
    }

    // Model: the picker's ids are `provider/model` selector ids (models.rs).
    if let Some(model) = req.model.as_deref().filter(|m| m.contains('/')) {
        let (provider, model) = model.split_once('/').unwrap_or(("", model));
        if !provider.is_empty() && !model.is_empty() {
            let mut select_args = json!({ "request": { "sessionId": session_id, "provider": provider, "model": model } });
            if let Some(effort) = req
                .effort
                .as_deref()
                .map(str::trim)
                .filter(|e| !e.is_empty())
            {
                select_args["request"]["effort"] = json!(effort);
                select_args["request"]["reasoningEffort"] = json!(effort);
            }
            let selected = host_call(&origin, "session/selectModel", select_args).await;
            if selected.is_err() {
                core.dispatch_event(
                    state,
                    EngineEvent::Warn(format!("Model switch did not take effect; still using the session's current model: {model}")),
                );
            }
        }
    }

    // Attachments: load through the shared image pipeline, then make sure
    // the session's route actually admits images — hand-declared llm-pi-ai
    // routes default to text-only until thock writes the modality claim.
    let prompt_images = dsh_images::load_prompt_images(&req.images, &req.workspace)?;
    if !prompt_images.is_empty() {
        let Some((provider, model)) =
            dsh_images::current_selection(&origin, req.model.as_deref()).await
        else {
            return Err(
                "DSH needs a selected model before sending images: the host did not report the current provider/model".to_string(),
            );
        };
        dsh_images::ensure_image_admission(&origin, &provider, &model).await?;
    }

    let mut ws = mux_connect(&origin, cookie.as_deref()).await?;
    // Streams must be live before the prompt so no turn event races the
    // subscription: the follow snapshot proves the follow subscription landed,
    // and the $events ready frame carries the clientId every question answer
    // needs. Waiting for both kills the race where a waterfall frame arrived
    // before the ready frame and the question was skipped as "not ready".
    let opened = ws_open_and_wait(&mut ws, &session_id).await;
    view.events_client_id = opened.events_client_id;
    view.turn_started = !opened.follow_ready;
    if view.events_client_id.is_none() {
        core.dispatch_event(
            state,
            EngineEvent::Warn("Question channel is not ready; question requests in this turn will be skipped".to_string()),
        );
    }
    if plan_mode {
        // Enter plan mode: commands/execute "/plan", and only send the prompt after the follow stream reads back
        // the committed plan/mode{active:true} (confirmed by event read-back).
        enter_plan_mode(&origin, &session_id, &mut ws, opened.plan_active).await?;
    } else if opened.plan_active {
        // A follow-up restores the whole session log, and the plan state comes back with it (e.g. the last turn was aborted while
        // parked on plan approval). If this turn is not under plan permission, it must not keep replying in plan mode.
        if let Err(error) = leave_plan_mode(&origin, &session_id).await {
            core.dispatch_event(
                state,
                EngineEvent::Warn(format!(
                    "Could not exit the plan mode left over from the previous turn; this turn may still reply in plan mode: {error}"
                )),
            );
        }
    }

    let mut prompt_request = json!({
        "requestId": format!("thock-{}", uuid::Uuid::new_v4()),
        "sessionId": session_id,
        "mode": "queue",
        "content": dsh_images::build_prompt_content(&req.prompt, &prompt_images),
        "clientTimeZone": client_time_zone(),
    });
    if let Some(effort) = req
        .effort
        .as_deref()
        .map(str::trim)
        .filter(|e| !e.is_empty())
    {
        prompt_request["effort"] = json!(effort);
        prompt_request["reasoningEffort"] = json!(effort);
    }
    // Stopped during the follow / plan waits above: a prompt sent now would
    // queue behind the next send's turn and its cancel would abort that one.
    if killed.load(Ordering::SeqCst) {
        let _ = ws.close(None).await;
        return Ok(());
    }
    let prompt = crate::dsh_host::host_call_rpc(
        &origin,
        "session/prompt",
        json!({ "request": prompt_request }),
    )
    .await;
    if let Err(error) = prompt {
        let _ = ws.close(None).await;
        return Err(format!(
            "Could not send the task: {}",
            dsh_images::format_prompt_refusal(&error)
        ));
    }

    let (mut write, mut read) = ws.split();
    let mut kill_poll = tokio::time::interval(KILL_POLL);
    kill_poll.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    loop {
        tokio::select! {
            frame = read.next() => match frame {
                Some(Ok(Message::Text(text))) => {
                    let Ok(parsed) = serde_json::from_str::<Value>(text.as_str()) else {
                        continue;
                    };
                    if parsed.get("type").and_then(Value::as_str) != Some("item") {
                        continue;
                    }
                    let stream_id = parsed.get("streamId").and_then(Value::as_str).unwrap_or("");
                    let value = parsed.get("value").cloned().unwrap_or(Value::Null);
                    match stream_id {
                        STREAM_FOLLOW => handle_follow(core, state, view, &value),
                        STREAM_EVENTS => {
                            handle_events_frame(core, state, view, &value, &origin).await;
                        }
                        _ => {}
                    }
                    if view.turn_ended {
                        break;
                    }
                }
                Some(Ok(_)) => {} // ping/pong/binary: keep the loop going
                Some(Err(error)) => {
                    if killed.load(Ordering::SeqCst) || view.turn_ended {
                        break;
                    }
                    return Err(format!("dsh session stream disconnected: {error}"));
                }
                None => {
                    if killed.load(Ordering::SeqCst) || view.turn_ended {
                        break;
                    }
                    return Err("dsh session stream closed".to_string());
                }
            },
            _ = kill_poll.tick() => {
                if killed.load(Ordering::SeqCst) {
                    // Best-effort server-side cancel; if this races the
                    // turn's completion the host simply ignores it.
                    let _ = host_call(
                        &origin,
                        "session/cancel",
                        json!({ "request": { "sessionId": session_id } }),
                    )
                    .await;
                    break;
                }
                if view.queued_turn_stranded() {
                    let _ = write.close().await;
                    return Err(
                        "DSH did not start this turn after the previous one ended: this message is still queued in DSH and will run first the next time you send"
                            .to_string(),
                    );
                }
            }
        }
    }
    let _ = write.close().await;
    Ok(())
}

impl TurnView {
    /// A turn still open at subscribe time has ended, yet this send's turn
    /// never started within [`QUEUED_TURN_START_TIMEOUT`].
    fn queued_turn_stranded(&self) -> bool {
        !self.turn_started
            && self
                .stale_turn_ended_at
                .is_some_and(|ended| ended.elapsed() >= QUEUED_TURN_START_TIMEOUT)
    }
}

// ==================== plan mode entry ====================

/// Pre-probe (PRD §5-DSH.1/2): commands/list confirms the plan command exists. A missing plugin
/// (no plan in the list) or a failed probe both return a controlled error; never downgrade to auto.
async fn ensure_plan_command(origin: &str, session_id: &str) -> Result<(), String> {
    let listed = host_call(origin, "commands/list", json!({ "agentId": session_id }))
        .await
        .map_err(|error| format!("Could not verify the host's plan command (commands/list failed): {error}"))?;
    if !plan_command_listed(&listed) {
        return Err(
            "The current dsh host does not include the plan-mode plugin (no plan command in commands/list), so plan approval mode is unavailable; not falling back to auto execution"
                .to_string(),
        );
    }
    Ok(())
}

/// Whether the plan command exists in the commands/list reply (pure function, easy to unit-test).
fn plan_command_listed(listed: &Value) -> bool {
    listed
        .as_array()
        .map(|commands| {
            commands
                .iter()
                .any(|command| command.get("name").and_then(Value::as_str) == Some("plan"))
        })
        .unwrap_or(false)
}

/// Classifies the commands/execute reply (pure function, easy to unit-test): an unknown command returns
/// undefined (null/missing commandId on the wire); HTTP 200 does not count as success; handler-level
/// errors (result.kind=="error") are also rejected in a controlled way.
fn plan_execute_outcome(result: &Value) -> Result<(), String> {
    if result.get("commandId").and_then(Value::as_str).is_none() {
        return Err(
            "Host did not acknowledge the /plan command (response was undefined): the plan-mode plugin may be missing, so plan approval mode is unavailable"
                .to_string(),
        );
    }
    if result.pointer("/result/kind").and_then(Value::as_str) == Some("error") {
        let text = result
            .pointer("/result/text")
            .and_then(Value::as_str)
            .unwrap_or("");
        return Err(format!("/plan command failed: {text}"));
    }
    Ok(())
}

/// Entry sequence for plan permission (PRD §5-DSH.2, P0 evidence DSH section): commands/execute
/// {agentId, line:"/plan", submittedAttachments:[]}, then wait for the follow stream to read back
/// plan/mode{active:true} before returning. Any failed step returns a controlled error; never downgrade to auto.
async fn enter_plan_mode(
    origin: &str,
    session_id: &str,
    ws: &mut Ws,
    already_active: bool,
) -> Result<(), String> {
    let result = host_call(
        origin,
        "commands/execute",
        json!({
            "agentId": session_id,
            "line": "/plan",
            "submittedAttachments": [],
        }),
    )
    .await
    .map_err(|error| format!("Could not enter plan mode (commands/execute /plan): {error}"))?;
    plan_execute_outcome(&result)?;
    if already_active {
        // The snapshot projection already shows plan.active: this /plan is a noop and will not append another
        // plan/mode event, so no read-back wait is needed.
        return Ok(());
    }
    await_plan_mode_active(ws).await
}

/// Exit the plan state carried back by a follow-up: `/plan off` commits immediately with no open turn,
/// and with an open turn is queued to the next pre-step; both happen before this turn's prompt's first step,
/// so there is no need to wait for read-back as on entry.
async fn leave_plan_mode(origin: &str, session_id: &str) -> Result<(), String> {
    let result = host_call(
        origin,
        "commands/execute",
        json!({
            "agentId": session_id,
            "line": "/plan off",
            "submittedAttachments": [],
        }),
    )
    .await?;
    plan_off_outcome(&result)
}

/// The `/plan off` reply: only `result.kind == "success"` counts as a successful exit (including
/// the "already not in plan mode" noop); undefined replies or error results are reported as is.
fn plan_off_outcome(result: &Value) -> Result<(), String> {
    if result.pointer("/result/kind").and_then(Value::as_str) == Some("success") {
        return Ok(());
    }
    Err(result
        .pointer("/result/text")
        .and_then(Value::as_str)
        .filter(|text| !text.is_empty())
        .unwrap_or("host did not acknowledge /plan off")
        .to_string())
}

/// Waits for the follow stream to read back plan/mode{active:true} (P0: with no open turn /plan immediately
/// commits and appends that event to the session log, which flows down the follow stream). Timeout/stream drop =
/// host did not confirm, controlled error; other events arriving meanwhile (including plan/mode:false) are
/// ignored as normal events.
async fn await_plan_mode_active(ws: &mut Ws) -> Result<(), String> {
    let started = tokio::time::Instant::now();
    while started.elapsed() < PLAN_MODE_CONFIRM_TIMEOUT {
        let remaining = PLAN_MODE_CONFIRM_TIMEOUT - started.elapsed();
        match tokio::time::timeout(remaining, ws.next()).await {
            Ok(Some(Ok(Message::Text(text)))) => {
                let Ok(value) = serde_json::from_str::<Value>(text.as_str()) else {
                    continue;
                };
                if value.get("type").and_then(Value::as_str) != Some("item")
                    || value.get("streamId").and_then(Value::as_str) != Some(STREAM_FOLLOW)
                {
                    continue;
                }
                if value.pointer("/value/event/type").and_then(Value::as_str)
                    == Some("plan/mode")
                    && value.pointer("/value/event/data/active").and_then(Value::as_bool)
                        == Some(true)
                {
                    return Ok(());
                }
            }
            Ok(Some(Ok(_))) => {} // ping/pong/binary: keep waiting
            _ => break,
        }
    }
    Err(
        "Timed out waiting for plan/mode active confirmation: the host did not confirm entering plan mode; sending aborted (no fallback to auto)"
            .to_string(),
    )
}

// ==================== frame projection ====================

/// One follow-stream item: durable session events + the opted-in
/// `assistant-stream` live frames.
fn handle_follow(core: &TurnCore, state: &mut TurnState, view: &mut TurnView, value: &Value) {
    match value.get("type").and_then(Value::as_str) {
        // History replay is Thock's own log. A snapshot landing here came
        // after the prompt, so this turn may have started inside it.
        Some("snapshot") => view.turn_started = true,
        Some("event") => {
            let event = value.get("event").cloned().unwrap_or(Value::Null);
            let event_type = event.get("type").and_then(Value::as_str).unwrap_or("");
            if event_type == "turn/start" {
                view.turn_started = true;
            } else if !view.turn_started {
                // Tail of a turn still open at subscribe time.
                if event_type == "turn/end" {
                    view.stale_turn_ended_at
                        .get_or_insert_with(std::time::Instant::now);
                }
                return;
            }
            let data = event.get("data").cloned().unwrap_or(Value::Null);
            handle_session_event(core, state, view, event_type, &data);
        }
        // Same queue as the durable events, so this turn's `turn/start` always
        // precedes its live frames; earlier ones belong to the closing turn.
        Some("assistant-stream") if view.turn_started => {
            handle_assistant_stream(core, state, view, value)
        }
        _ => {}
    }
}

fn handle_session_event(
    core: &TurnCore,
    state: &mut TurnState,
    view: &mut TurnView,
    event_type: &str,
    data: &Value,
) {
    match event_type {
        "tool/call" => {
            let name = data.get("name").and_then(Value::as_str).unwrap_or("tool");
            if let Some(call_id) = data.get("callId").and_then(Value::as_str) {
                view.tool_names
                    .insert(call_id.to_string(), name.to_string());
            }
            let args = data
                .get("arguments")
                .and_then(Value::as_str)
                .and_then(|text| serde_json::from_str::<Value>(text).ok())
                .or_else(|| data.get("arguments").cloned());
            core.dispatch_event(
                state,
                super::tool_call_message_with_id(
                    name,
                    args.as_ref(),
                    data.get("callId").and_then(Value::as_str),
                ),
            );
        }
        "tool/result" => {
            let call_id = data
                .pointer("/message/source/callId")
                .and_then(Value::as_str)
                .unwrap_or("");
            let name = view
                .tool_names
                .get(call_id)
                .cloned()
                .unwrap_or_else(|| "tool".to_string());
            let content = data
                .pointer("/message/content")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            let text = content
                .iter()
                .filter_map(|block| block.get("text").and_then(Value::as_str))
                .collect::<Vec<_>>()
                .join("\n");
            let is_error = content
                .iter()
                .any(|block| block.get("isError").and_then(Value::as_bool) == Some(true));
            core.dispatch_event(
                state,
                super::tool_result_patch_with_id(
                    &name,
                    Some(&json!({ "text": text, "isError": is_error })),
                    (!call_id.is_empty()).then_some(call_id),
                ),
            );
        }
        "assistant/message" => {
            // Settlement of the streamed attempt: render only when the live
            // deltas never flowed, else the message would appear twice.
            if !view.attempt_streamed_text {
                let text = message_text(data);
                if !text.is_empty() {
                    core.dispatch_event(state, EngineEvent::Delta(format!("{text}\n\n")));
                }
            }
            view.attempt_streamed_text = false;
        }
        "turn/end" => {
            view.turn_ended = true;
            let kind = data
                .pointer("/reason/kind")
                .and_then(Value::as_str)
                .unwrap_or("completed");
            if kind != "completed" {
                core.dispatch_event(state, EngineEvent::Warn(format!("Turn ended ({kind})")));
            }
        }
        // Companion state events of plan approval: the post-approval plan/mode:false and the pending
        // inactive projection are both normal session-log events (PRD §5-DSH.6/7): neither an
        // approval exit path (/plan off is not implemented as an exit shortcut) nor an error.
        "plan/mode" => {}
        // Request context: DSH announces this request's real window here (provider/model/
        // contextWindow); it is the only window source among published events: TokenUsage and
        // session/modelCatalog carry no window. Paired per request: each announcement overwrites the cache
        // (an announcement without a window clears the previous request's value, so a window is never mismatched to the next request),
        // to fill in this turn's usage/done window; drop it and the frontend only has the assumed 200k (mify's
        // 1M model showed up as 200k because of this).
        "request/context" => {
            view.context_window = context_window_of(data);
        }
        _ => {} // user/message / step/* / system/message / title: UI noise here
    }
}

/// `assistant-stream` live frames: start / chunk / end. Chunks carry the
/// model's raw deltas (text-delta, reasoning-delta, usage, finish, …).
fn handle_assistant_stream(
    core: &TurnCore,
    state: &mut TurnState,
    view: &mut TurnView,
    value: &Value,
) {
    let frame = value.get("frame").cloned().unwrap_or(Value::Null);
    match frame.get("type").and_then(Value::as_str) {
        Some("start") => view.attempt_streamed_text = false,
        Some("chunk") => {
            let chunk = frame.get("chunk").cloned().unwrap_or(Value::Null);
            match chunk.get("type").and_then(Value::as_str) {
                Some("text-delta") => {
                    let text = chunk.get("text").and_then(Value::as_str).unwrap_or("");
                    if !text.is_empty() {
                        view.attempt_streamed_text = true;
                        core.dispatch_event(state, EngineEvent::Delta(text.to_string()));
                    }
                }
                Some("reasoning-delta") => {
                    let text = chunk.get("text").and_then(Value::as_str).unwrap_or("");
                    if !text.is_empty() {
                        core.dispatch_event(state, EngineEvent::Thinking(text.to_string()));
                    }
                }
                Some("usage") => {
                    if let Some(usage) = chunk.get("usage") {
                        let usage = attach_context_window(usage.clone(), view.context_window);
                        view.last_usage = Some(usage.clone());
                        core.dispatch_event(state, EngineEvent::Usage(usage));
                    }
                }
                _ => {} // block-start / block-end / tool-call-delta / finish
            }
        }
        _ => {} // end frames: the durable events settle the turn
    }
}

// ==================== $events (approvals / questions) ====================

async fn handle_events_frame(
    core: &TurnCore,
    state: &mut TurnState,
    view: &mut TurnView,
    value: &Value,
    origin: &str,
) {
    match value.get("type").and_then(Value::as_str) {
        // The events client id, required on every $events/result answer.
        Some("ready") => {
            if let Some(client_id) = value.get("clientId").and_then(Value::as_str) {
                view.events_client_id = Some(client_id.to_string());
            }
        }
        Some("waterfall") => {
            let Some(event_id) = value.get("eventId").and_then(Value::as_str) else {
                return;
            };
            let kind = value.get("event").and_then(Value::as_str).unwrap_or("");
            let Some(client_id) = view.events_client_id.clone() else {
                core.dispatch_event(
                    state,
                    EngineEvent::Warn("Received an approval/question request but the event channel is not ready; skipped".to_string()),
                );
                return;
            };
            // Questions park host-side until the user answers from the card
            // (answer_question posts the outcome); approvals keep the v1
            // auto-allow policy; unknown waterfall kinds reject as before.
            if kind == "user-questions/request" {
                park_question(core, state, view, value, origin, &client_id, event_id).await;
                return;
            }
            // v1 policy: approvals auto-allow — API-created sessions already
            // run tools without a permission flow (the headless engine had
            // the same implicit behavior), and Thock has no approval UI
            // for host sessions yet.
            let (outcome, notice) = if kind == "approval/request" {
                (json!({ "kind": "result", "value": "allowed-once" }), None)
            } else {
                (
                    json!({
                        "kind": "rejected",
                        "error": { "code": "cancelled", "message": "the user cancelled ask_user_question" },
                    }),
                    Some("Cancelled an unrecognized interaction request".to_string()),
                )
            };
            let answered = host_call(
                origin,
                "$events/result",
                json!({ "clientId": client_id, "eventId": event_id, "outcome": outcome }),
            )
            .await;
            match (answered, notice) {
                (Err(_), _) => core.dispatch_event(
                    state,
                    EngineEvent::Warn("Could not answer the approval/question request; this turn may be blocked".to_string()),
                ),
                (Ok(_), Some(notice)) => {
                    core.dispatch_event(state, EngineEvent::Warn(notice));
                }
                (Ok(_), None) => {}
            }
        }
        // Cancellation of a pending waterfall previously delivered under the
        // same id: settle the card so it never stays answerable against a
        // request the host already withdrew.
        Some("cancel") => {
            if let Some(event_id) = value.get("eventId").and_then(Value::as_str) {
                core.dispatch_event(
                    state,
                    EngineEvent::QuestionSettled {
                        request_id: event_id.to_string(),
                    },
                );
            }
        }
        _ => {}
    }
}

/// Park a `user-questions/request` waterfall: surface the question card and
/// stash the answer context under the same request id. `$events/result` needs
/// the origin + clientId + eventId triple plus the original request (question
/// ids), none of which the UI projection carries — so the parked value is the
/// answer context, not the render input.
async fn park_question(
    core: &TurnCore,
    state: &mut TurnState,
    view: &TurnView,
    value: &Value,
    origin: &str,
    client_id: &str,
    event_id: &str,
) {
    let request = value.get("request").cloned().unwrap_or(Value::Null);
    // The plan-review presentation intent (PRD §5-DSH.6: plans are identified only by intent.kind)
    // goes through the typed approval core, no longer folded into a normal question card.
    if let Some(question) = plan_review_question(&request) {
        park_plan_review(core, state, view, &question, origin, client_id, event_id).await;
        return;
    }
    let questions = render_questions(&request);
    if questions.is_empty() {
        // A question nobody can see must not park the host forever: reject
        // the waterfall and say so.
        reject_waterfall(origin, client_id, event_id, "empty question request").await;
        core.dispatch_event(
            state,
            EngineEvent::Warn("Received an empty question request; skipped".to_string()),
        );
        return;
    }
    core.dispatch_event(
        state,
        EngineEvent::Question {
            request_id: event_id.to_string(),
            tool_use_id: None,
            input: json!({ "questions": questions }),
        },
    );
    // dispatch_event parked the render input under this request id; overwrite
    // it with the answer context the answer command actually needs.
    if let Some(entry) = core.registry.get(&core.run_id) {
        if let Ok(mut parked) = entry.questions.lock() {
            parked.insert(
                event_id.to_string(),
                json!({
                    "dsh": {
                        "origin": origin,
                        "clientId": client_id,
                        "eventId": event_id,
                        "request": request,
                    }
                }),
            );
        }
    }
}
/// Reject a waterfall the UI can never answer, so the host does not park
/// forever on a request we refuse to surface.
async fn reject_waterfall(origin: &str, client_id: &str, event_id: &str, message: &str) {
    let _ = host_call(
        origin,
        "$events/result",
        json!({
            "clientId": client_id,
            "eventId": event_id,
            "outcome": {
                "kind": "rejected",
                "error": { "name": "UserQuestionError", "code": "cancelled", "message": message },
            },
        }),
    )
    .await;
}

/// plan-review intent detection (PRD §5-DSH.6: plans are identified only by intent.kind=="plan-review";
/// in the P0 evidence structure it is questions[0]).
fn plan_review_question(request: &Value) -> Option<Value> {
    request
        .get("questions")?
        .as_array()?
        .first()
        .filter(|question| {
            question.pointer("/intent/kind").and_then(Value::as_str) == Some("plan-review")
        })
        .cloned()
}

/// First markdown heading of the body (same rule as dsh-plan-mode firstHeading: at line start
/// 1-6 # + whitespace + non-empty text); returns None without a heading, and the caller supplies a default name.
fn first_heading(plan: &str) -> Option<String> {
    plan.lines().find_map(|line| {
        let line = line.trim_end();
        let hashes = line.chars().take_while(|c| *c == '#').count();
        if !(1..=6).contains(&hashes) {
            return None;
        }
        let rest = &line[hashes..];
        if !rest.starts_with(char::is_whitespace) {
            return None;
        }
        let title = rest.trim();
        (!title.is_empty()).then(|| title.to_string())
    })
}

/// plan-review presentation intent (P0 evidence: dsh-plan-mode exit_plan_mode
/// flows down via userQuestions.ask, questions[0]'s detail is the full markdown,
/// intent.approve is the native approve label): builds a typed PlanReview and dispatches
/// PlanReviewReady; the reader handles revision assignment on persist and native_request parking
/// uniformly. The native reply context ($events/result frames) stays with the context in the backend registry,
/// and event payloads never contain it.
async fn park_plan_review(
    core: &TurnCore,
    state: &mut TurnState,
    view: &TurnView,
    question: &Value,
    origin: &str,
    client_id: &str,
    event_id: &str,
) {
    let content = question
        .get("detail")
        .and_then(Value::as_str)
        .filter(|detail| !detail.trim().is_empty());
    let approve = question
        .pointer("/intent/approve")
        .and_then(Value::as_str)
        .filter(|label| !label.is_empty());
    let question_id = question
        .get("id")
        .and_then(Value::as_str)
        .filter(|id| !id.is_empty());
    let (Some(content), Some(approve), Some(question_id)) = (content, approve, question_id)
    else {
        // fail-closed: missing body/approve label/question id makes it impossible to build an approval faithful to the native
        // semantics; reject the waterfall so the host unblocks and warns, and never downgrade to a normal
        // question card (that would lose the approval semantics).
        reject_waterfall(origin, client_id, event_id, "malformed plan-review request").await;
        core.dispatch_event(
            state,
            EngineEvent::Warn(
                "Rejected an incomplete plan review request (missing body, approve label, or question id)".to_string(),
            ),
        );
        return;
    };
    let title = first_heading(content).unwrap_or_else(|| "Plan review".to_string());
    let content_hash = super::plan_review::content_hash(content);
    // Reply frames follow the existing $events/result shape of question_outcome/answer_question
    // ({clientId, eventId, outcome:{kind:"result", value:{answers:[…]}}}).
    // Approve frame: selected=[the real label of intent.approve] and never carries a custom key
    // (the host strictly checks selected.length===1 && selected[0]===approve &&
    // custom===void 0); feedback frame: selected:[] + custom placeholder, which
    // respond_plan_review replaces with the user's feedback text when sending.
    let outcome = |answers: Value| {
        json!({
            "clientId": client_id,
            "eventId": event_id,
            "outcome": { "kind": "result", "value": { "answers": [answers] } },
        })
    };
    let approve_frame = outcome(json!({ "id": question_id, "selected": [approve] }));
    let changes_frame = outcome(
        json!({ "id": question_id, "selected": [], "custom": super::PLAN_FEEDBACK_PLACEHOLDER }),
    );
    let now = super::plan_review::now_ms();
    let record = super::plan_review::PlanReview {
        plan_id: format!("dsh-plan-{event_id}"),
        engine: core.engine_id.clone(),
        session_id: state.native_session_id.clone().unwrap_or_default(),
        workspace_path: view.workspace.clone(),
        run_id: Some(core.run_id.clone()),
        revision: 0, // revision is assigned when dispatch persists; the adapter does not set it
        title,
        content: content.to_string(),
        content_hash: content_hash.clone(),
        complete: true,
        review_kind: super::plan_review::PlanReviewKind::NativeRequest,
        native_plan_id: Some(question_id.to_string()),
        // plan is soft behavioral guidance: after approval plan mode exits and tool calls return to the host session's
        // existing policy (v1 auto-allow); the approval itself does not change execution permissions.
        exec_permission: "auto".to_string(),
        status: super::plan_review::PlanStatus::AwaitingReview,
        execution: super::plan_review::PlanExecution::NotStarted,
        decision: None,
        decision_intent_at: None,
        applied_at: None,
        created_at: now,
        updated_at: now,
        superseded_by: None,
    };
    // Parking context (the reading convention of respond_plan_review): route/origin/path/
    // contentHash/frames flat at top level; the revision key is injected by dispatch, the adapter does not claim it.
    let context = json!({
        "route": "http",
        "origin": origin,
        "path": "$events/result",
        "contentHash": content_hash,
        "frames": { "approve": approve_frame, "changes": changes_frame },
    });
    core.dispatch_event(
        state,
        EngineEvent::PlanReviewReady {
            record: Box::new(record),
            context,
        },
    );
}

/// Project a dsh `user-questions/request` payload onto the QuestionSpec shape
/// the UI renders (the claude control-protocol shape): `header` defaults,
/// `detail` folds into the question text, options pass through unchanged.
/// (plan-review intent requests are intercepted at the park_question entry and sent to the approval core,
/// never going through this mapping.) The answer command
/// re-derives answer keys from the parked original request through this same
/// mapping, so the two must never drift apart.
pub(crate) fn render_questions(request: &Value) -> Vec<Value> {
    let Some(questions) = request.get("questions").and_then(Value::as_array) else {
        return Vec::new();
    };
    questions
        .iter()
        .map(|question| {
            let mut text = question
                .get("question")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            if let Some(detail) = question
                .get("detail")
                .and_then(Value::as_str)
                .filter(|detail| !detail.trim().is_empty())
            {
                text = format!("{text}\n\n{detail}");
            }
            json!({
                "question": text,
                "header": question.get("header").and_then(Value::as_str).unwrap_or("Question"),
                "multiSelect": question.get("multiSelect").and_then(Value::as_bool).unwrap_or(false),
                "options": question.get("options").cloned().unwrap_or_else(|| json!([])),
            })
        })
        .collect()
}

/// Build the `$events/result` outcome for a parked dsh question. `answers` is
/// the UI's map (rendered question text → picked label(s)); a free-form
/// string matching no option label travels as `custom`. `None` (or a
/// non-object) means the user dismissed the card.
pub fn question_outcome(request: &Value, answers: Option<&Value>) -> Value {
    let Some(answers) = answers.and_then(Value::as_object) else {
        return json!({
            "kind": "rejected",
            "error": { "name": "UserQuestionError", "code": "cancelled", "message": "the user cancelled ask_user_question" },
        });
    };
    let rendered = render_questions(request);
    let questions = request
        .get("questions")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let mut items = Vec::new();
    for (index, question) in questions.iter().enumerate() {
        let id = question
            .get("id")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        // Answers key on the rendered question text (detail folded in), so
        // re-derive the same key rather than trusting the raw question.
        let key = rendered
            .get(index)
            .and_then(|r| r.get("question"))
            .and_then(Value::as_str)
            .unwrap_or("");
        let known_labels: Vec<&str> = question
            .get("options")
            .and_then(Value::as_array)
            .map(|options| {
                options
                    .iter()
                    .filter_map(|o| o.get("label").and_then(Value::as_str))
                    .collect()
            })
            .unwrap_or_default();
        let item = match answers.get(key) {
            Some(Value::Array(labels)) => json!({ "id": id, "selected": labels }),
            Some(Value::String(text)) if known_labels.contains(&text.as_str()) => {
                json!({ "id": id, "selected": [text] })
            }
            Some(Value::String(text)) => {
                json!({ "id": id, "selected": [], "custom": text })
            }
            _ => json!({ "id": id, "selected": [] }),
        };
        items.push(item);
    }
    json!({ "kind": "result", "value": { "answers": items } })
}

// ==================== transport helpers ====================

async fn mux_connect(origin: &str, cookie: Option<&str>) -> Result<Ws, String> {
    let authority = origin
        .strip_prefix("http://")
        .or_else(|| origin.strip_prefix("https://"))
        .unwrap_or(origin);
    let mut request = format!("ws://{authority}/api/remote.mux")
        .into_client_request()
        .map_err(|error| format!("Invalid dsh session stream URL: {error}"))?;
    if let Some(value) = cookie.and_then(|cookie| cookie.parse().ok()) {
        request
            .headers_mut()
            .insert(tokio_tungstenite::tungstenite::http::header::COOKIE, value);
    }
    let (stream, _response) = tokio_tungstenite::connect_async(request)
        .await
        .map_err(|error| format!("Could not connect to the dsh session stream ({origin}): {error}"))?;
    Ok(stream)
}

async fn ws_send(ws: &mut Ws, payload: Value) -> Result<(), String> {
    ws.send(Message::Text(payload.to_string().into()))
        .await
        .map_err(|error| format!("Could not send on the dsh session stream: {error}"))
}

/// Streams opened on the mux: the events clientId plus the plan projection
/// read off the follow snapshot (under plan permission, distinguishes a /plan noop from committed:
/// once active, there is no further plan/mode event to read back).
struct StreamsOpened {
    events_client_id: Option<String>,
    /// The plan projection in the follow snapshot, see [`plan_engaged`]; false when the snapshot is missing or the projection
    /// is not registered.
    plan_active: bool,
    /// The follow snapshot arrived before the prompt, so every later follow
    /// event postdates the subscription.
    follow_ready: bool,
}

/// Open both logical streams and wait for the follow snapshot (proof the
/// follow subscription is live) AND the `$events` ready frame (its clientId
/// heads every `$events/result` answer) before the caller dispatches the
/// prompt — with a bounded fallback so a gateway that skips either cannot
/// stall sends. Returns the events clientId when the ready frame arrived in
/// time; a late ready frame is still picked up by the main loop.
async fn ws_open_and_wait(ws: &mut Ws, session_id: &str) -> StreamsOpened {
    let opened = async {
        ws_send(
            ws,
            json!({
                "type": "open",
                "streamId": STREAM_FOLLOW,
                "endpoint": "session/follow",
                "payload": { "args": { "request": {
                    "address": { "kind": "session", "sessionId": session_id },
                    "maxMessages": FOLLOW_MAX_MESSAGES,
                    "assistantStream": true,
                } } },
            }),
        )
        .await?;
        ws_send(
            ws,
            json!({
                "type": "open",
                "streamId": STREAM_EVENTS,
                "endpoint": "$events",
                "payload": { "args": {} },
            }),
        )
        .await
    };
    if let Err(error) = opened.await {
        eprintln!("[dsh] mux stream open failed: {error}");
        return StreamsOpened {
            events_client_id: None,
            plan_active: false,
            follow_ready: false,
        };
    }
    let mut follow_ready = false;
    let mut events_client_id: Option<String> = None;
    let mut plan_active = false;
    let started = tokio::time::Instant::now();
    while started.elapsed() < FOLLOW_READY_TIMEOUT && !(follow_ready && events_client_id.is_some())
    {
        let next = tokio::time::timeout(FOLLOW_READY_TIMEOUT - started.elapsed(), ws.next()).await;
        match next {
            Ok(Some(Ok(Message::Text(text)))) => {
                let Ok(value) = serde_json::from_str::<Value>(text.as_str()) else {
                    continue;
                };
                if value.get("type").and_then(Value::as_str) != Some("item") {
                    continue;
                }
                match value.get("streamId").and_then(Value::as_str) {
                    Some(STREAM_FOLLOW)
                        if value.pointer("/value/type").and_then(Value::as_str)
                            == Some("snapshot") =>
                    {
                        follow_ready = true;
                        plan_active = plan_engaged(&value);
                    }
                    Some(STREAM_EVENTS)
                        if value.pointer("/value/type").and_then(Value::as_str)
                            == Some("ready") =>
                    {
                        events_client_id = value
                            .pointer("/value/clientId")
                            .and_then(Value::as_str)
                            .map(str::to_string);
                    }
                    _ => {}
                }
            }
            Ok(Some(Ok(_))) | Ok(Some(Err(_))) | Ok(None) | Err(_) => break,
        }
    }
    StreamsOpened {
        events_client_id,
        plan_active,
        follow_ready,
    }
}

/// Trimmed view {active, pending} of the plan projection (dsh-plan-mode planProjectionDefinition
/// wire; missing means the plugin is not registered). `pending` is a recorded switch not yet in effect (with an open
/// turn, `/plan` is queued to the next pre-step), so either bit being true means this session
/// is or is about to be in plan mode: on entry `/plan` will not append a readable plan/mode, and non-
/// plan turns need `/plan off`.
fn plan_engaged(snapshot_frame: &Value) -> bool {
    let plan = snapshot_frame.pointer("/value/projections/values/plan");
    let flag = |key: &str| {
        plan.and_then(|plan| plan.get(key))
            .and_then(Value::as_bool)
            .unwrap_or(false)
    };
    flag("active") || flag("pending")
}

fn message_text(data: &Value) -> String {
    data.pointer("/message/content")
        .and_then(Value::as_array)
        .map(|blocks| {
            blocks
                .iter()
                .filter(|block| block.get("type").and_then(Value::as_str) == Some("text"))
                .filter_map(|block| block.get("text").and_then(Value::as_str))
                .collect::<Vec<_>>()
                .join("")
        })
        .unwrap_or_default()
}

fn client_time_zone() -> String {
    std::env::var("TZ")
        .ok()
        .map(|tz| tz.trim_matches('"').trim().to_string())
        .filter(|tz| !tz.is_empty() && tz.contains('/'))
        .unwrap_or_else(|| "UTC".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::ProcessRegistry;
    use crate::event_sink::{Emit, EventSink};
    use std::sync::Mutex as StdMutex;

    /// Test emitter collecting flushed event JSON for assertions.
    struct CollectingEmitter(StdMutex<Vec<String>>);

    impl Emit for CollectingEmitter {
        fn emit_json(&self, _name: &str, raw_json: &str) {
            self.0.lock().unwrap().push(raw_json.to_string());
        }
    }

    #[tokio::test]
    async fn tool_messages_preserve_call_id_in_emitted_payloads() {
        let emitter = Arc::new(CollectingEmitter(StdMutex::new(Vec::new())));
        let core = TurnCore {
            sink: EventSink::new(emitter.clone()),
            registry: Arc::new(ProcessRegistry::default()),
            engine_id: "dsh".to_string(),
            run_id: "test-run".to_string(),
            plans: None,
            followup: None,
        };
        let mut state = TurnState::new(None);
        let mut view = TurnView::default();

        handle_session_event(
            &core,
            &mut state,
            &mut view,
            "tool/call",
            &json!({
                "callId": "call-17",
                "name": "bash",
                "arguments": { "command": "pnpm test" }
            }),
        );
        handle_session_event(
            &core,
            &mut state,
            &mut view,
            "tool/result",
            &json!({
                "message": {
                    "source": { "callId": "call-17" },
                    "content": [{ "type": "text", "text": "done", "isError": false }]
                }
            }),
        );
        core.sink.flush();

        let events = emitter.0.lock().unwrap().clone();
        let messages: Vec<Value> = collect_kinds(&events)
            .into_iter()
            .filter_map(|(kind, data)| (kind == "message").then_some(data))
            .collect();
        assert_eq!(messages.len(), 2);
        assert!(messages
            .iter()
            .all(|data| data.get("toolCallId").and_then(Value::as_str) == Some("call-17")));
    }

    #[test]
    fn existing_conversations_are_resumed_instead_of_recreated() {
        assert_eq!(session_start(None), SessionStart::Create);
        assert_eq!(session_start(Some(" ")), SessionStart::Create);
        assert_eq!(
            session_start(Some(" session-existing ")),
            SessionStart::Resume("session-existing")
        );
    }

    /// The existence probe sends a read-only `session/page` cut at -1 and
    /// reports "missing" only for `session/not-found`; a stored session or any
    /// other failure keeps the resume path.
    #[tokio::test]
    async fn session_probe_flags_only_not_found_as_missing() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let bodies = Arc::new(StdMutex::new(Vec::<Value>::new()));
        let seen = Arc::clone(&bodies);
        tokio::spawn(async move {
            while let Ok((mut socket, _)) = listener.accept().await {
                let mut raw = Vec::new();
                let mut buf = [0u8; 4096];
                let body = loop {
                    let n = socket.read(&mut buf).await.unwrap_or(0);
                    if n == 0 {
                        break None;
                    }
                    raw.extend_from_slice(&buf[..n]);
                    let text = String::from_utf8_lossy(&raw).to_string();
                    let Some((head, body)) = text.split_once("\r\n\r\n") else {
                        continue;
                    };
                    let length = head
                        .lines()
                        .find_map(|line| {
                            line.to_ascii_lowercase()
                                .strip_prefix("content-length:")
                                .map(|v| v.trim().parse::<usize>().unwrap_or(0))
                        })
                        .unwrap_or(0);
                    if body.len() >= length {
                        break serde_json::from_str::<Value>(body).ok();
                    }
                };
                let Some(body) = body else { continue };
                let session = body
                    .pointer("/payload/args/request/address/sessionId")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                seen.lock().unwrap().push(body);
                let result = match session.as_str() {
                    "session-gone" => {
                        json!({ "ok": false, "error": { "code": "session/not-found", "message": "not found" } })
                    }
                    "session-locked" => {
                        json!({ "ok": false, "error": { "code": "session/writer-held", "message": "held" } })
                    }
                    _ => json!({ "ok": true, "value": { "records": [], "hasMore": true } }),
                };
                let reply = json!({ "type": "server-response", "result": result }).to_string();
                let response = format!(
                    "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{reply}",
                    reply.len()
                );
                let _ = socket.write_all(response.as_bytes()).await;
            }
        });

        assert!(session_missing(&origin, "session-gone").await);
        assert!(!session_missing(&origin, "session-live").await);
        assert!(!session_missing(&origin, "session-locked").await);

        let bodies = bodies.lock().unwrap().clone();
        assert_eq!(bodies.len(), 3, "{bodies:?}");
        assert_eq!(bodies[0]["method"], "session/page");
        assert_eq!(
            bodies[0]["payload"]["args"]["request"],
            json!({
                "address": { "kind": "session", "sessionId": "session-gone" },
                "throughSeq": -1,
                "maxMessages": 1,
            })
        );
    }

    #[test]
    fn plan_off_accepts_only_a_success_result() {
        let success =
            json!({ "commandId": "c1", "result": { "kind": "success", "text": "Plan mode off." } });
        assert_eq!(plan_off_outcome(&success), Ok(()));
        let failed = json!({ "commandId": "c2", "result": { "kind": "error", "text": "boom" } });
        assert_eq!(plan_off_outcome(&failed), Err("boom".to_string()));
        assert_eq!(
            plan_off_outcome(&Value::Null),
            Err("host did not acknowledge /plan off".to_string())
        );
    }

    fn follow_event(kind: &str, data: Value) -> Value {
        json!({ "type": "event", "event": { "type": kind, "data": data } })
    }

    fn feed(core: &TurnCore, state: &mut TurnState, view: &mut TurnView, items: &[Value]) {
        for item in items {
            handle_follow(core, state, view, item);
        }
    }

    fn text_delta(text: &str) -> Value {
        json!({
            "type": "assistant-stream",
            "frame": { "type": "chunk", "chunk": { "type": "text-delta", "text": text } }
        })
    }

    fn text_message(text: &str) -> Value {
        json!({ "message": { "content": [{ "type": "text", "text": text }] } })
    }

    /// Resuming one session means the subscription can open while an earlier
    /// turn (e.g. one just cancelled) is still closing. Its tail (live text,
    /// durable message and its `turn/end`) must neither render into nor settle
    /// this send.
    #[tokio::test]
    async fn tail_of_a_turn_open_at_subscribe_time_is_not_this_send() {
        let (core, _registry, emitter) = test_core();
        let mut state = TurnState::new(Some("session-1".to_string()));
        let mut view = TurnView::default(); // follow was ready before the prompt

        let stale_end = json!({ "turn": 3, "reason": { "kind": "cancelled" } });
        let stale = [
            text_delta("old turn streaming fragment"),
            follow_event("assistant/message", text_message("old turn reply")),
            follow_event("turn/end", stale_end),
        ];
        feed(&core, &mut state, &mut view, &stale);
        assert!(
            !view.turn_ended,
            "an earlier turn's end must not settle this send"
        );
        assert!(view.stale_turn_ended_at.is_some());

        let own_end = json!({ "turn": 4, "reason": { "kind": "completed" } });
        let own = [
            follow_event("turn/start", json!({ "turn": 4 })),
            text_delta("current turn reply"),
            follow_event("turn/end", own_end),
        ];
        feed(&core, &mut state, &mut view, &own);
        assert!(view.turn_ended);

        core.sink.flush();
        let events = emitter.0.lock().unwrap().join("\n");
        assert!(events.contains("current turn reply"), "{events}");
        assert!(!events.contains("old turn"), "{events}");
        assert!(!events.contains("cancelled"), "{events}");
    }

    /// A follow snapshot that only lands after the prompt may already contain
    /// this turn's `turn/start`; filtering would then wait forever.
    #[test]
    fn late_follow_snapshot_turns_the_filter_off() {
        let (core, _registry, _emitter) = test_core();
        let mut state = TurnState::new(Some("session-1".to_string()));
        let mut view = TurnView::default();

        handle_follow(&core, &mut state, &mut view, &json!({ "type": "snapshot" }));
        let end = json!({ "turn": 4, "reason": { "kind": "completed" } });
        handle_follow(&core, &mut state, &mut view, &follow_event("turn/end", end));
        assert!(view.turn_ended);
    }

    /// The gate never waits forever: once the stale turn has ended, a turn
    /// that does not start within the limit is reported.
    #[test]
    fn a_turn_that_never_starts_after_the_stale_end_is_reported() {
        let ended = |ago: Duration| TurnView {
            stale_turn_ended_at: std::time::Instant::now().checked_sub(ago),
            ..TurnView::default()
        };
        assert!(!TurnView::default().queued_turn_stranded());
        assert!(!ended(Duration::from_secs(1)).queued_turn_stranded());
        assert!(ended(QUEUED_TURN_START_TIMEOUT).queued_turn_stranded());
        let started = TurnView {
            turn_started: true,
            ..ended(QUEUED_TURN_START_TIMEOUT)
        };
        assert!(!started.queued_turn_stranded());
    }

    /// "Send now" stops the running turn and sends at once; the new send must
    /// wait until the stopped run on the same session has finished.
    #[tokio::test]
    async fn a_send_waits_for_the_previous_run_on_its_session() {
        let running = AtomicBool::new(false);
        let previous = SessionRun::enter("session-run-wait", &running).await;
        let next = tokio::spawn(async {
            let running = AtomicBool::new(false);
            let _held = SessionRun::enter("session-run-wait", &running).await;
        });
        tokio::time::sleep(Duration::from_millis(200)).await;
        assert!(
            !next.is_finished(),
            "must wait while the previous run holds the session"
        );
        drop(previous);
        tokio::time::timeout(Duration::from_secs(2), next)
            .await
            .expect("enters once the previous run is gone")
            .unwrap();
        assert!(!session_runs().contains_key("session-run-wait"));

        // A stop while waiting cuts the wait short.
        let _held = SessionRun::enter("session-run-stop", &running).await;
        let stopped = AtomicBool::new(true);
        let started = tokio::time::Instant::now();
        let _other = SessionRun::enter("session-run-stop", &stopped).await;
        assert!(started.elapsed() < Duration::from_millis(100));
    }

    #[test]
    fn plan_counts_as_engaged_when_active_or_pending() {
        let frame = |plan: Value| json!({ "value": { "type": "snapshot", "projections": { "values": { "plan": plan } } } });
        assert!(plan_engaged(&frame(
            json!({ "active": true, "pending": false })
        )));
        assert!(plan_engaged(&frame(
            json!({ "active": false, "pending": true })
        )));
        assert!(!plan_engaged(&frame(
            json!({ "active": false, "pending": false })
        )));
        let absent = json!({ "value": { "type": "snapshot", "projections": { "values": {} } } });
        assert!(!plan_engaged(&absent));
    }

    /// End-to-end against the configured local host (skipped by default):
    /// `cargo test --lib dsh_session -- --ignored --nocapture`.
    /// Proves the full chain: ensure host → workspace/session → prompt →
    /// assistantStream deltas → done, with session + usage events present.
    #[tokio::test]
    #[ignore = "needs a running dsh host at the configured origin"]
    async fn streams_a_live_host_turn() {
        let emitter = Arc::new(CollectingEmitter(StdMutex::new(Vec::new())));
        let sink = EventSink::new(emitter.clone());
        let core = TurnCore {
            sink,
            registry: Arc::new(ProcessRegistry::default()),
            engine_id: "dsh".to_string(),
            run_id: "test-run".to_string(),
            plans: None,
            followup: None,
        };
        let req = SendRequest {
            session_id: None,
            workspace: std::env::temp_dir(),
            prompt: "Answer in one sentence: what is 1+1?".to_string(),
            prompt_contributions: Vec::new(),
            native_compact: false,
            images: Vec::new(),
            model: None,
            effort: None,
            service_tier: None,
            permission: None,
            additional_dirs: Vec::new(),
            context_off: Default::default(),
            provider_id: None,
            memory_bot: None,
            allowed_tools: None,
            no_tools: false,
            app_server: None,
        };
        run_host_turn(
            core,
            req,
            Arc::new(crate::dsh_host::DshHostState::default()),
            Arc::new(AtomicBool::new(false)),
            4_000_000_001,
        )
        .await;

        let events = emitter.0.lock().unwrap().clone();
        for raw in &events {
            println!("event: {raw}");
        }
        assert!(!events.is_empty(), "no events flushed");
        // The sink batches each flush as a JSON array of events.
        let mut kinds: Vec<(String, Value)> = Vec::new();
        for raw in &events {
            let flushed: Value = serde_json::from_str(raw).expect("flushed batch must be JSON");
            let batch = flushed.as_array().cloned().unwrap_or_else(|| vec![flushed]);
            for value in batch {
                kinds.push((
                    value
                        .get("kind")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .to_string(),
                    value.get("data").cloned().unwrap_or(Value::Null),
                ));
            }
        }
        let session = kinds
            .iter()
            .find(|(kind, _)| kind == "session")
            .map(|(_, data)| data.as_str().unwrap_or("").to_string());
        let session = session.expect("session id must be announced");
        assert!(
            session.starts_with("session-"),
            "unexpected session id {session}"
        );
        let deltas: String = kinds
            .iter()
            .filter(|(kind, _)| kind == "delta")
            .filter_map(|(_, data)| data.as_str())
            .collect();
        assert!(!deltas.trim().is_empty(), "no streamed deltas: {kinds:?}");
        assert!(
            kinds.iter().any(|(kind, _)| kind == "done"),
            "turn never settled: {kinds:?}"
        );
        assert!(
            !kinds.iter().any(|(kind, _)| kind == "error"),
            "unexpected error event: {kinds:?}"
        );
    }

    /// Resume + tools: turn 2 reuses turn 1's session id (Thock passes it
    /// back as `session_id`), runs a tool, and projects a tool row plus its
    /// result patch. Same live-host gate as `streams_a_live_host_turn`.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore = "needs a running dsh host at the configured origin"]
    async fn resumes_session_and_streams_tool_rows() {
        let run = |session_id: Option<String>, prompt: &str| {
            let prompt = prompt.to_string();
            async move {
                let emitter = Arc::new(CollectingEmitter(StdMutex::new(Vec::new())));
                let core = TurnCore {
                    sink: EventSink::new(emitter.clone()),
                    registry: Arc::new(ProcessRegistry::default()),
                    engine_id: "dsh".to_string(),
                    run_id: "test-run".to_string(),
                    plans: None,
                    followup: None,
                };
                let req = SendRequest {
                    session_id,
                    workspace: std::env::temp_dir(),
                    prompt,
                    prompt_contributions: Vec::new(),
                    native_compact: false,
                    images: Vec::new(),
                    model: None,
                    effort: None,
                    service_tier: None,
                    permission: None,
                    additional_dirs: Vec::new(),
                    context_off: Default::default(),
                    provider_id: None,
                    memory_bot: None,
                    allowed_tools: None,
                    no_tools: false,
                    app_server: None,
                };
                run_host_turn(
                    core,
                    req,
                    Arc::new(crate::dsh_host::DshHostState::default()),
                    Arc::new(AtomicBool::new(false)),
                    4_000_000_002,
                )
                .await;
                let events = emitter.0.lock().unwrap().clone();
                let kinds = collect_kinds(&events);
                (kinds, announced_session(&events))
            }
        };

        let (kinds1, session_id) = run(None, "Answer in one sentence: why is the sky blue?").await;
        assert!(
            !session_id.is_empty(),
            "turn 1 announced no session: {kinds1:?}"
        );
        assert!(
            !kinds1.iter().any(|(kind, _)| kind == "error"),
            "turn 1 errored: {kinds1:?}"
        );

        // Resume: every payload must carry the session id from the first
        // event on (TurnState preseeded), and the tool row must stream.
        let (kinds2, session_id2) = run(
            Some(session_id.clone()),
            "Use the bash tool to run the command echo thock-stream-check, then tell me the output.",
        )
        .await;
        assert_eq!(
            session_id2, session_id,
            "resumed turn changed the session id"
        );
        assert!(
            kinds2.iter().any(|(kind, data)| kind == "message"
                && data.get("role").and_then(Value::as_str) == Some("tool")),
            "no tool row streamed: {kinds2:?}"
        );
        assert!(
            kinds2.iter().any(|(kind, data)| kind == "message"
                && data.get("patch").and_then(Value::as_bool) == Some(true)
                && data.get("result").is_some()),
            "no tool result patch: {kinds2:?}"
        );
        assert!(kinds2.iter().any(|(kind, _)| kind == "done"), "{kinds2:?}");
        assert!(
            !kinds2.iter().any(|(kind, _)| kind == "error"),
            "turn 2 errored: {kinds2:?}"
        );
    }

    /// A TurnCore with a registry entry under its run id (so question parking
    /// has somewhere to land) plus the collected flushes for assertions.
    fn test_core() -> (TurnCore, Arc<ProcessRegistry>, Arc<CollectingEmitter>) {
        let emitter = Arc::new(CollectingEmitter(StdMutex::new(Vec::new())));
        let registry = Arc::new(ProcessRegistry::default());
        registry.insert(
            "test-run".to_string(),
            crate::engine::registry::ChildEntry {
                child: None,
                pid: 4_000_000_099,
                run_id: "test-run".to_string(),
                killed: Arc::new(AtomicBool::new(false)),
                reader_abort: Arc::new(std::sync::OnceLock::new()),
                stdin: None,
                questions: Arc::new(StdMutex::new(HashMap::new())),
                plans: Arc::new(StdMutex::new(HashMap::new())),
            },
        );
        let core = TurnCore {
            sink: EventSink::new(emitter.clone()),
            registry: Arc::clone(&registry),
            engine_id: "dsh".to_string(),
            run_id: "test-run".to_string(),
            plans: None,
            followup: None,
        };
        (core, registry, emitter)
    }

    #[test]
    fn render_questions_maps_the_dsh_shape_onto_the_card_spec() {
        let request = json!({
            "questions": [
                {
                    "id": "q1",
                    "question": "Which one?",
                    "header": "Option",
                    "multiSelect": true,
                    "options": [{ "label": "A", "description": "a" }, { "label": "B" }],
                },
                {
                    "id": "q2",
                    "question": "Why this option?",
                    "detail": "Background: the last review asked to narrow the scope",
                    // no header / options: defaults kick in
                },
            ]
        });
        let rendered = render_questions(&request);
        assert_eq!(rendered.len(), 2);
        assert_eq!(rendered[0]["question"], "Which one?");
        assert_eq!(rendered[0]["header"], "Option");
        assert_eq!(rendered[0]["multiSelect"], true);
        assert_eq!(rendered[0]["options"][0]["label"], "A");
        // A normal question's detail is still folded into the question text; plan-review intent requests do not
        // go through this mapping (intercepted at the park_question entry, see the approval core tests).
        assert_eq!(
            rendered[1]["question"],
            "Why this option?\n\nBackground: the last review asked to narrow the scope"
        );
        assert_eq!(rendered[1]["header"], "Question");
        assert_eq!(rendered[1]["multiSelect"], false);
        assert_eq!(rendered[1]["options"], json!([]));
        assert_eq!(render_questions(&json!({})), Vec::<Value>::new());
        // Only intent.kind=="plan-review" is recognized as a plan review; a normal intent or a missing
        // intent still goes down the old question path.
        assert!(plan_review_question(&request).is_none());
        let review_request = json!({
            "questions": [{
                "id": "plan-review",
                "question": "Approve this plan and leave plan mode?",
                "detail": "# Plan\nstep 1",
                "intent": { "kind": "plan-review", "approve": "Approve" },
            }]
        });
        assert!(plan_review_question(&review_request).is_some());
        let other_intent = json!({
            "questions": [{ "id": "q", "question": "x", "intent": { "kind": "confirm" } }]
        });
        assert!(plan_review_question(&other_intent).is_none());
    }

    #[test]
    fn question_outcome_maps_labels_custom_and_dismiss() {
        let request = json!({
            "questions": [
                { "id": "q1", "question": "Single", "options": [{ "label": "A" }, { "label": "B" }] },
                { "id": "q2", "question": "Multi", "multiSelect": true,
                  "options": [{ "label": "x" }, { "label": "y" }] },
                { "id": "q3", "question": "Free", "options": [{ "label": "A" }] },
            ]
        });
        let answers = json!({ "Single": "A", "Multi": ["x", "y"], "Free": "anything goes" });
        let outcome = question_outcome(&request, Some(&answers));
        assert_eq!(outcome["kind"], "result");
        assert_eq!(
            outcome["value"]["answers"][0],
            json!({ "id": "q1", "selected": ["A"] })
        );
        assert_eq!(
            outcome["value"]["answers"][1],
            json!({ "id": "q2", "selected": ["x", "y"] })
        );
        // Free-form text matching no option label travels as custom.
        assert_eq!(
            outcome["value"]["answers"][2],
            json!({ "id": "q3", "selected": [], "custom": "anything goes" })
        );
        // Dismissed card → cancelled rejection.
        let dismissed = question_outcome(&request, None);
        assert_eq!(dismissed["kind"], "rejected");
        assert_eq!(dismissed["error"]["code"], "cancelled");
        // An unanswered question still echoes its id with an empty selection.
        let partial = question_outcome(&request, Some(&json!({})));
        assert_eq!(
            partial["value"]["answers"][0],
            json!({ "id": "q1", "selected": [] })
        );
    }

    #[tokio::test]
    async fn question_waterfall_emits_card_and_parks_answer_context() {
        let (core, registry, emitter) = test_core();
        let mut state = TurnState::new(None);
        let mut view = TurnView {
            events_client_id: Some("client-1".to_string()),
            ..TurnView::default()
        };
        let frame = json!({
            "type": "waterfall",
            "event": "user-questions/request",
            "eventId": "evt-1",
            "agentId": "agent-1",
            "request": {
                "questions": [
                    { "id": "q1", "question": "Which one?", "options": [{ "label": "A" }, { "label": "B" }] }
                ]
            },
        });
        handle_events_frame(
            &core,
            &mut state,
            &mut view,
            &frame,
            "http://127.0.0.1:3080",
        )
        .await;
        core.sink.flush();

        // Card pushed to the UI…
        let kinds = collect_kinds(&emitter.0.lock().unwrap());
        let question = kinds
            .iter()
            .find(|(kind, _)| kind == "question")
            .map(|(_, data)| data.clone())
            .expect("no question event pushed");
        assert_eq!(question["requestId"], "evt-1");
        assert_eq!(question["input"]["questions"][0]["question"], "Which one?");
        // …and the answer context parked under the same request id.
        let parked = registry
            .get("test-run")
            .and_then(|entry| {
                entry
                    .questions
                    .lock()
                    .ok()
                    .and_then(|q| q.get("evt-1").cloned())
            })
            .expect("answer context not parked");
        assert_eq!(parked["dsh"]["origin"], "http://127.0.0.1:3080");
        assert_eq!(parked["dsh"]["clientId"], "client-1");
        assert_eq!(parked["dsh"]["eventId"], "evt-1");
        assert_eq!(parked["dsh"]["request"]["questions"][0]["id"], "q1");
    }

    #[tokio::test]
    async fn waterfall_without_events_channel_warns_and_parks_nothing() {
        let (core, registry, emitter) = test_core();
        let mut state = TurnState::new(None);
        let mut view = TurnView::default(); // no events_client_id
        let frame = json!({
            "type": "waterfall",
            "event": "user-questions/request",
            "eventId": "evt-2",
            "request": { "questions": [{ "id": "q1", "question": "x" }] },
        });
        handle_events_frame(
            &core,
            &mut state,
            &mut view,
            &frame,
            "http://127.0.0.1:3080",
        )
        .await;
        core.sink.flush();
        let kinds = collect_kinds(&emitter.0.lock().unwrap());
        assert!(kinds.iter().any(|(kind, _)| kind == "warn"), "{kinds:?}");
        assert!(
            !kinds.iter().any(|(kind, _)| kind == "question"),
            "{kinds:?}"
        );
        let empty = registry
            .get("test-run")
            .map(|entry| entry.questions.lock().map(|q| q.is_empty()).unwrap_or(true));
        assert_eq!(empty, Some(true));
    }

    #[tokio::test]
    async fn waterfall_cancel_frame_settles_the_card() {
        let (core, _registry, emitter) = test_core();
        let mut state = TurnState::new(None);
        let mut view = TurnView {
            events_client_id: Some("client-1".to_string()),
            ..TurnView::default()
        };
        let frame = json!({
            "type": "waterfall",
            "event": "user-questions/request",
            "eventId": "evt-3",
            "request": { "questions": [{ "id": "q1", "question": "x", "options": [{ "label": "A" }] }] },
        });
        handle_events_frame(
            &core,
            &mut state,
            &mut view,
            &frame,
            "http://127.0.0.1:3080",
        )
        .await;
        handle_events_frame(
            &core,
            &mut state,
            &mut view,
            &json!({ "type": "cancel", "eventId": "evt-3" }),
            "http://127.0.0.1:3080",
        )
        .await;
        core.sink.flush();
        let kinds = collect_kinds(&emitter.0.lock().unwrap());
        assert!(
            kinds
                .iter()
                .any(|(kind, data)| kind == "question_settled" && data["requestId"] == "evt-3"),
            "{kinds:?}"
        );
    }
    /// plan-review intent (P0 evidence structure) -> typed PlanReview record + parked
    /// native reply frames: approve frame selected=[intent.approve] with no custom key, feedback frame
    /// selected:[] + custom placeholder; the approve label comes from intent.approve (deliberately
    /// a non-English label here), and the title is the body's first markdown heading.
    #[tokio::test]
    async fn plan_review_intent_builds_record_and_parks_native_frames() {
        let (core, registry, emitter) = test_core();
        let mut state = TurnState::new(Some("session-1".to_string()));
        let mut view = TurnView {
            events_client_id: Some("client-1".to_string()),
            workspace: "/tmp/ws".to_string(),
            ..TurnView::default()
        };
        let content = "# Rollout plan\n\n1. Migrate the database\n2. Canary release";
        let frame = json!({
            "type": "waterfall",
            "event": "user-questions/request",
            "eventId": "evt-plan-1",
            "agentId": "session-1",
            "request": {
                "questions": [{
                    "id": "plan-review",
                    "header": "Plan review",
                    "question": "Approve this plan and leave plan mode?",
                    "detail": content,
                    "options": [
                        { "label": "Approve and run", "description": "Leave plan mode" },
                        { "label": "Keep planning", "description": "Stay in plan mode" },
                    ],
                    "intent": { "kind": "plan-review", "approve": "Approve and run" },
                }]
            },
        });
        handle_events_frame(
            &core,
            &mut state,
            &mut view,
            &frame,
            "http://127.0.0.1:3080",
        )
        .await;
        core.sink.flush();

        // Goes through the approval core: there is a plan_review event and no normal question card.
        let kinds = collect_kinds(&emitter.0.lock().unwrap());
        assert!(
            !kinds.iter().any(|(kind, _)| kind == "question"),
            "plan-review must not take the normal question path: {kinds:?}"
        );
        let record = kinds
            .iter()
            .find(|(kind, _)| kind == "plan_review")
            .map(|(_, data)| data.clone())
            .expect("no plan_review event pushed");
        assert_eq!(record["planId"], "dsh-plan-evt-plan-1");
        assert_eq!(record["engine"], "dsh");
        assert_eq!(record["sessionId"], "session-1");
        assert_eq!(record["workspacePath"], "/tmp/ws");
        assert_eq!(record["title"], "Rollout plan");
        assert_eq!(record["content"], content);
        assert_eq!(
            record["contentHash"],
            crate::engine::plan_review::content_hash(content)
        );
        assert_eq!(record["complete"], true);
        assert_eq!(record["reviewKind"], "native_request");
        assert_eq!(record["nativePlanId"], "plan-review");
        assert_eq!(record["status"], "awaiting_review");
        // Event payloads never contain the native reply context.
        assert!(record.get("frames").is_none(), "{record}");
        assert!(record.get("context").is_none(), "{record}");

        // Parking context: {revision, route, origin, path, contentHash, frames}
        // flat at top level (revision injected by dispatch; no db in the test, so it stays 0).
        let parked = registry
            .get("test-run")
            .and_then(|entry| {
                entry
                    .plans
                    .lock()
                    .ok()
                    .and_then(|plans| plans.get("dsh-plan-evt-plan-1").cloned())
            })
            .expect("native reply context not parked");
        assert_eq!(parked["revision"], 0);
        assert_eq!(parked["route"], "http");
        assert_eq!(parked["origin"], "http://127.0.0.1:3080");
        assert_eq!(parked["path"], "$events/result");
        assert_eq!(
            parked["contentHash"],
            crate::engine::plan_review::content_hash(content)
        );
        // Approve frame: existing $events/result shape, selected=[the real label of intent.approve
        // ], and never carries a custom key (the host strictly checks custom===void 0).
        let approve = &parked["frames"]["approve"];
        assert_eq!(approve["clientId"], "client-1");
        assert_eq!(approve["eventId"], "evt-plan-1");
        assert_eq!(
            approve["outcome"],
            json!({
                "kind": "result",
                "value": { "answers": [{ "id": "plan-review", "selected": ["Approve and run"] }] },
            })
        );
        assert!(
            !approve.to_string().contains("custom"),
            "approve frame must not carry a custom key: {approve}"
        );
        // Feedback frame: selected:[] + custom placeholder (replaced with the user's feedback when sending).
        let changes = &parked["frames"]["changes"];
        assert_eq!(
            changes["outcome"],
            json!({
                "kind": "result",
                "value": { "answers": [{
                    "id": "plan-review",
                    "selected": [],
                    "custom": crate::engine::PLAN_FEEDBACK_PLACEHOLDER,
                }] },
            })
        );
    }

    /// An incomplete plan-review request (missing intent.approve) fails closed: reject the
    /// waterfall + warn, no plan_review event, no parking, no downgrade to a question card.
    #[tokio::test]
    async fn malformed_plan_review_is_rejected_fail_closed() {
        let (core, registry, emitter) = test_core();
        let mut state = TurnState::new(Some("session-1".to_string()));
        let mut view = TurnView {
            events_client_id: Some("client-1".to_string()),
            ..TurnView::default()
        };
        let frame = json!({
            "type": "waterfall",
            "event": "user-questions/request",
            "eventId": "evt-plan-2",
            "request": {
                "questions": [{
                    "id": "plan-review",
                    "question": "Approve?",
                    "detail": "# Plan\nstep 1",
                    "intent": { "kind": "plan-review" },
                }]
            },
        });
        handle_events_frame(
            &core,
            &mut state,
            &mut view,
            &frame,
            "http://127.0.0.1:3080",
        )
        .await;
        core.sink.flush();
        let kinds = collect_kinds(&emitter.0.lock().unwrap());
        assert!(kinds.iter().any(|(kind, _)| kind == "warn"), "{kinds:?}");
        assert!(
            !kinds
                .iter()
                .any(|(kind, _)| kind == "plan_review" || kind == "question"),
            "{kinds:?}"
        );
        let empty = registry
            .get("test-run")
            .map(|entry| entry.plans.lock().map(|plans| plans.is_empty()).unwrap_or(true));
        assert_eq!(empty, Some(true));
    }

    /// commands reply classification: undefined (null/missing commandId on the wire) != success;
    /// handler-level errors are also rejected; plan probe of commands/list.
    #[test]
    fn commands_results_are_not_http_success() {
        // Unknown command -> undefined -> null on the wire: HTTP 200 does not count as success either.
        assert!(plan_execute_outcome(&Value::Null).is_err());
        assert!(plan_execute_outcome(&json!({})).is_err());
        assert!(plan_execute_outcome(&json!({ "result": { "kind": "success" } })).is_err());
        // Handler-level error (e.g. /plan off with attachments) rejected in a controlled way with the original text.
        let error = plan_execute_outcome(
            &json!({ "commandId": "cmd-1", "result": { "kind": "error", "text": "boom" } }),
        )
        .unwrap_err();
        assert!(error.contains("boom"), "{error}");
        assert!(plan_execute_outcome(
            &json!({ "commandId": "cmd-1", "result": { "kind": "success", "text": "Plan mode on." } }),
        )
        .is_ok());
        // commands/list: no plan = plugin not included.
        assert!(plan_command_listed(
            &json!([{ "name": "plan", "description": "Enter or leave plan mode" }])
        ));
        assert!(!plan_command_listed(&json!([{ "name": "compact" }])));
        assert!(!plan_command_listed(&json!([])));
        assert!(!plan_command_listed(&Value::Null));
    }

    /// The title is the body's first markdown heading (same rule as dsh-plan-mode firstHeading);
    /// without a heading the record title falls back to the default plan-review title.
    #[test]
    fn first_heading_matches_the_native_rule() {
        assert_eq!(first_heading("# Title\nbody"), Some("Title".to_string()));
        assert_eq!(first_heading("Preface\n## Section two"), Some("Section two".to_string()));
        assert_eq!(first_heading("###### Level six"), Some("Level six".to_string()));
        assert_eq!(first_heading("####### Level seven"), None);
        assert_eq!(first_heading("#no-space"), None);
        assert_eq!(first_heading("# "), None);
        assert_eq!(first_heading("no heading at all"), None);
    }

    /// The host announces the request's real window on `request/context`
    /// (`RequestContext { provider, model, contextWindow? }` — the only carrier
    /// of a window in DSH's published session events; `session/modelCatalog`
    /// entries and `TokenUsage` both carry none). Dropping it left the UI on
    /// the 200k assumed fallback, so a 1M-capable provider (mify's
    /// `tongyi/deepseek-v4.1-flash`, contextWindow: 1000000) read as 200k.
    #[tokio::test]
    async fn request_context_window_reaches_usage_events() {
        let (core, _registry, emitter) = test_core();
        let mut state = TurnState::new(None);
        let mut view = TurnView::default();

        // The host's window announcement, before the turn's usage chunk.
        handle_session_event(
            &core,
            &mut state,
            &mut view,
            "request/context",
            &json!({
                "provider": "mify",
                "model": "tongyi/deepseek-v4.1-flash",
                "contextWindow": 1_000_000
            }),
        );
        handle_assistant_stream(
            &core,
            &mut state,
            &mut view,
            &json!({
                "type": "assistant-stream",
                "frame": {
                    "type": "chunk",
                    "chunk": {
                        "type": "usage",
                        "usage": { "inputTokens": 900_000, "outputTokens": 50 }
                    }
                }
            }),
        );
        core.sink.flush();

        let events = emitter.0.lock().unwrap().clone();
        let usage = collect_kinds(&events)
            .into_iter()
            .find(|(kind, _)| kind == "usage")
            .map(|(_, data)| data)
            .expect("a usage event must be emitted for the chunk");
        assert_eq!(
            usage.get("model_context_window").and_then(Value::as_i64),
            Some(1_000_000),
            "the window announced by request/context must reach the usage event: {usage}"
        );
    }

    /// Windows pair per request: a `request/context` without a window clears
    /// the previous announcement instead of lending it to the next request
    /// (e.g. a subagent on a different model mid-turn).
    #[tokio::test]
    async fn request_context_without_window_clears_the_previous_one() {
        let (core, _registry, emitter) = test_core();
        let mut state = TurnState::new(None);
        let mut view = TurnView::default();

        handle_session_event(
            &core,
            &mut state,
            &mut view,
            "request/context",
            &json!({ "provider": "mify", "model": "m", "contextWindow": 1_000_000 }),
        );
        // The next request announces no window: the cached 1M must not leak.
        handle_session_event(
            &core,
            &mut state,
            &mut view,
            "request/context",
            &json!({ "provider": "mify", "model": "m-small" }),
        );
        handle_assistant_stream(
            &core,
            &mut state,
            &mut view,
            &json!({
                "type": "assistant-stream",
                "frame": {
                    "type": "chunk",
                    "chunk": {
                        "type": "usage",
                        "usage": { "inputTokens": 100, "outputTokens": 5 }
                    }
                }
            }),
        );
        core.sink.flush();

        let events = emitter.0.lock().unwrap().clone();
        let usage = collect_kinds(&events)
            .into_iter()
            .find(|(kind, _)| kind == "usage")
            .map(|(_, data)| data)
            .expect("a usage event must be emitted for the chunk");
        assert_eq!(
            usage.get("model_context_window"),
            None,
            "a window-less request/context must clear the cached window: {usage}"
        );
    }

    /// Flatten the sink's batched flushes into (kind, data) pairs.
    fn collect_kinds(events: &[String]) -> Vec<(String, Value)> {
        let mut kinds = Vec::new();
        for raw in events {
            let flushed: Value = serde_json::from_str(raw).expect("flushed batch must be JSON");
            let batch = flushed.as_array().cloned().unwrap_or_else(|| vec![flushed]);
            for value in batch {
                kinds.push((
                    value
                        .get("kind")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .to_string(),
                    value.get("data").cloned().unwrap_or(Value::Null),
                ));
            }
        }
        kinds
    }

    /// The native session id from the "session" event, or the preseeded one
    /// carried by every payload of a resumed turn.
    fn announced_session(events: &[String]) -> String {
        for raw in events {
            let flushed: Value = serde_json::from_str(raw).expect("flushed batch must be JSON");
            let batch = flushed.as_array().cloned().unwrap_or_else(|| vec![flushed]);
            for value in batch {
                if value.get("kind").and_then(Value::as_str) == Some("session") {
                    return value
                        .pointer("/data")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .to_string();
                }
                if let Some(id) = value.get("sessionId").and_then(Value::as_str) {
                    return id.to_string();
                }
            }
        }
        String::new()
    }
}
