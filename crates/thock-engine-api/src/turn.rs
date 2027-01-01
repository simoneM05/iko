//! Stato e smistamento di un turno: ogni evento normalizzato di un motore
//! (`EngineEvent`) passa da [`TurnCore::dispatch_event`], che lo inoltra al
//! sink dell'interfaccia, tiene allineato il registro dei processi e registra
//! l'attività. Lo usano sia il lettore dello stdout dell'host (engine/reader.rs
//! dell'app) sia i driver con trasporto proprio dei motori (ACP, app-server,
//! sessioni host).
//!
//! Le parti che appartengono all'app (immagini della cronologia, istantanea
//! MCP, comandi `/`, persistenza dei piani) passano da due agganci che l'host
//! installa: [`TurnObserver`] (globale, [`install_observer`]) e [`PlanStore`]
//! (per turno, campo `TurnCore::plans`).

use crate::events::{EngineEvent, TaskPatch, TaskStatus};
use crate::permission::ToolDenial;
use crate::plan_review;
use crate::registry::{FollowupPrefs, ProcessRegistry};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, OnceLock};
use std::time::Instant;
use thock_core::event_sink;

/// Effetti collaterali di un turno che appartengono all'host. Ogni metodo ha
/// un'implementazione vuota: senza host installato (test dei crate motore) il
/// turno funziona lo stesso, senza quei registri.
pub trait TurnObserver: Send + Sync {
    /// Sostituisce le immagini in linea di argomenti/risultati degli strumenti
    /// con riferimenti all'archivio immagini della cronologia.
    fn externalize_images(&self, _value: &mut Value) {}
    /// Il turno è finito (done/error): l'istantanea MCP del workspace è chiusa.
    fn run_ended(&self, _run_id: &str) {}
    /// Server MCP e strumenti annunciati dal CLI (`system/init`).
    fn mcp_servers(
        &self,
        _run_id: &str,
        _session_id: Option<&str>,
        _servers: Vec<(String, Option<String>)>,
        _tools: Vec<String>,
    ) {
    }
    /// Comandi `/` annunciati dal CLI.
    fn slash_commands(&self, _run_id: &str, _commands: Vec<String>) {}
    /// Il turno si è chiuso (done, o error con totali fatturati): l'host ne
    /// registra uso e costo. Chiamato prima di `run_ended`, quando la mappa
    /// run → workspace è ancora viva. `usage` è l'oggetto `usage` dell'evento
    /// `done` che sta per partire (None per un error): l'host può scriverci
    /// `cost_usd` / `cost_estimated` (stima dal listino).
    fn turn_settled(&self, _turn: SettledTurn<'_>, _usage: Option<&mut Value>) {}
}

/// Identità e totali di un turno che si chiude ([`TurnObserver::turn_settled`]).
pub struct SettledTurn<'a> {
    pub run_id: &'a str,
    pub engine_id: &'a str,
    pub session_id: Option<&'a str>,
    /// L'ultimo modello riportato dal flusso (served/model), altrimenti quello
    /// chiesto al lancio.
    pub model: Option<&'a str>,
    /// Totali fatturati dal motore ([`EngineEvent::TurnTotals`]), se li ha mandati.
    pub totals: Option<crate::usage::TurnTotals>,
    /// Come si paga il turno secondo il flusso del motore: l'`apiKeySource` di
    /// Claude ([`EngineEvent::BillingHint`]), altrimenti «abbonamento» se il
    /// motore ha mandato limiti in questa esecuzione dell'app. None: nessun segnale.
    pub billing_hint: Option<crate::usage::Billing>,
}

struct NoObserver;
impl TurnObserver for NoObserver {}

static OBSERVER: OnceLock<Box<dyn TurnObserver>> = OnceLock::new();

/// Installa l'osservatore dell'host (una volta per processo; le chiamate
/// successive non cambiano nulla).
pub fn install_observer(observer: Box<dyn TurnObserver>) {
    let _ = OBSERVER.set(observer);
}

fn observer() -> &'static dyn TurnObserver {
    match OBSERVER.get() {
        Some(observer) => observer.as_ref(),
        None => &NoObserver,
    }
}

/// Per-run persistence supplied by the host. Drivers only report native events;
/// they never decide which request metadata to save or open the app database.
pub trait TurnStore: Send + Sync {
    /// Registra una nuova versione del piano; restituisce la revisione assegnata.
    fn record_review(&self, review: &plan_review::PlanReview) -> Result<i64, String>;
    /// Fa scadere le revisioni ancora aperte fra quelle date; restituisce
    /// `(plan_id, revision)` di quelle scadute davvero.
    fn expire_reviews(&self, parked: &[(String, i64)]) -> Result<Vec<(String, i64)>, String>;
    /// A native Done with a session identity, not a synthetic EOF/Stop event.
    /// A driver may still report Done on Stop; the store checks cancellation.
    fn complete_turn(&self, _session_id: &str) {}
}

// Plan-only callers (including the post-approval Codex path) use the same
// storage seam without providing any request metadata.
pub use TurnStore as PlanStore;

pub const TOOL_PERMISSION_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(300);

/// Why [`TurnCore::ask_permission`] showed no new card.
#[derive(Debug, PartialEq, Eq)]
pub enum PermissionNotAsked {
    AlreadyAsked,
    RunEnded,
}

/// Mutable per-run streaming state shared by the reader loop's dispatch.
pub struct TurnState {
    pub seq: u64,
    pub native_session_id: Option<String>,
    pub saw_done: bool,
    pub saw_error: bool,
    pub attempt_error: Option<String>,
    pub permission_deadlines: HashMap<String, tokio::time::Instant>,
    pub resolved_denials: HashSet<String>,
    // NOTE: TurnState lives for the whole process (one run_reader per
    // spawn), so once saw_error is set every later event in this process
    // is suppressed. That is correct for the current one-process-per-turn
    // engines (omp --print, codex exec); a future multi-turn-per-process
    // engine must reset this per turn instead.
    pub saw_any_output: bool,
    pub pending_terminal: Option<(String, Value)>,
    pub exit_confirmed: bool,
    /// Start of the model-generation window currently open, if any.
    pub gen_open_since: Option<Instant>,
    /// The open window was opened by an explicit start marker
    /// (`Generation{active:true}`), so only an explicit end / usage report
    /// may close it — tool rows stream inside such a response.
    pub gen_explicit: bool,
    /// Generation milliseconds closed but not yet attached to a usage report.
    pub gen_ms: u64,
    /// Background tasks the CLI reported as still running.
    pub pending_background_tasks: usize,
    /// `done` went out while a background task was still running and the CLI
    /// is kept alive: its self-started follow-up turn is still to come.
    pub awaiting_followup: bool,
    /// Model the stream last reported (served/model), else the launch one:
    /// prices the turn's usage when the engine reports no cost.
    pub model: Option<String>,
    /// `model` came from the launch request only, so a report replaces it.
    pub model_from_launch: bool,
    /// Billable totals of the turn about to settle (EngineEvent::TurnTotals),
    /// consumed by the stored usage row at done/error.
    pub turn_totals: Option<crate::usage::TurnTotals>,
    /// How the process is paid for (EngineEvent::BillingHint). Kept for the
    /// whole process: a reused CLI announces it once, at `system/init`.
    pub billing_hint: Option<crate::usage::Billing>,
}
impl TurnState {
    pub fn new(preassigned: Option<String>) -> Self {
        Self {
            seq: 0,
            native_session_id: preassigned,
            saw_done: false,
            saw_error: false,
            attempt_error: None,
            permission_deadlines: HashMap::new(),
            resolved_denials: HashSet::new(),
            saw_any_output: false,
            pending_terminal: None,
            exit_confirmed: false,
            gen_open_since: None,
            gen_explicit: false,
            gen_ms: 0,
            pending_background_tasks: 0,
            awaiting_followup: false,
            model: None,
            model_from_launch: false,
            turn_totals: None,
            billing_hint: None,
        }
    }

    pub fn push(
        &mut self,
        sink: &Arc<event_sink::EventSink>,
        run_id: &str,
        engine_id: &str,
        kind: &str,
        data: Value,
    ) {
        self.push_meta(sink, run_id, engine_id, kind, data, None)
    }

    /// Push a usage/done report carrying the measured generation window.
    pub fn push_with_gen_ms(
        &mut self,
        sink: &Arc<event_sink::EventSink>,
        run_id: &str,
        engine_id: &str,
        kind: &str,
        data: Value,
        gen_ms: Option<u64>,
    ) {
        self.push_meta(sink, run_id, engine_id, kind, data, gen_ms)
    }

    pub fn push_meta(
        &mut self,
        sink: &Arc<event_sink::EventSink>,
        run_id: &str,
        engine_id: &str,
        kind: &str,
        data: Value,
        gen_ms: Option<u64>,
    ) {
        if !self.exit_confirmed
            && run_id.starts_with("pa-")
            && matches!(engine_id, "pi" | "codex")
            && matches!(kind, "done" | "error")
        {
            self.pending_terminal = Some((kind.to_string(), data));
            return;
        }
        self.seq += 1;
        let mut payload = serde_json::json!({
            "runId": run_id,
            "sessionId": self.native_session_id,
            "engine": engine_id,
            "seq": self.seq,
            "kind": kind,
            "data": data,
            // Emit-side timestamp (Unix ms): plugins compute throughput from
            // consecutive reports; arrival time would add IPC batching jitter.
            "ts": std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis() as i64)
                .unwrap_or(0),
        });
        if let Some(gen_ms) = gen_ms {
            // Measured generation window (stream open → close, tool execution
            // excluded) for the report that just landed. Absent on every
            // report the host could not time; consumers fall back to
            // consecutive-report timing in that case.
            payload["genMs"] = Value::from(gen_ms);
        }
        sink.push(payload);
    }

    /// Mark the model as generating: opens the window when none is open.
    /// `explicit` records an engine-provided start marker (message_start),
    /// which only an explicit end or a usage report may close.
    pub fn gen_begin(&mut self, explicit: bool) {
        if self.gen_open_since.is_none() {
            self.gen_open_since = Some(Instant::now());
            self.gen_explicit = explicit;
        }
    }

    /// Close the open window, accumulating its span.
    pub fn gen_end(&mut self) {
        if let Some(since) = self.gen_open_since.take() {
            self.gen_ms += since.elapsed().as_millis() as u64;
        }
        self.gen_explicit = false;
    }

    /// Close the open window and consume the accumulated span as this
    /// report's `genMs`. None when nothing measurable was collected, so the
    /// consumer keeps its report-to-report fallback.
    pub fn take_gen_ms(&mut self) -> Option<u64> {
        self.gen_end();
        let ms = std::mem::take(&mut self.gen_ms);
        (ms > 0).then_some(ms)
    }

    /// Remember the turn's model for pricing. A launch request only fills a
    /// gap; anything the stream reports replaces it.
    pub fn note_model(&mut self, model: Option<&str>, from_launch: bool) {
        let Some(model) = model.map(str::trim).filter(|m| !m.is_empty()) else {
            return;
        };
        if from_launch && self.model.is_some() && !self.model_from_launch {
            return;
        }
        self.model = Some(model.to_string());
        self.model_from_launch = from_launch;
    }

    pub fn confirm_exit(&mut self, core: &TurnCore) {
        self.exit_confirmed = true;
        if let Some((kind, data)) = self.pending_terminal.take() {
            self.push(&core.sink, &core.run_id, &core.engine_id, &kind, data);
        }
    }
}
/// Event-routing core shared by process runs (the host's `RunContext`) and virtual
/// host-stream runs (`dsh_session::run_host_turn`): the fields
/// `dispatch_event` needs to route engine events to the UI sink and keep the
/// registry's session aliasing in step.
pub struct TurnCore {
    pub sink: Arc<event_sink::EventSink>,
    pub registry: Arc<ProcessRegistry>,
    pub engine_id: String,
    pub run_id: String,
    /// Host storage seam for plans and successful-turn request metadata.
    /// Driver internals and tests can leave it unset.
    pub plans: Option<Arc<dyn TurnStore>>,
    /// Launch settings of a chat run eligible for background-follow-up
    /// parking (`Some` only for chat-sink claude runs). `None` — plugin
    /// turns, other engines, tests — keeps the old settle behavior:
    /// stdin closes at `done` and the process exits instead of idling.
    pub followup: Option<FollowupPrefs>,
}
/// A parked plan approval dies with the run: the native request is no longer
/// valid, the record expires and PlanReviewSettled is pushed, and the history UI
/// must not pretend it can still be approved (PRD §8 defense line 3).
/// host-transport drivers (dsh/grok/qoder/codex/omp-acp) call it once per
/// registered key in their own settle step, with the same semantics as
/// run_reader's wrap-up. Paths without a db handle
/// produce no plan events, so plans is necessarily empty.
pub fn expire_parked_plans(core: &TurnCore, state: &mut TurnState, key: &str) {
    let Some(store) = &core.plans else {
        return;
    };
    let parked: Vec<(String, i64)> = core
        .registry
        .take_plans(key)
        .into_iter()
        .map(|(plan_id, revision, _)| (plan_id, revision))
        .collect();
    if let Ok(expired) = store.expire_reviews(&parked) {
        for (plan_id, revision) in expired {
            core.dispatch_event(state, EngineEvent::PlanReviewSettled {
                plan_id,
                revision,
                status: plan_review::PlanStatus::Expired.as_str().to_string(),
            });
        }
    }
}

impl TurnCore {
    /// Hand the settling turn's usage to the host (stored row, cost estimate
    /// folded into `usage`). Consumes the turn's billable totals.
    fn settle_usage(&self, state: &mut TurnState, usage: Option<&mut Value>) {
        let totals = state.turn_totals.take();
        observer().turn_settled(
            SettledTurn {
                run_id: &self.run_id,
                engine_id: &self.engine_id,
                session_id: state.native_session_id.as_deref(),
                model: state.model.as_deref(),
                totals,
                billing_hint: state.billing_hint.or_else(|| {
                    crate::usage::limits_seen_from(&self.engine_id)
                        .then_some(crate::usage::Billing::Equivalent)
                }),
            },
            usage,
        );
    }

    /// Adopt a native session id: rekey the registry entry (no overwrite) and
    /// remember it for subsequent event payloads.
    pub fn adopt_session_id(&self, state: &mut TurnState, id: &str, announce: bool) {
        if state.native_session_id.as_deref() == Some(id) {
            return;
        }
        state.native_session_id = Some(id.to_string());
        self.registry.rekey(&self.run_id, id.to_string());
        if announce {
            state.push(
                &self.sink,
                &self.run_id,
                &self.engine_id,
                "session",
                Value::String(id.to_string()),
            );
        }
    }

    pub async fn resolve_tool_permission(
        &self,
        state: &mut TurnState,
        request_id: &str,
        verdict: Result<(), ToolDenial>,
    ) -> Result<(), String> {
        let entry = self
            .registry
            .get(&self.run_id)
            .ok_or_else(|| "tool permission request has ended".to_string())?;
        let pending = entry
            .questions
            .lock()
            .map_err(|_| "question state is poisoned".to_string())?
            .get(request_id)
            .cloned()
            .ok_or_else(|| "tool permission request is no longer pending".to_string())?;
        let input = pending
            .get("claudePermission")
            .ok_or_else(|| "request is not a tool permission".to_string())?;
        let tool_name = pending["toolName"].as_str().unwrap_or("tool");
        let line = crate::permission::tool_permission_response(
            request_id,
            tool_name,
            verdict.map(|()| input),
        );
        self.registry
            .write_line(&self.run_id, line.to_string())
            .await?;
        if let Ok(mut questions) = entry.questions.lock() {
            questions.remove(request_id);
        }
        state.permission_deadlines.remove(request_id);
        if verdict == Err(ToolDenial::User) {
            if let Some(id) = pending["toolUseId"]
                .as_str()
                .filter(|id| !id.trim().is_empty())
            {
                state.resolved_denials.insert(id.to_string());
            }
        }
        // Only the user's own choice is a decision; automatic denials expire the card.
        let decision = match verdict {
            Ok(()) => Some("allow"),
            Err(ToolDenial::User) => Some("deny"),
            Err(_) => None,
        };
        self.settle_permission(state, request_id, decision);
        Ok(())
    }

    /// Asks the user about one call of a tool, in the card every engine shares,
    /// and keeps `parked` for whoever writes the answer back.
    pub fn ask_permission(
        &self,
        state: &mut TurnState,
        request_id: &str,
        tool_use_id: Option<&str>,
        tool_name: &str,
        input: &Value,
        parked: Value,
    ) -> Result<(), PermissionNotAsked> {
        let entry = self.registry.get(&self.run_id).ok_or(PermissionNotAsked::RunEnded)?;
        {
            let mut questions = entry.questions.lock().map_err(|_| PermissionNotAsked::RunEnded)?;
            if questions.contains_key(request_id) {
                return Err(PermissionNotAsked::AlreadyAsked);
            }
            questions.insert(request_id.to_string(), parked);
        }
        state.gen_end();
        crate::activity::tool_permission_requested(&self.run_id, &self.engine_id, request_id);
        state.push(
            &self.sink,
            &self.run_id,
            &self.engine_id,
            "question",
            serde_json::json!({
                "requestId": request_id,
                "toolUseId": tool_use_id,
                "permission": { "toolName": tool_name, "input": input },
            }),
        );
        Ok(())
    }

    /// Closes a permission card. `decision` ("allow" or "deny") only when the
    /// user took one; without it the card says it is no longer valid.
    pub fn settle_permission(&self, state: &mut TurnState, request_id: &str, decision: Option<&str>) {
        let settled = EngineEvent::QuestionSettled { request_id: request_id.to_string() };
        let Some(decision) = decision else {
            self.dispatch_event(state, settled);
            return;
        };
        if let Some(entry) = self.registry.get(&self.run_id) {
            if let Ok(mut questions) = entry.questions.lock() {
                questions.remove(request_id);
            }
        }
        crate::activity::observe(&self.run_id, &self.engine_id, &settled);
        state.push(
            &self.sink,
            &self.run_id,
            &self.engine_id,
            "question_settled",
            serde_json::json!({ "requestId": request_id, "decision": decision }),
        );
    }

    pub fn settle_answered_question(&self, state: &mut TurnState, request_id: &str, answered: bool) {
        if let Some(entry) = self.registry.get(&self.run_id) {
            if let Ok(mut questions) = entry.questions.lock() {
                questions.remove(request_id);
            }
        }
        crate::activity::observe(&self.run_id, &self.engine_id,
            &EngineEvent::QuestionSettled { request_id: request_id.to_owned() });
        state.push(&self.sink, &self.run_id, &self.engine_id, "question_settled",
            serde_json::json!({
                "requestId": request_id,
                "status": if answered { "answered" } else { "dismissed" },
            }));
    }

    /// Nothing of the run works any more (its process stops or takes a new
    /// turn): a task the engine never reported as ended must not look alive.
    pub fn settle_tasks(&self, state: &mut TurnState) {
        for id in self.registry.tasks().still_running(&self.run_id) {
            self.dispatch_event(state, EngineEvent::Task(TaskPatch {
                status: Some(TaskStatus::Stopped),
                ..TaskPatch::new(id)
            }));
        }
    }

    fn push_task_step(&self, state: &mut TurnState, mut payload: Value) {
        // Images first: clipping would cut their data.
        observer().externalize_images(&mut payload);
        crate::tasks::clip(&mut payload);
        state.push(&self.sink, &self.run_id, &self.engine_id, "task_step", payload);
    }

    pub fn dispatch_event(&self, state: &mut TurnState, event: EngineEvent) {
        self.dispatch(state, event, false);
    }

    pub fn dispatch(&self, state: &mut TurnState, event: EngineEvent, keep_stdin: bool) {
        // Terminal state is monotonic, even if a CLI or its usage tail emits
        // more data before exiting: no late retry/content/warn event may
        // revive a settled run. Late identity announcements and card settlements
        // still belong to this turn and must reach attached clients.
        if (state.saw_done || state.saw_error)
            && !matches!(
                event,
                EngineEvent::SessionId(_)
                    | EngineEvent::QuestionSettled { .. }
                    | EngineEvent::PlanReviewSettled { .. }
                    // The client still lists the message as waiting.
                    | EngineEvent::Steered { .. }
                    // Account-wide, not part of the turn.
                    | EngineEvent::RateLimits(_)
                    // Tasks live beside the turn and may end after it.
                    | EngineEvent::Task(_)
                    | EngineEvent::TaskStep { .. }
                    | EngineEvent::TaskStepResult { .. }
            )
        {
            return;
        }
        if matches!(event, EngineEvent::Done { .. } | EngineEvent::Error(_)) {
            state.resolved_denials.clear();
        }
        if matches!(event, EngineEvent::Done { .. } | EngineEvent::Error(_))
            && !state.permission_deadlines.is_empty()
        {
            let expired = self
                .registry
                .get(&self.run_id)
                .map_or_else(Vec::new, |entry| {
                    let Ok(mut questions) = entry.questions.lock() else {
                        return Vec::new();
                    };
                    state
                        .permission_deadlines
                        .drain()
                        .filter_map(|(id, _)| questions.remove(&id).map(|_| id))
                        .collect()
                });
            for request_id in expired {
                self.dispatch_event(state, EngineEvent::QuestionSettled { request_id });
            }
        }
        // Side record for the run-activity panel (pulled on demand, never
        // streamed): when the CLI last spoke and what the run is doing.
        crate::activity::observe(&self.run_id, &self.engine_id, &event);
        // The CLI's follow-up turn (after a background task) streams under a
        // run the UI already settled: tell it to reopen the run first.
        if state.awaiting_followup
            && matches!(
                event,
                // The arrival is what opens it: it comes before the first word.
                EngineEvent::Arrival(_)
                    | EngineEvent::Delta(_)
                    | EngineEvent::Thinking(_)
                    | EngineEvent::Message { .. }
            )
        {
            state.awaiting_followup = false;
            self.registry.clear_awaiting_followup(&self.run_id);
            state.push(
                &self.sink,
                &self.run_id,
                &self.engine_id,
                "turn_resumed",
                Value::Null,
            );
        }
        match event {
            EngineEvent::Delta(text) => {
                state.gen_begin(false);
                state.push(
                    &self.sink,
                    &self.run_id,
                    &self.engine_id,
                    "delta",
                    Value::String(text),
                )
            }
            EngineEvent::Thinking(text) => {
                state.gen_begin(false);
                state.push(
                    &self.sink,
                    &self.run_id,
                    &self.engine_id,
                    "thinking",
                    Value::String(text),
                )
            }
            // Activity-panel markers only (recorded above).
            EngineEvent::Block { .. } | EngineEvent::ToolSettled { .. } => {}
            EngineEvent::Generation { active } => {
                // Internal marker: never streamed, only folded into genMs.
                if active {
                    state.gen_begin(true);
                } else {
                    state.gen_end();
                }
            }
            EngineEvent::Message {
                role,
                text,
                path,
                todos,
                args,
                result,
                patch,
                tool_call_id,
            } => {
                // A tool row opening (or its arg patch), or a completed
                // assistant snapshot (codex/kimi report whole messages), ends
                // the response stream that preceded it. Windows opened by an
                // explicit start marker keep running: claude streams tool
                // arguments inside the same response and closes it at
                // message_stop.
                let response_end = role == "assistant"
                    || (role == "tool" && result.is_none());
                if response_end && !state.gen_explicit {
                    state.gen_end();
                }
                let mut payload = serde_json::json!({ "role": role, "text": text });
                if let Some(path) = path {
                    payload["path"] = Value::String(path);
                }
                if let Some(todos) = todos {
                    if let Ok(value) = serde_json::to_value(todos) {
                        payload["todos"] = value;
                    }
                }
                if let Some(args) = args {
                    let mut args = args;
                    observer().externalize_images(&mut args);
                    payload["args"] = args;
                }
                if let Some(result) = result {
                    // A live tool result can carry the same inline screenshots
                    // as the transcript (Claude `tool_result` content, pi
                    // details). The event crosses the same IPC / WebSocket
                    // boundary as a history page, so the bytes must not ride
                    // along here either; `load_session_image` resolves the
                    // reference. `text` is deliberately untouched: assistant
                    // Markdown may legitimately contain a data URL and is not
                    // resolved through the image store.
                    let mut result = result;
                    observer().externalize_images(&mut result);
                    payload["result"] = result;
                }
                // The engine's own call id, when it reported one: the
                // frontend pairs a result with its call on this rather than
                // on the tool name, which collides across parallel calls.
                if let Some(tool_call_id) = tool_call_id {
                    payload["toolCallId"] = Value::String(tool_call_id);
                }
                if patch {
                    payload["patch"] = Value::Bool(true);
                }
                state.push(
                    &self.sink,
                    &self.run_id,
                    &self.engine_id,
                    "message",
                    payload,
                )
            }
            EngineEvent::AttemptEnd { error } => state.attempt_error = error,
            EngineEvent::SessionId(id) => self.adopt_session_id(state, &id, true),
            EngineEvent::Usage(usage) => {
                let gen_ms = state.take_gen_ms();
                state.push_with_gen_ms(
                    &self.sink,
                    &self.run_id,
                    &self.engine_id,
                    "usage",
                    usage,
                    gen_ms,
                )
            }
            EngineEvent::Error(error) => {
                state.gen_end();
                self.settle_tasks(state);
                state.saw_error = true;
                // A failed turn is still billed when the engine says so.
                if state.turn_totals.is_some() {
                    self.settle_usage(state, None);
                }
                observer().run_ended(&self.run_id);
                state.push(
                    &self.sink,
                    &self.run_id,
                    &self.engine_id,
                    "error",
                    Value::String(error),
                );
                // The turn failed terminally: the frontend settles (send
                // button back to idle) on this event, so a still-running
                // CLI process would keep burning tokens invisibly while the
                // UI claims the session ended. Kill the process tree now —
                // the killed flag makes the runner's EOF path a no-op
                // (saw_error already settled the turn) and the registry
                // entry drains as usual.
                //
                // Off the reader thread: the kill blocks on the Windows tree
                // walk, and stalling this task would also stall the stdout
                // drain it owns. saw_error already settled the turn, so
                // nothing here depends on the kill completing first.
                let registry = Arc::clone(&self.registry);
                let run_id = self.run_id.clone();
                tokio::task::spawn_blocking(move || registry.kill(&run_id));
            }
            EngineEvent::Compaction { active, reason, failed } => {
                // Not terminal: compaction is a mid-turn pause while the CLI
                // summarizes; the UI swaps its status label until the end
                // event (or turn settle) clears it.
                state.gen_end();
                state.push(
                    &self.sink,
                    &self.run_id,
                    &self.engine_id,
                    "compaction",
                    serde_json::json!({ "active": active, "reason": reason, "failed": failed }),
                );
            }
            EngineEvent::Warn(error) => {
                // Not terminal: no saw_error — EOF settle still decides the
                // turn's fate if the CLI gives up after this notice.
                state.gen_end();
                state.push(
                    &self.sink,
                    &self.run_id,
                    &self.engine_id,
                    "warn",
                    Value::String(error),
                );
            }
            EngineEvent::Retry {
                attempt,
                max,
                message,
            } => {
                // Not terminal: the CLI is backing off and will re-issue the
                // request. The frontend renders it as live progress in the
                // run status line (not as an error banner) and clears it on
                // the next content event.
                state.gen_end();
                state.push(
                    &self.sink,
                    &self.run_id,
                    &self.engine_id,
                    "retry",
                    serde_json::json!({ "attempt": attempt, "max": max, "message": message }),
                );
            }
            EngineEvent::Steered { id } => state.push(
                &self.sink,
                &self.run_id,
                &self.engine_id,
                "steered",
                serde_json::json!({ "id": id }),
            ),
            EngineEvent::Arrival(arrival) => {
                let mut data = serde_json::to_value(&*arrival).unwrap_or_default();
                data["text"] = Value::String(arrival.text);
                data["ts"] = serde_json::json!(arrival.ts);
                state.push(&self.sink, &self.run_id, &self.engine_id, "arrival", data);
            }
            EngineEvent::PermissionDenied {
                tool,
                path,
                message,
                tool_use_id,
            } => {
                if tool_use_id
                    .as_ref()
                    .is_some_and(|id| state.resolved_denials.contains(id))
                {
                    return;
                }
                // Not terminal either: the CLI works around the denial and
                // the turn continues — the UI offers the grant alongside.
                state.gen_end();
                state.push(
                    &self.sink,
                    &self.run_id,
                    &self.engine_id,
                    "permission_denied",
                    serde_json::json!({
                        "tool": tool,
                        "path": path,
                        "message": message,
                        "toolUseId": tool_use_id,
                    }),
                );
            }
            EngineEvent::Question {
                request_id,
                tool_use_id,
                input,
            } => {
                // Park the ask: the answer command rebuilds updatedInput from
                // this exact input (the control protocol wants the full tool
                // input back, with the answers merged in).
                state.gen_end();
                if let Some(entry) = self.registry.get(&self.run_id) {
                    if let Ok(mut questions) = entry.questions.lock() {
                        let parked_input = if self.engine_id == "codebuddy" {
                            serde_json::json!({
                                "codebuddyQuestion": { "input": input, "toolUseId": tool_use_id },
                            })
                        } else if self.engine_id == "claude" {
                            serde_json::json!({ "claudeQuestion": input })
                        } else {
                            input.clone()
                        };
                        questions.insert(request_id.clone(), parked_input);
                    }
                }
                state.push(
                    &self.sink,
                    &self.run_id,
                    &self.engine_id,
                    "question",
                    serde_json::json!({
                        "requestId": request_id,
                        "toolUseId": tool_use_id,
                        "input": input,
                    }),
                );
            }
            EngineEvent::PlanDraft {
                plan_id,
                text,
                replace,
            } => {
                // A draft is only a preview: it is not persisted as an approvable version and
                // the UI must not enable approval from it.
                state.push(
                    &self.sink,
                    &self.run_id,
                    &self.engine_id,
                    "plan_draft",
                    serde_json::json!({
                        "planId": plan_id,
                        "text": text,
                        "replace": replace,
                    }),
                );
            }
            EngineEvent::PlanReviewReady { record, context } => {
                state.gen_end();
                // Only the complete body + wait point gets persisted/emitted as
                // awaiting_review; the native reply context stays only in the backend
                // registry and is never part of the event payload.
                let mut record = *record;
                if let Some(store) = &self.plans {
                    match store.record_review(&record) {
                        Ok(revision) => record.revision = revision,
                        Err(error) => {
                            // If the approval source of truth cannot be written, we must not pretend
                            // it is approvable: settle as an error, don't park the native context,
                            // and the wait point dies with the run.
                            self.dispatch_event(
                                state,
                                EngineEvent::Error(format!(
                                    "plan review could not be persisted: {error}"
                                )),
                            );
                            return;
                        }
                    }
                }
                // next_turn (Codex) has no live native request: the plan turn ended normally,
                // and approval = start a new execution turn; the approval metadata lives in
                // the record itself (session_id =
                // thread, native_plan_id = item, content_hash), no parking - otherwise
                // it would be expired as soon as the run ends and the user could never
                // approve it. Only native_request
                // parks, with a shape matching respond_plan_review's read convention:
                // {revision, route, frames, ...} flat at the top level - context is the
                // object produced by the adapter, revision is injected by the backend, and
                // adapters must not use that key.
                if record.review_kind == plan_review::PlanReviewKind::NativeRequest {
                if let Some(entry) = self.registry.get(&self.run_id) {
                    if let Ok(mut plans) = entry.plans.lock() {
                        let mut parked = context;
                        if let Some(map) = parked.as_object_mut() {
                            map.insert(
                                "revision".to_string(),
                                serde_json::Value::from(record.revision),
                            );
                        } else {
                            parked = serde_json::json!({
                                "revision": record.revision,
                                "opaque": parked,
                            });
                        }
                        plans.insert(record.plan_id.clone(), parked);
                    }
                }
                }
                let payload = serde_json::to_value(&record)
                    .unwrap_or_else(|_| serde_json::json!({ "planId": record.plan_id }));
                state.push(&self.sink, &self.run_id, &self.engine_id, "plan_review", payload);
            }
            EngineEvent::PlanReviewSettled {
                plan_id,
                revision,
                status,
            } => {
                if let Some(entry) = self.registry.get(&self.run_id) {
                    if let Ok(mut plans) = entry.plans.lock() {
                        plans.remove(&plan_id);
                    }
                }
                state.push(
                    &self.sink,
                    &self.run_id,
                    &self.engine_id,
                    "plan_review_settled",
                    serde_json::json!({
                        "planId": plan_id,
                        "revision": revision,
                        "status": status,
                    }),
                );
            }
            EngineEvent::AgentSettled => {
                // Equivalent to one-shot mode's EOF wrap-up (see finalize below): an
                // unrecovered attempt error settles as Error, otherwise Done. The Done branch
                // closes stdin,
                // the rpc process then drains and exits, and the EOF wrap-up sees saw_done
                // and does nothing.
                let event = match state.attempt_error.take() {
                    Some(error) => EngineEvent::Error(error),
                    None => EngineEvent::Done {
                        session_id: None,
                        usage: None,
                    },
                };
                self.dispatch_event(state, event);
            }
            EngineEvent::QuestionSettled { request_id } => {
                state.permission_deadlines.remove(&request_id);
                if let Some(entry) = self.registry.get(&self.run_id) {
                    if let Ok(mut questions) = entry.questions.lock() {
                        questions.remove(&request_id);
                    }
                }
                state.push(
                    &self.sink,
                    &self.run_id,
                    &self.engine_id,
                    "question_settled",
                    serde_json::json!({ "requestId": request_id }),
                );
            }
            EngineEvent::ControlPermission {
                request_id,
                tool_name,
                tool_use_id,
                input,
            } => {
                if self.engine_id == "claude"
                    && self.sink.is_chat()
                    && !state.awaiting_followup
                    && tool_name != "ExitPlanMode"
                    && !tool_name.trim().is_empty()
                    && input.is_object()
                {
                    let parked = serde_json::json!({
                        "claudePermission": input,
                        "toolName": tool_name,
                        "toolUseId": tool_use_id,
                    });
                    match self.ask_permission(
                        state, &request_id, tool_use_id.as_deref(), &tool_name, &input, parked,
                    ) {
                        Ok(()) => {
                            state.permission_deadlines.insert(
                                request_id,
                                tokio::time::Instant::now() + TOOL_PERMISSION_TIMEOUT,
                            );
                            return;
                        }
                        Err(PermissionNotAsked::AlreadyAsked) => return,
                        Err(PermissionNotAsked::RunEnded) => {}
                    }
                }
                let registry = Arc::clone(&self.registry);
                let run_id = self.run_id.clone();
                let line = crate::permission::tool_permission_response(
                    &request_id,
                    &tool_name,
                    Err(ToolDenial::Unshown),
                )
                .to_string();
                tokio::spawn(async move {
                    let _ = registry.write_line(&run_id, line).await;
                });
            }
            EngineEvent::ElicitationDecline { request_id } => {
                // No elicitation form in this client: decline in place so the
                // MCP tool call settles with a declined result instead of
                // parking the turn forever (issue #1432). The reply is an MCP
                // elicitation result (`action`), not a permission decision
                // (`behavior`). Best effort, same as the deny above.
                let registry = Arc::clone(&self.registry);
                let run_id = self.run_id.clone();
                let line = serde_json::json!({
                    "type": "control_response",
                    "response": {
                        "subtype": "success",
                        "request_id": request_id,
                        "response": { "action": "decline" },
                    },
                })
                .to_string();
                tokio::spawn(async move {
                    let _ = registry.write_line(&run_id, line).await;
                });
            }
            EngineEvent::ControlRequestError {
                request_id,
                subtype,
            } => {
                // Unknown control_request subtype: reply with an error so the
                // CLI is not left parked on a response that never comes (the
                // official SDK's fallback for unsupported subtypes). Best
                // effort, same as the deny above.
                let registry = Arc::clone(&self.registry);
                let run_id = self.run_id.clone();
                let line = serde_json::json!({
                    "type": "control_response",
                    "response": {
                        "subtype": "error",
                        "request_id": request_id,
                        "error": format!("unsupported control request subtype: {subtype}"),
                    },
                })
                .to_string();
                tokio::spawn(async move {
                    let _ = registry.write_line(&run_id, line).await;
                });
            }
            EngineEvent::Model(model) => {
                state.note_model(Some(&model), false);
                state.push(
                    &self.sink,
                    &self.run_id,
                    &self.engine_id,
                    "model",
                    Value::String(model),
                );
            }
            EngineEvent::Effort(effort) => {
                state.push(
                    &self.sink,
                    &self.run_id,
                    &self.engine_id,
                    "effort",
                    Value::String(effort),
                );
            }
            EngineEvent::Launch {
                model,
                effort,
                comparison_model,
                reports_served,
            } => {
                state.note_model(model.as_deref(), true);
                let mut payload = selection_payload(model, effort);
                if let Some(model) = comparison_model {
                    payload["comparisonModel"] = model.map(Value::String).unwrap_or(Value::Null);
                }
                if reports_served {
                    payload["reportsServed"] = Value::Bool(true);
                }
                state.push(&self.sink, &self.run_id, &self.engine_id, "launch", payload);
            }
            EngineEvent::Served { model, effort } => {
                state.note_model(model.as_deref(), false);
                state.push(
                    &self.sink,
                    &self.run_id,
                    &self.engine_id,
                    "served",
                    selection_payload(model, effort),
                );
            }
            EngineEvent::McpServers { servers, tools } => {
                // Not a chat event: the MCP settings page reads this snapshot
                // (workspace-scoped, timestamped) instead of the stream.
                observer().mcp_servers(
                    &self.run_id,
                    state.native_session_id.as_deref(),
                    servers,
                    tools,
                );
            }
            EngineEvent::SlashCommands(commands) => {
                // Not a chat event: the `/` picker's catalog merges this
                // workspace-scoped snapshot on its next fetch.
                observer().slash_commands(&self.run_id, commands);
            }
            EngineEvent::BackgroundTasks { pending } => {
                state.pending_background_tasks = pending;
            }
            EngineEvent::FileDraft {
                path,
                text,
                tool_call_id,
            } => {
                state.gen_begin(false);
                let mut payload = serde_json::json!({ "path": path, "text": text });
                if let Some(tool_call_id) = tool_call_id {
                    payload["toolCallId"] = Value::String(tool_call_id);
                }
                state.push(
                    &self.sink,
                    &self.run_id,
                    &self.engine_id,
                    "file_draft",
                    payload,
                )
            }
            EngineEvent::Task(patch) => {
                self.registry.tasks().note(&self.run_id, &self.engine_id, &patch);
                let mut payload = serde_json::json!(patch);
                crate::tasks::clip(&mut payload);
                state.push(&self.sink, &self.run_id, &self.engine_id, "task", payload);
            }
            EngineEvent::TaskStep { tool_call_id, step } => self.push_task_step(
                state,
                serde_json::json!({ "toolCallId": tool_call_id, "step": step }),
            ),
            EngineEvent::TaskStepResult {
                tool_call_id,
                id,
                output,
                is_error,
            } => self.push_task_step(
                state,
                serde_json::json!({
                    "toolCallId": tool_call_id,
                    "result": { "id": id, "output": output, "isError": is_error },
                }),
            ),
            EngineEvent::RateLimits(windows) => {
                crate::usage::note_limits_from(&self.engine_id);
                let received_at = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_millis() as i64)
                    .unwrap_or(0);
                state.push(
                    &self.sink,
                    &self.run_id,
                    &self.engine_id,
                    "rate_limits",
                    serde_json::json!({
                        "engine": self.engine_id,
                        "windows": windows,
                        "receivedAt": received_at,
                    }),
                );
            }
            EngineEvent::TurnTotals(totals) => state.turn_totals = Some(totals),
            EngineEvent::BillingHint(billing) => state.billing_hint = Some(billing),
            EngineEvent::Done { session_id, usage } => {
                let gen_ms = state.take_gen_ms();
                if let Some(id) = session_id {
                    self.adopt_session_id(state, &id, false);
                }
                if let (Some(store), Some(id)) = (&self.plans, state.native_session_id.as_deref()) {
                    if !id.trim().is_empty() {
                        store.complete_turn(id);
                    }
                }
                let mut usage = usage;
                self.settle_usage(state, usage.as_mut());
                let park_prefs = if state.pending_background_tasks > 0 {
                    self.followup.clone()
                } else {
                    None
                };
                if let Some(prefs) = park_prefs {
                    // A background task is still running: the CLI opens a
                    // follow-up turn by itself when it finishes. Settle the
                    // visible turn now so the UI is usable, but keep stdin and
                    // the reader alive (saw_done stays false) so that turn is
                    // still received; `turn_resumed` reopens the run for it.
                    state.awaiting_followup = true;
                    if let Some(id) = state.native_session_id.as_deref() {
                        self.registry
                            .set_awaiting_followup(id, &self.run_id, prefs);
                    }
                } else {
                    self.settle_tasks(state);
                    state.saw_done = true;
                    state.awaiting_followup = false;
                    self.registry.clear_awaiting_followup(&self.run_id);
                    observer().run_ended(&self.run_id);
                    // The turn is over: EOF the interactive stdin so the CLI
                    // exits instead of waiting for a next message forever.
                    if !keep_stdin {
                        self.registry.close_stdin(&self.run_id);
                    }
                }
                state.push_with_gen_ms(
                    &self.sink,
                    &self.run_id,
                    &self.engine_id,
                    "done",
                    serde_json::json!({ "usage": usage }),
                    gen_ms,
                );
            }
        }
    }
}
/// Abort-safe registry cleanup for virtual (host-stream) runs, which own no
/// the host's `RunContext`: their settle code sits at the end of the transport task,
/// so an abort (`kill`'s force-abort, shutdown) or a panic inside the turn
/// would strand their keys and pin a concurrency slot until app exit. Held
/// by the task for its whole life; idempotent on a healthy settle.
pub struct VirtualRunGuard {
    pub registry: Arc<ProcessRegistry>,
    pub run_id: String,
    pub virtual_pid: u32,
}

impl VirtualRunGuard {
    pub fn new(registry: Arc<ProcessRegistry>, run_id: String, virtual_pid: u32) -> Self {
        Self {
            registry,
            run_id,
            virtual_pid,
        }
    }
}

impl Drop for VirtualRunGuard {
    fn drop(&mut self) {
        crate::activity::end(&self.run_id);
        self.registry
            .remove_run_if_pid(&self.run_id, self.virtual_pid);
    }
}

/// `{model?, effort?}` for the launch/served selection events. Absent sides
/// are omitted, not nulled: a sparse report must never read as an
/// authoritative empty one.
pub fn selection_payload(model: Option<String>, effort: Option<String>) -> Value {
    let mut out = serde_json::Map::new();
    if let Some(model) = model.filter(|m| !m.trim().is_empty()) {
        out.insert("model".to_string(), Value::String(model));
    }
    if let Some(effort) = effort.filter(|e| !e.trim().is_empty()) {
        out.insert("effort".to_string(), Value::String(effort));
    }
    Value::Object(out)
}

#[cfg(test)]
mod tests {
    use super::TurnState;

    #[test]
    fn turn_model_prefers_what_the_stream_reports() {
        let mut state = TurnState::new(None);
        state.note_model(Some("gpt-5.5"), true);
        assert_eq!(state.model.as_deref(), Some("gpt-5.5"));
        state.note_model(Some("gpt-5.5-codex"), false);
        assert_eq!(state.model.as_deref(), Some("gpt-5.5-codex"));
        // A later launch request does not override a reported model...
        state.note_model(Some("gpt-5.4"), true);
        assert_eq!(state.model.as_deref(), Some("gpt-5.5-codex"));
        // ...and blanks never clear it.
        state.note_model(Some("  "), false);
        state.note_model(None, false);
        assert_eq!(state.model.as_deref(), Some("gpt-5.5-codex"));
    }
}
