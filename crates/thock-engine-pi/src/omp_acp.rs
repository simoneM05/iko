//! ACP plan-session driver for OMP 18.0.11 (PRD §5-OMP primary approach, highest-priority engine).
//!
//! All protocol facts come from the locally installed source
//! (npm package `@oh-my-pi/pi-coding-agent`) and
//! p0-evidence-plan-approval-2026-09-24.md §OMP:
//! - Entry: `omp --mode acp` (src/cli/flag-tables.ts:123-127; the `omp acp`
//!   subcommand is equivalent, src/commands/acp.ts:30-33). A bare `--plan <value>` is the plan
//!   **model role** flag, not a mode switch (args.ts:187-217 comment).
//! - initialize's clientCapabilities **must declare elicitation.form**
//!   (pi-utils/src/acp/protocol.ts:150): OMP checks this declaration before approval and
//!   **silently auto-approves when it is missing** (acp-agent.ts:2006-2007
//!   `if (!supportsForm) return true;`). Self-check before startup; fail-closed if missing.
//! - session/new {cwd, mcpServers} → session/set_mode {modeId:"plan"}
//!   (acp-agent.ts:95; plan.enabled defaults to true,
//!   settings-schema.ts:4766-4770; a failed set_mode returns an rpc error).
//! - Model/effort are passed via the ACP config protocol: session/set_config_option
//!   {configId:"model"|"thinking", value} (acp-agent.ts:763-813),
//!   keeping the user's choice, never forcing a downgrade.
//! - After the model writes xd://propose, the proposal handler blocks on
//!   the Promise of `unstable_createElicitation` (wire method
//!   `elicitation/create`, pi-utils/src/acp/connection.ts:109-111;
//!   blocking points acp-agent.ts:360-377, resolve.ts:297-311). The elicitation carries only
//!   **a 12-line preview** (acp-agent.ts:2009-2013), never treated as the body; the body is the on-disk
//!   plan file local://<slug>-plan.md (approved-plan.ts:156-187).
//! - Approval frame: only an elicitation select answer strictly equal to "Approve and execute"
//!   approves (acp-agent.ts:97-98,2021); cancel/dismiss/timeout all fall into refine
//!   semantics and **never authorize** (acp-agent.ts:2018-2021). After approval, the same prompt
//!   turn returns the tool result and keeps executing (acp-agent.ts:1918-1941).
//! - Resume: planModeState/proposal handler are memory-only, session/load does not re-register them
//!   (acp-agent.ts:670-736 vs 1844-1866), so the approval point cannot survive a restart; resume
//!   requests are rejected outright.
//!
//! Whitelisted plan-file reads: restricted to the OMP session artifacts directory
//! (~/.omp/agent/sessions/<encoded cwd>/<timestamp>_<sessionId>/local/,
//! session-manager.ts:109-112 + session-paths.ts:62-95 + dirs.ts:567-574,
//! 871-874), rejecting symlink escapes, 1 MiB size cap, content_hash computed after reading.
//! The final plan-file choice binds this proposal to the body version via "first 12 lines of the file == elicitation preview";
//! on mismatch, fail-closed (PRD §5-OMP.3).

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::SystemTime;

use serde_json::{json, Map, Value};

use crate::engine::plan_review::{self, PlanExecution, PlanReview, PlanReviewKind, PlanStatus};
use crate::engine::qoder_session::{
    answer_agent_request, initialize_params, jsonrpc_id_key, jsonrpc_result_response,
    session_update_from_notification, spawn_piped_acp, teardown, AcpLine, AcpProcess,
    QoderSessionUpdate, PROMPT_TIMEOUT, RPC_HANDSHAKE_TIMEOUT, SESSION_NEW_TIMEOUT,
};
use crate::engine::{
    cleanup_staged_files, BuiltCommand, EngineEvent, SendRequest, TurnCore, TurnState,
    VirtualRunGuard,
};

/// Approve option label of the elicitation select; OMP checks strict equality
/// (acp-agent.ts:97 `const APPROVE_OPTION = "Approve and execute";`,
/// :2021 `return value === APPROVE_OPTION;`). Any drift in the wording = falls into refine.
const APPROVE_OPTION: &str = "Approve and execute";
/// Refine option label (acp-agent.ts:98). ACP feedback is only this binary signal with no text
/// carrier; the user's feedback text is kept in the review record and cannot go into the reply frame.
const REFINE_OPTION: &str = "Refine plan";
/// Wire method through which OMP plan proposals arrive (pi-utils/src/acp/connection.ts:109-111).
const ELICITATION_METHOD: &str = "elicitation/create";
/// ACP plan mode id (acp-agent.ts:95 `const ACP_PLAN_MODE_ID = "plan";`).
const PLAN_MODE_ID: &str = "plan";
/// Cap on full plan-file reads (a safety bound set by the adapter; OMP itself has no length limit).
const MAX_PLAN_BYTES: usize = 1024 * 1024;

/// Controlled rejection reason for resume requests (shared by the build_command and driver double check).
pub(crate) const RESUME_REFUSAL: &str = "OMP ACP plan sessions must start from a brand-new session: the approval point (planModeState and the proposal handler) is in-memory only and session/load does not re-register it (acp-agent.ts:670-736 vs 1844-1866), so a resumed session has no verifiable human checkpoint. Start a new session to make a plan request.";

/// Per-turn projection state: whole-turn billed usage from the prompt result, the current real context usage and window
/// pushed by `usage_update`, and the tool_call name patch table.
#[derive(Default)]
pub(crate) struct TurnView {
    pub(crate) last_usage: Option<Value>,
    pub(crate) context_usage: Option<Value>,
    pub(crate) tool_names: HashMap<String, String>,
    pub(crate) context_window: Option<i64>,
}

/// Drive one send as an OMP ACP plan-mode turn. Settle contract mirrors
/// grok_acp::run_acp_turn: parked question cards and plan reviews settle/expire first, then the terminal
/// event is sent, and finally the registry is cleaned by run/session key. Interrupt semantics match grok:
/// when killed, partial output is committed as a normal turn end.
pub async fn run_acp_turn(
    core: TurnCore,
    req: SendRequest,
    built: BuiltCommand,
    killed: Arc<AtomicBool>,
    virtual_pid: u32,
) {
    let BuiltCommand {
        mut command,
        cleanup_files,
        mcp_restore,
        ..
    } = built;
    let mut state = TurnState::new(None);
    let mut view = TurnView::default();
    // Abort-safe backstop (same as grok): registry keys must not leak when the task aborts/panics.
    let _registry_guard =
        VirtualRunGuard::new(Arc::clone(&core.registry), core.run_id.clone(), virtual_pid);
    let result = if req.session_id.is_some() {
        // Belt and braces: build_command already rejects before spawn; even if that defense is bypassed,
        // a plan must never run in a resumed session that has no human wait point.
        Err(RESUME_REFUSAL.to_string())
    } else {
        turn_inner(&core, &mut state, &mut view, &req, &mut command, &killed).await
    };
    // Parked interactions die with the run: first settle question cards and expire parked plan reviews
    // (contract §wrap-up duty: once per registry key), then send the terminal event; after the terminal event, dispatch
    // is dropped by the monotonic guard. Resume is already rejected, so the only registry keys are run_id and the
    // post-handshake native session id.
    for key in [state.native_session_id.clone(), Some(core.run_id.clone())]
        .into_iter()
        .flatten()
    {
        for request_id in core.registry.take_questions(&key) {
            core.dispatch_event(&mut state, EngineEvent::QuestionSettled { request_id });
        }
        thock_engine_api::turn::expire_parked_plans(&core, &mut state, &key);
    }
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
    if let Some(session_id) = state.native_session_id.clone() {
        core.registry.remove_if_pid(&session_id, virtual_pid);
    }
    core.sink.flush();
    if let Some(restore) = mcp_restore {
        restore.restore();
    }
    cleanup_staged_files(&cleanup_files);
}

async fn turn_inner(
    core: &TurnCore,
    state: &mut TurnState,
    view: &mut TurnView,
    req: &SendRequest,
    command: &mut tokio::process::Command,
    killed: &Arc<AtomicBool>,
) -> Result<(), String> {
    let mut spawned = spawn_piped_acp(command, &core.engine_id, &req.workspace)?;
    // Approval frames are written back through this stdin in the registry (the route:"stdin" path of
    // respond_plan_review), so it must be attached before the handshake.
    core.registry
        .set_stdin(&core.run_id, Arc::clone(&spawned.acp.stdin));
    let result = handshake_and_prompt(&mut spawned.acp, core, state, view, req, killed).await;
    // ACP is a resident-session protocol: the CLI stays alive after the prompt reply, so every exit path tears down the tree.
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
) -> Result<(), String> {
    // P0 critical safety fact: OMP hands plan approval to the client only when the client declares elicitation.form,
    // otherwise it silently auto-approves (acp-agent.ts:2006-2007). Self-check after construction;
    // if missing, fail-closed before any session action.
    let init = omp_initialize_params();
    if !elicitation_form_declared(&init) {
        return Err(
            "OMP ACP handshake is missing the clientCapabilities.elicitation.form declaration: without it OMP silently auto-approves plans (acp-agent.ts:2006-2007), so startup is refused (fail closed)"
                .to_string(),
        );
    }
    acp.routed(
        "initialize",
        init,
        RPC_HANDSHAKE_TIMEOUT,
        killed,
        None,
        &mut |_| None,
    )
    .await?;
    let cwd = req.workspace.to_string_lossy().to_string();
    let session_result = acp
        .routed(
            "session/new",
            json!({ "cwd": cwd, "mcpServers": req.acp_servers() }),
            SESSION_NEW_TIMEOUT,
            killed,
            None,
            &mut |_| None,
        )
        .await?;
    let session_id = extract_session_id(&session_result)
        .ok_or_else(|| "OMP session/new did not return a sessionId".to_string())?;
    if !plan_mode_advertised(&session_result) {
        return Err(
            "The OMP session does not offer plan mode (plan.enabled is off), so human plan approval is unavailable".to_string(),
        );
    }
    core.dispatch_event(state, EngineEvent::SessionId(session_id.clone()));
    // Model/effort go through the ACP config protocol (acp-agent.ts:763-813
    // setSessionConfigOption's MODEL/THINKING_CONFIG_ID), passing the user's choice
    // as is: no forced downgrade to smol; unknown values make the CLI error out and fail before the prompt.
    if let Some(model) = req
        .model
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        acp.routed(
            "session/set_config_option",
            json!({ "sessionId": session_id, "configId": "model", "value": model }),
            RPC_HANDSHAKE_TIMEOUT,
            killed,
            None,
            &mut |_| None,
        )
        .await
        .map_err(|error| format!("OMP could not apply the selected model `{model}`: {error}"))?;
    }
    if let Some(effort) = req
        .effort
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        acp.routed(
            "session/set_config_option",
            json!({ "sessionId": session_id, "configId": "thinking", "value": effort }),
            RPC_HANDSHAKE_TIMEOUT,
            killed,
            None,
            &mut |_| None,
        )
        .await
        .map_err(|error| format!("OMP could not apply the reasoning effort `{effort}`: {error}"))?;
    }
    // Prompt only after set_mode succeeds (P0: plan.enabled defaults to true; when disabled this returns an
    // "Unsupported ACP mode" error and we fail outright instead of falling back to a normal session).
    acp.routed(
        "session/set_mode",
        json!({ "sessionId": session_id, "modeId": PLAN_MODE_ID }),
        RPC_HANDSHAKE_TIMEOUT,
        killed,
        None,
        &mut |_| None,
    )
    .await
    .map_err(|error| format!("OMP could not enter plan mode: {error}"))?;

    let blocks = prompt_blocks(&req.prompt, &req.images, &req.workspace)?;
    let workspace = req.workspace.clone();
    let result = {
        let mut router = |line: &AcpLine| match line {
            AcpLine::Notification { method, params } if method == "session/update" => {
                handle_session_update(core, state, view, params);
                None
            }
            // The plan-proposal elicitation belongs to the approval core: park it and wait for
            // respond_plan_review to write the frame back via the registry stdin. Never answer on the user's behalf here:
            // cancel/timeout/dismiss are not approval (acp-agent.ts:2018-2021).
            AcpLine::AgentRequest { id, method, params }
                if method == ELICITATION_METHOD && is_plan_approval_elicitation(params) =>
            {
                park_plan_review(core, state, &workspace, &session_id, id, params)
            }
            // Other elicitations inside the plan session (the ask tool's select/confirm/
            // input) have no approval semantics; the ACP plan transport is not wired to the normal question channel yet, so
            // close the dialog with cancel semantics and the CLI continues as "user ignored" (same as dismiss, never counts as
            // approval).
            AcpLine::AgentRequest { id, method, .. } if method == ELICITATION_METHOD => {
                Some(jsonrpc_result_response(id, json!({ "action": "cancel" })))
            }
            AcpLine::AgentRequest { id, method, params } => {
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
    finalize_turn_usage(core, state, view, &result);
    Ok(())
}

// ==================== Handshake and capability self-check ====================

/// OMP initialize params: shared pipeline params + elicitation.form declaration
/// (ClientCapabilities.elicitation.form in protocol.ts:150).
pub(crate) fn omp_initialize_params() -> Value {
    let mut params = initialize_params();
    params["clientCapabilities"]["elicitation"] = json!({ "form": {} });
    params
}

/// Pre-start self-check: OMP silently auto-approves without the form declaration, so a missing declaration must fail.
pub(crate) fn elicitation_form_declared(params: &Value) -> bool {
    params
        .get("clientCapabilities")
        .and_then(|caps| caps.get("elicitation"))
        .and_then(|elic| elic.get("form"))
        .is_some_and(|form| !form.is_null())
}

/// Whether session/new's modes.availableModes includes plan (acp-agent.ts:
/// 1827-1837: only offered when plan.enabled). When modes is missing, defer to the real result of
/// set_mode (no fabricated fields).
fn plan_mode_advertised(session_result: &Value) -> bool {
    session_result
        .get("modes")
        .and_then(|modes| modes.get("availableModes"))
        .and_then(Value::as_array)
        .map(|modes| {
            modes
                .iter()
                .any(|mode| mode.get("id").and_then(Value::as_str) == Some(PLAN_MODE_ID))
        })
        .unwrap_or(true)
}

pub(crate) fn extract_session_id(value: &Value) -> Option<String> {
    value
        .get("sessionId")
        .or_else(|| value.get("session_id"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
}

/// ACP prompt content blocks: text plus base64 image blocks (OMP declares
/// promptCapabilities.image=true, acp-agent.ts:668-673).
pub(crate) fn prompt_blocks(text: &str, images: &[String], workspace: &Path) -> Result<Vec<Value>, String> {
    let mut blocks = vec![json!({ "type": "text", "text": text })];
    for raw in images {
        let (mime, base64) = crate::engine::images::load_image(raw, workspace)?;
        blocks.push(json!({
            "type": "image",
            "data": base64,
            "mimeType": mime,
        }));
    }
    Ok(blocks)
}

// ==================== Elicitation detection and approval frames ====================

/// Strictly detect a plan-approval elicitation: mode=form and the enum of the value property is exactly
/// the two plan options (form wrapper at acp-agent.ts:354-365 + :2015's
/// enum:[APPROVE_OPTION, REFINE_OPTION]). The ask tool's elicitation (a different
/// schema) does not fall into this branch.
fn is_plan_approval_elicitation(params: &Value) -> bool {
    if params.get("mode").and_then(Value::as_str) != Some("form") {
        return false;
    }
    let Some(enum_values) = params
        .get("requestedSchema")
        .and_then(|schema| schema.get("properties"))
        .and_then(|props| props.get("value"))
        .and_then(|value| value.get("enum"))
        .and_then(Value::as_array)
    else {
        return false;
    };
    enum_values.len() == 2
        && enum_values
            .iter()
            .any(|value| value.as_str() == Some(APPROVE_OPTION))
        && enum_values
            .iter()
            .any(|value| value.as_str() == Some(REFINE_OPTION))
}

/// The approve/refine reply frames, reconstructed exactly from acp-agent.ts's elicitation handling code:
/// elicitFormFromAcpClient reads the form result as `content.value` (:375-379),
/// and approval is the strict equality `value === "Approve and execute"` (:2021). The frame's
/// result shape is CreateElicitationResponse
/// (pi-utils/src/acp/protocol.ts:440-443:
/// `{action:"accept", content:{...}}`).
fn approval_frames(rpc_id: &Value) -> Value {
    json!({
        "approve": jsonrpc_result_response(rpc_id, json!({
            "action": "accept",
            "content": { "value": APPROVE_OPTION },
        })),
        "changes": jsonrpc_result_response(rpc_id, json!({
            "action": "accept",
            "content": { "value": REFINE_OPTION },
        })),
    })
}

/// Parses the elicitation message:
/// `Approve plan "<title>" and start implementation?\n\n<first-12-line preview><\n…?>`
/// (acp-agent.ts:2009-2013). Returns (title, preview text).
fn parse_approval_message(message: &str) -> Option<(String, String)> {
    let rest = message.strip_prefix("Approve plan \"")?;
    let (title, after) = rest.split_once("\" and start implementation?")?;
    let title = title.trim();
    if title.is_empty() {
        return None;
    }
    let preview = after.strip_prefix("\n\n").unwrap_or(after);
    Some((title.to_string(), preview.to_string()))
}

/// Binds the file body to the elicitation preview verbatim: preview = first 12 lines join("\n"),
/// with "\n…" appended when there are more than 12 lines (acp-agent.ts:2010-2012). The ellipsis semantics
/// are checked in both directions; on mismatch it is not this proposal's body.
fn preview_matches(content: &str, preview: &str) -> bool {
    let (preview_body, had_ellipsis) = match preview.strip_suffix("\n…") {
        Some(body) => (body, true),
        None => (preview, false),
    };
    let lines: Vec<&str> = content.split('\n').collect();
    let head = lines
        .iter()
        .take(12)
        .copied()
        .collect::<Vec<_>>()
        .join("\n");
    head == preview_body && (lines.len() > 12) == had_ellipsis
}

// ==================== Plan-file whitelist location and reading ====================

/// Candidate OMP session root directories (pi-utils/dirs.ts:567-574 getAgentDir, :871-874
/// getSessionsDir): PI_CODING_AGENT_DIR overrides the agent directory directly; in the default layout,
/// when XDG_DATA_HOME/omp exists the agent/ prefix is flattened (dirs.ts:336-372);
/// otherwise ~/.<PI_CONFIG_DIR=.omp>/agent/sessions. The profile layout
/// (profiles/<name>/agent) is not covered: not found means fail-closed.
fn omp_sessions_roots() -> Vec<PathBuf> {
    if let Some(agent_dir) = std::env::var("PI_CODING_AGENT_DIR")
        .ok()
        .filter(|value| !value.trim().is_empty())
    {
        return vec![PathBuf::from(agent_dir).join("sessions")];
    }
    let mut roots = Vec::new();
    if let Some(xdg) = std::env::var("XDG_DATA_HOME")
        .ok()
        .filter(|value| !value.trim().is_empty())
    {
        let flattened = PathBuf::from(xdg).join("omp");
        if flattened.is_dir() {
            roots.push(flattened.join("sessions"));
        }
    }
    if let Some(home) = std::env::var_os("HOME") {
        let config = std::env::var("PI_CONFIG_DIR").unwrap_or_else(|_| ".omp".to_string());
        roots.push(
            PathBuf::from(home)
                .join(config)
                .join("agent")
                .join("sessions"),
        );
    }
    roots
}

/// The fs-free part of path.resolve: make absolute + normalize `.`/`..`.
fn normalize_absolute(path: &Path) -> PathBuf {
    let absolute = if path.is_absolute() {
        path.to_path_buf()
    } else {
        std::env::current_dir()
            .unwrap_or_else(|_| PathBuf::from("."))
            .join(path)
    };
    let mut normalized = PathBuf::new();
    for component in absolute.components() {
        match component {
            std::path::Component::CurDir => {}
            std::path::Component::ParentDir => {
                normalized.pop();
            }
            other => normalized.push(other.as_os_str()),
        }
    }
    normalized
}

/// resolveEquivalentPath (pi-utils/dirs.ts:153-157): realpath, falling back to
/// the resolved path as is on failure.
fn realpath_or(path: &Path) -> PathBuf {
    std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf())
}

/// encodeRelativeSessionDirName (session-paths.ts:41-44).
fn encode_relative(prefix: &str, rel: &Path) -> String {
    let encoded = rel.to_string_lossy().replace(['/', '\\', ':'], "-");
    if encoded.is_empty() {
        prefix.to_string()
    } else if prefix.ends_with('-') {
        format!("{prefix}{encoded}")
    } else {
        format!("{prefix}-{encoded}")
    }
}

/// encodeLegacyAbsoluteSessionDirName (session-paths.ts:36-39).
fn encode_legacy(resolved: &Path) -> String {
    let text = resolved.to_string_lossy();
    let without_root = text.trim_start_matches(['/', '\\']);
    format!("--{}--", without_root.replace(['/', '\\', ':'], "-"))
}

/// getDefaultSessionDirName (session-paths.ts:62-95): home-relative -> `-…`,
/// tmp-relative -> `-tmp-…`, otherwise the legacy absolute-path encoding. Prefix comparison uses canonical
/// (realpath), the legacy name uses resolved (not realpath, matching upstream).
fn encode_session_dir_name(
    canonical: &Path,
    home: Option<&Path>,
    tmp: &Path,
    legacy_basis: &Path,
) -> String {
    if let Some(home) = home {
        if let Ok(rel) = canonical.strip_prefix(home) {
            return encode_relative("-", rel);
        }
    }
    if let Ok(rel) = canonical.strip_prefix(tmp) {
        return encode_relative("-tmp", rel);
    }
    encode_legacy(legacy_basis)
}

pub(crate) fn session_dir_name(workspace: &Path) -> String {
    let resolved = normalize_absolute(workspace);
    let canonical = realpath_or(&resolved);
    let home = std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
        .map(|home| realpath_or(&normalize_absolute(&home)));
    let tmp = realpath_or(&std::env::temp_dir());
    encode_session_dir_name(&canonical, home.as_deref(), &tmp, &resolved)
}

/// Candidate local:// root directories of a session: `<root>/<encoded cwd>/<timestamp>_<sessionId>/local`.
/// artifacts dir = session file minus .jsonl (session-manager.ts:109-112
/// artifactsDirectoryFor), local root = artifactsDir/local
/// (internal-urls/local-protocol.ts:243-251).
fn session_local_roots(roots: &[PathBuf], workspace: &Path, session_id: &str) -> Vec<PathBuf> {
    let mut locals = Vec::new();
    let dir_name = session_dir_name(workspace);
    let suffix = format!("_{session_id}");
    for root in roots {
        let parent = root.join(&dir_name);
        let Ok(entries) = std::fs::read_dir(&parent) else {
            continue;
        };
        for entry in entries.flatten() {
            let name = entry.file_name();
            let Some(name) = name.to_str() else {
                continue;
            };
            if !name.ends_with(&suffix) || name.ends_with(".jsonl") {
                continue;
            }
            let local = entry.path().join("local");
            if local.is_dir() {
                locals.push(local);
            }
        }
    }
    locals
}

/// Sanitization rules of approved-plan.ts normalizePlanTitle (:21-46). The elicitation
/// title is already sanitized output; recomputing it defensively keeps the built file name whitelist-valid.
fn sanitize_title(title: &str) -> String {
    let trimmed = title.trim();
    let without_ext = if trimmed.len() >= 3 && trimmed.to_ascii_lowercase().ends_with(".md") {
        &trimmed[..trimmed.len() - 3]
    } else {
        trimmed
    };
    let mut out = String::new();
    let mut last_dash = false;
    for ch in without_ext.chars() {
        if ch.is_whitespace() {
            if !last_dash && !out.is_empty() {
                out.push('-');
                last_dash = true;
            }
        } else if ch.is_ascii_alphanumeric() || ch == '_' || ch == '-' {
            out.push(ch);
            last_dash = ch == '-';
        }
    }
    out.trim_matches('-').to_string()
}

/// planSlugFromSupplied (approved-plan.ts:117-126): sanitize the title, then strip a trailing
/// `-plan` (case-insensitive); an empty result falls back to the sanitized title itself.
fn slug_from_title(title: &str) -> Option<String> {
    let sanitized = sanitize_title(title);
    if sanitized.is_empty() {
        return None;
    }
    let lower = sanitized.to_ascii_lowercase();
    let slug = lower
        .strip_suffix("-plan")
        .map(|stem| sanitized[..stem.len()].to_string())
        .filter(|stem| !stem.is_empty());
    Some(slug.unwrap_or(sanitized))
}

/// Candidate plan-file names, ordered like resolveApprovedPlan
/// (approved-plan.ts:156-187): slug-derived -> the non-scanned state path PLAN.md ->
/// scanned *plan.md newest to oldest (/plan\.md$/i of #listAcpLocalPlanFiles,
/// acp-agent.ts:1969-1988) -> PLAN.md fallback. Deduplicated, order preserved.
fn plan_candidate_names(local_root: &Path, slug: Option<&str>) -> Vec<String> {
    let mut names: Vec<String> = Vec::new();
    if let Some(slug) = slug {
        names.push(format!("{slug}-plan.md"));
    }
    let mut scanned: Vec<(String, SystemTime)> = std::fs::read_dir(local_root)
        .map(|entries| {
            entries
                .flatten()
                .filter_map(|entry| {
                    let name = entry.file_name().to_string_lossy().into_owned();
                    let is_plan = name.to_ascii_lowercase().ends_with("plan.md");
                    let is_file = entry.file_type().map(|kind| kind.is_file()).unwrap_or(false);
                    if is_plan && is_file {
                        let mtime = entry
                            .metadata()
                            .and_then(|meta| meta.modified())
                            .unwrap_or(SystemTime::UNIX_EPOCH);
                        Some((name, mtime))
                    } else {
                        None
                    }
                })
                .collect()
        })
        .unwrap_or_default();
    scanned.sort_by(|left, right| right.1.cmp(&left.1));
    let scanned_names: Vec<String> = scanned.into_iter().map(|(name, _)| name).collect();
    if !scanned_names.iter().any(|name| name == "PLAN.md") {
        names.push("PLAN.md".to_string());
    }
    names.extend(scanned_names);
    names.push("PLAN.md".to_string());
    let mut seen = std::collections::HashSet::new();
    names.retain(|name| seen.insert(name.clone()));
    names
}

/// Whitelisted read of one plan-file candidate: the file name must be a single-level *plan.md; a symlink escaping
/// the local root is rejected; size cap 1 MiB; a missing file returns Ok(None) so the next
/// candidate gets its turn. The caller computes content_hash of the body read.
fn read_plan_candidate(local_root: &Path, name: &str) -> Result<Option<String>, String> {
    if name.is_empty()
        || name.contains(['/', '\\'])
        || name.contains("..")
        || !name.to_ascii_lowercase().ends_with("plan.md")
    {
        return Err(format!("Plan file name `{name}` is not on the allowlist"));
    }
    let candidate = local_root.join(name);
    let root_canonical = std::fs::canonicalize(local_root)
        .map_err(|error| format!("Plan directory {} is not readable: {error}", local_root.display()))?;
    let file_canonical = match std::fs::canonicalize(&candidate) {
        Ok(path) => path,
        // Missing (including a dangling symlink) = this candidate misses, try the next one.
        Err(_) => return Ok(None),
    };
    if !file_canonical.starts_with(&root_canonical) {
        return Err(format!(
            "Plan file `{name}` escapes the OMP session artifacts directory through a symlink; refusing to read it"
        ));
    }
    let meta = std::fs::metadata(&file_canonical).map_err(|error| error.to_string())?;
    if !meta.is_file() {
        return Ok(None);
    }
    if meta.len() > MAX_PLAN_BYTES as u64 {
        return Err(format!("Plan file `{name}` exceeds the 1 MiB limit; refusing to read it"));
    }
    let bytes = std::fs::read(&file_canonical).map_err(|error| error.to_string())?;
    if bytes.len() > MAX_PLAN_BYTES {
        return Err(format!("Plan file `{name}` exceeds the 1 MiB limit; refusing to read it"));
    }
    String::from_utf8(bytes)
        .map(Some)
        .map_err(|_| format!("Plan file `{name}` is not valid UTF-8; refusing to use it as the plan body"))
}

/// Locate and verify this proposal's plan file: the elicitation carries only a 12-line preview, so the full text must
/// be read from the plan file; "first 12 lines == preview" binds the proposal to the body version, and on mismatch
/// never approve (PRD §5-OMP.3). Returns (full text, elicitation title).
fn load_verified_plan(local_roots: &[PathBuf], params: &Value) -> Result<(String, String), String> {
    let message = params
        .get("message")
        .and_then(Value::as_str)
        .ok_or_else(|| "OMP plan elicitation has no message; cannot verify the plan body".to_string())?;
    let (title, preview) = parse_approval_message(message)
        .ok_or_else(|| "OMP plan elicitation message is not in plan approval format; refusing to approve from a summary".to_string())?;
    if local_roots.is_empty() {
        return Err(
            "Could not find this session's artifacts directory in the local OMP session directory (custom session-dir/profile layouts are not covered); refusing to approve (fail closed)"
                .to_string(),
        );
    }
    let slug = slug_from_title(&title);
    let mut saw_plan_file = false;
    for root in local_roots {
        for name in plan_candidate_names(root, slug.as_deref()) {
            let Some(content) = read_plan_candidate(root, &name)? else {
                continue;
            };
            saw_plan_file = true;
            if preview_matches(&content, &preview) {
                return Ok((content, title));
            }
        }
    }
    Err(if saw_plan_file {
        "Plan file does not match the elicitation preview (body changed after the proposal?); refusing to approve (fail closed). Ask the engine to propose again"
            .to_string()
    } else {
        "No plan file (local://*plan.md) in the OMP session artifacts directory; refusing to approve (fail closed)".to_string()
    })
}

/// First markdown level-one heading of the body (approved-plan.ts firstLevelOneHeading:
/// `/^[ \t]*#[ \t]+(.+?)[ \t]*$/m`).
fn first_heading(content: &str) -> Option<String> {
    for line in content.lines() {
        let line = line.trim_start_matches([' ', '\t']);
        let Some(rest) = line.strip_prefix('#') else {
            continue;
        };
        if rest.starts_with('#') || !rest.starts_with([' ', '\t']) {
            continue;
        }
        let title = rest.trim_matches([' ', '\t']);
        if !title.is_empty() {
            return Some(title.to_string());
        }
    }
    None
}

// ==================== Parking and event projection ====================

/// Park one plan proposal: once the full body is verified, dispatch PlanReviewReady (context
/// shape = the contract's stdin parking convention: {route, contentHash, frames} flat at top level,
/// revision injected by the backend). Verification failure = fail-closed: dispatch Error to settle,
/// never letting the wait point be approved when the body cannot be verified; settling with Error kills the process tree, and the CLI-side
/// elicitation falls into refine semantics when the connection drops (acp-agent.ts:2018-2021).
/// Neither outcome writes a reply frame: returns None, and the read loop waits/exits accordingly.
fn park_plan_review(
    core: &TurnCore,
    state: &mut TurnState,
    workspace: &Path,
    session_id: &str,
    rpc_id: &Value,
    params: &Value,
) -> Option<Value> {
    match build_review(core, workspace, session_id, rpc_id, params) {
        Ok((record, context)) => {
            core.dispatch_event(
                state,
                EngineEvent::PlanReviewReady {
                    record: Box::new(record),
                    context,
                },
            );
        }
        Err(error) => {
            core.dispatch_event(state, EngineEvent::Error(error));
        }
    }
    None
}

fn build_review(
    core: &TurnCore,
    workspace: &Path,
    session_id: &str,
    rpc_id: &Value,
    params: &Value,
) -> Result<(PlanReview, Value), String> {
    let roots = omp_sessions_roots();
    let locals = session_local_roots(&roots, workspace, session_id);
    let (content, proposed_title) = load_verified_plan(&locals, params)?;
    let title = first_heading(&content).unwrap_or(proposed_title);
    let hash = plan_review::content_hash(&content);
    let now = plan_review::now_ms();
    let record = PlanReview {
        // Each re-proposal in the same session bumps the revision of the same plan_id (record_review
        // auto-supersedes the old version); the elicitation's rpc id is stored as native_plan_id.
        plan_id: format!("omp-acp-plan/{session_id}"),
        engine: core.engine_id.clone(),
        session_id: session_id.to_string(),
        workspace_path: workspace.to_string_lossy().into_owned(),
        run_id: Some(core.run_id.clone()),
        revision: 0,
        title,
        content,
        content_hash: hash.clone(),
        complete: true,
        review_kind: PlanReviewKind::NativeRequest,
        native_plan_id: Some(jsonrpc_id_key(rpc_id).unwrap_or_else(|| rpc_id.to_string())),
        // After approval the same turn keeps executing with this launch's non-bypass tool policy
        // (no --auto-approve on the command line; PRD §1 invariant 4: approval does not change permissions).
        exec_permission: "auto".to_string(),
        status: PlanStatus::AwaitingReview,
        execution: PlanExecution::NotStarted,
        decision: None,
        decision_intent_at: None,
        applied_at: None,
        created_at: now,
        updated_at: now,
        superseded_by: None,
    };
    let context = json!({
        "route": "stdin",
        "contentHash": hash,
        "frames": approval_frames(rpc_id),
    });
    Ok((record, context))
}

/// One `session/update` notification projected to engine events. OMP's
/// delta vocabulary is the same as qoder/grok, so the shared mapping is reused; `usage_update` records both the context
/// window (`size`) and the real usage (`used`), emitted at turn end separately from `session/prompt`'s
/// whole-turn billed total (acp-agent.ts `#emitEndOfTurnUpdates`).
pub(crate) fn handle_session_update(
    core: &TurnCore,
    state: &mut TurnState,
    view: &mut TurnView,
    params: &Value,
) {
    let update_kind = params
        .get("update")
        .and_then(|update| update.get("sessionUpdate"))
        .and_then(Value::as_str);
    if update_kind == Some("usage_update") {
        if let Some(update) = params.get("update") {
            let size = update
                .get("size")
                .and_then(Value::as_i64)
                .filter(|size| *size > 0);
            if let Some(size) = size {
                view.context_window = Some(size);
            }
            if let Some(used) = update
                .get("used")
                .and_then(Value::as_u64)
                .filter(|used| *used > 0)
            {
                let mut occ = Map::new();
                occ.insert("input_tokens".to_string(), json!(used));
                occ.insert("total_tokens".to_string(), json!(used));
                if let Some(window) = size.or(view.context_window) {
                    occ.insert("model_context_window".to_string(), json!(window));
                }
                view.context_usage = Some(Value::Object(occ));
            }
        }
        return;
    }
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
            view.tool_names.insert(tool_id.clone(), tool_name.clone());
            core.dispatch_event(
                state,
                crate::engine::tool_call_message_with_id(
                    tool_name,
                    input.as_ref(),
                    Some(&tool_id),
                ),
            );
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
            core.dispatch_event(
                state,
                crate::engine::tool_result_patch_with_id(name, Some(&result), Some(&tool_id)),
            );
        }
        QoderSessionUpdate::Ignore => {}
    }
}

/// Usage from the prompt reply (acp-agent.ts:2187-2206 buildTurnUsage:
/// top-level `usage.{input,output,total}Tokens(+cached*)`).
pub(crate) fn prompt_usage(result: &Value, context_window: Option<i64>) -> Option<Value> {
    let usage = result.get("usage").filter(|usage| usage.is_object())?;
    let total = usage.get("totalTokens").and_then(Value::as_u64)?;
    if total == 0 {
        return None;
    }
    let mut out = Map::new();
    out.insert("totalTokens".to_string(), json!(total));
    if let Some(input) = usage.get("inputTokens").and_then(Value::as_u64) {
        out.insert("inputTokens".to_string(), json!(input));
    }
    if let Some(output) = usage.get("outputTokens").and_then(Value::as_u64) {
        out.insert("outputTokens".to_string(), json!(output));
    }
    if let Some(cached) = usage.get("cachedReadTokens").and_then(Value::as_u64) {
        out.insert("cacheRead".to_string(), json!(cached));
    }
    if let Some(cached) = usage.get("cachedWriteTokens").and_then(Value::as_u64) {
        out.insert("cacheWrite".to_string(), json!(cached));
    }
    if let Some(window) = context_window.filter(|window| *window > 0) {
        out.insert("model_context_window".to_string(), json!(window));
    }
    Some(Value::Object(out))
}

/// Turn-end usage merge and dispatch (shared by `omp_acp` and `omp_daemon`):
/// - The top level keeps the whole-turn billed total returned by `session/prompt` (so the assistant message row and the plugins' `usage://updated` / `usage://done` read the real `outputTokens` and `genMs`);
/// - if a `usage_update { used, size }` arrived this turn, the current real context usage is attached as `context_usage`,
///   so the cumulative total of multi-step tool calls does not overwrite the bottom context usage bar or wrongly trigger auto-compaction;
/// - if `result.usage` is missing/0 but a `usage_update` arrived, fall back to the real usage itself.
pub(crate) fn finalize_turn_usage(
    core: &TurnCore,
    state: &mut TurnState,
    view: &mut TurnView,
    result: &Value,
) {
    let occupancy = view.context_usage.clone().map(|mut occ| {
        if let (Some(window), Some(obj)) = (view.context_window, occ.as_object_mut()) {
            obj.entry("model_context_window".to_string())
                .or_insert_with(|| json!(window));
        }
        occ
    });
    let combined = match prompt_usage(result, view.context_window) {
        Some(mut billing) => {
            if let (Some(occ), Some(obj)) = (occupancy, billing.as_object_mut()) {
                obj.insert("context_usage".to_string(), occ);
            }
            Some(billing)
        }
        None => occupancy,
    };
    if let Some(usage) = combined {
        view.last_usage = Some(usage.clone());
        core.dispatch_event(state, EngineEvent::Usage(usage));
    }
}

/// Terminal message precedence (same as grok): message part of the rpc error ->
/// the CLI's stderr tail -> the raw error.
pub(crate) fn terminal_message(raw: String, stderr_buf: &Arc<Mutex<String>>) -> String {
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
    use crate::engine::registry::ChildEntry;
    use crate::engine::ProcessRegistry;
    use crate::event_sink::{Emit, EventSink};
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
        registry.insert(
            "test-run".to_string(),
            ChildEntry {
                child: None,
                pid: 4_000_000_077,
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
            engine_id: "omp".to_string(),
            run_id: "test-run".to_string(),
            plans: None,
            followup: None,
        };
        (core, registry, emitter)
    }

    fn test_request() -> SendRequest {
        SendRequest {
            session_id: None,
            workspace: PathBuf::from("/tmp/thock-omp-acp-test"),
            prompt: "Make a plan".to_string(),
            prompt_contributions: Vec::new(),
            native_compact: false,
            images: Vec::new(),
            model: None,
            effort: None,
            service_tier: None,
            permission: Some("plan".to_string()),
            additional_dirs: Vec::new(),
            context_off: Default::default(),
            provider_id: None,
            memory_bot: None,
            allowed_tools: None,
            no_tools: false,
            app_server: None,
        }
    }

    fn elicitation_params(message: &str) -> Value {
        // Live shape: elicitFromAcpClient wraps select into a form with a single value property
        // (acp-agent.ts:354-365 + :2009-2017).
        json!({
            "mode": "form",
            "sessionId": "s-1",
            "message": message,
            "requestedSchema": {
                "type": "object",
                "properties": { "value": { "type": "string", "enum": ["Approve and execute", "Refine plan"] } },
                "required": ["value"],
            },
        })
    }

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "thock-omp-acp-test-{}-{tag}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn initialize_declares_elicitation_form_and_the_check_gates_it() {
        let params = omp_initialize_params();
        assert!(elicitation_form_declared(&params));
        assert_eq!(
            params["clientCapabilities"]["elicitation"],
            json!({ "form": {} })
        );
        // The shared pipeline's bare params carry no declaration: OMP would silently auto-approve, so the self-check must stop it.
        assert!(!elicitation_form_declared(&initialize_params()));
        assert!(!elicitation_form_declared(&json!({
            "clientCapabilities": { "elicitation": { "form": null } }
        })));
    }

    #[test]
    fn detects_only_the_plan_approval_elicitation() {
        assert!(is_plan_approval_elicitation(&elicitation_params(
            "Approve plan \"auth\" and start implementation?\n\n# Auth\n"
        )));
        // Option order does not matter, but the set must be exactly these two labels.
        let mut swapped = elicitation_params("Approve plan \"a\" and start implementation?\n\nx");
        swapped["requestedSchema"]["properties"]["value"]["enum"] =
            json!(["Refine plan", "Approve and execute"]);
        assert!(is_plan_approval_elicitation(&swapped));
        // The ask tool's elicitation (different schema/labels) never falls into the approval branch.
        for params in [
            json!({ "mode": "form", "requestedSchema": { "properties": { "value": { "type": "string" } } } }),
            json!({ "mode": "form", "requestedSchema": { "properties": { "value": { "enum": ["Approve and execute"] } } } }),
            json!({ "mode": "form", "requestedSchema": { "properties": { "value": { "enum": ["Approve and execute ", "Refine plan"] } } } }),
            json!({ "mode": "url", "requestedSchema": { "properties": { "value": { "enum": ["Approve and execute", "Refine plan"] } } } }),
            json!({}),
        ] {
            assert!(
                !is_plan_approval_elicitation(&params),
                "misclassified: {params}"
            );
        }
    }

    #[test]
    fn approval_frames_match_the_cli_labels_exactly() {
        // Labels are verbatim: any drift falls into refine semantics (acp-agent.ts:2021 strict
        // equality); the reply shape is CreateElicitationResponse
        // {action:"accept", content:{value}} (protocol.ts:440-443).
        let frames = approval_frames(&json!(9));
        assert_eq!(
            frames["approve"],
            json!({
                "jsonrpc": "2.0",
                "id": 9,
                "result": { "action": "accept", "content": { "value": "Approve and execute" } },
            })
        );
        assert_eq!(
            frames["changes"],
            json!({
                "jsonrpc": "2.0",
                "id": 9,
                "result": { "action": "accept", "content": { "value": "Refine plan" } },
            })
        );
        // String rpc ids round-trip with their type preserved.
        let frames = approval_frames(&json!("req-3"));
        assert_eq!(frames["approve"]["id"], json!("req-3"));
        assert_eq!(frames["changes"]["id"], json!("req-3"));
    }

    #[test]
    fn parses_the_approval_message_and_binds_the_preview() {
        let (title, preview) =
            parse_approval_message("Approve plan \"auth-refactor\" and start implementation?\n\n# Auth refactor\nStep one\n")
                .expect("approval message");
        assert_eq!(title, "auth-refactor");
        assert_eq!(preview, "# Auth refactor\nStep one\n");
        // Non-approval formats are always None (ask messages, truncated messages).
        assert!(parse_approval_message("Which one?").is_none());
        assert!(parse_approval_message("Approve plan \"\" and start implementation?").is_none());
        assert!(parse_approval_message("Approve plan \"x\" and run?").is_none());

        // Preview = first 12 lines + ellipsis semantics, checked in both directions.
        let short = "a\nb\nc";
        assert!(preview_matches(short, "a\nb\nc"));
        assert!(!preview_matches(short, "a\nb\nc\n…"));
        let long: String = (1..=20).map(|n| format!("l{n}\n")).collect();
        let long = long.trim_end_matches('\n');
        let head12 = (1..=12).map(|n| format!("l{n}")).collect::<Vec<_>>().join("\n");
        assert!(preview_matches(long, &format!("{head12}\n…")));
        assert!(!preview_matches(long, &head12));
        // Body changed after the proposal -> rejected.
        assert!(!preview_matches(long, "l1\nl2\nCHANGED\n…"));
    }

    #[test]
    fn slug_and_heading_follow_the_cli_rules() {
        assert_eq!(slug_from_title("auth-refactor"), Some("auth-refactor".into()));
        // Trailing -plan is stripped (case-insensitive); an empty slug falls back to the sanitized title.
        assert_eq!(slug_from_title("auth-plan"), Some("auth".into()));
        assert_eq!(slug_from_title("auth-PLAN"), Some("auth".into()));
        assert_eq!(slug_from_title("plan"), Some("plan".into()));
        assert_eq!(slug_from_title("My feature plan.md"), Some("My-feature".into()));
        assert_eq!(slug_from_title("!!!"), None);
        // First level-one heading; ## and # without a space do not count.
        assert_eq!(first_heading("# Auth refactor\nBody"), Some("Auth refactor".into()));
        assert_eq!(first_heading("## Level two\n# Level one"), Some("Level one".into()));
        assert_eq!(first_heading("#noSpace\nBody"), None);
        assert_eq!(first_heading("No heading"), None);
    }

    #[test]
    fn session_dir_name_encoding_matches_the_cli() {
        let home = Path::new("/Users/alice");
        let tmp = Path::new("/private/var/folders/xx");
        // Home-relative (including home itself) -> prefix `-`.
        assert_eq!(
            encode_session_dir_name(Path::new("/Users/alice/proj"), Some(home), tmp, Path::new("/Users/alice/proj")),
            "-proj"
        );
        assert_eq!(
            encode_session_dir_name(home, Some(home), tmp, home),
            "-"
        );
        // Tmp-relative -> `-tmp-…`.
        assert_eq!(
            encode_session_dir_name(Path::new("/private/var/folders/xx/ws"), Some(home), tmp, Path::new("/private/var/folders/xx/ws")),
            "-tmp-ws"
        );
        // Other absolute paths -> legacy `--…--`, separators and colons become `-`.
        assert_eq!(
            encode_session_dir_name(Path::new("/Volumes/data/proj"), Some(home), tmp, Path::new("/Volumes/data/proj")),
            "--Volumes-data-proj--"
        );
    }

    #[test]
    fn whitelist_read_rejects_escape_oversize_and_missing() {
        let root = temp_dir("whitelist");
        let local = root.join("local");
        std::fs::create_dir_all(&local).unwrap();
        std::fs::write(local.join("auth-plan.md"), "# Auth\n").unwrap();

        // Normal read; a missing candidate is Ok(None).
        assert_eq!(
            read_plan_candidate(&local, "auth-plan.md").unwrap(),
            Some("# Auth\n".to_string())
        );
        assert_eq!(read_plan_candidate(&local, "ghost-plan.md").unwrap(), None);
        // Names that are not *plan.md / contain separators / contain .. are rejected outright.
        assert!(read_plan_candidate(&local, "notes.md").is_err());
        assert!(read_plan_candidate(&local, "a/b-plan.md").is_err());
        assert!(read_plan_candidate(&local, "..\\x-plan.md").is_err());
        // Over the cap -> rejected.
        std::fs::write(local.join("huge-plan.md"), vec![b'x'; MAX_PLAN_BYTES + 1]).unwrap();
        let error = read_plan_candidate(&local, "huge-plan.md").unwrap_err();
        assert!(error.contains("1 MiB"), "{error}");

        // Symlink escaping the local root -> rejected.
        #[cfg(unix)]
        {
            let outside = root.join("outside-plan.md");
            std::fs::write(&outside, "secret").unwrap();
            std::os::unix::fs::symlink(&outside, local.join("evil-plan.md")).unwrap();
            let error = read_plan_candidate(&local, "evil-plan.md").unwrap_err();
            assert!(error.contains("escapes"), "{error}");
        }
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn verified_plan_loads_only_when_the_preview_matches() {
        let root = temp_dir("verified");
        let local = root.join("local");
        std::fs::create_dir_all(&local).unwrap();
        let content = "# Auth plan\nFirst step\nSecond step\n";
        std::fs::write(local.join("auth-plan.md"), content).unwrap();
        let params = elicitation_params(
            "Approve plan \"auth\" and start implementation?\n\n# Auth plan\nFirst step\nSecond step\n",
        );
        let (loaded, title) = load_verified_plan(&[local.clone()], &params).unwrap();
        assert_eq!(loaded, content);
        assert_eq!(title, "auth");
        // The elicitation is only a preview: what is read must be the full text, not the 12-line summary.
        assert!(loaded.contains("First step"));

        // Preview mismatch -> rejected (changed after the proposal).
        let stale = elicitation_params(
            "Approve plan \"auth\" and start implementation?\n\n# Another plan\n",
        );
        let error = load_verified_plan(&[local.clone()], &stale).unwrap_err();
        assert!(error.contains("does not match"), "{error}");
        // No artifacts root -> rejected.
        assert!(load_verified_plan(&[], &params).is_err());
        // No plan file -> rejected.
        let empty = temp_dir("verified-empty");
        assert!(load_verified_plan(&[empty.clone()], &params).is_err());
        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(&empty);
    }

    #[test]
    fn session_local_roots_scans_the_session_artifacts_dir() {
        let base = temp_dir("roots");
        let sessions_root = base.join("sessions");
        // The workspace lives in a temp dir and the encoded name comes from the same function (scan logic tested decoupled from encoding).
        let workspace = base.join("ws");
        std::fs::create_dir_all(&workspace).unwrap();
        let encoded = session_dir_name(&workspace);
        let local = sessions_root
            .join(&encoded)
            .join("2026-09-24T10-00-00.000_01JTESTSESSION/local");
        std::fs::create_dir_all(&local).unwrap();
        // Transcript files (.jsonl suffix) and other session directories are not selected.
        std::fs::write(
            sessions_root
                .join(&encoded)
                .join("2026-09-24T10-00-00.000_01JTESTSESSION.jsonl"),
            "{}",
        )
        .unwrap();
        std::fs::create_dir_all(
            sessions_root
                .join(&encoded)
                .join("2026-09-24T09-00-00.000_01JOTHER/local"),
        )
        .unwrap();
        let locals = session_local_roots(&[sessions_root], &workspace, "01JTESTSESSION");
        assert_eq!(locals, vec![local]);
        let _ = std::fs::remove_dir_all(&base);
    }

    #[tokio::test]
    async fn resume_is_refused_before_any_spawn() {
        let (core, _registry, emitter) = test_core();
        let mut req = test_request();
        req.session_id = Some("01JOLD".to_string());
        let built = BuiltCommand {
            // Rejection must come before spawn: we fill in a command that is bound to fail, so if it really spawned the test would
            // blow up with a different error rather than the asserted message.
            command: tokio::process::Command::new("thock-definitely-not-a-real-binary"),
            stdin_payload: None,
            keep_stdin_open: false,
            cleanup_files: Vec::new(),
            mcp_restore: None,
            preassigned_session_id: None,
        };
        run_acp_turn(
            core,
            req,
            built,
            Arc::new(AtomicBool::new(false)),
            4_000_000_077,
        )
        .await;
        let emitted = emitter.0.lock().unwrap().join(" ");
        assert!(emitted.contains("\"error\""), "{emitted}");
        assert!(emitted.contains("brand-new session"), "{emitted}");
    }

    #[tokio::test]
    async fn finalize_turn_usage_preserves_occupancy_separate_from_multi_step_billing() {
        let (core, _registry, emitter) = test_core();
        let mut state = TurnState::new(Some("s-omp".to_string()));
        let mut view = TurnView::default();

        // End-of-turn `usage_update` carries true context occupancy & window.
        handle_session_update(
            &core,
            &mut state,
            &mut view,
            &json!({
                "sessionId": "s-omp",
                "update": {
                    "sessionUpdate": "usage_update",
                    "used": 42_000,
                    "size": 256_000,
                }
            }),
        );
        // `session/prompt` result carries the multi-step billed sum across tool calls.
        let prompt_result = json!({
            "stopReason": "end_turn",
            "usage": {
                "inputTokens": 120_000,
                "outputTokens": 4_500,
                "cachedReadTokens": 180_000,
                "cachedWriteTokens": 15_000,
                "totalTokens": 319_500,
            }
        });
        finalize_turn_usage(&core, &mut state, &mut view, &prompt_result);
        core.sink.flush();

        let last = view.last_usage.as_ref().expect("combined usage");
        // Top-level preserves multi-step billing for the assistant message row.
        assert_eq!(last["totalTokens"], json!(319_500));
        assert_eq!(last["inputTokens"], json!(120_000));
        assert_eq!(last["outputTokens"], json!(4_500));
        assert_eq!(last["cacheRead"], json!(180_000));
        assert_eq!(last["cacheWrite"], json!(15_000));
        assert_eq!(last["model_context_window"], json!(256_000));
        // Dedicated `context_usage` keeps the true occupancy rather than the billed sum.
        assert_eq!(last["context_usage"]["input_tokens"], json!(42_000));
        assert_eq!(last["context_usage"]["total_tokens"], json!(42_000));
        assert_eq!(last["context_usage"]["model_context_window"], json!(256_000));

        let emitted = emitter.0.lock().unwrap().join(" ");
        assert!(emitted.contains("\"kind\":\"usage\""), "{emitted}");
        assert!(emitted.contains("\"context_usage\""), "{emitted}");
    }

    #[tokio::test]
    async fn finalize_turn_usage_falls_back_to_occupancy_when_prompt_usage_absent() {
        let (core, _registry, _emitter) = test_core();
        let mut state = TurnState::new(Some("s-omp-2".to_string()));
        let mut view = TurnView::default();

        handle_session_update(
            &core,
            &mut state,
            &mut view,
            &json!({
                "sessionId": "s-omp-2",
                "update": {
                    "sessionUpdate": "usage_update",
                    "used": 18_500,
                    "size": 200_000,
                }
            }),
        );
        finalize_turn_usage(&core, &mut state, &mut view, &json!({ "stopReason": "end_turn" }));

        let last = view.last_usage.as_ref().expect("occupancy fallback");
        assert_eq!(last["input_tokens"], json!(18_500));
        assert_eq!(last["total_tokens"], json!(18_500));
        assert_eq!(last["model_context_window"], json!(200_000));
    }
}
