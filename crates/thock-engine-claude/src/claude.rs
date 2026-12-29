use super::{
    command_for_binary, images, push_session_id, tool_call_message_with_id,
    tool_call_patch_with_id, BuiltCommand, Engine, EngineEvent, SendRequest,
};
use serde_json::Value;
use std::collections::HashMap;
use std::sync::Mutex;

/// Where pages made for the user go, so that the artifact panel can show them
/// (packages/chat/src/features/chat/artifact-panel). The CLI records it on a
/// conversation's first request: older conversations do not get it.
const ARTIFACT_RULE: &str = "When the user asks for an artifact, or for a standalone page, \
    small app, diagram or visual explanation to look at, write one self-contained HTML file \
    (inline CSS and JavaScript, nothing loaded from the network) in the artifacts/ folder of the \
    current project, creating it if needed, unless the user names another place. This app shows \
    the page in the chat by itself, while you write it: do not open it in a browser. To change the page, edit \
    that same file. When the page is finished, or a change to it is, publish it yourself with the \
    publish_artifact tool, once and without asking, and give the user the link: it goes on their \
    claude.ai, where only they see it until they share it. Do not publish when the user said not \
    to. If you do not have that tool, say that the page is on this computer only and that \
    the user can check Settings, General, Agents at work, where publishing is turned on.";

pub struct ClaudeEngine {
    /// Per-block partial JSON for tool_use inputs. Streamed as
    /// `input_json_delta` after a name-only `content_block_start`.
    pending_tool_json: Mutex<HashMap<u64, PendingTool>>,
    /// tool_use id -> tool name, recorded at `content_block_start` so a
    /// later `tool_result` (user message) can be attributed to its call.
    tool_names: Mutex<HashMap<String, String>>,
    /// tool_use id -> structured path argument, recorded at
    /// `content_block_stop` once the input JSON is complete. Permission
    /// denials resolve the real denied path from here instead of scraping
    /// the free-text error.
    tool_paths: Mutex<HashMap<String, String>>,
    /// Post-compaction remaining context tokens from `compact_boundary` event,
    /// used to report accurate post-compaction usage instead of the turn's billing usage.
    compact_post_tokens: Mutex<Option<i64>>,
    /// The CLI is summing up the conversation. It repeats that status while the
    /// summary is written: only the start and the end go to the chat.
    compacting: Mutex<bool>,
    /// A `task_notification` with status `stopped` was just seen: a resumed
    /// process stops its predecessor's background task and reports that as an
    /// empty zero-turn `result` before it answers the new message. That result
    /// ends nothing the user asked for.
    stopped_task_result_pending: Mutex<bool>,
    launch_state: Mutex<crate::claude_reuse::LaunchState>,
    /// Transcript length when the turn began (0: new session).
    turn_start: Mutex<u64>,
    tasks: Mutex<crate::tasks::TaskState>,
    arrivals: Mutex<crate::arrivals::Arrivals>,
    steering: Mutex<Steering>,
    updates: Mutex<Updates>,
}

/// The sentences for the user that come as `thinking` (`claude_updates`).
#[derive(Default)]
struct Updates {
    /// The response being read has them.
    expected: bool,
    /// The one being read. It becomes a row when it is whole, as it is in the
    /// transcript: the text after it is another block, not more of it.
    text: String,
}

/// The stdin line that ends one sub-agent or background command; the
/// conversation goes on. The CLI says "success" also for a task it does not
/// know, so its answer tells nothing: the `task_*` lines do.
pub fn stop_task_line(task_id: &str) -> String {
    serde_json::json!({
        "type": "control_request",
        "request_id": uuid::Uuid::new_v4().to_string(),
        "request": { "subtype": "stop_task", "task_id": task_id },
    })
    .to_string()
}

/// Messages sent into the running turn that the model has not read yet. The CLI
/// answers one that came too late in a further turn of its own: the turn the
/// user sees goes on until then, so its end is held back.
#[derive(Default)]
struct Steering {
    waiting: std::collections::HashSet<String>,
    held_end: Option<EngineEvent>,
}

struct PendingTool {
    name: String,
    id: Option<String>,
    json: String,
    tool_call_id: Option<String>,
    /// A `Write` call: the page it writes is shown while it arrives.
    draft: Option<crate::file_draft::FileDraft>,
}

#[cfg(test)]
use thock_engine_api::permission::{tool_permission_response, ToolDenial};

impl ClaudeEngine {
    pub fn new() -> Self {
        Self {
            pending_tool_json: Mutex::new(HashMap::new()),
            tool_names: Mutex::new(HashMap::new()),
            tool_paths: Mutex::new(HashMap::new()),
            compact_post_tokens: Mutex::new(None),
            compacting: Mutex::new(false),
            stopped_task_result_pending: Mutex::new(false),
            steering: Mutex::default(),
            launch_state: Mutex::default(),
            turn_start: Mutex::new(0),
            tasks: Mutex::default(),
            arrivals: Mutex::default(),
            updates: Mutex::default(),
        }
    }

    /// Passes on that a compaction began or ended, once per change; a failed
    /// one always, because the chat must not say it was summed up.
    fn report_compaction(&self, active: bool, failed: bool, out: &mut Vec<EngineEvent>) {
        let Ok(mut compacting) = self.compacting.lock() else {
            return;
        };
        if *compacting == active && !failed {
            return;
        }
        *compacting = active;
        out.push(EngineEvent::Compaction {
            active,
            reason: None,
            failed,
        });
    }
}

impl Engine for ClaudeEngine {
    fn id(&self) -> &'static str {
        "claude"
    }

    /// Every assistant snapshot names the model that produced it.
    fn reports_served(&self) -> bool {
        true
    }

    fn supports_images(&self) -> bool {
        true
    }
    fn supports_memory(&self) -> bool {
        true
    }
    /// On-demand entries go to `--mcp-config` via a private file: on a name clash it overrides the user/project/local
    /// scope definition (whole-entry replace), only for this process. `--mcp-config` is a
    /// repeatable list flag, so appending it at the end does not swallow other args.
    fn mount_on_demand(
        &self,
        built: &mut BuiltCommand,
        servers: &[thock_engine_api::on_demand::OnDemandServer],
        _workspace: &std::path::Path,
    ) -> Result<(), String> {
        thock_engine_api::app_mcp::mount_for_claude(built, servers, "claude-staging")
    }
    fn supports_effort(&self) -> bool {
        true
    }
    fn supports_compact(&self) -> bool {
        true
    }
    fn supports_compact_instructions(&self) -> bool {
        true
    }
    fn supported_permissions(&self) -> &'static [&'static str] {
        &["auto", "manual", "acceptEdits", "plan", "dontAsk", "bypass"]
    }

    /// Read-only tool constraint: claude's plan mode rejects every edit/command, plus
    /// a per-run --allowedTools allowlist and an explicit --disallowedTools.
    fn supports_tool_constraints(&self) -> bool {
        true
    }

    /// Zero-tool turn: `--tools ""` drops all built-in tools, and `--strict-mcp-config`
    /// without `--mcp-config` connects no MCP server.
    fn supports_no_tools(&self) -> bool {
        true
    }

    fn build_command(&self, req: &SendRequest, bin: &str) -> Result<BuiltCommand, String> {
        let mut cmd = command_for_binary(bin);
        cmd.arg("-p");
        cmd.arg("--input-format");
        cmd.arg("stream-json");
        cmd.arg("--output-format");
        cmd.arg("stream-json");
        cmd.arg("--verbose");
        cmd.arg("--include-partial-messages");
        // Same as `--forward-subagent-text`: what sub-agents write, not only
        // their tool calls. An older CLI exits on the unknown flag, and
        // ignores the variable.
        cmd.env("CLAUDE_CODE_FORWARD_SUBAGENT_TEXT", "1");
        cmd.env(thock_engine_api::claude_updates::LAUNCH_ENV, "1");
        // SDK control protocol over stdin/stdout: permission asks — including
        // AskUserQuestion, whose dialog is this client's job — arrive as
        // can_use_tool control_requests. Without the flag the CLI treats
        // every ask as terminal and never mounts AskUserQuestion at all.
        cmd.arg("--permission-prompt-tool");
        cmd.arg("stdio");
        // Explicit tool allowlists are applied before any host approval prompt.
        let mut preapproved: Vec<&str> = Vec::new();
        // A stored conversation asked to tell itself (claude_context.rs). The
        // tools come first in what the model reads: without them nothing of the
        // conversation is found in the cache, and all of it is paid again. They
        // stay listed, and the caller ends the run if one is called.
        let tells_itself = req.no_tools && req.context_off.measure_only && req.session_id.is_some();
        if tells_itself {
            cmd.arg("--strict-mcp-config");
            cmd.arg("--permission-mode");
            cmd.arg("default");
            cmd.arg("--no-session-persistence");
        } else if req.no_tools {
            // Plain-text turn (plugin description translation): the input is untrusted third-party text, the model
            // must have no tools. prepare_launch already guarantees no allowlist/computer use/memory,
            // so --mcp-config / --allowedTools below never appear. The session is not persisted:
            // these turns are never resumed and should not show up in history.
            cmd.arg("--tools");
            cmd.arg("");
            cmd.arg("--strict-mcp-config");
            cmd.arg("--permission-mode");
            cmd.arg("default");
            cmd.arg("--no-session-persistence");
        } else if let Some(tools) = req.allowed_tools.as_deref() {
            // Task workbench read-only constraint: plan mode rejects any edit/command, plus
            // the allowlist; under headless -p tools not listed in --allowedTools are rejected.
            // Known write tools are also denied explicitly, guarding against mode parsing differences.
            cmd.arg("--permission-mode");
            cmd.arg("plan");
            cmd.arg("--allowedTools");
            for tool in tools {
                cmd.arg(tool);
            }
            cmd.arg("--disallowedTools");
            for tool in ["Bash", "Edit", "Write", "NotebookEdit", "Task"] {
                if !tools.iter().any(|allowed| allowed == tool) {
                    cmd.arg(tool);
                }
            }
        } else {
            match self.resolve_permission(req.permission.as_deref()) {
                "bypass" => {
                    cmd.arg("--dangerously-skip-permissions");
                }
                mode => {
                    cmd.arg("--permission-mode");
                    cmd.arg(match mode {
                        "manual" => "default",
                        // "auto" is the CLI's own auto mode: its safety check
                        // decides on commands, so they run without a prompt.
                        other => other,
                    });
                    if matches!(mode, "auto" | "acceptEdits") {
                        // acceptEdits covers file edits only, and auto falls back
                        // to asking where the account or model lacks it. A turn
                        // with no chat UI cannot answer, so the two read-only
                        // network tools are pre-approved.
                        preapproved.extend(["WebSearch", "WebFetch"]);
                    }
                }
            }
        }
        if req.context_off.measure_only && !req.no_tools {
            // Measuring resumes the stored session without adding to it.
            cmd.arg("--no-session-persistence");
        }
        // App-served MCP children, one --mcp-config carrying all of them.
        // Memory: the per-bot memory tool
        // (memory/mcp.rs), pre-approved because remembering is a background
        // bookkeeping act the user opted into per bot — the write gate is the
        // scan/capacity check in the server, not a per-call prompt.
        let mut mcp_servers = serde_json::Map::new();
        if let Some(bot_id) = req.memory_bot.as_deref() {
            let spec = thock_engine_api::memory_mcp::bound_spec(bot_id)?;
            mcp_servers.insert(spec.name.clone(), crate::mcp_inject::mcp_server_json(&spec));
            preapproved.push("mcp__thock-memory");
        }
        if !mcp_servers.is_empty() {
            let config = serde_json::json!({ "mcpServers": mcp_servers });
            cmd.arg("--mcp-config");
            cmd.arg(config.to_string());
        }
        if !preapproved.is_empty() {
            cmd.arg("--allowedTools");
            for tool in preapproved {
                cmd.arg(tool);
            }
        }
        if let Some(model) = req.model.as_deref() {
            cmd.arg("--model");
            // prepare_launch resolves aliases against the selected channel;
            // reading native settings here would remap independent channels.
            cmd.arg(model);
        }
        if let Some(effort) = req.effort.as_deref() {
            cmd.arg("--effort");
            cmd.arg(effort);
            cmd.env("CLAUDE_CODE_EFFORT_LEVEL", effort);
            // Token budget is a side channel for older CLIs; it must not rewrite the effort string.
            match effort {
                "medium" => {
                    cmd.env("MAX_THINKING_TOKENS", "16384");
                }
                "high" => {
                    cmd.env("MAX_THINKING_TOKENS", "65536");
                }
                "xhigh" => {
                    cmd.env("MAX_THINKING_TOKENS", "131072");
                }
                "max" | "ultra" => {
                    cmd.env("MAX_THINKING_TOKENS", "262144");
                }
                _ => {}
            }
        }
        // Granted directories ride every launch: the CLI cannot expand its
        // allowed-dirs mid-process, and each send is a fresh process anyway,
        // so a grant approved mid-conversation takes effect on the next send.
        let mut seen_dirs = std::collections::HashSet::new();
        for dir in &req.additional_dirs {
            let dir = dir.trim();
            if dir.is_empty()
                || dir == req.workspace.to_string_lossy()
                || !seen_dirs.insert(dir.to_string())
            {
                continue;
            }
            cmd.arg("--add-dir");
            cmd.arg(dir);
        }
        if (!req.no_tools || tells_itself) && req.allowed_tools.is_none() {
            cmd.arg("--append-system-prompt");
            cmd.arg(ARTIFACT_RULE);
        }
        if let Some(session_id) = req.session_id.as_deref() {
            cmd.arg("--resume");
            cmd.arg(session_id);
        }
        let stdin_payload = images::claude_stdin_message(&req.prompt, &req.images, &req.workspace)?;
        Ok(BuiltCommand {
            command: cmd,
            stdin_payload: Some(stdin_payload),
            keep_stdin_open: true,
            cleanup_files: Vec::new(),
            mcp_restore: None,
            preassigned_session_id: None,
        })
    }

    fn launch_signature(
        &self,
        req: &SendRequest,
        command: &tokio::process::Command,
        files: &[std::path::PathBuf],
    ) -> Option<[u8; 32]> {
        crate::claude_reuse::launch_signature(req, command, files)
    }

    fn history_mark(&self, session_id: &str) -> Result<[u8; 32], String> {
        let start = self.turn_start.lock().map(|start| *start).unwrap_or(u64::MAX);
        if crate::claude_reuse::terminal_wrote_since(session_id, start) {
            return Err("the session was continued elsewhere during the turn".into());
        }
        crate::claude_reuse::history_mark(session_id)
    }

    fn can_take_another_turn(&self) -> bool {
        self.launch_state.lock().is_ok_and(|state| state.intact())
    }

    fn idle_line_ends_process(&self, line: &str) -> bool {
        let Ok(value) = serde_json::from_str::<Value>(line) else {
            return false;
        };
        if let Ok(mut state) = self.launch_state.lock() {
            state.observe(&value);
        }
        crate::claude_reuse::line_starts_work(&value) || !self.can_take_another_turn()
    }

    fn begin_turn(&self, session_id: Option<&str>) {
        let length = session_id.and_then(crate::claude_reuse::transcript_length);
        if let Ok(mut turn_start) = self.turn_start.lock() {
            *turn_start = length.unwrap_or(0);
        }
        if let Ok(mut arrivals) = self.arrivals.lock() {
            *arrivals = crate::arrivals::Arrivals::begin(session_id, length);
        }
        for names in [&self.tool_names, &self.tool_paths] {
            if let Ok(mut names) = names.lock() {
                names.clear();
            }
        }
        if let Ok(mut pending) = self.pending_tool_json.lock() {
            pending.clear();
        }
        if let Ok(mut tasks) = self.tasks.lock() {
            *tasks = Default::default();
        }
        if let Ok(mut tokens) = self.compact_post_tokens.lock() {
            *tokens = None;
        }
        if let Ok(mut compacting) = self.compacting.lock() {
            *compacting = false;
        }
        if let Ok(mut stopped) = self.stopped_task_result_pending.lock() {
            *stopped = false;
        }
        if let Ok(mut steering) = self.steering.lock() {
            *steering = Steering::default();
        }
        if let Ok(mut updates) = self.updates.lock() {
            updates.text.clear();
        }
    }

    fn parse_line(&self, line: &str, out: &mut Vec<EngineEvent>) {
        let Ok(value) = serde_json::from_str::<Value>(line) else {
            return;
        };
        if let Ok(mut state) = self.launch_state.lock() {
            state.observe(&value);
        }
        let event_type = value.get("type").and_then(Value::as_str).unwrap_or("");
        // A sub-agent's messages come on the same stream. They belong to its
        // task: its model is not the conversation's, its calls are not rows.
        if matches!(event_type, "assistant" | "user" | "stream_event") {
            if let Some(parent) = value
                .get("parent_tool_use_id")
                .and_then(Value::as_str)
                .filter(|id| !id.is_empty())
            {
                // Its lines do not name the mode: it is the conversation's.
                let updates = self.updates.lock().is_ok_and(|updates| updates.expected);
                if let Ok(mut tasks) = self.tasks.lock() {
                    tasks.subagent_message(parent, &value, updates, out);
                }
                return;
            }
        }
        match event_type {
            "system" => {
                push_session_id(&value, "session_id", out);
                let subtype = value.get("subtype").and_then(Value::as_str);
                if let Ok(mut tasks) = self.tasks.lock() {
                    tasks.system(subtype.unwrap_or(""), &value, out);
                }
                if subtype == Some("api_retry") {
                    // Live progress, not an error: the CLI backs off for
                    // minutes (10 attempts, 30s+ delays) and then continues.
                    // The run status line shows "Retrying x/y"; the detail
                    // rides along for its tooltip.
                    out.push(EngineEvent::Retry {
                        attempt: value.get("attempt").and_then(Value::as_u64).unwrap_or(0),
                        max: value
                            .get("max_retries")
                            .and_then(Value::as_u64)
                            .unwrap_or(0),
                        message: format_api_retry(&value),
                    });
                } else if subtype == Some("init") {
                    if let (Some(id), Ok(mut arrivals)) =
                        (value.get("session_id").and_then(Value::as_str), self.arrivals.lock())
                    {
                        arrivals.session(id);
                    }
                    // Who pays (#113): "none" is the claude.ai login, any
                    // other source an API key billed per token.
                    if let Some(billing) = thock_engine_api::usage::billing_from_api_key_source(
                        value.get("apiKeySource"),
                    ) {
                        out.push(EngineEvent::BillingHint(billing));
                    }
                    // The CLI only expands built-in, plugin and MCP-prompt
                    // commands in this session's parser; they have no file
                    // under `commands/` or `skills/`, so the `/` picker would
                    // never discover them on its own. Capture the advertised
                    // names here and let the catalog merge them.
                    let commands = value
                        .get("slash_commands")
                        .and_then(Value::as_array)
                        .map(|items| {
                            items
                                .iter()
                                .filter_map(Value::as_str)
                                .map(str::trim)
                                .filter(|name| !name.is_empty())
                                .map(str::to_string)
                                .collect::<Vec<_>>()
                        })
                        .unwrap_or_default();
                    if !commands.is_empty() {
                        out.push(EngineEvent::SlashCommands(commands));
                    }
                    // `system/init` is the only place the CLI reports which MCP
                    // servers it actually loaded. Capture it as an engine event
                    // (session-scoped snapshot for the MCP settings page); its
                    // `tools` list lets us attribute `mcp__<server>__<tool>`
                    // names back to each server.
                    let servers = value
                        .get("mcp_servers")
                        .or_else(|| value.get("mcpServers"))
                        .and_then(Value::as_array)
                        .map(|items| {
                            items
                                .iter()
                                .filter_map(|item| {
                                    let name = item
                                        .get("name")
                                        .and_then(Value::as_str)
                                        .map(str::trim)
                                        .filter(|name| !name.is_empty())?;
                                    let status = item
                                        .get("status")
                                        .and_then(Value::as_str)
                                        .map(str::trim)
                                        .filter(|status| !status.is_empty())
                                        .map(str::to_string);
                                    Some((name.to_string(), status))
                                })
                                .collect::<Vec<_>>()
                        })
                        .unwrap_or_default();
                    if !servers.is_empty() {
                        let tools = value
                            .get("tools")
                            .and_then(Value::as_array)
                            .map(|items| {
                                items
                                    .iter()
                                    .filter_map(Value::as_str)
                                    .map(str::to_string)
                                    .collect::<Vec<_>>()
                            })
                            .unwrap_or_default();
                        out.push(EngineEvent::McpServers { servers, tools });
                    }
                } else if subtype == Some("task_notification") {
                    if value.get("status").and_then(Value::as_str) == Some("stopped") {
                        if let Ok(mut lock) = self.stopped_task_result_pending.lock() {
                            *lock = true;
                        }
                    }
                } else if subtype == Some("background_tasks_changed") {
                    let pending = value
                        .get("tasks")
                        .and_then(Value::as_array)
                        .map_or(0, Vec::len);
                    out.push(EngineEvent::BackgroundTasks { pending });
                } else if subtype == Some("status") {
                    let active = value.get("status").and_then(Value::as_str) == Some("compacting");
                    let failed = !active
                        && value.get("compact_result").and_then(Value::as_str) == Some("failed");
                    self.report_compaction(active, failed, out);
                } else if subtype == Some("compact_boundary") {
                    self.report_compaction(false, false, out);
                    // The transcript writes the key one way, the live stream the other.
                    if let Some(post_tokens) = value
                        .get("compactMetadata")
                        .or_else(|| value.get("compact_metadata"))
                        .and_then(|m| m.get("postTokens").or_else(|| m.get("post_tokens")))
                        .and_then(Value::as_i64)
                    {
                        if let Ok(mut lock) = self.compact_post_tokens.lock() {
                            *lock = Some(post_tokens);
                        }
                        let usage_obj = serde_json::json!({
                            "input_tokens": post_tokens,
                            "total_tokens": post_tokens,
                        });
                        out.push(EngineEvent::Usage(usage_obj));
                    }
                }
            }
            "stream_event" => {
                // The model is about to speak: what it was given comes first.
                if value["event"]["type"] == "message_start" {
                    if let Ok(mut arrivals) = self.arrivals.lock() {
                        out.extend(arrivals.take().into_iter().map(|one| EngineEvent::Arrival(Box::new(one))));
                    }
                }
                parse_stream_event(
                    &self.pending_tool_json,
                    &self.tool_names,
                    &self.tool_paths,
                    &self.updates,
                    &value,
                    out,
                );
            }
            "assistant" => {
                // Full message snapshot; used as session-id and actual model source.
                push_session_id(&value, "session_id", out);
                let reported_model = value
                    .get("message")
                    .and_then(|m| m.get("model"))
                    .or_else(|| value.get("model"))
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_string);
                let reported_effort = value
                    .get("message")
                    .and_then(|m| m.get("thinking_effort").or_else(|| m.get("effort")))
                    .or_else(|| value.get("thinking_effort"))
                    // Only use effort explicitly present in this streamed assistant
                    // payload. Local transcript metadata is not response evidence.
                    .or_else(|| value.get("effort"))
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_string);
                // `<synthetic>` marks messages the CLI fabricated locally
                // (errors, interrupts, local commands): not a served model,
                // and it must not replace the displayed model either.
                let served_model = reported_model.filter(|model| !model.starts_with('<'));
                if let Some(model) = served_model.clone() {
                    out.push(EngineEvent::Model(model));
                }
                if let Some(effort) = reported_effort.clone() {
                    out.push(EngineEvent::Effort(effort));
                }
                // The response's own account of what ran.
                if served_model.is_some() || reported_effort.is_some() {
                    out.push(EngineEvent::Served {
                        model: served_model,
                        effort: reported_effort,
                    });
                }
            }
            "user" => {
                // tool_result blocks carry permission denials as is_error
                // text (headless cannot prompt). Surface them so the UI can
                // offer a directory grant instead of letting the model
                // narrate a terminal prompt that does not exist.
                for (id, text) in tool_result_permission_denials(&value) {
                    // The denied call's structured input is authoritative:
                    // resolve the real path argument by tool_use id and only
                    // fall back to scraping the free-text error when the call
                    // was never seen (e.g. resumed transcript) or carries no
                    // path argument (e.g. Bash).
                    let tool = id
                        .as_ref()
                        .and_then(|id| self.tool_names.lock().ok()?.get(id).cloned());
                    if is_question_tool(tool.as_deref()) {
                        continue;
                    }
                    let path = id
                        .as_ref()
                        .and_then(|id| self.tool_paths.lock().ok()?.get(id).cloned())
                        .or_else(|| extract_absolute_path(&text));
                    out.push(EngineEvent::PermissionDenied {
                        tool,
                        path,
                        message: text,
                        tool_use_id: id,
                    });
                }
                // Tool result output emitted in response to tool_use. The
                // tool name is resolved from the tool_use_id recorded at
                // content_block_start, so the result patch lands on the
                // matching row even when tool calls run in parallel.
                if let Some(content) = value
                    .get("message")
                    .and_then(|m| m.get("content"))
                    .and_then(Value::as_array)
                {
                    for block in content {
                        if block.get("type").and_then(Value::as_str) == Some("tool_result") {
                            let tool_call_id = block.get("tool_use_id").and_then(Value::as_str);
                            let name = tool_call_id
                                .and_then(|id| {
                                    self.tool_names
                                        .lock()
                                        .ok()
                                        .and_then(|map| map.get(id).cloned())
                                })
                                .unwrap_or_default();
                            // Error blocks are surfaced as permission denials
                            // above (or narrated by the model); denial-shaped
                            // text without is_error stays silent for the same
                            // reason. Keep both out of the timeline panel to
                            // avoid double-reporting — but the call is over
                            // (a failed command is is_error), so tell the
                            // run-activity panel to stop listing it as running.
                            if block
                                .get("is_error")
                                .and_then(Value::as_bool)
                                .unwrap_or(false)
                                || is_claude_permission_denial(&tool_result_block_text(block))
                            {
                                out.push(super::tool_settled(name, tool_call_id));
                                continue;
                            }
                            let res = value.get("toolUseResult").or_else(|| block.get("content"));
                            out.push(super::tool_result_patch_with_id(name, res, tool_call_id));
                        }
                    }
                }
                if let Ok(mut tasks) = self.tasks.lock() {
                    tasks.call_results(&value, out);
                }
            }
            "result" => {
                let stopped_task_result = self
                    .stopped_task_result_pending
                    .lock()
                    .map(|mut lock| std::mem::take(&mut *lock))
                    .unwrap_or(false);
                if stopped_task_result
                    && value.get("num_turns").and_then(Value::as_u64) == Some(0)
                    && value.get("is_error").and_then(Value::as_bool) != Some(true)
                    // Absent or blank: a CLI variant that omits `result` on
                    // this bookkeeping line must not resurrect the old bug.
                    && value
                        .get("result")
                        .and_then(Value::as_str)
                        .map_or(true, |text| text.trim().is_empty())
                {
                    return;
                }
                // Structured fallback: the final result lists every denial
                // of the turn. The frontend dedupes against the tool_result
                // signal above (same path), so double-reporting is harmless.
                if let Some(denials) = value.get("permission_denials").and_then(Value::as_array) {
                    for denial in denials {
                        let tool = denial
                            .get("tool_name")
                            .and_then(Value::as_str)
                            .map(str::trim)
                            .filter(|t| !t.is_empty())
                            .map(str::to_string);
                        if is_question_tool(tool.as_deref()) {
                            continue;
                        }
                        let path = denial.get("tool_input").and_then(super::tool_path_arg);
                        let tool_use_id = denial
                            .get("tool_use_id")
                            .and_then(Value::as_str)
                            .map(str::trim)
                            .filter(|id| !id.is_empty())
                            .map(str::to_string);
                        if tool.is_some() || path.is_some() {
                            out.push(EngineEvent::PermissionDenied {
                                tool,
                                path,
                                message: String::new(),
                                tool_use_id,
                            });
                        }
                    }
                }
                let session_id = value
                    .get("session_id")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_string);
                let raw_usage = value.get("usage").cloned();
                let usage = if let Ok(mut lock) = self.compact_post_tokens.lock() {
                    match lock.take() {
                        Some(post_tokens) => Some(compact_usage(post_tokens, raw_usage.as_ref())),
                        None => raw_usage,
                    }
                } else {
                    raw_usage
                }
                .map(|usage| attach_reported_context_window(usage, &value))
                .map(|usage| attach_reported_cost(usage, &value));
                // The turn's bill, apart from the usage above (which is what
                // the context meter shows, and is an occupancy after a
                // compaction): stored as the turn's usage row.
                if let Some(totals) = turn_totals(&value) {
                    out.push(EngineEvent::TurnTotals(totals));
                }
                let is_error = value
                    .get("is_error")
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                let subtype = value.get("subtype").and_then(Value::as_str).unwrap_or("");
                let localized_result = value
                    .get("result")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|text| !text.is_empty());
                if is_error || subtype.starts_with("error") {
                    out.push(EngineEvent::Error(
                        localized_result.unwrap_or("claude turn failed").to_string(),
                    ));
                } else {
                    // Local-only commands (`/usage`, `/context`, `/model`, ...)
                    // finish with `num_turns: 0` and no stream events: the
                    // CLI's answer exists only in `result`. Surface it as a
                    // settled assistant message so selecting one is not a
                    // blank turn. The stopped-task bookkeeping line returned
                    // above (empty result), and model turns count at least one
                    // turn.
                    if value.get("num_turns").and_then(Value::as_u64) == Some(0) {
                        if let Some(text) = localized_result {
                            out.push(EngineEvent::Message {
                                role: "assistant".to_string(),
                                text: text.to_string(),
                                path: None,
                                todos: None,
                                args: None,
                                result: None,
                                patch: false,
                                tool_call_id: None,
                            });
                        }
                    }
                    let done = EngineEvent::Done { session_id, usage };
                    match self.steering.lock() {
                        Ok(mut steering) if !steering.waiting.is_empty() => {
                            steering.held_end = Some(done);
                        }
                        _ => out.push(done),
                    }
                }
            }
            "command_lifecycle" => {
                let Some(id) = value.get("command_uuid").and_then(Value::as_str) else {
                    return;
                };
                let Ok(mut steering) = self.steering.lock() else {
                    return;
                };
                match value.get("state").and_then(Value::as_str) {
                    Some("queued") => {
                        steering.waiting.insert(id.to_string());
                    }
                    Some("started") => {
                        if steering.waiting.remove(id) {
                            // This turn, or the one it opens, ends by itself.
                            steering.held_end = None;
                            out.push(EngineEvent::Steered { id: id.to_string() });
                        }
                    }
                    // Dropped unread: nothing follows a turn that had ended.
                    Some("cancelled") => {
                        if steering.waiting.remove(id) && steering.waiting.is_empty() {
                            out.extend(steering.held_end.take());
                        }
                    }
                    _ => {}
                }
            }
            "control_request" => {
                // SDK control protocol asks. AskUserQuestion surfaces to the
                // UI; tool approvals are dispatched separately. MCP elicitation
                // and unknown subtypes receive an immediate response.
                let request = value.get("request");
                let subtype = request
                    .and_then(|r| r.get("subtype"))
                    .and_then(Value::as_str)
                    .unwrap_or("");
                let request_id = value
                    .get("request_id")
                    .and_then(Value::as_str)
                    .unwrap_or("");
                if request_id.is_empty() {
                    return;
                }
                if subtype == "can_use_tool" {
                    let tool_name = request
                        .and_then(|r| r.get("tool_name"))
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .to_string();
                    if tool_name == "AskUserQuestion" {
                        out.push(EngineEvent::Question {
                            request_id: request_id.to_string(),
                            tool_use_id: request
                                .and_then(|r| r.get("tool_use_id"))
                                .and_then(Value::as_str)
                                .map(str::to_string),
                            input: request
                                .and_then(|r| r.get("input"))
                                .cloned()
                                .unwrap_or(Value::Null),
                        });
                    } else {
                        out.push(EngineEvent::ControlPermission {
                            request_id: request_id.to_string(),
                            tool_name,
                            tool_use_id: request
                                .and_then(|r| r.get("tool_use_id"))
                                .and_then(Value::as_str)
                                .map(str::to_string),
                            input: request
                                .and_then(|r| r.get("input"))
                                .cloned()
                                .unwrap_or(Value::Null),
                        });
                    }
                } else if subtype == "elicitation" {
                    // MCP elicitation (form input / confirmation from an MCP
                    // server). No form UI here: decline so the MCP tool call
                    // settles instead of hanging the turn (issue #1432).
                    out.push(EngineEvent::ElicitationDecline {
                        request_id: request_id.to_string(),
                    });
                } else {
                    out.push(EngineEvent::ControlRequestError {
                        request_id: request_id.to_string(),
                        subtype: subtype.to_string(),
                    });
                }
            }
            // Subscription limits, sent by the CLI on its own whenever a
            // request updates them.
            "rate_limit_event" => {
                let windows = rate_limit_windows(&value);
                if !windows.is_empty() {
                    out.push(EngineEvent::RateLimits(windows));
                }
            }
            "control_cancel_request" => {
                if let Some(request_id) = value.get("request_id").and_then(Value::as_str) {
                    out.push(EngineEvent::QuestionSettled {
                        request_id: request_id.to_string(),
                    });
                }
            }
            _ => {}
        }
    }
}

/// The subscription windows of a `rate_limit_event`, read from a real
/// Claude Code 2.1 event (#65):
///
/// ```json
/// {"type":"rate_limit_event","rate_limit_info":{"status":"allowed",
///  "resetsAt":1797533400,"rateLimitType":"five_hour",
///  "unifiedWindows":{"five_hour":{"utilization":0.23,"resetsAt":1797533400,"status":"allowed"},
///                    "seven_day":{"utilization":0.64,"resetsAt":1797807600,"status":"allowed"}}}}
/// ```
///
/// `unifiedWindows` carries every window with its use; the top level names
/// only the window the request counted against, without `utilization`. That
/// top-level window is still read (also from a flat line) when
/// `unifiedWindows` does not list it. `utilization` is a 0–1 fraction,
/// `resetsAt` unix seconds (milliseconds are tolerated). A window with no
/// type cannot be attributed and is dropped.
fn rate_limit_windows(value: &Value) -> Vec<thock_engine_api::usage::RateLimitWindow> {
    let info = value
        .get("rate_limit_info")
        .or_else(|| value.get("rateLimitInfo"))
        .filter(|info| info.is_object())
        .unwrap_or(value);
    let mut windows: Vec<_> = info
        .get("unifiedWindows")
        .or_else(|| info.get("unified_windows"))
        .and_then(Value::as_object)
        .into_iter()
        .flatten()
        .filter(|(id, window)| !id.trim().is_empty() && window.is_object())
        .map(|(id, window)| rate_limit_window(id.trim(), |camel, snake| {
            window.get(camel).or_else(|| window.get(snake)).filter(|v| !v.is_null())
        }))
        .collect();
    let field = |camel: &str, snake: &str| {
        info.get(camel)
            .or_else(|| info.get(snake))
            .or_else(|| value.get(camel))
            .or_else(|| value.get(snake))
            .filter(|v| !v.is_null())
    };
    let named = field("rateLimitType", "rate_limit_type")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|id| !id.is_empty());
    if let Some(id) = named {
        if !windows.iter().any(|w| w.id == id) {
            windows.push(rate_limit_window(id, field));
        }
    }
    windows
}

fn rate_limit_window<'a>(
    id: &str,
    field: impl Fn(&str, &str) -> Option<&'a Value>,
) -> thock_engine_api::usage::RateLimitWindow {
    use thock_engine_api::usage::{percent_from_fraction, resets_at_secs, RateLimitWindow};
    RateLimitWindow {
        id: id.to_string(),
        used_percent: field("utilization", "utilization")
            .and_then(Value::as_f64)
            .and_then(percent_from_fraction),
        resets_at: field("resetsAt", "resets_at").and_then(resets_at_secs),
        status: field("status", "status")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string),
    }
}

/// Claude Code reports its own price for the turn (`total_cost_usd`): put it
/// on the `done` usage as `cost_usd` (`cost_estimated: false`), with the
/// turn's wall time when present.
fn attach_reported_cost(mut usage: Value, source: &Value) -> Value {
    let Some(object) = usage.as_object_mut() else {
        return usage;
    };
    if let Some(cost) = source
        .get("total_cost_usd")
        .and_then(Value::as_f64)
        .filter(|cost| cost.is_finite() && *cost >= 0.0)
    {
        object.insert("cost_usd".to_string(), Value::from(cost));
        object.insert("cost_estimated".to_string(), Value::Bool(false));
    }
    if let Some(duration) = source.get("duration_ms").and_then(Value::as_u64) {
        object.insert("duration_ms".to_string(), Value::from(duration));
    }
    usage
}

/// The turn's billable totals from a `result` line: the sum over every model
/// in `modelUsage` (subagents on another model included) when present, else
/// the line's own `usage`. The busiest model names the turn.
fn turn_totals(source: &Value) -> Option<thock_engine_api::usage::TurnTotals> {
    use thock_engine_api::usage::{token_counts, TokenCounts, TurnTotals};
    let count = |model: &Value, key: &str| model.get(key).and_then(Value::as_u64).unwrap_or(0);
    let mut tokens = TokenCounts::default();
    let mut busiest: Option<(u64, String)> = None;
    let mut model_cost: Option<f64> = None;
    if let Some(models) = source.get("modelUsage").and_then(Value::as_object) {
        for (name, model) in models {
            let part = TokenCounts {
                input: count(model, "inputTokens"),
                output: count(model, "outputTokens"),
                cache_read: count(model, "cacheReadInputTokens"),
                cache_write: count(model, "cacheCreationInputTokens"),
            };
            tokens.input += part.input;
            tokens.output += part.output;
            tokens.cache_read += part.cache_read;
            tokens.cache_write += part.cache_write;
            if let Some(cost) = model.get("costUSD").and_then(Value::as_f64) {
                model_cost = Some(model_cost.unwrap_or(0.0) + cost);
            }
            let weight = part.input + part.output + part.cache_read + part.cache_write;
            if busiest.as_ref().map_or(true, |(best, _)| weight > *best) {
                busiest = Some((weight, name.clone()));
            }
        }
    }
    if tokens.is_empty() {
        tokens = source.get("usage").and_then(token_counts).unwrap_or_default();
    }
    let cost_usd = source
        .get("total_cost_usd")
        .and_then(Value::as_f64)
        .or(model_cost)
        .filter(|cost| cost.is_finite() && *cost >= 0.0);
    // Local-only commands (`/usage`, `/model`…) bill nothing.
    if tokens.is_empty() && cost_usd.map_or(true, |cost| cost == 0.0) {
        return None;
    }
    Some(TurnTotals {
        tokens,
        cost_usd,
        duration_ms: source.get("duration_ms").and_then(Value::as_u64),
        // `[1m]` and similar markers stay on the id; the price list strips them.
        model: busiest.map(|(_, name)| name),
    })
}

/// Fold the CLI's reported context window into a turn's usage.
///
/// Claude's `result` line carries the window per model under `modelUsage`
/// (`{ "<model>": { contextWindow, maxOutputTokens, … } }`); it never sends
/// `model_context_window`, which is the key the rest of the app reads. Without
/// this, every Claude turn fell through to the UI's assumed 200k — wrong for
/// the 1M `[1m]` variants, and unverifiable for the rest.
///
/// A turn can name several models (a subagent on a cheap model, background
/// work). The one that actually ran the turn is the one with the most tokens,
/// so its window wins; entries without a usable window are ignored.
fn attach_reported_context_window(mut usage: Value, source: &Value) -> Value {
    if usage.get("model_context_window").is_some() {
        return usage;
    }
    let Some(models) = source.get("modelUsage").and_then(Value::as_object) else {
        return usage;
    };
    let busiest = models
        .values()
        .filter_map(|model| {
            let window = model.get("contextWindow").and_then(Value::as_i64)?;
            if window <= 0 {
                return None;
            }
            let tokens: i64 = [
                "inputTokens",
                "outputTokens",
                "cacheReadInputTokens",
                "cacheCreationInputTokens",
            ]
            .iter()
            .filter_map(|key| model.get(*key).and_then(Value::as_i64))
            .sum();
            Some((tokens, window))
        })
        .max_by_key(|(tokens, _)| *tokens);
    let Some((_, window)) = busiest else {
        return usage;
    };
    if let Some(object) = usage.as_object_mut() {
        object.insert("model_context_window".to_string(), Value::from(window));
    }
    usage
}

/// Usage snapshot for a compacted turn. Occupancy is the post-compaction
/// remainder (`post_tokens`), not the turn's billing input, but the turn's
/// output still enters the context afterwards and the reported context
/// window is carried over so the breakdown keeps its segments and scale
/// (total = post_tokens + output_tokens).
fn compact_usage(post_tokens: i64, raw: Option<&Value>) -> Value {
    let output = raw
        .and_then(|u| u.get("output_tokens"))
        .and_then(Value::as_i64)
        .unwrap_or(0);
    let mut usage = serde_json::json!({
        "input_tokens": post_tokens,
        "output_tokens": output,
        "total_tokens": post_tokens + output,
    });
    if let (Some(raw), Some(obj)) = (raw, usage.as_object_mut()) {
        if let Some(window) = raw.get("model_context_window") {
            obj.insert("model_context_window".to_string(), window.clone());
        }
    }
    usage
}

/// A declined or skipped question is the user's own answer, not a permission
/// the user could grant here: never surface it as a grant card (CodeBuddy
/// lists a declined AskUserQuestion in the result's `permission_denials`).
fn is_question_tool(tool: Option<&str>) -> bool {
    tool == Some("AskUserQuestion")
}

fn is_claude_permission_denial(message: &str) -> bool {
    // Tool output can contain OS errors or arbitrary prose. Match the known
    // Claude refusal template here; other denials use result.permission_denials.
    let normalized = message.trim().trim_end_matches('.').to_ascii_lowercase();
    normalized.starts_with("claude requested permissions to ")
        && (normalized.ends_with(", but you haven't granted it yet")
            || normalized.ends_with(", but you have not granted it yet"))
}

/// First absolute-path-looking token in free text: Windows `C:\…` / `C:/…`
/// or POSIX `/…`, with surrounding quotes and punctuation trimmed.
fn extract_absolute_path(text: &str) -> Option<String> {
    for token in text.split_whitespace() {
        let cleaned = token.trim_matches(|c: char| {
            matches!(
                c,
                '"' | '\'' | '`' | ',' | ';' | ')' | '(' | '[' | ']' | '{' | '}' | '.'
            )
        });
        let bytes = cleaned.as_bytes();
        if cleaned.len() >= 3
            && bytes[0].is_ascii_alphabetic()
            && bytes[1] == b':'
            && (bytes[2] == b'\\' || bytes[2] == b'/')
        {
            return Some(cleaned.to_string());
        }
        if cleaned.starts_with('/') && cleaned.len() > 1 {
            return Some(cleaned.to_string());
        }
    }
    None
}

/// Text payload of a single tool_result block: plain string or joined text
/// parts.
pub(crate) fn tool_result_block_text(block: &Value) -> String {
    match block.get("content") {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Array(parts)) => parts
            .iter()
            .filter(|p| p.get("type").and_then(Value::as_str) == Some("text"))
            .filter_map(|p| p.get("text").and_then(Value::as_str))
            .collect::<Vec<_>>()
            .join("\n"),
        _ => String::new(),
    }
}

/// (tool_use id, denial text) pairs of tool_result blocks in a "user" stream line.
fn tool_result_permission_denials(value: &Value) -> Vec<(Option<String>, String)> {
    let mut out = Vec::new();
    let Some(content) = value
        .get("message")
        .and_then(|m| m.get("content"))
        .and_then(Value::as_array)
    else {
        return out;
    };
    for block in content {
        if block.get("type").and_then(Value::as_str) != Some("tool_result") {
            continue;
        }
        if !block
            .get("is_error")
            .and_then(Value::as_bool)
            .unwrap_or(false)
        {
            continue;
        }
        let text = tool_result_block_text(block);
        if is_claude_permission_denial(&text) {
            let id = block
                .get("tool_use_id")
                .and_then(Value::as_str)
                .map(str::to_string);
            out.push((id, text.trim().chars().take(500).collect()));
        }
    }
    out
}

/// Human-readable line for a `system/api_retry` event.
fn format_api_retry(value: &Value) -> String {
    let attempt = value.get("attempt").and_then(Value::as_u64).unwrap_or(0);
    let max = value
        .get("max_retries")
        .and_then(Value::as_u64)
        .unwrap_or(0);
    let delay_ms = value
        .get("retry_delay_ms")
        .and_then(Value::as_u64)
        .unwrap_or(0);
    let detail = value
        .get("error")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|e| !e.is_empty() && *e != "unknown");
    let mut msg = match value.get("error_status").and_then(Value::as_u64) {
        Some(code) => match detail {
            Some(detail) => format!("API error (HTTP {code}: {detail})"),
            None => format!("API error (HTTP {code})"),
        },
        None => match detail {
            Some(detail) => format!("API error: {detail}"),
            None => "API error".to_string(),
        },
    };
    msg.push_str(&format!(
        "; retrying ({attempt}/{max}) in {:.1}s",
        delay_ms as f64 / 1000.0
    ));
    msg
}

/// Anthropic SSE wrapped events (requires --include-partial-messages).
fn parse_stream_event(
    pending: &Mutex<HashMap<u64, PendingTool>>,
    tool_names: &Mutex<HashMap<String, String>>,
    tool_paths: &Mutex<HashMap<String, String>>,
    updates: &Mutex<Updates>,
    value: &Value,
    out: &mut Vec<EngineEvent>,
) {
    let Some(event) = value.get("event") else {
        return;
    };
    match event.get("type").and_then(Value::as_str) {
        Some("message_start") => {
            if let Ok(mut updates) = updates.lock() {
                updates.text.clear();
                updates.expected = thock_engine_api::claude_updates::for_the_user(
                    value.get("thinking_display").and_then(Value::as_str),
                    event.pointer("/message/model").and_then(Value::as_str),
                );
            }
            out.push(EngineEvent::Generation { active: true })
        }
        // Decode window closes after the last block (tool arguments included).
        Some("message_stop") => out.push(EngineEvent::Generation { active: false }),
        Some("content_block_delta") => parse_content_block_delta(pending, updates, event, out),
        // Tool calls surface at block start with `input: {}`; the real
        // arguments stream in as `input_json_delta` and flush on stop.
        Some("content_block_start") => {
            parse_content_block_start(pending, tool_names, tool_paths, event, out)
        }
        Some("content_block_stop") => {
            let update = updates.lock().map(|mut updates| std::mem::take(&mut updates.text)).unwrap_or_default();
            if !update.trim().is_empty() {
                out.push(thock_engine_api::events::assistant_message(update));
            }
            parse_content_block_stop(pending, tool_paths, event, out)
        }
        _ => {}
    }
}

fn parse_content_block_delta(
    pending: &Mutex<HashMap<u64, PendingTool>>,
    updates: &Mutex<Updates>,
    event: &Value,
    out: &mut Vec<EngineEvent>,
) {
    let Some(delta) = event.get("delta") else {
        return;
    };
    match delta.get("type").and_then(Value::as_str) {
        Some("text_delta") | Some("thinking_delta") => {
            let is_thinking = delta.get("type").and_then(Value::as_str) == Some("thinking_delta");
            let key = if is_thinking { "thinking" } else { "text" };
            let Some(text) = delta.get(key).and_then(Value::as_str) else {
                return;
            };
            if text.is_empty() {
                return;
            }
            if is_thinking {
                if let Ok(mut updates) = updates.lock() {
                    if updates.expected {
                        updates.text.push_str(text);
                        return;
                    }
                }
                out.push(EngineEvent::Thinking(text.to_string()));
            } else {
                out.push(EngineEvent::Delta(text.to_string()));
            }
        }
        Some("input_json_delta") => {
            let Some(partial) = delta.get("partial_json").and_then(Value::as_str) else {
                return;
            };
            if partial.is_empty() {
                return;
            }
            let Some(index) = event.get("index").and_then(Value::as_u64) else {
                return;
            };
            if let Ok(mut map) = pending.lock() {
                if let Some(tool) = map.get_mut(&index) {
                    tool.json.push_str(partial);
                    // The page's code as it is written, for the artifact
                    // panel (#102). Only new text is sent, never the whole.
                    if let Some(draft) = tool.draft.as_mut() {
                        if let Some((path, text)) = draft.next(&tool.json) {
                            out.push(EngineEvent::FileDraft {
                                path,
                                text,
                                tool_call_id: tool.tool_call_id.clone(),
                            });
                        }
                    }
                }
            }
        }
        _ => {}
    }
}

fn parse_content_block_start(
    pending: &Mutex<HashMap<u64, PendingTool>>,
    tool_names: &Mutex<HashMap<String, String>>,
    tool_paths: &Mutex<HashMap<String, String>>,
    event: &Value,
    out: &mut Vec<EngineEvent>,
) {
    let Some(block) = event.get("content_block") else {
        return;
    };
    let block_type = block.get("type").and_then(Value::as_str).unwrap_or("");
    // Activity marker for the run-status panel: a thinking block can run for
    // minutes without a single visible delta (omitted thinking display), and
    // only its start tells the user the model is working rather than stalled.
    out.push(EngineEvent::Block {
        kind: Some(match block_type {
            "thinking" | "redacted_thinking" => "thinking",
            "text" => "text",
            "tool_use" => "tool_input",
            _ => "other",
        }),
    });
    if block_type != "tool_use" {
        return;
    }
    let name = block
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or("tool")
        .to_string();
    let input = block.get("input");
    if let Some(id) = block.get("id").and_then(Value::as_str) {
        if let Ok(mut map) = tool_names.lock() {
            map.insert(id.to_string(), name.clone());
        }
        // Non-streaming lines carry the full input at block start; record
        // its path argument immediately (partial streams patch it at stop).
        if let Some(path) = input.and_then(super::tool_path_arg) {
            if let Ok(mut map) = tool_paths.lock() {
                map.insert(id.to_string(), path);
            }
        }
    }
    let tool_call_id = block.get("id").and_then(Value::as_str).map(str::to_string);
    if let Some(index) = event.get("index").and_then(Value::as_u64) {
        if let Ok(mut map) = pending.lock() {
            map.insert(
                index,
                PendingTool {
                    name: name.clone(),
                    id: block.get("id").and_then(Value::as_str).map(str::to_string),
                    json: String::new(),
                    tool_call_id: tool_call_id.clone(),
                    draft: (name == "Write").then(Default::default),
                },
            );
        }
    }
    // Name-only start so the timeline can show the tool immediately; args
    // patch in when the JSON stream completes (or if input is already full).
    out.push(tool_call_message_with_id(name, input, tool_call_id.as_deref()));
}

fn parse_content_block_stop(
    pending: &Mutex<HashMap<u64, PendingTool>>,
    tool_paths: &Mutex<HashMap<String, String>>,
    event: &Value,
    out: &mut Vec<EngineEvent>,
) {
    out.push(EngineEvent::Block { kind: None });
    let Some(index) = event.get("index").and_then(Value::as_u64) else {
        return;
    };
    let Some(tool) = pending.lock().ok().and_then(|mut map| map.remove(&index)) else {
        return;
    };
    let trimmed = tool.json.trim();
    if trimmed.is_empty() {
        return;
    }
    let Ok(args) = serde_json::from_str::<Value>(trimmed) else {
        return;
    };
    if let (Some(id), Some(path)) = (tool.id.as_ref(), super::tool_path_arg(&args)) {
        if let Ok(mut map) = tool_paths.lock() {
            map.insert(id.clone(), path);
        }
    }
    out.push(tool_call_patch_with_id(
        tool.name,
        Some(&args),
        tool.tool_call_id.as_deref(),
    ));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn init_event_reports_who_pays() {
        // Shape of a real `claude -p` 2.1.352 init with the claude.ai login.
        let hint = |source: Option<&str>| {
            let mut line = serde_json::json!({"type": "system", "subtype": "init", "session_id": "s-b"});
            if let Some(source) = source {
                line["apiKeySource"] = serde_json::json!(source);
            }
            let mut out = Vec::new();
            ClaudeEngine::new().parse_line(&line.to_string(), &mut out);
            out.into_iter().find_map(|event| match event {
                EngineEvent::BillingHint(billing) => Some(billing),
                _ => None,
            })
        };
        use thock_engine_api::usage::Billing;
        assert_eq!(hint(Some("none")), Some(Billing::Equivalent));
        assert_eq!(hint(Some("ANTHROPIC_API_KEY")), Some(Billing::Spend));
        assert_eq!(hint(None), None);
    }

    #[test]
    fn init_event_reports_mcp_servers_and_tools() {
        let line = serde_json::json!({
            "type": "system",
            "subtype": "init",
            "session_id": "s-1",
            "mcp_servers": [
                { "name": "alpha", "status": "connected" },
                { "name": "broken", "status": "failed" },
                { "name": "  " }
            ],
            "tools": ["Bash", "mcp__alpha__search", 7]
        })
        .to_string();
        let mut out = Vec::new();
        ClaudeEngine::new().parse_line(&line, &mut out);
        let (servers, tools) = out
            .iter()
            .find_map(|event| match event {
                EngineEvent::McpServers { servers, tools } => Some((servers, tools)),
                _ => None,
            })
            .expect("init must emit an MCP snapshot event");
        assert_eq!(
            servers,
            &vec![
                ("alpha".to_string(), Some("connected".to_string())),
                ("broken".to_string(), Some("failed".to_string())),
            ]
        );
        assert_eq!(
            tools,
            &vec!["Bash".to_string(), "mcp__alpha__search".to_string()]
        );

        // An init without mcp_servers produces no event (no snapshot out of thin air).
        let mut out = Vec::new();
        ClaudeEngine::new().parse_line(
            &serde_json::json!({
                "type": "system",
                "subtype": "init",
                "session_id": "s-2",
                "mcp_servers": []
            })
            .to_string(),
            &mut out,
        );
        assert!(!out
            .iter()
            .any(|event| matches!(event, EngineEvent::McpServers { .. })));
    }

    #[test]
    fn init_event_reports_advertised_slash_commands() {
        let mut out = Vec::new();
        ClaudeEngine::new().parse_line(
            &serde_json::json!({
                "type": "system",
                "subtype": "init",
                "session_id": "s-3",
                "slash_commands": ["loop", "  ", 7, "superpowers:brainstorming"]
            })
            .to_string(),
            &mut out,
        );
        let commands = out
            .iter()
            .find_map(|event| match event {
                EngineEvent::SlashCommands(commands) => Some(commands),
                _ => None,
            })
            .expect("init must emit the advertised command list");
        assert_eq!(
            commands,
            &vec!["loop".to_string(), "superpowers:brainstorming".to_string()]
        );

        // An init payload without the field advertises nothing.
        let mut out = Vec::new();
        ClaudeEngine::new().parse_line(
            &serde_json::json!({
                "type": "system",
                "subtype": "init",
                "session_id": "s-4"
            })
            .to_string(),
            &mut out,
        );
        assert!(!out
            .iter()
            .any(|event| matches!(event, EngineEvent::SlashCommands(_))));
    }

    #[test]
    fn local_command_output_reaches_the_chat() {
        // Local commands skip the model: the text is only in the `<synthetic>` assistant snapshot and result.result.
        let engine = ClaudeEngine::new();
        let mut out = Vec::new();
        for line in [
            serde_json::json!({
                "type": "assistant",
                "session_id": "s-local",
                "message": {
                    "id": "m1", "model": "<synthetic>", "role": "assistant", "type": "message",
                    "content": [{"type": "text", "text": "Estimated cost: $0.0000"}]
                }
            }),
            serde_json::json!({
                "type": "result", "subtype": "success", "is_error": false,
                "num_turns": 0, "session_id": "s-local",
                "result": "Estimated cost: $0.0000"
            }),
        ] {
            engine.parse_line(&line.to_string(), &mut out);
        }
        let shown = out.iter().any(|event| match event {
            EngineEvent::Delta(text) => text.contains("Estimated cost"),
            EngineEvent::Message { role, text, .. } => {
                role == "assistant" && text.contains("Estimated cost")
            }
            _ => false,
        });
        assert!(shown, "local command output produced no text event: {out:?}");
        assert!(
            !out.iter()
                .any(|event| matches!(event, EngineEvent::Model(model) if model.starts_with('<'))),
            "`<synthetic>` must not replace the session model display: {out:?}"
        );
    }

    #[test]
    fn assistant_snapshot_reports_the_served_selection() {
        let mut out = Vec::new();
        ClaudeEngine::new().parse_line(
            &serde_json::json!({
                "type": "assistant",
                "session_id": "s-1",
                "message": { "model": "claude-opus-4", "thinking_effort": "high" }
            })
            .to_string(),
            &mut out,
        );
        assert!(
            out.iter().any(|e| matches!(
                e,
                EngineEvent::Served { model: Some(model), effort: Some(effort) }
                    if model == "claude-opus-4" && effort == "high"
            )),
            "got {out:?}"
        );

        // `<synthetic>` marks a message the CLI fabricated locally (an error
        // or an interrupt): not a served model, so no evidence is emitted.
        let mut out = Vec::new();
        ClaudeEngine::new().parse_line(
            &serde_json::json!({
                "type": "assistant",
                "message": { "model": "<synthetic>" }
            })
            .to_string(),
            &mut out,
        );
        assert!(
            !out.iter().any(|e| matches!(e, EngineEvent::Served { .. })),
            "got {out:?}"
        );

        // A top-level level is accepted only when the streamed assistant
        // event explicitly carries it.
        let mut out = Vec::new();
        ClaudeEngine::new().parse_line(
            &serde_json::json!({
                "type": "assistant",
                "session_id": "s-1",
                "effort": "max",
                "message": { "model": "claude-opus-4" }
            })
            .to_string(),
            &mut out,
        );
        assert!(
            out.iter().any(|e| matches!(e, EngineEvent::Effort(level) if level == "max")),
            "got {out:?}"
        );
        assert!(
            out.iter().any(|e| matches!(
                e,
                EngineEvent::Served { model: Some(_), effort: Some(effort) } if effort == "max"
            )),
            "got {out:?}"
        );
    }

    #[test]
    fn assistant_message_reports_actual_thinking_effort() {
        let line = serde_json::json!({
            "type": "assistant",
            "session_id": "s-1",
            "message": { "model": "claude-opus-4", "thinking_effort": "high" }
        })
        .to_string();
        let mut out = Vec::new();
        ClaudeEngine::new().parse_line(&line, &mut out);
        assert!(
            out.iter()
                .any(|e| matches!(e, EngineEvent::Effort(level) if level == "high")),
            "got {out:?}"
        );

        // Top-level fallback; blank values are ignored.
        let mut out = Vec::new();
        ClaudeEngine::new().parse_line(
            &serde_json::json!({ "type": "assistant", "thinking_effort": " low " }).to_string(),
            &mut out,
        );
        assert!(
            out.iter()
                .any(|e| matches!(e, EngineEvent::Effort(level) if level == "low")),
            "got {out:?}"
        );
        let mut out = Vec::new();
        ClaudeEngine::new().parse_line(
            &serde_json::json!({ "type": "assistant", "thinking_effort": "  " }).to_string(),
            &mut out,
        );
        assert!(
            !out.iter().any(|e| matches!(e, EngineEvent::Effort(_))),
            "got {out:?}"
        );
    }

    #[test]
    fn assistant_snapshot_without_effort_keeps_it_unreported() {
        let mut out = Vec::new();
        ClaudeEngine::new().parse_line(
            &serde_json::json!({
                "type": "assistant",
                "session_id": "s-1",
                "message": { "model": "claude-opus-4" }
            })
            .to_string(),
            &mut out,
        );
        assert!(
            out.iter().any(|event| matches!(
                event,
                EngineEvent::Served { model: Some(model), effort: None }
                    if model == "claude-opus-4"
            )),
            "model remains reported while effort stays unknown: {out:?}"
        );
        assert!(
            !out.iter().any(|event| matches!(event, EngineEvent::Effort(_))),
            "missing stream effort must not be inferred: {out:?}"
        );
    }

    #[test]
    fn ask_user_question_control_request_emits_question() {
        let line = serde_json::json!({
            "type": "control_request",
            "request_id": "req-1",
            "request": {
                "subtype": "can_use_tool",
                "tool_name": "AskUserQuestion",
                "tool_use_id": "call_1",
                "requires_user_interaction": true,
                "input": { "questions": [ { "question": "Q?", "header": "H",
                    "options": [ {"label": "A", "description": "a"}, {"label": "B", "description": "b"} ] } ] }
            }
        })
        .to_string();
        let mut out = Vec::new();
        ClaudeEngine::new().parse_line(&line, &mut out);
        assert_eq!(out.len(), 1);
        match &out[0] {
            EngineEvent::Question {
                request_id,
                tool_use_id,
                input,
            } => {
                assert_eq!(request_id, "req-1");
                assert_eq!(tool_use_id.as_deref(), Some("call_1"));
                assert_eq!(input["questions"][0]["header"], "H");
            }
            other => panic!("expected question event, got {other:?}"),
        }
    }

    #[test]
    fn tool_permission_response_is_scoped_to_one_request() {
        let input = serde_json::json!({ "command": "pwd", "description": "Show working directory" });
        let allow = super::tool_permission_response("approval-1", "Bash", Ok(&input));
        assert_eq!(allow["response"]["request_id"], "approval-1");
        assert_eq!(
            allow["response"]["response"],
            serde_json::json!({ "behavior": "allow", "updatedInput": input })
        );
        let deny = super::tool_permission_response("approval-1", "Bash", Err(super::ToolDenial::User));
        assert_eq!(deny["response"]["response"]["behavior"], "deny");
        assert!(deny["response"]["response"].get("updatedInput").is_none());
    }

    #[test]
    fn tool_denial_text_tells_the_model_who_refused() {
        let message = |denial| {
            super::tool_permission_response("r", "Bash", Err(denial))["response"]["response"]["message"]
                .as_str()
                .unwrap()
                .to_string()
        };
        let user = message(super::ToolDenial::User);
        let timeout = message(super::ToolDenial::Timeout);
        let unshown = message(super::ToolDenial::Unshown);
        assert_eq!(user, "The user denied permission for this Bash call.");
        assert!(timeout.starts_with("Nobody answered the permission prompt for this Bash call"));
        assert!(unshown.contains("could not be shown to the user"));
        // Only the user's own refusal may claim the user refused.
        for automatic in [&timeout, &unshown] {
            assert!(!automatic.contains("user denied"), "{automatic}");
            assert!(automatic.contains("Work around it"), "{automatic}");
        }
    }

    #[test]
    fn tool_permission_request_preserves_input_for_approval() {
        let line = serde_json::json!({
            "type": "control_request",
            "request_id": "req-2",
            "request": { "subtype": "can_use_tool", "tool_name": "Bash", "input": { "command": "pwd" } }
        })
        .to_string();
        let mut out = Vec::new();
        ClaudeEngine::new().parse_line(&line, &mut out);
        match &out[..] {
            [EngineEvent::ControlPermission {
                request_id,
                tool_name,
                input,
                ..
            }] => {
                assert_eq!(request_id, "req-2");
                assert_eq!(tool_name, "Bash");
                assert_eq!(input, &serde_json::json!({ "command": "pwd" }));
            }
            other => panic!("expected tool permission request, got {other:?}"),
        }
    }

    #[test]
    fn control_cancel_request_settles_the_question() {
        let line = serde_json::json!({
            "type": "control_cancel_request",
            "request_id": "req-3"
        })
        .to_string();
        let mut out = Vec::new();
        ClaudeEngine::new().parse_line(&line, &mut out);
        match &out[..] {
            [EngineEvent::QuestionSettled { request_id }] => assert_eq!(request_id, "req-3"),
            other => panic!("expected settled event, got {other:?}"),
        }
    }

    #[test]
    fn mcp_elicitation_control_request_declines_in_place() {
        let line = serde_json::json!({
            "type": "control_request",
            "request_id": "req-elicit-1",
            "request": {
                "subtype": "elicitation",
                "mcp_server_name": "elicit-demo",
                "message": "Continue?",
                "requested_schema": { "type": "object", "properties": { "ok": { "type": "boolean" } } }
            }
        })
        .to_string();
        let mut out = Vec::new();
        ClaudeEngine::new().parse_line(&line, &mut out);
        match &out[..] {
            [EngineEvent::ElicitationDecline { request_id }] => {
                assert_eq!(request_id, "req-elicit-1");
            }
            other => panic!("expected elicitation decline event, got {other:?}"),
        }
    }

    #[test]
    fn unknown_control_request_subtypes_error_in_place() {
        let line = serde_json::json!({
            "type": "control_request",
            "request_id": "req-unknown-1",
            "request": { "subtype": "future_ask", "payload": {} }
        })
        .to_string();
        let mut out = Vec::new();
        ClaudeEngine::new().parse_line(&line, &mut out);
        match &out[..] {
            [EngineEvent::ControlRequestError { request_id, subtype }] => {
                assert_eq!(request_id, "req-unknown-1");
                assert_eq!(subtype, "future_ask");
            }
            other => panic!("expected control error event, got {other:?}"),
        }
    }

    #[test]
    fn control_request_without_id_is_ignored() {
        let line = serde_json::json!({
            "type": "control_request",
            "request": { "subtype": "elicitation", "message": "Continue?" }
        })
        .to_string();
        let mut out = Vec::new();
        ClaudeEngine::new().parse_line(&line, &mut out);
        assert!(out.is_empty(), "no request_id, nothing to answer: {out:?}");
    }

    #[test]
    fn stream_message_boundaries_open_and_close_the_generation_window() {
        let engine = ClaudeEngine::new();
        let start = serde_json::json!({
            "type": "stream_event",
            "event": { "type": "message_start", "message": { "id": "msg_1" } }
        })
        .to_string();
        let stop = serde_json::json!({
            "type": "stream_event",
            "event": { "type": "message_stop" }
        })
        .to_string();
        let mut out = Vec::new();
        engine.parse_line(&start, &mut out);
        engine.parse_line(&stop, &mut out);
        assert_eq!(out.len(), 2);
        assert!(matches!(&out[0], EngineEvent::Generation { active: true }));
        assert!(matches!(&out[1], EngineEvent::Generation { active: false }));
    }

    #[test]
    fn tool_use_block_start_emits_tool_message() {
        let line = serde_json::json!({
            "type": "stream_event",
            "event": {
                "type": "content_block_start",
                "index": 1,
                "content_block": { "type": "tool_use", "id": "toolu_1", "name": "Bash", "input": {} }
            }
        })
        .to_string();
        let mut out = Vec::new();
        ClaudeEngine::new().parse_line(&line, &mut out);
        assert_eq!(out.len(), 2);
        assert!(matches!(&out[0], EngineEvent::Block { kind: Some("tool_input") }));
        match &out[1] {
            EngineEvent::Message {
                role,
                text,
                args,
                tool_call_id,
                ..
            } => {
                assert_eq!(role, "tool");
                assert_eq!(text, "Bash");
                assert!(args.is_none());
                assert_eq!(tool_call_id.as_deref(), Some("toolu_1"));
            }
            _ => panic!("expected tool message"),
        }
    }

    #[test]
    fn tool_use_input_json_delta_patches_args() {
        let engine = ClaudeEngine::new();
        let start = serde_json::json!({
            "type": "stream_event",
            "event": {
                "type": "content_block_start",
                "index": 1,
                "content_block": { "type": "tool_use", "id": "toolu_1", "name": "Read", "input": {} }
            }
        })
        .to_string();
        let delta = serde_json::json!({
            "type": "stream_event",
            "event": {
                "type": "content_block_delta",
                "index": 1,
                "delta": { "type": "input_json_delta", "partial_json": "{\"file_path\":\"src/a.ts\"}" }
            }
        })
        .to_string();
        let stop = serde_json::json!({
            "type": "stream_event",
            "event": { "type": "content_block_stop", "index": 1 }
        })
        .to_string();
        let mut out = Vec::new();
        engine.parse_line(&start, &mut out);
        engine.parse_line(&delta, &mut out);
        assert_eq!(out.len(), 2, "block marker + name-only tool row");
        out.clear();
        engine.parse_line(&stop, &mut out);
        assert_eq!(out.len(), 2);
        assert!(matches!(&out[0], EngineEvent::Block { kind: None }));
        match &out[1] {
            EngineEvent::Message {
                text,
                path,
                args,
                patch,
                tool_call_id,
                ..
            } => {
                assert_eq!(text, "Read");
                assert_eq!(path.as_deref(), Some("src/a.ts"));
                assert_eq!(args, &Some(serde_json::json!({"file_path": "src/a.ts"})));
                assert!(*patch);
                assert_eq!(tool_call_id.as_deref(), Some("toolu_1"));
            }
            _ => panic!("expected patched tool message"),
        }
    }

    /// #102: the code of a page Claude is writing reaches the artifact panel
    /// while it arrives; other files and other tools send nothing extra.
    #[test]
    fn a_page_being_written_is_forwarded_piece_by_piece() {
        let engine = ClaudeEngine::new();
        let line = |event: serde_json::Value| {
            serde_json::json!({ "type": "stream_event", "event": event }).to_string()
        };
        let start = |index: u64, name: &str| {
            line(serde_json::json!({
                "type": "content_block_start",
                "index": index,
                "content_block": { "type": "tool_use", "id": format!("toolu_{index}"), "name": name, "input": {} }
            }))
        };
        let delta = |index: u64, partial: &str| {
            line(serde_json::json!({
                "type": "content_block_delta",
                "index": index,
                "delta": { "type": "input_json_delta", "partial_json": partial }
            }))
        };
        let drafts = |out: &[EngineEvent]| -> Vec<(String, String, Option<String>)> {
            out.iter()
                .filter_map(|event| match event {
                    EngineEvent::FileDraft { path, text, tool_call_id } => {
                        Some((path.clone(), text.clone(), tool_call_id.clone()))
                    }
                    _ => None,
                })
                .collect()
        };

        let mut out = Vec::new();
        engine.parse_line(&start(0, "Write"), &mut out);
        for piece in [
            "{\"file_path\": \"/ws/src/index",
            ".html\", \"content\": \"<p>Ca",
            "sco\\n</p><script>/*BUN",
            "DLE*/</script>\"}",
        ] {
            engine.parse_line(&delta(0, piece), &mut out);
        }
        let got = drafts(&out);
        let text: String = got.iter().map(|(_, text, _)| text.as_str()).collect();
        assert_eq!(text, "<p>Casco\n</p><script>/*BUNDLE*/</script>");
        assert!(got.iter().all(|(path, _, id)| path == "/ws/src/index.html"
            && id.as_deref() == Some("toolu_0")));
        assert_eq!(got.len(), 3, "one event per piece that added text");

        out.clear();
        engine.parse_line(&start(1, "Write"), &mut out);
        engine.parse_line(&delta(1, "{\"file_path\":\"/ws/build.mjs\",\"content\":\"x\"}"), &mut out);
        engine.parse_line(&start(2, "Edit"), &mut out);
        engine.parse_line(
            &delta(2, "{\"file_path\":\"/ws/a.html\",\"old_string\":\"a\",\"new_string\":\"b\"}"),
            &mut out,
        );
        assert!(drafts(&out).is_empty());
    }

    #[test]
    fn tool_result_is_attributed_via_tool_use_id() {
        let engine = ClaudeEngine::new();
        let start = serde_json::json!({
            "type": "stream_event",
            "event": {
                "type": "content_block_start",
                "index": 0,
                "content_block": { "type": "tool_use", "id": "toolu_1", "name": "Bash", "input": {} }
            }
        })
        .to_string();
        let user = serde_json::json!({
            "type": "user",
            "message": {
                "content": [
                    { "type": "tool_result", "tool_use_id": "toolu_1", "content": "On branch main" }
                ]
            }
        })
        .to_string();
        let mut out = Vec::new();
        engine.parse_line(&start, &mut out);
        out.clear();
        engine.parse_line(&user, &mut out);
        let patch = out
            .iter()
            .find(|e| {
                matches!(
                    e,
                    EngineEvent::Message {
                        patch: true,
                        result: Some(_),
                        ..
                    }
                )
            })
            .expect("expected a tool result patch");
        match patch {
            EngineEvent::Message {
                text,
                result,
                patch,
                tool_call_id,
                ..
            } => {
                assert_eq!(text, "Bash");
                assert_eq!(result, &Some(serde_json::json!("On branch main")));
                assert!(*patch);
                assert_eq!(tool_call_id.as_deref(), Some("toolu_1"));
            }
            _ => unreachable!(),
        }
    }

    /// Live wire: TaskCreate and TaskGet both answer with a `toolUseResult`
    /// of `{task:{id,subject,...}}`. Only the creation names a new todo id;
    /// reading a task must not patch the list (it used to reset it to pending).
    #[test]
    fn task_create_result_carries_the_id_and_task_get_patches_nothing() {
        let engine = ClaudeEngine::new();
        let start = |id: &str, name: &str| {
            serde_json::json!({
                "type": "stream_event",
                "event": {
                    "type": "content_block_start",
                    "index": 0,
                    "content_block": { "type": "tool_use", "id": id, "name": name, "input": {} }
                }
            })
            .to_string()
        };
        let answer = |id: &str, envelope: Value, text: &str| {
            serde_json::json!({
                "type": "user",
                "message": { "content": [
                    { "type": "tool_result", "tool_use_id": id, "content": text }
                ]},
                "toolUseResult": envelope
            })
            .to_string()
        };
        let result_todos = |out: &[EngineEvent]| {
            out.iter()
                .find_map(|e| match e {
                    EngineEvent::Message { patch: true, result: Some(_), todos, .. } => Some(todos.clone()),
                    _ => None,
                })
                .expect("expected a tool result patch")
        };

        let mut out = Vec::new();
        engine.parse_line(&start("toolu_c", "TaskCreate"), &mut out);
        out.clear();
        engine.parse_line(
            &answer(
                "toolu_c",
                serde_json::json!({"task": {"id": "1", "subject": "A"}}),
                "Task #1 created successfully: A",
            ),
            &mut out,
        );
        let created = result_todos(&out).expect("TaskCreate result is a todo fact");
        assert_eq!(created.items[0].id.as_deref(), Some("1"));
        assert_eq!(created.items[0].content, "A");

        out.clear();
        engine.parse_line(&start("toolu_g", "TaskGet"), &mut out);
        out.clear();
        engine.parse_line(
            &answer(
                "toolu_g",
                serde_json::json!({"task": {"id": "1", "subject": "A", "description": "",
                    "status": "completed", "blocks": [], "blockedBy": []}}),
                "Task #1: A\nStatus: completed\nDescription: ",
            ),
            &mut out,
        );
        assert!(result_todos(&out).is_none(), "TaskGet must not patch the todo list");
    }

    #[test]
    fn api_retry_system_event_reports_progress_without_settling() {
        let line = serde_json::json!({
            "type": "system",
            "subtype": "api_retry",
            "attempt": 3,
            "max_retries": 10,
            "retry_delay_ms": 9560,
            "error_status": 529,
            "error": "overloaded",
            "session_id": "s-1"
        })
        .to_string();
        let mut out = Vec::new();
        ClaudeEngine::new().parse_line(&line, &mut out);
        assert_eq!(out.len(), 2);
        match &out[1] {
            EngineEvent::Retry {
                attempt,
                max,
                message,
            } => {
                assert_eq!((*attempt, *max), (3, 10));
                assert!(message.contains("529"), "{message}");
                assert!(message.contains("9.6s"), "{message}");
            }
            other => panic!("expected retry progress, got {other:?}"),
        }
    }

    #[test]
    fn api_retry_without_status_falls_back_to_error_text() {
        let line = serde_json::json!({
            "type": "system",
            "subtype": "api_retry",
            "attempt": 1,
            "max_retries": 10,
            "retry_delay_ms": 1000,
            "error_status": null,
            "error": "unknown"
        })
        .to_string();
        let mut out = Vec::new();
        ClaudeEngine::new().parse_line(&line, &mut out);
        match &out[0] {
            EngineEvent::Retry { message, .. } => {
                assert!(message.starts_with("API error;"), "{message}")
            }
            other => panic!("expected retry progress, got {other:?}"),
        }
    }

    #[test]
    fn text_block_start_emits_only_the_activity_marker() {
        let line = serde_json::json!({
            "type": "stream_event",
            "event": {
                "type": "content_block_start",
                "index": 0,
                "content_block": { "type": "text", "text": "" }
            }
        })
        .to_string();
        let mut out = Vec::new();
        ClaudeEngine::new().parse_line(&line, &mut out);
        // No timeline content, only the run-activity marker.
        assert_eq!(out.len(), 1);
        assert!(matches!(&out[0], EngineEvent::Block { kind: Some("text") }));
    }

    #[test]
    fn thinking_block_start_marks_silent_thinking() {
        let line = serde_json::json!({
            "type": "stream_event",
            "event": {
                "type": "content_block_start",
                "index": 0,
                "content_block": { "type": "thinking", "thinking": "" }
            }
        })
        .to_string();
        let mut out = Vec::new();
        ClaudeEngine::new().parse_line(&line, &mut out);
        assert_eq!(out.len(), 1);
        assert!(matches!(&out[0], EngineEvent::Block { kind: Some("thinking") }));
    }

    /// What one response with an empty reasoning, a `thinking` with text and an
    /// answer gives, in this display mode.
    fn thinking_with_text(display: Option<&str>, model: &str) -> Vec<EngineEvent> {
        let engine = ClaudeEngine::new();
        let mut out = Vec::new();
        let mut event = |event: Value| {
            let mut line = serde_json::json!({ "type": "stream_event", "event": event });
            if let Some(display) = display.filter(|_| line["event"]["type"] == "message_start") {
                line["thinking_display"] = display.into();
            }
            engine.parse_line(&line.to_string(), &mut out);
        };
        event(serde_json::json!({ "type": "message_start", "message": { "model": model } }));
        for (index, (kind, pieces)) in [("thinking", &[][..]), ("thinking", &["About ", "8 minutes"][..]), ("text", &["Done"][..])].into_iter().enumerate() {
            let mut block = serde_json::json!({ "type": kind });
            block[kind] = "".into();
            event(serde_json::json!({ "type": "content_block_start", "index": index, "content_block": block }));
            for piece in pieces {
                let mut delta = serde_json::json!({ "type": format!("{kind}_delta") });
                delta[kind] = (*piece).into();
                event(serde_json::json!({ "type": "content_block_delta", "index": index, "delta": delta }));
            }
            event(serde_json::json!({ "type": "content_block_stop", "index": index }));
        }
        out.retain(|event| matches!(event, EngineEvent::Thinking(_) | EngineEvent::Delta(_) | EngineEvent::Message { .. }));
        out
    }

    /// #163: said to the user, so it is a sentence of its own and not reasoning.
    #[test]
    fn an_update_for_the_user_is_a_sentence() {
        let out = thinking_with_text(Some("updates"), "claude-opus-5-6");
        assert!(
            matches!(&out[..], [EngineEvent::Message { role, text, .. }, EngineEvent::Delta(answer)]
                if role == "assistant" && text == "About 8 minutes" && answer == "Done"),
        );
    }

    #[test]
    fn real_reasoning_stays_reasoning() {
        for (display, model) in [(Some("summarized"), "claude-opus-5-6"), (None, "claude-opus-5-6"), (Some("updates"), "glm-5")] {
            let out = thinking_with_text(display, model);
            assert!(matches!(&out[..], [EngineEvent::Thinking(_), EngineEvent::Thinking(_), EngineEvent::Delta(_)]), "{display:?} {model}");
        }
    }

    #[test]
    fn tool_result_permission_denial_surfaces_path() {
        let line = serde_json::json!({
            "type": "user",
            "message": {
                "role": "user",
                "content": [{
                    "type": "tool_result",
                    "tool_use_id": "toolu_1",
                    "is_error": true,
                    "content": [{
                        "type": "text",
                        "text": "Claude requested permissions to read from C:\\dev\\frontend, but you haven't granted it yet."
                    }]
                }]
            }
        })
        .to_string();
        let mut out = Vec::new();
        ClaudeEngine::new().parse_line(&line, &mut out);
        assert_eq!(out.len(), 2, "the denial card plus the call's activity settle marker");
        assert!(matches!(
            &out[1],
            EngineEvent::ToolSettled { tool_call_id: Some(id), .. } if id == "toolu_1"
        ));
        match &out[0] {
            EngineEvent::PermissionDenied {
                tool,
                path,
                message,
                ..
            } => {
                assert_eq!(*tool, None);
                assert_eq!(path.as_deref(), Some(r"C:\dev\frontend"));
                assert!(message.contains("requested permissions"));
            }
            _ => panic!("expected permission denial"),
        }
    }

    #[test]
    fn tool_result_denial_resolves_path_from_tool_input() {
        let engine = ClaudeEngine::new();
        let start = serde_json::json!({
            "type": "stream_event",
            "event": {
                "type": "content_block_start",
                "index": 0,
                "content_block": { "type": "tool_use", "id": "toolu_9", "name": "Read", "input": {} }
            }
        })
        .to_string();
        let delta = serde_json::json!({
            "type": "stream_event",
            "event": {
                "type": "content_block_delta",
                "index": 0,
                "delta": { "type": "input_json_delta", "partial_json": "{\"file_path\":\"/etc/hosts\"}" }
            }
        })
        .to_string();
        let stop = serde_json::json!({
            "type": "stream_event",
            "event": { "type": "content_block_stop", "index": 0 }
        })
        .to_string();
        // Pathless denial text: nothing for extract_absolute_path to find.
        let denial = serde_json::json!({
            "type": "user",
            "message": {
                "role": "user",
                "content": [{
                    "type": "tool_result",
                    "tool_use_id": "toolu_9",
                    "is_error": true,
                    "content": "Claude requested permissions to read this file, but you haven't granted it yet."
                }]
            }
        })
        .to_string();
        let mut out = Vec::new();
        for line in [&start, &delta, &stop, &denial] {
            engine.parse_line(line, &mut out);
        }
        let denial = out
            .iter()
            .find(|e| matches!(e, EngineEvent::PermissionDenied { .. }))
            .expect("expected permission denial");
        match denial {
            EngineEvent::PermissionDenied {
                tool,
                path,
                tool_use_id,
                ..
            } => {
                assert_eq!(tool.as_deref(), Some("Read"));
                assert_eq!(path.as_deref(), Some("/etc/hosts"));
                assert_eq!(tool_use_id.as_deref(), Some("toolu_9"));
            }
            _ => unreachable!(),
        }
    }

    #[test]
    fn tool_result_non_error_and_non_denial_stay_silent() {
        for (is_error, text) in [
            (
                false,
                "Claude requested permissions to read from /etc, but you haven't granted it yet.",
            ),
            (true, "file not found: /tmp/missing.txt"),
            (true, "mv: /tmp/a: Permission denied"),
            (true, "permission denied: docker"),
            (
                true,
                "Exit code 1\nThe operation requires approval outside workspace",
            ),
            (
                true,
                "Exit code 1\nClaude requested permissions to run Bash, but you haven't granted it yet.",
            ),
        ] {
            let line = serde_json::json!({
                "type": "user",
                "message": {
                    "role": "user",
                    "content": [{
                        "type": "tool_result",
                        "tool_use_id": "toolu_1",
                        "is_error": is_error,
                        "content": text
                    }]
                }
            })
            .to_string();
            let mut out = Vec::new();
            ClaudeEngine::new().parse_line(&line, &mut out);
            // Nothing for the timeline: only the activity marker that ends the call.
            assert!(
                matches!(
                    &out[..],
                    [EngineEvent::ToolSettled { tool_call_id: Some(id), .. }] if id == "toolu_1"
                ),
                "is_error={is_error} text={text} out={out:?}"
            );
        }
    }

    #[test]
    fn failed_tool_result_ends_the_call_in_run_activity() {
        // A failing command comes back as an is_error tool_result (real
        // transcripts: "Exit code 1\n…"). The timeline skips it, but the
        // run-activity panel must not keep listing the call as running.
        let engine = ClaudeEngine::new();
        let id = "claude-failed-tool-activity";
        let lines = [
            serde_json::json!({"type": "stream_event", "event": {"type": "message_start", "message": {}}}),
            serde_json::json!({"type": "stream_event", "event": {
                "type": "content_block_start", "index": 0,
                "content_block": {"type": "tool_use", "id": "toolu_f", "name": "Bash", "input": {}}
            }}),
            serde_json::json!({"type": "stream_event", "event": {
                "type": "content_block_delta", "index": 0,
                "delta": {"type": "input_json_delta", "partial_json": "{\"command\":\"pnpm test\"}"}
            }}),
            serde_json::json!({"type": "stream_event", "event": {"type": "content_block_stop", "index": 0}}),
            serde_json::json!({"type": "stream_event", "event": {"type": "message_stop"}}),
        ];
        let mut feed = |line: &Value| {
            let mut out = Vec::new();
            engine.parse_line(&line.to_string(), &mut out);
            for event in &out {
                super::super::activity::observe(id, "claude", event);
            }
        };
        for line in &lines {
            feed(line);
        }
        let running = super::super::activity::snapshot(&[id.to_string()]);
        assert_eq!(running[0].tools.len(), 1, "the command is running");
        feed(&serde_json::json!({"type": "user", "message": {"role": "user", "content": [{
            "type": "tool_result", "tool_use_id": "toolu_f", "is_error": true,
            "content": "Exit code 1\nFAIL"
        }]}}));
        let settled = super::super::activity::snapshot(&[id.to_string()]);
        super::super::activity::end(id);
        assert!(settled[0].tools.is_empty(), "a failed command is no longer running");
    }

    #[test]
    fn successful_tool_output_with_permission_language_reaches_the_tool_row() {
        let text = "permission denied and requires approval are examples in this file";
        let line = serde_json::json!({
            "type": "user",
            "message": { "content": [{
                "type": "tool_result",
                "tool_use_id": "toolu_1",
                "is_error": false,
                "content": text
            }] }
        })
        .to_string();
        let mut out = Vec::new();
        ClaudeEngine::new().parse_line(&line, &mut out);
        assert!(
            matches!(
                out.as_slice(),
                [EngineEvent::Message {
                    patch: true,
                    tool_call_id: Some(id),
                    result: Some(Value::String(result)),
                    ..
                }] if id == "toolu_1" && result == text
            ),
            "{out:?}"
        );
    }

    #[test]
    fn result_permission_denials_emit_structured_events() {
        let line = serde_json::json!({
            "type": "result",
            "subtype": "success",
            "is_error": false,
            "session_id": "s-1",
            "permission_denials": [{
                "tool_name": "Read",
                "tool_use_id": "toolu_1",
                "tool_input": { "file_path": "/Users/x/secrets/key.pem" }
            }]
        })
        .to_string();
        let mut out = Vec::new();
        ClaudeEngine::new().parse_line(&line, &mut out);
        assert_eq!(out.len(), 2);
        match &out[0] {
            // The same call's mid-turn copy carries this id too: the
            // frontend matches the two by it.
            EngineEvent::PermissionDenied {
                tool,
                path,
                tool_use_id,
                ..
            } => {
                assert_eq!(tool.as_deref(), Some("Read"));
                assert_eq!(path.as_deref(), Some("/Users/x/secrets/key.pem"));
                assert_eq!(tool_use_id.as_deref(), Some("toolu_1"));
            }
            _ => panic!("expected permission denial"),
        }
        assert!(matches!(out[1], EngineEvent::Done { .. }));
    }

    /// A declined AskUserQuestion is the user's answer, not a grantable
    /// permission. CodeBuddy 2.179 lists it in `permission_denials` (shape
    /// copied from a real run) and its mid-turn result reads "Permission
    /// denied by SDK"; neither may raise a "permission required" card.
    #[test]
    fn declined_question_never_surfaces_as_permission_denial() {
        let engine = ClaudeEngine::new();
        let start = serde_json::json!({
            "type": "stream_event",
            "event": {
                "type": "content_block_start",
                "index": 0,
                "content_block": {
                    "type": "tool_use", "id": "call_ask_1", "name": "AskUserQuestion", "input": {}
                }
            }
        })
        .to_string();
        let stop = serde_json::json!({
            "type": "stream_event",
            "event": { "type": "content_block_stop", "index": 0 }
        })
        .to_string();
        let declined = serde_json::json!({
            "type": "user",
            "message": {
                "role": "user",
                "content": [{
                    "type": "tool_result",
                    "tool_use_id": "call_ask_1",
                    "is_error": true,
                    "content": [{ "type": "text", "text": "Permission denied by SDK" }]
                }]
            }
        })
        .to_string();
        let result = serde_json::json!({
            "type": "result",
            "subtype": "success",
            "is_error": false,
            "session_id": "s-1",
            "permission_denials": [{
                "tool_name": "AskUserQuestion",
                "tool_use_id": "call_ask_1",
                "tool_input": { "questions": [{ "question": "Which color?", "header": "Color" }] }
            }]
        })
        .to_string();
        let mut out = Vec::new();
        for line in [&start, &stop, &declined, &result] {
            engine.parse_line(line, &mut out);
        }
        assert!(
            !out.iter()
                .any(|e| matches!(e, EngineEvent::PermissionDenied { .. })),
            "declined question surfaced as a permission denial: {out:?}"
        );
        assert!(matches!(out.last(), Some(EngineEvent::Done { .. })));
    }

    #[test]
    fn extract_absolute_path_handles_windows_and_posix() {
        assert_eq!(
            extract_absolute_path("read from C:\\dev\\proj, but"),
            Some(r"C:\dev\proj".to_string())
        );
        assert_eq!(
            extract_absolute_path("write to \"/etc/hosts\"."),
            Some("/etc/hosts".to_string())
        );
        assert_eq!(extract_absolute_path("no path here"), None);
    }

    /// The `done` of a parsed line (a `result` also carries the turn's
    /// billable totals ahead of it).
    fn done_of(out: &[EngineEvent]) -> &EngineEvent {
        out.iter()
            .find(|event| matches!(event, EngineEvent::Done { .. }))
            .expect("expected done event")
    }

    fn compact_result_line() -> String {
        serde_json::json!({
            "type": "result",
            "subtype": "success",
            "is_error": false,
            "session_id": "s-1",
            "usage": {
                "input_tokens": 30190,
                "output_tokens": 1200,
                "total_tokens": 31390,
                "model_context_window": 200000
            }
        })
        .to_string()
    }

    #[test]
    fn compact_boundary_emits_usage_and_overrides_turn_result_once() {
        let engine = ClaudeEngine::new();
        let boundary = serde_json::json!({
            "type": "system",
            "subtype": "compact_boundary",
            "compactMetadata": { "preTokens": 30190, "postTokens": 8038, "durationMs": 4207 }
        })
        .to_string();
        let mut out = Vec::new();
        engine.parse_line(&boundary, &mut out);
        assert_eq!(out.len(), 1);
        match &out[0] {
            EngineEvent::Usage(usage) => {
                assert_eq!(usage["input_tokens"], 8038);
                assert_eq!(usage["total_tokens"], 8038);
            }
            _ => panic!("expected usage event"),
        }

        // The following result's billing usage is replaced by the
        // post-compaction occupancy, keeping output and the context window.
        let mut out = Vec::new();
        engine.parse_line(&compact_result_line(), &mut out);
        match done_of(&out) {
            EngineEvent::Done { usage, .. } => {
                let usage = usage.as_ref().expect("usage");
                assert_eq!(usage["input_tokens"], 8038);
                assert_eq!(usage["output_tokens"], 1200);
                assert_eq!(usage["total_tokens"], 8038 + 1200);
                assert_eq!(usage["model_context_window"], 200000);
            }
            _ => panic!("expected done event"),
        }

        // Single-shot: the next turn without a boundary keeps billing usage.
        let mut out = Vec::new();
        engine.parse_line(&compact_result_line(), &mut out);
        match done_of(&out) {
            EngineEvent::Done { usage, .. } => {
                assert_eq!(usage.as_ref().expect("usage")["input_tokens"], 30190);
            }
            _ => panic!("expected done event"),
        }
    }

    #[test]
    fn result_without_compact_boundary_keeps_billing_usage() {
        let mut out = Vec::new();
        ClaudeEngine::new().parse_line(&compact_result_line(), &mut out);
        match done_of(&out) {
            EngineEvent::Done { usage, .. } => {
                let usage = usage.as_ref().expect("usage");
                assert_eq!(usage["input_tokens"], 30190);
                assert_eq!(usage["total_tokens"], 31390);
            }
            _ => panic!("expected done event"),
        }
    }

    #[test]
    fn compact_boundary_without_metadata_stays_silent() {
        let line = serde_json::json!({
            "type": "system",
            "subtype": "compact_boundary"
        })
        .to_string();
        let mut out = Vec::new();
        ClaudeEngine::new().parse_line(&line, &mut out);
        assert!(out.is_empty());
    }

    fn compactions_of(lines: &[Value]) -> Vec<(bool, bool)> {
        let engine = ClaudeEngine::new();
        let mut out = Vec::new();
        for line in lines {
            engine.parse_line(&line.to_string(), &mut out);
        }
        out.iter()
            .filter_map(|event| match event {
                EngineEvent::Compaction { active, failed, .. } => Some((*active, *failed)),
                _ => None,
            })
            .collect()
    }

    #[test]
    fn its_own_compaction_is_reported_once_at_each_end() {
        let status = |status: Value| {
            serde_json::json!({ "type": "system", "subtype": "status", "status": status })
        };
        let boundary = serde_json::json!({
            "type": "system", "subtype": "compact_boundary",
            "compact_metadata": { "trigger": "auto", "pre_tokens": 1000 },
        });
        // The status comes again and again while the summary is written, and a
        // plain request has a status of its own.
        assert_eq!(
            compactions_of(&[
                status("requesting".into()),
                status("compacting".into()),
                status("compacting".into()),
                boundary,
                status(Value::Null),
                status("requesting".into()),
            ]),
            [(true, false), (false, false)],
        );
    }

    #[test]
    fn a_compaction_that_fails_says_so() {
        let started = serde_json::json!({
            "type": "system", "subtype": "status", "status": "compacting",
        });
        let failed = serde_json::json!({
            "type": "system", "subtype": "status", "status": null,
            "compact_result": "failed", "compact_error": "no room",
        });
        assert_eq!(compactions_of(&[started, failed]), [(true, false), (false, true)]);
    }

    #[test]
    fn the_live_stream_spells_the_compaction_facts_with_underscores() {
        let line = serde_json::json!({
            "type": "system", "subtype": "compact_boundary",
            "compact_metadata": { "trigger": "auto", "pre_tokens": 30190, "post_tokens": 8038 },
        });
        let mut out = Vec::new();
        ClaudeEngine::new().parse_line(&line.to_string(), &mut out);
        assert!(matches!(&out[..], [EngineEvent::Usage(usage)] if usage["total_tokens"] == 8038));
    }

    /// The UI's context gauge divided by a hardcoded 200k because nothing
    /// read the window the CLI reports per model. The result line carries it
    /// under `modelUsage`; the model that did the work is the busiest one, so
    /// a cheap subagent's window must not win a mixed turn.
    #[test]
    fn result_reports_the_window_of_the_model_that_did_the_work() {
        let line = serde_json::json!({
            "type": "result",
            "subtype": "success",
            "is_error": false,
            "session_id": "s-1",
            "usage": { "input_tokens": 900000, "output_tokens": 2000, "total_tokens": 902000 },
            "modelUsage": {
                "claude-haiku-4-5": {
                    "inputTokens": 300, "outputTokens": 40, "contextWindow": 200000
                },
                "claude-opus-5[1m]": {
                    "inputTokens": 880000, "outputTokens": 1250, "contextWindow": 1000000
                }
            }
        })
        .to_string();
        let mut out = Vec::new();
        ClaudeEngine::new().parse_line(&line, &mut out);
        match done_of(&out) {
            EngineEvent::Done { usage, .. } => {
                let usage = usage.as_ref().expect("usage");
                assert_eq!(usage["model_context_window"], 1_000_000);
                // The billing figures stay the CLI's own.
                assert_eq!(usage["input_tokens"], 900000);
            }
            _ => panic!("expected done event"),
        }
    }

    /// Nothing usable reported ⇒ no key at all, so the UI keeps its own
    /// explicit fallback instead of this layer inventing a number.
    #[test]
    fn result_without_a_reported_window_adds_nothing() {
        for models in [
            None,
            Some(serde_json::json!({})),
            Some(serde_json::json!({
                "m": { "inputTokens": 10, "contextWindow": 0 }
            })),
        ] {
            let mut value = serde_json::json!({
                "type": "result",
                "subtype": "success",
                "is_error": false,
                "session_id": "s-1",
                "usage": { "input_tokens": 10, "output_tokens": 1, "total_tokens": 11 }
            });
            if let Some(models) = models {
                value["modelUsage"] = models;
            }
            let mut out = Vec::new();
            ClaudeEngine::new().parse_line(&value.to_string(), &mut out);
            match done_of(&out) {
                EngineEvent::Done { usage, .. } => {
                    assert!(usage
                        .as_ref()
                        .expect("usage")
                        .get("model_context_window")
                        .is_none());
                }
                _ => panic!("expected done event"),
            }
        }
    }

    /// An explicitly reported window is the more specific statement and must
    /// survive the per-model map.
    #[test]
    fn explicit_context_window_beats_the_model_map() {
        let line = serde_json::json!({
            "type": "result",
            "subtype": "success",
            "is_error": false,
            "session_id": "s-1",
            "usage": {
                "input_tokens": 10, "output_tokens": 1, "total_tokens": 11,
                "model_context_window": 500000
            },
            "modelUsage": { "m": { "inputTokens": 10, "contextWindow": 200000 } }
        })
        .to_string();
        let mut out = Vec::new();
        ClaudeEngine::new().parse_line(&line, &mut out);
        match done_of(&out) {
            EngineEvent::Done { usage, .. } => {
                assert_eq!(
                    usage.as_ref().expect("usage")["model_context_window"],
                    500000
                );
            }
            _ => panic!("expected done event"),
        }
    }

    /// A compacted turn's usage is rebuilt from the boundary, so the window
    /// has to be re-attached there too — that path dropped it before.
    #[test]
    fn compacted_turn_keeps_the_reported_window() {
        let engine = ClaudeEngine::new();
        let boundary = serde_json::json!({
            "type": "system",
            "subtype": "compact_boundary",
            "compactMetadata": { "preTokens": 900000, "postTokens": 40000, "durationMs": 1000 }
        })
        .to_string();
        let mut out = Vec::new();
        engine.parse_line(&boundary, &mut out);

        let result = serde_json::json!({
            "type": "result",
            "subtype": "success",
            "is_error": false,
            "session_id": "s-1",
            "usage": { "input_tokens": 900000, "output_tokens": 50, "total_tokens": 900050 },
            "modelUsage": { "claude-opus-5[1m]": { "inputTokens": 900000, "contextWindow": 1000000 } }
        })
        .to_string();
        let mut out = Vec::new();
        engine.parse_line(&result, &mut out);
        match done_of(&out) {
            EngineEvent::Done { usage, .. } => {
                let usage = usage.as_ref().expect("usage");
                assert_eq!(usage["input_tokens"], 40000);
                assert_eq!(usage["model_context_window"], 1_000_000);
            }
            _ => panic!("expected done event"),
        }
    }

    /// The rule rides argv, through a `.cmd` shim on Windows: no quotes,
    /// line breaks or percent signs.
    #[test]
    fn artifact_rule_reaches_only_turns_that_can_write() {
        assert!(!ARTIFACT_RULE.contains(['"', '\n', '\r', '%', '^', '&', '|', '<', '>']));
        let has_rule = |allowed_tools: Option<Vec<String>>, no_tools: bool| {
            let request = SendRequest {
                session_id: None,
                prompt: "hi".into(),
                prompt_contributions: vec![],
                native_compact: false,
                images: vec![],
                workspace: std::path::PathBuf::from("/tmp"),
                model: None,
                effort: None,
                service_tier: None,
                permission: None,
                additional_dirs: vec![],
                context_off: Default::default(),
                provider_id: None,
                memory_bot: None,
                allowed_tools,
                no_tools,
                app_server: None,
            };
            let built = ClaudeEngine::new().build_command(&request, "claude").unwrap();
            let args: Vec<_> = built.command.as_std().get_args().map(|a| a.to_owned()).collect();
            args.windows(2).any(|w| w[0] == "--append-system-prompt" && w[1] == ARTIFACT_RULE)
        };
        assert!(has_rule(None, false));
        assert!(!has_rule(Some(vec!["Read".into()]), false));
        assert!(!has_rule(None, true));
    }

    #[test]
    fn build_command_passes_effort_flag() {
        let engine = ClaudeEngine::new();
        let mut request = SendRequest {
            session_id: None,
            prompt: "hi".into(),
            prompt_contributions: vec![],
            native_compact: false,
            images: vec![],
            workspace: std::path::PathBuf::from("/tmp"),
            model: None,
            effort: Some("xhigh".into()),
            service_tier: None,
            permission: None,
            additional_dirs: vec![],
            context_off: Default::default(),
            provider_id: None,
            memory_bot: None,
            allowed_tools: None,
            no_tools: false,
            app_server: None,
        };
        let built = engine.build_command(&request, "claude").unwrap();
        let args: Vec<String> = built
            .command
            .as_std()
            .get_args()
            .map(|a| a.to_string_lossy().to_string())
            .collect();
        assert!(args.windows(2).any(|w| w == ["--effort", "xhigh"]));
        // The variable, not the flag: an older CLI would not start.
        assert!(!args.iter().any(|arg| arg == "--forward-subagent-text"));
        assert!(built.command.as_std().get_envs().any(|(key, value)| {
            key == "CLAUDE_CODE_FORWARD_SUBAGENT_TEXT" && value == Some(std::ffi::OsStr::new("1"))
        }));
        assert!(built.command.as_std().get_envs().any(|(key, value)| {
            key == "CLAUDE_CODE_THINKING_DISPLAY_UPDATES" && value == Some(std::ffi::OsStr::new("1"))
        }));

        request.effort = Some("ultra".into());
        let built = engine.build_command(&request, "claude").unwrap();
        let args: Vec<String> = built
            .command
            .as_std()
            .get_args()
            .map(|a| a.to_string_lossy().to_string())
            .collect();
        assert!(args.windows(2).any(|w| w == ["--effort", "ultra"]));
        assert_eq!(
            built
                .command
                .as_std()
                .get_envs()
                .find(|(k, _)| *k == "CLAUDE_CODE_EFFORT_LEVEL")
                .and_then(|(_, v)| v),
            Some(std::ffi::OsStr::new("ultra"))
        );
    }

    /// Task workbench read-only node: must really reach the launch args (plan mode + allowlist +
    /// explicit write-tool deny), not just pretend through the node name.
    #[test]
    fn read_only_tool_constraints_force_plan_mode_and_whitelist() {
        let engine = ClaudeEngine::new();
        assert!(engine.supports_tool_constraints());
        let request = SendRequest {
            session_id: None,
            prompt: "hi".into(),
            prompt_contributions: Vec::new(),
            native_compact: false,
            images: vec![],
            workspace: std::path::PathBuf::from("/tmp"),
            model: None,
            effort: None,
            service_tier: None,
            permission: Some("auto".into()),
            additional_dirs: vec![],
            context_off: Default::default(),
            provider_id: None,
            memory_bot: None,
            allowed_tools: Some(vec!["Read".into(), "Grep".into()]),
            no_tools: false,
            app_server: None,
        };
        let built = engine.build_command(&request, "claude").unwrap();
        let args: Vec<String> = built
            .command
            .as_std()
            .get_args()
            .map(|a| a.to_string_lossy().to_string())
            .collect();
        assert!(args.windows(2).any(|w| w == ["--permission-mode", "plan"]));
        assert!(args.windows(2).any(|w| w == ["--allowedTools", "Read"]));
        let deny_at = args
            .iter()
            .position(|a| a == "--disallowedTools")
            .expect("deny list");
        for tool in ["Bash", "Edit", "Write", "NotebookEdit", "Task"] {
            assert!(
                args[deny_at + 1..].iter().any(|a| a == tool),
                "{tool} must be explicitly denied"
            );
        }
        // Normal permission args must not appear at the same time (avoids a mode conflict).
        assert_eq!(args.iter().filter(|a| *a == "--permission-mode").count(), 1);
    }

    fn rate_limits_of(line: serde_json::Value) -> Vec<thock_engine_api::usage::RateLimitWindow> {
        let mut out = Vec::new();
        ClaudeEngine::new().parse_line(&line.to_string(), &mut out);
        out.into_iter()
            .flat_map(|event| match event {
                EngineEvent::RateLimits(windows) => windows,
                _ => Vec::new(),
            })
            .collect()
    }

    /// A real Claude Code 2.1 subscription event (#65), ids shortened.
    #[test]
    fn rate_limit_event_real_cli_reports_both_windows_with_use() {
        let windows = rate_limits_of(serde_json::json!({
            "type": "rate_limit_event",
            "rate_limit_info": {
                "status": "allowed",
                "resetsAt": 1_797_533_400,
                "rateLimitType": "five_hour",
                "overageStatus": "rejected",
                "overageDisabledReason": "out_of_credits",
                "isUsingOverage": false,
                "unifiedWindows": {
                    "five_hour": { "utilization": 0.23, "resetsAt": 1_797_533_400, "status": "allowed" },
                    "seven_day": { "utilization": 0.64, "resetsAt": 1_797_807_600, "status": "allowed" }
                },
                "usageScopes": {
                    "others": { "264d05e766ec": { "utilization": 0.02, "resets_at": 1_797_807_600, "at_limit": false } }
                }
            },
            "uuid": "dcbaef12",
            "session_id": "5623cd45"
        }));
        assert_eq!(windows.len(), 2, "one window each, the top-level one not repeated");
        assert_eq!(windows[0].id, "five_hour");
        assert!((windows[0].used_percent.unwrap() - 23.0).abs() < 1e-9);
        assert_eq!(windows[0].resets_at, Some(1_797_533_400));
        assert_eq!(windows[0].status.as_deref(), Some("allowed"));
        assert_eq!(windows[1].id, "seven_day");
        assert!((windows[1].used_percent.unwrap() - 64.0).abs() < 1e-9);
        assert_eq!(windows[1].resets_at, Some(1_797_807_600));
    }

    #[test]
    fn rate_limit_event_keeps_a_top_level_window_unified_does_not_list() {
        let windows = rate_limits_of(serde_json::json!({
            "type": "rate_limit_event",
            "rate_limit_info": {
                "status": "rejected",
                "rateLimitType": "seven_day_opus",
                "unifiedWindows": { "five_hour": { "utilization": 0.5 } }
            }
        }));
        let ids: Vec<_> = windows.iter().map(|w| w.id.as_str()).collect();
        assert_eq!(ids, ["five_hour", "seven_day_opus"]);
        assert_eq!(windows[1].status.as_deref(), Some("rejected"));
    }

    #[test]
    fn rate_limit_event_nested_info_scales_the_fraction() {
        let windows = rate_limits_of(serde_json::json!({
            "type": "rate_limit_event",
            "rate_limit_info": {
                "status": "allowed_warning",
                "resetsAt": 1_765_000_000,
                "utilization": 0.83,
                "rateLimitType": "five_hour"
            },
            "session_id": "s-1"
        }));
        assert_eq!(windows.len(), 1);
        let w = &windows[0];
        assert_eq!(w.id, "five_hour");
        assert!((w.used_percent.unwrap() - 83.0).abs() < 1e-9);
        assert_eq!(w.resets_at, Some(1_765_000_000));
        assert_eq!(w.status.as_deref(), Some("allowed_warning"));
    }

    #[test]
    fn rate_limit_event_top_level_fields_percent_and_ms() {
        let windows = rate_limits_of(serde_json::json!({
            "type": "rate_limit_event",
            "status": "rejected",
            "resetsAt": 1_765_000_000_000_i64,
            "utilization": 100,
            "rateLimitType": "seven_day_opus"
        }));
        assert_eq!(windows.len(), 1);
        assert_eq!(windows[0].id, "seven_day_opus");
        assert_eq!(windows[0].used_percent, Some(100.0), "a value above 1 is already a percent");
        assert_eq!(windows[0].resets_at, Some(1_765_000_000), "milliseconds become seconds");
        assert_eq!(windows[0].status.as_deref(), Some("rejected"));
        // No utilization: the window still reports its status, percent unknown.
        let windows = rate_limits_of(serde_json::json!({
            "type": "rate_limit_event",
            "rate_limit_info": { "status": "allowed", "rateLimitType": "seven_day" }
        }));
        assert_eq!(windows[0].used_percent, None);
        assert_eq!(windows[0].resets_at, None);
        // No window type: cannot be attributed.
        assert!(rate_limits_of(serde_json::json!({
            "type": "rate_limit_event",
            "rate_limit_info": { "status": "allowed", "utilization": 0.1 }
        }))
        .is_empty());
    }

    #[test]
    fn result_reports_cost_and_billable_totals() {
        let line = serde_json::json!({
            "type": "result",
            "subtype": "success",
            "is_error": false,
            "num_turns": 3,
            "session_id": "s-1",
            "duration_ms": 4321,
            "total_cost_usd": 0.1234,
            "usage": { "input_tokens": 50, "output_tokens": 20,
                "cache_read_input_tokens": 1000, "cache_creation_input_tokens": 30 },
            "modelUsage": {
                "claude-opus-4-8": { "inputTokens": 50, "outputTokens": 20,
                    "cacheReadInputTokens": 1000, "cacheCreationInputTokens": 30,
                    "costUSD": 0.12, "contextWindow": 200000 },
                "claude-haiku-4-5": { "inputTokens": 400, "outputTokens": 10,
                    "cacheReadInputTokens": 0, "cacheCreationInputTokens": 0,
                    "costUSD": 0.0034, "contextWindow": 200000 }
            }
        })
        .to_string();
        let mut out = Vec::new();
        ClaudeEngine::new().parse_line(&line, &mut out);
        let totals = out
            .iter()
            .find_map(|event| match event {
                EngineEvent::TurnTotals(totals) => Some(totals.clone()),
                _ => None,
            })
            .expect("totals precede done");
        assert_eq!(
            totals.tokens,
            thock_engine_api::usage::TokenCounts {
                input: 450,
                output: 30,
                cache_read: 1000,
                cache_write: 30
            },
            "sum over every model of the turn"
        );
        assert_eq!(totals.cost_usd, Some(0.1234));
        assert_eq!(totals.duration_ms, Some(4321));
        assert_eq!(totals.model.as_deref(), Some("claude-opus-4-8"));
        let usage = out
            .iter()
            .find_map(|event| match event {
                EngineEvent::Done { usage, .. } => usage.clone(),
                _ => None,
            })
            .expect("done with usage");
        assert_eq!(usage["cost_usd"], serde_json::json!(0.1234));
        assert_eq!(usage["cost_estimated"], serde_json::json!(false));
        assert_eq!(usage["duration_ms"], serde_json::json!(4321));
        // The context meter's fields are untouched.
        assert_eq!(usage["input_tokens"], serde_json::json!(50));
        assert_eq!(usage["cache_read_input_tokens"], serde_json::json!(1000));
    }

    #[test]
    fn result_without_model_usage_bills_its_own_usage() {
        let line = serde_json::json!({
            "type": "result", "subtype": "success", "is_error": false, "num_turns": 1,
            "session_id": "s-1",
            "usage": { "input_tokens": 7, "output_tokens": 3 }
        })
        .to_string();
        let mut out = Vec::new();
        ClaudeEngine::new().parse_line(&line, &mut out);
        let totals = out
            .iter()
            .find_map(|event| match event {
                EngineEvent::TurnTotals(totals) => Some(totals.clone()),
                _ => None,
            })
            .expect("totals");
        assert_eq!(totals.tokens.input, 7);
        assert_eq!(totals.cost_usd, None);
        let usage = out
            .iter()
            .find_map(|event| match event {
                EngineEvent::Done { usage, .. } => usage.clone(),
                _ => None,
            })
            .unwrap();
        assert!(usage.get("cost_usd").is_none(), "no reported cost, nothing invented here");
    }

    fn steer_lines(engine: &ClaudeEngine, lines: &[Value]) -> Vec<String> {
        let mut out = Vec::new();
        for line in lines {
            engine.parse_line(&line.to_string(), &mut out);
        }
        out.iter()
            .filter_map(|event| match event {
                EngineEvent::Steered { id } => Some(format!("steered {id}")),
                EngineEvent::Done { .. } => Some("done".to_string()),
                _ => None,
            })
            .collect()
    }

    fn lifecycle(id: &str, state: &str) -> Value {
        serde_json::json!({ "type": "command_lifecycle", "command_uuid": id, "state": state })
    }

    fn turn_end(text: &str) -> Value {
        serde_json::json!({
            "type": "result", "subtype": "success", "is_error": false, "num_turns": 1,
            "session_id": "s", "result": text,
        })
    }

    #[test]
    fn a_message_read_mid_turn_leaves_one_end() {
        let engine = ClaudeEngine::new();
        assert_eq!(
            steer_lines(&engine, &[
                lifecycle("a", "queued"), lifecycle("a", "started"),
                lifecycle("a", "completed"), turn_end("x"),
            ]),
            ["steered a", "done"]
        );
    }

    #[test]
    fn a_message_that_came_too_late_keeps_the_turn_open_for_its_answer() {
        let engine = ClaudeEngine::new();
        assert_eq!(
            steer_lines(&engine, &[
                lifecycle("a", "queued"), turn_end("first"), lifecycle("a", "started"),
                turn_end("second"), lifecycle("a", "completed"),
            ]),
            ["steered a", "done"]
        );
    }

    #[test]
    fn a_dropped_message_does_not_leave_the_turn_open() {
        let engine = ClaudeEngine::new();
        assert_eq!(
            steer_lines(&engine, &[
                lifecycle("a", "queued"), lifecycle("b", "queued"), turn_end("x"),
                lifecycle("a", "cancelled"), lifecycle("b", "cancelled"),
            ]),
            ["done"]
        );
        // An ordinary message has no id of ours: nothing to say about it.
        assert_eq!(steer_lines(&engine, &[lifecycle("c", "started"), turn_end("y")]), ["done"]);
    }
}
