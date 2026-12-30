//! Shared native ACP turn lifecycle for grok and Kimi.
//! Kimi's handshake and elicitation forms come in as a dialect
//! (`thock_acp::dialect::AcpDialect`, implemented in `kimi_acp`) that the host
//! passes in: this driver never names kimi.
//!
//! grok drives its own channel: the app prepares the command (channel flags,
//! GROK_HOME staging, model/effort) and this driver owns the child for the
//! whole turn — spawn, handshake, prompt, teardown. The framing and read loop
//! are shared verbatim with the qoder driver (`qoder_session.rs`): grok speaks
//! the same ACP dialect, so only the handshake, the update projection and the
//! question channel differ.
//!
//! Live-verified against grok 1.0.40:
//! - `initialize`, then `session/new {cwd, mcpServers}` (or `session/load` to
//!   re-attach). The CLI assigns the session id, so the id adopted from the
//!   handshake is what a later resume must send back.
//! - `session/prompt {sessionId, prompt}` streams `session/update`
//!   notifications (`agent_message_chunk`, `agent_thought_chunk`, `tool_call`,
//!   `tool_call_update`) and resolves `{stopReason, _meta}` when the turn ends;
//!   `_meta` carries the turn's token totals.
//! - The CLI calls BACK for file access (`fs/read_text_file` and
//!   `fs/write_text_file`) while the prompt is running and stalls the whole
//!   turn until the client answers, so the router must serve those methods
//!   (workspace-confined) instead of dropping them.
//! - Asking the user is a JSON-RPC **request from the CLI**
//!   (`_x.ai/ask_user_question`), not a tool-call payload: only a response
//!   frame written back on this child's stdin releases it. The read loop
//!   therefore hands that line to `answer_question` through the registry
//!   instead of answering it inline, exactly like claude's control protocol.
//! - The release frame is `{outcome:"accepted", answers:{<question text>:
//!   <label|[labels]>}}`, or `{outcome:"cancelled"}` to dismiss.

use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{json, Map, Value};
use tokio::process::Command;

use super::qoder_session::{
    answer_agent_request, jsonrpc_id_key, jsonrpc_result_response,
    session_update_from_notification, spawn_piped_acp, teardown, AcpLine, AcpProcess,
    QoderSessionUpdate, PROMPT_TIMEOUT, RPC_HANDSHAKE_TIMEOUT, SESSION_NEW_TIMEOUT,
    SESSION_RESUME_TIMEOUT,
};
use super::{BuiltCommand, EngineEvent, SendRequest, TurnCore, TurnState, VirtualRunGuard};
use thock_acp::dialect::AcpDialect;

/// The agent-initiated request that asks the user to choose. `session/update`
/// notifications never carry it; it is the only method this driver parks.
const ASK_METHOD: &str = "_x.ai/ask_user_question";
/// Time left to the CLI to save a summed up conversation.
const COMPACT_SAVE_GRACE: Duration = Duration::from_secs(1);
/// grok's answer outcomes (`accepted | chat_about_this | skip_interview |
/// cancelled`). A dismissal maps to `cancelled`, which the CLI turns into
/// "carry on with your best judgment".
const ACCEPTED_OUTCOME: &str = "accepted";
const DISMISS_OUTCOME: &str = "cancelled";

/// Per-turn projection state: usage from the prompt result (the Done payload)
/// and the tool names seen at tool_call start, so a later name-less
/// tool_call_update can patch the row it belongs to.
#[derive(Default)]
struct TurnView {
    last_usage: Option<Value>,
    tool_names: HashMap<String, String>,
}

/// Drive one send as a grok ACP turn. Mirrors the shared settle contract
/// (qoder/dsh): events until a terminal done/error, pending question cards
/// settled first, then this run's registry entries drained. Transport and rpc
/// failures surface as `EngineEvent::Error` — except on interrupt, where the
/// partial output commits as a normal turn end.
pub async fn run_acp_turn(
    core: TurnCore,
    mut req: SendRequest,
    built: BuiltCommand,
    killed: Arc<AtomicBool>,
    virtual_pid: u32,
    dialect: &'static dyn AcpDialect,
) {
    let BuiltCommand {
        mut command,
        cleanup_files,
        ..
    } = built;
    req.model = dialect.selected_model(req.model.as_deref(), &command);
    let mut state = TurnState::new(req.session_id.clone());
    let mut view = TurnView::default();
    let preassigned_session_id = req.session_id.clone();
    // Abort-safe backstop: the by-name removals below only run when the task
    // finishes normally. An abort or a panic would otherwise leave this run's
    // keys pinning a concurrency slot until app exit.
    let _registry_guard =
        VirtualRunGuard::new(Arc::clone(&core.registry), core.run_id.clone(), virtual_pid);
    let result =
        turn_inner(&core, &mut state, &mut view, &req, &mut command, &killed, dialect).await;
    // Pending questions and parked plan reviews die with the turn: settle the
    // cards and expire the reviews BEFORE any terminal dispatch, or the
    // monotonic saw_done/saw_error guard in dispatch_event would drop these
    // and leave answerable surfaces pointing at a settled turn.
    let parked_keys = [
        state.native_session_id.clone(),
        Some(core.run_id.clone()),
        preassigned_session_id.clone(),
    ];
    settle_parked(&core, &mut state, parked_keys);
    if let Err(error) = result {
        if !killed.load(Ordering::SeqCst) {
            core.dispatch_event(&mut state, EngineEvent::Error(error));
        }
    }
    if !state.saw_done && !state.saw_error {
        let usage = if killed.load(Ordering::SeqCst) {
            None
        } else {
            view.last_usage.clone()
        };
        let session_id = state.native_session_id.clone();
        core.dispatch_event(&mut state, EngineEvent::Done { session_id, usage });
    }
    core.registry.remove_if_pid(&core.run_id, virtual_pid);
    // A resumed conversation was keyed under the incoming session id, and the
    // handshake may have rekeyed it to the CLI's own id: drop both aliases.
    if let Some(session_id) = state.native_session_id.clone() {
        core.registry.remove_if_pid(&session_id, virtual_pid);
    }
    if let Some(session_id) = preassigned_session_id {
        core.registry.remove_if_pid(&session_id, virtual_pid);
    }
    core.sink.flush();
    // The staged GROK_HOME channel dir holds this send's credentials and is
    // private to this run; the CLI is gone, so nothing may read it again.
    super::cleanup_staged_files(&cleanup_files);
}

/// Shared settle contract for every key this run was registered under
/// (native session id, run id, preassigned alias): pending question cards are
/// settled first, then parked plan reviews expire with the run (P1 wrap-up duty,
/// PRD §8 line of defense 3). kimi never parks plan events, so the expiry is always a
/// no-op on that path; calling it unconditionally keeps the shared driver
/// honest if either engine ever parks a plan.
fn settle_parked(core: &TurnCore, state: &mut TurnState, keys: [Option<String>; 3]) {
    for key in keys.into_iter().flatten() {
        for request_id in core.registry.take_questions(&key) {
            core.dispatch_event(state, EngineEvent::QuestionSettled { request_id });
        }
        thock_engine_api::turn::expire_parked_plans(core, state, &key);
    }
}

async fn turn_inner(
    core: &TurnCore,
    state: &mut TurnState,
    view: &mut TurnView,
    req: &SendRequest,
    command: &mut Command,
    killed: &Arc<AtomicBool>,
    dialect: &dyn AcpDialect,
) -> Result<(), String> {
    if req.is_compaction() && req.session_id.is_none() {
        return Err("This conversation has nothing to sum up yet".to_string());
    }
    let mut spawned = spawn_piped_acp(command, &core.engine_id, &req.workspace)?;
    // The registry entry exists before this task runs, so a parked question's
    // answer always finds this child's stdin (and the session-id alias clones
    // it later, making `answer_question` work by either key).
    core.registry
        .set_stdin(&core.run_id, Arc::clone(&spawned.acp.stdin));
    let result =
        handshake_and_prompt(&mut spawned.acp, core, state, view, req, killed, dialect).await;
    // ACP is a session protocol: the CLI stays resident after the prompt
    // response, so every exit path tears the tree down.
    teardown(&mut spawned.child).await;
    match result {
        Ok(()) => Ok(()),
        Err(error) => Err(terminal_message(error, &spawned.stderr_buf)),
    }
}

async fn handshake_and_prompt(
    acp: &mut AcpProcess,
    core: &TurnCore,
    state: &mut TurnState,
    view: &mut TurnView,
    req: &SendRequest,
    killed: &AtomicBool,
    dialect: &dyn AcpDialect,
) -> Result<(), String> {
    acp.routed(
        "initialize",
        dialect.initialization(),
        RPC_HANDSHAKE_TIMEOUT,
        killed,
        None,
        &mut |_| None,
    )
    .await?;
    let attached = match dialect.attach_session(acp, req, killed) {
        Some(attach) => Some(attach.await?),
        None => None,
    };
    let session_id = match attached {
        Some((session_id, effort)) => {
            if let Some(effort) = effort {
                core.dispatch_event(state, EngineEvent::Effort(effort));
            }
            session_id
        }
        None => attach_session(acp, req, killed).await?,
    };
    core.dispatch_event(state, EngineEvent::SessionId(session_id.clone()));

    if let Some(method) = dialect.compact_method().filter(|_| req.is_compaction()) {
        return compact(acp, core, state, view, req, &session_id, method, killed, dialect).await;
    }

    let blocks = prompt_blocks(&req.prompt, &req.images, &req.workspace)?;
    let workspace = req.workspace.clone();
    // One router for the whole prompt: updates, agent requests and the ask all
    // mutate the same turn state, so they cannot live in separate callbacks.
    let result = {
        let mut router = |line: &AcpLine| match line {
            AcpLine::Notification { method, params } if method == "session/update" => {
                if let Some(usage) = dialect.usage(params) {
                    view.last_usage = Some(usage.clone());
                    core.dispatch_event(state, EngineEvent::Usage(usage));
                }
                handle_session_update(core, state, view, params);
                None
            }
            AcpLine::AgentRequest { id, method, params } => {
                if let Some(reply) = dialect.agent_request(core, state, id, method, params) {
                    return reply;
                }
                // The ask is the user's line to answer: None so the frame is
                // written by `answer_question` (via the registry-held stdin).
                if method == ASK_METHOD {
                    return park_question(core, state, id, params);
                }
                Some(answer_agent_request(&workspace, id, method, params))
            }
            _ => None,
        };
        acp.routed(
            "session/prompt",
            json!({ "sessionId": session_id, "prompt": blocks }),
            PROMPT_TIMEOUT,
            killed,
            Some(&session_id),
            &mut router,
        )
        .await?
    };
    if let Some(usage) = prompt_usage(&result) {
        view.last_usage = Some(usage.clone());
        core.dispatch_event(state, EngineEvent::Usage(usage));
    }
    Ok(())
}

/// Sum up the session with the engine's own method. Only what the agent asks
/// is answered on the way: the summary is not a reply of the conversation.
#[allow(clippy::too_many_arguments)]
async fn compact(
    acp: &mut AcpProcess,
    core: &TurnCore,
    state: &mut TurnState,
    view: &mut TurnView,
    req: &SendRequest,
    session_id: &str,
    method: &str,
    killed: &AtomicBool,
    dialect: &dyn AcpDialect,
) -> Result<(), String> {
    let mut router = |line: &AcpLine| match line {
        AcpLine::AgentRequest { id, method, params } => {
            Some(answer_agent_request(&req.workspace, id, method, params))
        }
        AcpLine::Notification { method, params } if method == "session/update" => {
            if let Some(usage) = dialect.usage(params) {
                view.last_usage = Some(usage.clone());
                core.dispatch_event(state, EngineEvent::Usage(usage));
            }
            None
        }
        _ => None,
    };
    acp.routed(
        method,
        json!({ "sessionId": session_id }),
        PROMPT_TIMEOUT,
        killed,
        Some(session_id),
        &mut router,
    )
    .await?;
    // The caller kills the CLI next, and the shorter chat is written to disk
    // behind the answer.
    tokio::time::sleep(COMPACT_SAVE_GRACE).await;
    Ok(())
}

/// Re-attach the conversation's session, or open a fresh one. grok cannot be
/// handed a session id at launch, so the id adopted from the previous
/// handshake is the only resume key there is; an unknown or expired id is the
/// normal failure here, and a fresh session keeps the user's message alive
/// instead of failing the whole send.
async fn attach_session(
    acp: &mut AcpProcess,
    req: &SendRequest,
    killed: &AtomicBool,
) -> Result<String, String> {
    let cwd = req.workspace.to_string_lossy().to_string();
    let mut loaded = None;
    if let Some(session_id) = req.session_id.as_deref() {
        let load = acp
            .routed(
                "session/load",
                json!({ "cwd": cwd, "mcpServers": req.acp_servers(), "sessionId": session_id }),
                SESSION_RESUME_TIMEOUT,
                killed,
                None,
                &mut |_| None,
            )
            .await;
        match load {
            Ok(result) => loaded = Some(result),
            // An interrupt is not a failed resume: retrying it as a new
            // session would spawn work the user just cancelled.
            Err(error) => {
                // Nor is a new session something to sum up.
                if killed.load(Ordering::SeqCst) || req.is_compaction() {
                    return Err(error);
                }
            }
        }
    }
    let session_result = match loaded {
        Some(result) => result,
        None => {
            acp.routed(
                "session/new",
                json!({ "cwd": cwd, "mcpServers": req.acp_servers() }),
                SESSION_NEW_TIMEOUT,
                killed,
                None,
                &mut |_| None,
            )
            .await?
        }
    };
    extract_session_id(&session_result)
        .or_else(|| req.session_id.clone())
        .ok_or_else(|| "grok session handshake returned no sessionId".to_string())
}

/// ACP prompt content blocks: text plus base64 image blocks.
fn prompt_blocks(text: &str, images: &[String], workspace: &Path) -> Result<Vec<Value>, String> {
    let mut blocks = vec![json!({ "type": "text", "text": text })];
    for raw in images {
        let (mime, base64) = super::images::load_image(raw, workspace)?;
        blocks.push(json!({
            "type": "image",
            "data": base64,
            "mimeType": mime,
        }));
    }
    Ok(blocks)
}

/// The session id from a handshake result. `session/new` returns it at the top
/// level; `session/load` reports only the id it actually attached to, under
/// `_meta.sessionId` — the authoritative one if the CLI ever re-keys a loaded
/// conversation. The aliases cover a CLI that spells the key differently.
fn extract_session_id(value: &Value) -> Option<String> {
    value
        .get("sessionId")
        .or_else(|| value.get("session_id"))
        .or_else(|| value.get("id"))
        .or_else(|| value.get("_meta").and_then(|meta| meta.get("sessionId")))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
}

/// One `session/update` notification projected to engine events. grok speaks
/// the same ACP update vocabulary qoder does, so the mapping is shared rather
/// than re-derived.
fn handle_session_update(
    core: &TurnCore,
    state: &mut TurnState,
    view: &mut TurnView,
    params: &Value,
) {
    match session_update_from_notification(params) {
        QoderSessionUpdate::AgentMessageChunk { text } => {
            core.dispatch_event(state, EngineEvent::Delta(text));
        }
        QoderSessionUpdate::AgentThoughtChunk { text } => {
            core.dispatch_event(state, EngineEvent::Thinking(text));
        }
        QoderSessionUpdate::ToolStarted {
            tool_id,
            tool_name,
            input,
        } => {
            view.tool_names.insert(tool_id, tool_name.clone());
            core.dispatch_event(state, super::tool_call_message(tool_name, input.as_ref()));
        }
        QoderSessionUpdate::ToolCompleted {
            tool_id,
            tool_name,
            output,
            error,
        } => {
            let name = tool_name
                .or_else(|| view.tool_names.get(&tool_id).cloned())
                .unwrap_or_else(|| "tool".to_string());
            let result = match (output, error) {
                (Some(output), _) => output,
                (None, Some(error)) => json!({ "text": error, "isError": true }),
                (None, None) => Value::Null,
            };
            core.dispatch_event(state, super::tool_result_patch(name, Some(&result)));
        }
        QoderSessionUpdate::Ignore => {}
    }
}

/// Park one ask as a question card. `dispatch_event` stores the very `input`
/// payload it emits, so the parked value carries both what the card renders
/// (`questions`) and the context `answer_frame` needs to rebuild the response
/// (`grokAcp.rpcId`). Returns `Some` when there is nothing to ask: a card with
/// no question can never be answered, and parking it would hold the CLI until
/// the prompt times out.
fn park_question(
    core: &TurnCore,
    state: &mut TurnState,
    rpc_id: &Value,
    params: &Value,
) -> Option<Value> {
    let questions = normalize_questions(params);
    if questions.is_empty() {
        return Some(jsonrpc_result_response(
            rpc_id,
            json!({ "outcome": DISMISS_OUTCOME }),
        ));
    }
    let request_id = jsonrpc_id_key(rpc_id).unwrap_or_else(|| rpc_id.to_string());
    core.dispatch_event(
        state,
        EngineEvent::Question {
            request_id,
            tool_use_id: params
                .get("toolCallId")
                .and_then(Value::as_str)
                .map(str::to_string),
            input: json!({
                "questions": questions,
                "grokAcp": { "rpcId": rpc_id },
            }),
        },
    );
    None
}

/// Build the JSON-RPC response frame that releases one parked grok ask.
/// `parked` is the `grokAcp` context stored with the question, `answers` the
/// frontend's map (question text → label, or labels for a multi-select).
/// Rejecting a malformed answer beats dropping it: the card stays answerable
/// instead of silently releasing the CLI with nothing.
pub fn answer_frame(parked: &Value, answers: Option<&Value>) -> Result<Value, String> {
    let id = parked
        .get("rpcId")
        .filter(|id| !id.is_null())
        .ok_or_else(|| "grok question answer context is missing the request id".to_string())?;
    Ok(jsonrpc_result_response(id, answer_outcome(answers)?))
}

/// The answer payload grok's protocol expects. `None` is the user dismissing
/// the card — the CLI is told to continue without answers, never left parked.
fn answer_outcome(answers: Option<&Value>) -> Result<Value, String> {
    let Some(answers) = answers else {
        return Ok(json!({ "outcome": DISMISS_OUTCOME }));
    };
    let map = answers.as_object().ok_or_else(|| {
        "grok question answers must be an object keyed by the question text".to_string()
    })?;
    for (question, choice) in map {
        let is_label = matches!(choice, Value::String(_));
        let is_labels =
            matches!(choice, Value::Array(labels) if labels.iter().all(Value::is_string));
        if !is_label && !is_labels {
            return Err(format!(
                "grok answer for question `{question}` must be a label or an array of labels"
            ));
        }
    }
    Ok(json!({ "outcome": ACCEPTED_OUTCOME, "answers": Value::Object(map.clone()) }))
}

/// Project grok's `questions` array onto the card contract (`QuestionSpec`):
/// `header` is a required short chip and grok sends none, so synthesise
/// `Q{n}`; `multiSelect` arrives as an explicit `null` for single-select asks
/// and must not reach the card as null. Options pass through untouched — their
/// `label`/`description`/`preview` are exactly what the card renders.
fn normalize_questions(params: &Value) -> Vec<Value> {
    params
        .get("questions")
        .and_then(Value::as_array)
        .map(|questions| {
            questions
                .iter()
                .enumerate()
                .map(|(index, question)| {
                    let header = question
                        .get("header")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|header| !header.is_empty())
                        .map(str::to_string)
                        .unwrap_or_else(|| format!("Q{}", index + 1));
                    json!({
                        "question": question
                            .get("question")
                            .and_then(Value::as_str)
                            .unwrap_or_default(),
                        "header": header,
                        "multiSelect": question
                            .get("multiSelect")
                            .and_then(Value::as_bool)
                            .unwrap_or(false),
                        "options": question
                            .get("options")
                            .filter(|options| options.is_array())
                            .cloned()
                            .unwrap_or_else(|| json!([])),
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

/// grok reports the turn's totals in the prompt result's `_meta`. Project them
/// onto the names the frontend's usage parser reads: it knows `totalTokens`,
/// `inputTokens` and `outputTokens`, but not grok's `cachedReadTokens` — an
/// unrecognized cache key reports zero cache hits.
fn prompt_usage(result: &Value) -> Option<Value> {
    let meta = result.get("_meta").filter(|meta| meta.is_object())?;
    let input = meta.get("inputTokens").and_then(Value::as_u64);
    let output = meta.get("outputTokens").and_then(Value::as_u64);
    let total = match meta.get("totalTokens").and_then(Value::as_u64) {
        Some(total) => total,
        None => input? + output?,
    };
    let mut usage = Map::new();
    usage.insert("totalTokens".to_string(), json!(total));
    if let Some(input) = input {
        usage.insert("inputTokens".to_string(), json!(input));
    }
    if let Some(output) = output {
        usage.insert("outputTokens".to_string(), json!(output));
    }
    if let Some(cached) = meta.get("cachedReadTokens").and_then(Value::as_u64) {
        usage.insert("cacheRead".to_string(), json!(cached));
    }
    Some(Value::Object(usage))
}

/// Terminal message precedence (mirrors qoder): the rpc error's message part,
/// then the CLI's stderr tail, then the raw error.
fn terminal_message(raw: String, stderr_buf: &Arc<Mutex<String>>) -> String {
    let bare = raw
        .strip_prefix("rpc:")
        .and_then(|rest| rest.split_once(':'))
        .map(|(_, message)| message.trim())
        .filter(|message| !message.is_empty());
    if let Some(message) = bare {
        return message.to_string();
    }
    let stderr_tail = stderr_buf
        .lock()
        .map(|tail| tail.trim().to_string())
        .unwrap_or_default();
    if !stderr_tail.is_empty() {
        return stderr_tail;
    }
    raw
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::plan_review;
    use thock_core::event_sink::{Emit, EventSink};
    use thock_engine_api::registry::{ChildEntry, ProcessRegistry};
    use thock_engine_api::turn::PlanStore as _;
    use std::sync::Mutex as StdMutex;

    /// Keeps the raw event JSON: parking is only observable through what the
    /// frontend receives and what the registry holds for the answer.
    struct CollectingEmitter(StdMutex<Vec<String>>);

    impl Emit for CollectingEmitter {
        fn emit_json(&self, _name: &str, raw_json: &str) {
            self.0.lock().unwrap().push(raw_json.to_string());
        }
    }

    fn test_core() -> (TurnCore, Arc<ProcessRegistry>, Arc<CollectingEmitter>) {
        let emitter = Arc::new(CollectingEmitter(StdMutex::new(Vec::new())));
        let registry = Arc::new(ProcessRegistry::default());
        // A virtual run: the entry exists before the driver task (which then
        // hands over its child's stdin) and carries the shared question map.
        registry.insert(
            "test-run".to_string(),
            ChildEntry {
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
            engine_id: "grok".to_string(),
            run_id: "test-run".to_string(),
            plans: None,
            followup: None,
        };
        (core, registry, emitter)
    }

    fn ask_params() -> Value {
        // The live shape: no `header`, and an explicit null `multiSelect`.
        json!({
            "sessionId": "s-1",
            "toolCallId": "call-1",
            "questions": [{
                "question": "Which drink?",
                "options": [
                    { "label": "Coffee", "description": "Espresso" },
                    { "label": "Tea", "description": "Green tea" },
                ],
                "multiSelect": null,
            }],
            "mode": "default",
        })
    }

    #[test]
    fn normalizes_questions_onto_the_card_contract() {
        let questions = normalize_questions(&ask_params());
        assert_eq!(
            questions,
            vec![json!({
                "question": "Which drink?",
                "header": "Q1",
                "multiSelect": false,
                "options": [
                    { "label": "Coffee", "description": "Espresso" },
                    { "label": "Tea", "description": "Green tea" },
                ],
            })]
        );
        // A protocol-sent header wins; multi-select and the first/second index
        // are honoured; an options-less question still renders an empty list.
        let questions = normalize_questions(&json!({
            "questions": [
                { "question": "a", "header": " Scope ", "multiSelect": true, "options": [] },
                { "question": "b" },
            ]
        }));
        assert_eq!(questions[0]["header"], json!("Scope"));
        assert_eq!(questions[0]["multiSelect"], json!(true));
        assert_eq!(questions[1]["header"], json!("Q2"));
        assert_eq!(questions[1]["options"], json!([]));
        assert!(normalize_questions(&json!({})).is_empty());
    }

    #[test]
    fn answer_frame_round_trips_the_request_id() {
        let parked = json!({ "rpcId": 7 });
        let answers = json!({ "Which drink?": "Coffee" });
        assert_eq!(
            answer_frame(&parked, Some(&answers)).unwrap(),
            json!({
                "jsonrpc": "2.0",
                "id": 7,
                "result": { "outcome": "accepted", "answers": { "Which drink?": "Coffee" } },
            })
        );
        // Multi-select answers ride as an array, and a string id round-trips
        // with its kind intact.
        let parked = json!({ "rpcId": "req-9" });
        let answers = json!({ "Which drinks?": ["Coffee", "Tea"] });
        let frame = answer_frame(&parked, Some(&answers)).unwrap();
        assert_eq!(frame["id"], json!("req-9"));
        assert_eq!(
            frame["result"]["answers"]["Which drinks?"],
            json!(["Coffee", "Tea"])
        );
        // The CLI accepts an accepted outcome with no answers at all.
        let frame = answer_frame(&json!({ "rpcId": 1 }), Some(&json!({}))).unwrap();
        assert_eq!(
            frame["result"],
            json!({ "outcome": "accepted", "answers": {} })
        );
    }

    #[test]
    fn answer_frame_dismisses_and_rejects_malformed_answers() {
        let parked = json!({ "rpcId": 3 });
        assert_eq!(
            answer_frame(&parked, None).unwrap(),
            json!({ "jsonrpc": "2.0", "id": 3, "result": { "outcome": "cancelled" } })
        );
        // A dismissal must never fail the command: the user just wants the
        // card gone, and `cancelled` is the protocol's way to say so.
        assert!(answer_frame(&json!({}), None).is_err());
        assert!(answer_frame(&json!({ "rpcId": 3 }), Some(&json!(["Coffee"]))).is_err());
        assert!(answer_frame(&parked, Some(&json!({ "Which drink?": 2 }))).is_err());
        assert!(answer_frame(&parked, Some(&json!({ "Which drink?": [1] }))).is_err());
    }

    /// The sink schedules its flush on the runtime, so this one needs a reactor.
    #[tokio::test]
    async fn parked_question_answers_through_the_registry_context() {
        let (core, registry, emitter) = test_core();
        let mut state = TurnState::new(None);
        assert!(park_question(&core, &mut state, &json!(7), &ask_params()).is_none());
        let parked = registry
            .get("test-run")
            .unwrap()
            .questions
            .lock()
            .unwrap()
            .get("7")
            .cloned()
            .expect("the ask stays parked until the user answers");
        // The card payload the frontend renders, plus the context the answer
        // command reads (`input.get("grokAcp")`).
        assert_eq!(
            parked["questions"],
            json!(normalize_questions(&ask_params()))
        );
        // The sink batches; flush first or the event would still be pending.
        core.sink.flush();
        let emitted = emitter.0.lock().unwrap().join(" ");
        assert!(emitted.contains("\"question\"") && emitted.contains("\"grokAcp\""));
        let acp = parked.get("grokAcp").unwrap();
        let frame = answer_frame(acp, Some(&json!({ "Which drink?": "Tea" }))).unwrap();
        assert_eq!(frame["id"], json!(7));
        assert_eq!(frame["result"]["answers"]["Which drink?"], json!("Tea"));
        // An ask with nothing to render answers itself instead of parking a
        // card the CLI would wait on until the prompt times out.
        assert!(park_question(&core, &mut state, &json!(8), &json!({ "questions": [] })).is_some());
        assert_eq!(
            registry
                .get("test-run")
                .unwrap()
                .questions
                .lock()
                .unwrap()
                .len(),
            1
        );
    }

    /// Archivio dei piani in memoria (l'archivio vero, sulla tabella
    /// `plan_reviews`, sta nell'host): revisione = massima + 1, e scadono
    /// solo le revisioni ancora aperte, come `plan_review::expire_reviews`.
    #[derive(Default)]
    struct MemoryPlanStore(StdMutex<HashMap<(String, i64), plan_review::PlanStatus>>);

    impl MemoryPlanStore {
        fn status(&self, plan_id: &str, revision: i64) -> Option<plan_review::PlanStatus> {
            self.0.lock().unwrap().get(&(plan_id.to_string(), revision)).copied()
        }
    }

    impl thock_engine_api::turn::PlanStore for MemoryPlanStore {
        fn record_review(&self, review: &plan_review::PlanReview) -> Result<i64, String> {
            let mut rows = self.0.lock().unwrap();
            let revision = rows
                .keys()
                .filter(|(plan_id, _)| *plan_id == review.plan_id)
                .map(|(_, revision)| *revision)
                .max()
                .unwrap_or(0)
                + 1;
            rows.insert((review.plan_id.clone(), revision), review.status);
            Ok(revision)
        }

        fn expire_reviews(&self, parked: &[(String, i64)]) -> Result<Vec<(String, i64)>, String> {
            let mut rows = self.0.lock().unwrap();
            let mut expired = Vec::new();
            for key in parked {
                if let Some(status) = rows.get_mut(key) {
                    if matches!(
                        status,
                        plan_review::PlanStatus::Draft
                            | plan_review::PlanStatus::AwaitingReview
                            | plan_review::PlanStatus::Submitting
                            | plan_review::PlanStatus::Deferred
                    ) {
                        *status = plan_review::PlanStatus::Expired;
                        expired.push(key.clone());
                    }
                }
            }
            Ok(expired)
        }
    }

    /// A parked plan review must expire when its run settles: the native
    /// exit_plan_mode request is gone with the child, so the record flips to
    /// `expired` and the frontend is told (P1 wrap-up duty, PRD §8 line of defense 3).
    #[tokio::test]
    async fn settle_parked_expires_plan_reviews_under_every_run_key() {
        let review = plan_review::PlanReview {
            plan_id: "plan-1".into(),
            engine: "grok".into(),
            session_id: "s-1".into(),
            workspace_path: "/tmp/ws".into(),
            run_id: Some("test-run".into()),
            revision: 0,
            title: "Plan".into(),
            content: "# Steps".into(),
            content_hash: plan_review::content_hash("# Steps"),
            complete: true,
            review_kind: plan_review::PlanReviewKind::NativeRequest,
            native_plan_id: Some("7".into()),
            exec_permission: "plan".into(),
            status: plan_review::PlanStatus::AwaitingReview,
            execution: plan_review::PlanExecution::NotStarted,
            decision: None,
            decision_intent_at: None,
            applied_at: None,
            created_at: 0,
            updated_at: 0,
            superseded_by: None,
        };
        let store = Arc::new(MemoryPlanStore::default());
        let revision = store.record_review(&review).unwrap();
        let (mut core, registry, emitter) = test_core();
        core.plans = Some(store.clone());
        let mut state = TurnState::new(None);
        // Park the review under the run-id key exactly as the reader's
        // PlanReviewReady dispatch does (revision injected at the top level).
        registry
            .get("test-run")
            .unwrap()
            .plans
            .lock()
            .unwrap()
            .insert("plan-1".to_string(), json!({ "revision": revision, "route": "stdin" }));
        settle_parked(&core, &mut state, [Some("test-run".to_string()), None, None]);
        assert!(
            registry
                .get("test-run")
                .unwrap()
                .plans
                .lock()
                .unwrap()
                .is_empty(),
            "the parked context leaves the registry with the run"
        );
        assert_eq!(store.status("plan-1", revision), Some(plan_review::PlanStatus::Expired));
        core.sink.flush();
        let emitted = emitter.0.lock().unwrap().join(" ");
        assert!(emitted.contains("plan_review_settled") && emitted.contains("expired"));
    }

    /// The same settle call still drains pending question cards first and is
    /// a strict no-op for a run with nothing parked — the kimi path only ever
    /// exercises this branch.
    #[tokio::test]
    async fn settle_parked_keeps_the_question_contract_and_no_ops_when_empty() {
        let (mut core, registry, emitter) = test_core();
        core.engine_id = "kimi".into();
        let mut state = TurnState::new(None);
        assert!(park_question(&core, &mut state, &json!(7), &ask_params()).is_none());
        settle_parked(&core, &mut state, [Some("test-run".to_string()), None, None]);
        assert!(
            registry
                .get("test-run")
                .unwrap()
                .questions
                .lock()
                .unwrap()
                .is_empty(),
            "the ask is drained by the settle, not left parked"
        );
        core.sink.flush();
        assert!(emitter.0.lock().unwrap().join(" ").contains("question_settled"));
        // Nothing parked, no db: settling again must not emit or fail.
        settle_parked(&core, &mut state, [Some("test-run".to_string()), None, None]);
    }

    #[test]
    fn session_id_comes_from_the_handshake_shape_grok_returns() {
        // `session/new` (live): top level. `session/load` (live): only
        // `_meta.sessionId`, and that one is what later resumes must send.
        assert_eq!(
            extract_session_id(&json!({ "sessionId": "s-new", "models": {} })),
            Some("s-new".to_string())
        );
        assert_eq!(
            extract_session_id(&json!({ "_meta": { "sessionId": "s-loaded" } })),
            Some("s-loaded".to_string())
        );
        assert_eq!(extract_session_id(&json!({ "session_id": " " })), None);
    }

    /// A scripted `grok agent stdio`: it logs what it receives and answers.
    #[cfg(unix)]
    async fn compact_turn(session: Option<&str>, load: &str, answer: &str) -> (String, String) {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("grok-compact-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let (bin, log) = (dir.join("grok"), dir.join("log"));
        std::fs::write(
            &bin,
            format!(
                r#"#!/bin/sh
while IFS= read -r line; do
  printf '%s\n' "$line" >> '{}'
  id=$(printf '%s' "$line" | sed -n 's/.*"id":\([0-9]*\).*/\1/p')
  case "$line" in
    *'"initialize"'*) body='"result":{{}}' ;;
    *'"session/load"'*) body='{load}' ;;
    *compact_conversation*)
      echo '{{"jsonrpc":"2.0","method":"session/update","params":{{"sessionId":"s-1","update":{{"sessionUpdate":"agent_message_chunk","content":{{"type":"text","text":"SUMMARY"}}}}}}}}'
      body='{answer}' ;;
    *) body='"result":{{"sessionId":"other"}}' ;;
  esac
  printf '{{"jsonrpc":"2.0","id":%s,%s}}\n' "$id" "$body"
done
"#,
                log.display()
            ),
        )
        .unwrap();
        std::fs::set_permissions(&bin, std::fs::Permissions::from_mode(0o755)).unwrap();
        let (core, _registry, emitter) = test_core();
        let req = SendRequest {
            session_id: session.map(str::to_string),
            workspace: dir.clone(),
            prompt: "/compact".to_string(),
            prompt_contributions: Vec::new(),
            native_compact: true,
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
        let built = BuiltCommand {
            command: Command::new(&bin),
            stdin_payload: None,
            keep_stdin_open: false,
            cleanup_files: Vec::new(),
            mcp_restore: None,
            preassigned_session_id: None,
        };
        let killed = Arc::new(AtomicBool::new(false));
        run_acp_turn(core, req, built, killed, 4_000_000_099, &thock_acp::dialect::NativeDialect).await;
        let sent = std::fs::read_to_string(&log).unwrap_or_default();
        std::fs::remove_dir_all(&dir).unwrap();
        let events = emitter.0.lock().unwrap().join("\n");
        (sent, events)
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_compaction_uses_the_method_of_grok() {
        let loaded = r#""result":{"_meta":{"sessionId":"s-1"}}"#;
        let (sent, events) = compact_turn(Some("s-1"), loaded, r#""result":{}"#).await;
        let asked = sent.lines().find(|line| line.contains("compact_conversation")).unwrap();
        let asked: Value = serde_json::from_str(asked).unwrap();
        assert_eq!(asked["method"], "_x.ai/compact_conversation");
        assert_eq!(asked["params"], json!({ "sessionId": "s-1" }));
        assert!(!sent.contains("session/prompt"), "{sent}");
        assert!(events.contains(r#""done""#) && !events.contains("SUMMARY"), "{events}");
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_compaction_that_cannot_be_made_is_an_error() {
        let loaded = r#""result":{"_meta":{"sessionId":"s-1"}}"#;
        let refused = r#""error":{"code":-32601,"message":"Method not found"}"#;
        let (_, events) = compact_turn(Some("s-1"), loaded, refused).await;
        assert!(events.contains("Method not found"), "{events}");
        // A chat the CLI no longer has is not replaced by an empty one.
        let gone = r#""error":{"code":-32000,"message":"no such session"}"#;
        let (sent, events) = compact_turn(Some("s-1"), gone, r#""result":{}"#).await;
        assert!(events.contains("no such session") && !sent.contains("session/new"), "{sent}{events}");
        let (sent, events) = compact_turn(None, loaded, r#""result":{}"#).await;
        assert!(events.contains("nothing to sum up") && sent.is_empty(), "{sent}{events}");
    }
}
