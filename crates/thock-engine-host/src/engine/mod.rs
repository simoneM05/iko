//! Registro e instradamento dei motori (era `engine/mod.rs` dell'app).

use crate::event_sink;

pub use thock_engine_api::activity;
pub use thock_engine_agy::agy;
pub use thock_engine_claude::claude;
use thock_engine_claude::claude_channel;

/// Actual model name under the Claude channel (opus/sonnet/haiku/fable alias → the channel's slot model,
/// `default` → the channel default). Background review sends HTTP straight to the channel and must share the
/// spawn's resolution, otherwise an alias that works in the session becomes an unknown model in the review call.
pub fn resolve_claude_channel_model(
    selected: Option<&str>,
    provider: &serde_json::Value,
    env: &std::collections::HashMap<String, String>,
) -> Option<String> {
    claude_channel::resolve_model(selected, Some(provider), env)
}
pub use thock_engine_codex::codex;
pub use thock_engine_claude::codebuddy;
use thock_engine_codex::codex_app;
use thock_engine_codex::codex_provider_env;
use thock_engine_codex::codex_read_only;
pub use thock_engine_dsh::dsh;
use thock_engine_dsh::dsh_session;
pub use thock_engine_api::events;
pub use thock_engine_grok::grok;
use thock_engine_grok::grok_acp;
mod aside_turn;
pub mod claude_context;
pub mod side_question;
pub mod images;
#[cfg(windows)]
pub use thock_core::process::job;
pub use thock_engine_kimi::kimi;
use thock_engine_kimi::kimi_acp;
pub use thock_engine_local::local;
pub use thock_engine_local::server as local_server;
use thock_engine_local::turn as local_turn;
pub use thock_engine_minimax::minimax;
use thock_engine_minimax::minimax_acp;
pub mod models;
pub use thock_engine_pi::omp_daemon;
pub use thock_engine_opencode::opencode;
pub use thock_engine_opencode::opencode_server;
use thock_engine_opencode::opencode_session;
pub use thock_engine_pi::pi_family;
pub use thock_engine_pi::pi_family_auth;
use thock_engine_pi::pi_family_env;
pub mod plan_review;
pub use thock_engine_qoder::qoder;
pub(crate) use thock_acp::qoder_session;
pub mod mcp_tools;
mod reader;
mod turn_store;
pub(crate) use thock_engine_api::registry;
pub use thock_core::process::resolve;

pub use resolve::command_for_binary;

// Event types and tool-call/todo payload helpers (events.rs).
pub use events::{EngineEvent, TodoItem, TodosPayload};
pub use plan_review::{PlanApproval, PlanReview, PlanReviewKind};
// Live child-process registry (registry.rs).
pub use registry::{kill_process_group, next_virtual_pid};
pub use registry::{ChildEntry, ProcessRegistry};
// Stdout reader / per-turn streaming plumbing (reader.rs).
pub use reader::sweep_staging_dirs;
pub(crate) use reader::{
    run_process_reader,
    spawn_stderr_capture, spawn_stdin_writer,
    RunContext, TurnCore, TurnState,
};

use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tokio::sync::Mutex as TokioMutex;

/// Windows pops a visible console window for every console-subsystem child a
/// GUI process spawns (engine CLIs are node/.cmd shims, so every probe and
/// run flashes one). Suppress it — the child's stdio is piped, the console
/// would be useless anyway.
#[cfg(windows)]
pub use thock_core::process::hide_console;

pub use thock_engine_api::request::*;

// Il trait sta in thock-engine-api: ogni crate motore lo implementa senza dipendere dall'app.
pub use thock_engine_api::engine::Engine;
pub fn engine_by_id(id: &str) -> Option<Box<dyn Engine>> {
    match id {
        "claude" => Some(Box::new(claude::ClaudeEngine::new())),
        "kimi" => Some(Box::new(kimi::KimiEngine)),
        "minimax" => Some(Box::new(minimax::MiniMaxEngine)),
        "local" => Some(Box::new(local::LocalEngine)),
        "codebuddy" => Some(Box::new(codebuddy::CodeBuddyEngine::new())),
        "grok" => Some(Box::new(grok::GrokEngine)),
        "codex" => Some(Box::new(codex::CodexEngine)),
        "pi" => Some(Box::new(pi_family::pi())),
        "omp" => Some(Box::new(pi_family::omp())),
        "dsh" => Some(Box::new(dsh::DshEngine)),
        "agy" => Some(Box::new(agy::AgyEngine)),
        "opencode" => Some(Box::new(opencode::OpenCodeEngine)),
        "qoder" => Some(Box::new(qoder::QoderEngine::new(
            qoder::QoderDistribution::Global,
        ))),
        "qoder-cn" => Some(Box::new(qoder::QoderEngine::new(
            qoder::QoderDistribution::Cn,
        ))),
        _ => None,
    }
}
pub use thock_core::homes::engine_home;
pub use thock_settings::settings::codex_home;
#[allow(unused_imports)]
pub(crate) use thock_core::homes::fallback_home;
// ==================== Commands ====================

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SendResult {
    pub run_id: String,
    pub session_id: Option<String>,
}
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineInfo {
    pub id: String,
    pub available: bool,
    /// False when the user disabled this CLI in settings; the UI hides it
    /// from pickers and history lists rather than erroring on launch.
    pub enabled: bool,
    pub supports_images: bool,
    /// Whether the engine can mount the per-bot memory tool. The send path
    /// reads it so a bot's memory guide only promises a tool that exists.
    pub supports_memory: bool,
    /// Whether this engine supports reasoning effort configuration.
    pub supports_effort: bool,
    /// Whether the engine can sum up a conversation when asked; without it
    /// the UI offers neither `/compact` nor automatic compaction.
    pub supports_compact: bool,
    /// Whether the summary can be told what to keep.
    pub supports_compact_instructions: bool,
    /// Whether this engine can enforce a per-call tool whitelist.
    pub supports_tool_constraints: bool,
    /// Permission modes the engine honors at spawn; drives the composer
    /// picker's disabled options.
    pub permissions: Vec<String>,
    /// Plan preview and human approval capability (engine/plan_review.rs): typed = approval pipeline is
    /// wired; legacy = the engine's native plan entry (bypasses the pipeline); unavailable + reason =
    /// explicit plan requests are rejected in a controlled way, and the UI must not offer a clickable plan entry.
    pub plan: PlanApproval,
}
fn codex_bin_from_home(settings: &crate::settings::AppSettings) -> Option<String> {
    let home = settings.codex_home.as_deref()?.trim();
    if home.is_empty() {
        return None;
    }
    let expanded = crate::open_app::expand_user_path(home).ok()?;
    let candidate = expanded.join("bin").join("codex");
    candidate
        .exists()
        .then(|| resolve::resolve_launchable_cli_binary(&candidate.to_string_lossy()))
}
/// CLI binary name behind an engine id, when they differ: qoder's engine ids
/// name the product/distribution, but only the `qodercli*` binaries speak
/// ACP (the `qoder` binary is the IDE launcher and is rejected at spawn).
pub(crate) fn cli_binary_name(engine_id: &str) -> &str {
    match engine_id {
        "qoder" => qoder::QoderDistribution::Global.cli_name(),
        "qoder-cn" => qoder::QoderDistribution::Cn.cli_name(),
        // MiniMax Code ships its CLI under the product-independent `mcode`
        // command, not the engine id.
        "minimax" => "mcode",
        "local" => local::SERVER_BINARY,
        _ => engine_id,
    }
}
pub fn engine_bin(settings: &crate::settings::AppSettings, engine_id: &str) -> String {
    // An explicit bin override always wins: it predates the codex-home row
    // (hidden for codex in the UI), and a stale codexBin in an upgraded
    // settings.json must not be silently overridden by $home/bin/codex.
    if let Some(custom) = settings.bin_override(engine_id) {
        let trimmed = custom.trim();
        if !trimmed.is_empty() {
            // Defense in depth: settings write validates too, but the file
            // may have been hand-edited since.
            match crate::settings::validate_bin_override(trimmed) {
                Ok(path) => return resolve::resolve_launchable_cli_binary(&path.to_string_lossy()),
                Err(reason) => {
                    eprintln!("[engine] ignoring invalid {engine_id} bin override: {reason}");
                }
            }
        }
    }
    if engine_id == "codex" {
        if let Some(from_home) = codex_bin_from_home(settings) {
            return from_home;
        }
    }
    resolve::resolve_launchable_cli_binary(cli_binary_name(engine_id))
}
#[tauri::command]
pub async fn list_engines() -> Result<Vec<EngineInfo>, String> {
    tauri::async_runtime::spawn_blocking(list_engines_blocking)
        .await
        .map_err(|error| format!("engine detection task failed: {error}"))
}

fn list_engines_blocking() -> Vec<EngineInfo> {
    let settings = crate::settings::read_settings().unwrap_or_default();
    let config = crate::config::read_config().unwrap_or_default();
    crate::config::ENGINES
        .iter()
        .map(|id| {
            let engine = engine_by_id(id).expect("known engine");
            let available = match settings.bin_override(id) {
                Some(custom) if !custom.trim().is_empty() => {
                    crate::settings::validate_bin_override(custom).is_ok()
                }
                _ if *id == "codex" && codex_bin_from_home(&settings).is_some() => true,
                _ => resolve::find_cli_binary(cli_binary_name(id), None).is_some(),
            };
            EngineInfo {
                id: id.to_string(),
                available,
                enabled: config.section(id).and_then(|s| s.current.as_deref())
                    != Some(crate::config::DISABLED_PROVIDER_ID),
                supports_images: engine.supports_images(),
                supports_memory: engine.supports_memory(),
                supports_effort: engine.supports_effort(),
                supports_compact: engine.supports_compact(),
                supports_compact_instructions: engine.supports_compact_instructions(),
                supports_tool_constraints: engine.supports_tool_constraints(),
                permissions: engine
                    .supported_permissions()
                    .iter()
                    .map(|m| m.to_string())
                    .collect(),
                plan: engine.plan_approval(),
            }
        })
        .collect()
}
/// Concurrent engine runs; past this the machine thrashes and the registry
/// fan-out makes interrupts unreliable anyway.
/// Counted as distinct runs (run ids), not map entries: one run is keyed
/// under both its run id and its session alias, so an entry count would
/// halve the real ceiling.
const MAX_CONCURRENT_RUNS: usize = 64;
/// Capability gate for explicit plan requests: plan approval is a user decision, so missing capability must error,
/// never degrade — auto/bypass, resolve_permission's silent fallback and auto-approve flags
/// (e.g. --plan-yolo) cannot replace user approval (PRD §1 principles 1/4, §3.1).
/// prepare_launch calls this before building the command and spawning; Typed/Legacy paths pass.
fn ensure_plan_approval(
    engine: &str,
    engine_impl: &dyn Engine,
    permission: Option<&str>,
) -> Result<(), String> {
    if permission == Some("plan") {
        if let PlanApproval::Unavailable { reason } = engine_impl.plan_approval() {
            return Err(format!(
                "engine {engine} cannot run a human-approved plan: {reason}"
            ));
        }
    }
    Ok(())
}

/// Validate the caller's intent before an adapter can substitute one of its defaults.
/// Missing is distinct from incompatible: only a non-bypass engine default may be implicit.
fn ensure_launch_permission(engine: &dyn Engine, requested: Option<&str>) -> Result<(), String> {
    let id = engine.id();
    let requested = requested.filter(|mode| !mode.trim().is_empty());
    ensure_plan_approval(id, engine, requested)?;
    let supported = engine.supported_permissions();
    match requested {
        // Codex has a separate isolated plugin path, not a composer mode.
        Some(codex_read_only::PERMISSION) if id == "codex" => Ok(()),
        Some(mode) if supported.contains(&mode) => Ok(()),
        Some(_) => Err(format!(
            "engine {id} does not support the requested permission mode"
        )),
        None if supported.first().is_some_and(|mode| *mode != "bypass") => Ok(()),
        None => Err(format!("engine {id} requires an explicit permission mode")),
    }
}

/// What a running claude process was started with, besides the per-message
/// preferences: granted folders, app switches and the CLI's own files.
fn claude_context(db: &crate::db::Db, workspace: &Path) -> Option<[u8; 32]> {
    let settings = crate::settings::read_settings().ok()?;
    let roots = serde_json::to_vec(&db.granted_roots().ok()?).ok()?;
    let switches = vec![u8::from(settings.claude_ai_connectors), u8::from(settings.claude_browser), u8::from(settings.app_control == Some(true))];
    let access = serde_json::to_vec(&crate::mcp::access::rules(workspace, false)).ok()?;
    thock_engine_claude::claude_reuse::context_signature(workspace, &[roots, switches, access])
}

/// Keep the request selector across sends without promoting model names reported in the stream.
/// Explicit picks and new sessions never need a database lookup.
fn requested_session_model(
    db: &crate::db::Db,
    engine: &str,
    session_id: Option<&str>,
    model: Option<String>,
) -> Result<Option<String>, String> {
    if let Some(model) = model.filter(|model| !model.trim().is_empty()) {
        return Ok(Some(model));
    }
    let Some(session_id) = session_id.filter(|id| !id.trim().is_empty()) else {
        return Ok(None);
    };
    db.session_model(engine, session_id)
        .map(|model| model.filter(|model| !model.trim().is_empty()))
        .map_err(|error| format!("failed to read the {engine} session model: {error}"))
}

/// Resolved launch parameters for one send: request, binary, built command.
struct Launch {
    comparison_model: Option<Option<String>>,
    req: SendRequest,
    bin: String,
    built: BuiltCommand,
    engine_impl: Box<dyn Engine>,
}
fn prepare_launch(
    db: &crate::db::Db,
    engine: &str,
    workspace_path: &str,
    session_id: Option<String>,
    prompt: String,
    prompt_contributions: Vec<PromptContribution>,
    native_compact: Option<bool>,
    image_paths: Option<Vec<String>>,
    model: Option<String>,
    effort: Option<String>,
    permission: Option<String>,
    additional_dirs: Vec<String>,
    provider_id: Option<String>,
    memory_bot: Option<String>,
    allowed_tools: Option<Vec<String>>,
    no_tools: bool,
    context_off: ContextOff,
) -> Result<Launch, String> {
    let engine_impl = engine_by_id(engine).ok_or_else(|| format!("unknown engine: {engine}"))?;
    // Disabling still gates sending. Channel settings apply to this child below;
    // native CLI files remain the official configuration.
    crate::config::ensure_engine_enabled(engine)?;
    ensure_launch_permission(engine_impl.as_ref(), permission.as_deref())?;
    // The tool allowlist is a hard constraint: if the engine cannot honor it, refuse to start (never degrade to unconstrained).
    let allowed_tools = match allowed_tools {
        Some(tools) if !tools.is_empty() => {
            if !engine_impl.supports_tool_constraints() {
                return Err(format!(
                    "engine {engine} does not support per-call tool constraints"
                ));
            }
            Some(
                tools
                    .into_iter()
                    .map(|tool| tool.trim().to_string())
                    .filter(|tool| !tool.is_empty())
                    .take(32)
                    .collect::<Vec<_>>(),
            )
        }
        Some(_) => return Err("tool constraints must not be empty".into()),
        None => None,
    };
    // Zero-tool turns are mutually exclusive with allowlist/memory: both attach tools to the process.
    if no_tools {
        if !engine_impl.supports_no_tools() {
            return Err(format!("engine {engine} does not support tool-less runs"));
        }
        if allowed_tools.is_some()
            || memory_bot.as_deref().is_some_and(|id| !id.trim().is_empty())
        {
            return Err("tool-less runs cannot carry tools or memory".into());
        }
    }
    let provider_id = provider_id.filter(|s| !s.trim().is_empty());
    let provider = crate::config::resolve_provider(engine, provider_id.as_deref())?;
    let channel_env = provider
        .as_ref()
        .map(|p| crate::provider_files::channel_env(engine, p))
        .transpose()?
        .unwrap_or_default();
    let settings = crate::settings::read_settings().unwrap_or_default();
    let model = requested_session_model(db, engine, session_id.as_deref(), model)?
        .or_else(|| settings.default_models.get(engine).cloned())
        .filter(|m| !m.trim().is_empty());
    let model = if engine == "claude" {
        claude_channel::resolve_model(model.as_deref(), provider.as_ref(), &channel_env)
    } else {
        model
    };
    let effort = effort
        .filter(|e| !e.trim().is_empty())
        .or_else(|| settings.default_efforts.get(engine).cloned())
        .filter(|e| !e.trim().is_empty());
    let native_compact = native_compact.unwrap_or(false);
    if native_compact && !engine_impl.supports_compact() {
        return Err(format!(
            "engine {engine} cannot sum up a conversation on request"
        ));
    }
    let mut req = SendRequest {
        session_id: session_id.filter(|s| !s.trim().is_empty()),
        workspace: PathBuf::from(workspace_path),
        // A compaction is the command alone: anything the app puts around a
        // prompt would turn it into a message.
        prompt: if native_compact {
            prompt
        } else {
            effective_prompt(&prompt, prompt_contributions)
        },
        prompt_contributions: Vec::new(),
        native_compact,
        images: image_paths.unwrap_or_default(),
        model,
        effort,
        service_tier: match engine {
            "omp" => settings.omp_openai_service_tier.clone(),
            "codex" => settings.codex_service_tier.clone(),
            _ => None,
        },
        permission: permission.filter(|p| !p.trim().is_empty()),
        // Cap defensively: the list lands on a command line, and a
        // hand-edited db should not produce an argv bomb.
        additional_dirs: additional_dirs
            .into_iter()
            .map(|d| d.trim().to_string())
            .filter(|d| !d.is_empty() && Path::new(d).is_absolute())
            .take(32)
            .collect(),
        context_off,
        provider_id,
        // A bot id is only useful to an engine
        // that can mount the server. Shape-checked (it becomes argv/env on the
        // child) and capped like the run id.
        memory_bot: memory_bot
            .map(|id| id.trim().to_string())
            .filter(|id| {
                !id.is_empty()
                    && id.len() <= 128
                    && id
                        .bytes()
                        .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
            })
            .filter(|_| engine_impl.supports_memory()),
        allowed_tools,
        no_tools,
        app_server: None,
    };
    // Read-only and tool-less turns get no server at all, and neither does a
    // question aside of an engine that cannot leave its tools out.
    let unrestricted = req.allowed_tools.is_none()
        && !req.no_tools
        && !codex_read_only::requested(&req)
        && !crate::paths::is_aside(&req.workspace);
    // What lets the agent show a page or a file in Kitsubi's window, if the user
    // turned it on.
    if unrestricted && settings.app_control == Some(true) {
        match thock_engine_api::app_mcp::server(&req.workspace) {
            Ok(server) => req.app_server = Some(server),
            Err(error) => eprintln!("[app-mcp] {engine}: {error}"),
        }
    }
    let bin = engine_bin(&settings, engine);
    // Host-transport engines spawn through their driver instead: codex/grok
    // hand back the real app-server / ACP command the driver spawns verbatim
    // (channel flags and env land on it below, as for any child), while the
    // session-only engines keep the placeholder their driver never touches.
    let mut built = if engine_impl.drives_own_transport() {
        let mut own = engine_impl.host_command(&req, &bin)?;
        // The driver spawns this command with the workspace as its cwd.
        own.command.current_dir(&req.workspace);
        own
    } else {
        engine_impl.build_command(&req, &bin)?
    };
    // On-demand MCP entries: only apply to plain sends without a tool allowlist
    // (read-only/plan isolation requires zero MCP).
    // When going through the resident OMP ACP daemon, on-demand MCP is wrapped directly in ACP `mcpServers`
    // with `--mcp-lazy --`, and `.omp/mcp.json` in the workspace is no longer written. On failure it keeps starting with the session.
    if unrestricted && !omp_daemon::should_use_daemon(engine, &req) {
        let mut servers = crate::mcp::launch::on_demand_servers(engine, &req.workspace);
        // Not to omp here: outside its daemon it would mean writing in the project.
        if engine != "omp" {
            servers.extend(req.app_server.clone());
        }
        if !servers.is_empty() {
            if let Err(error) = engine_impl.mount_on_demand(&mut built, &servers, &req.workspace) {
                eprintln!("[mcp-lazy] {engine}: on-demand mount skipped: {error}");
            }
        }
    }
    for (key, value) in &channel_env {
        built.command.env(key, value);
    }
    if engine == "claude" && !settings.claude_ai_connectors {
        built.command.env("ENABLE_CLAUDEAI_MCP_SERVERS", "false");
    }
    // The user's browser needs the claude.ai login, so not on a channel, and
    // never in a restricted turn: its tools can click and type.
    if engine == "claude"
        && settings.claude_browser
        && provider.is_none()
        && req.allowed_tools.is_none()
        && !req.no_tools
        && !req.context_off.measure_only
    {
        built.command.arg("--chrome");
    }
    if engine == "codex" && codex_read_only::requested(&req) {
        codex_read_only::stage(
            &req,
            &mut built,
            &codex_home(),
            &crate::paths::app_home().join("codex-plan-staging"),
        )?;
    }
    // How free each MCP server is. A tool-less turn connects no server.
    let mcp_rules = (engine == "claude" && !req.no_tools)
        .then(|| crate::mcp::access::rules(&req.workspace, req.allowed_tools.is_some()))
        .flatten();
    let configured = match (engine, provider.as_ref()) {
        ("claude", Some(provider)) => {
            claude_channel::apply(&mut built, provider, &channel_env, &req, mcp_rules)
        }
        ("claude", None) => {
            claude_channel::apply_context_off(&mut built, &req.context_off, &req.workspace, mcp_rules)
        }
        ("codebuddy", Some(_)) => codebuddy::apply_channel(
            &mut built,
            &channel_env,
            req.model.as_deref(),
            &crate::paths::app_home().join("codebuddy-staging"),
        ),
        ("kimi", Some(_)) => kimi::apply_channel(&mut built.command, &channel_env, &req),
        ("codex", Some(provider)) => {
            codex::apply_channel(&mut built.command, provider, &channel_env, &req)
        }
        ("grok", Some(provider)) => grok::isolate_channel(&mut built, provider, &req),
        _ => Ok(()),
    };
    if let Err(error) = configured {
        cleanup_staged_files(&built.cleanup_files);
        if let Some(restore) = &built.mcp_restore {
            restore.restore();
        }
        return Err(error);
    }
    let comparison_model = (engine == "claude").then(|| {
        models::claude_comparison_model(
            req.model.as_deref().unwrap_or("default"),
            &bin,
            provider.as_ref().map(|_| &channel_env),
            &req.workspace,
        )
    });
    Ok(Launch {
        comparison_model,
        req,
        bin,
        built,
        engine_impl,
    })
}

#[tauri::command]
pub async fn send_message(
    state: tauri::State<'_, crate::EngineHostState>,
    engine: String,
    workspace_path: String,
    session_id: Option<String>,
    prompt: String,
    prompt_contributions: Vec<PromptContribution>,
    native_compact: Option<bool>,
    image_paths: Option<Vec<String>>,
    model: Option<String>,
    effort: Option<String>,
    permission: Option<String>,
    provider_id: Option<String>,
    run_id: Option<String>,
    memory_bot: Option<String>,
    context_off: Option<ContextOff>,
) -> Result<SendResult, String> {
    send_message_inner(
        &state,
        engine,
        workspace_path,
        session_id,
        prompt,
        prompt_contributions,
        native_compact,
        image_paths,
        model,
        effort,
        permission,
        provider_id,
        run_id,
        memory_bot,
        context_off,
    )
    .await
}
/// Body of the `send_message` command, taking the state directly: integration
/// tests drive the real spawn/read pipeline without a Tauri app (the mock
/// runtime links the GUI crates into the test exe, which then cannot load
/// without a comctl32 v6 manifest).
#[allow(clippy::too_many_arguments)]
pub async fn send_message_inner(
    state: &crate::EngineHostState,
    engine: String,
    workspace_path: String,
    session_id: Option<String>,
    prompt: String,
    prompt_contributions: Vec<PromptContribution>,
    native_compact: Option<bool>,
    image_paths: Option<Vec<String>>,
    model: Option<String>,
    effort: Option<String>,
    permission: Option<String>,
    provider_id: Option<String>,
    run_id: Option<String>,
    memory_bot: Option<String>,
    context_off: Option<ContextOff>,
) -> Result<SendResult, String> {
    send_message_inner_with_sink(
        state,
        Arc::clone(&state.sink),
        engine,
        workspace_path,
        session_id,
        prompt,
        prompt_contributions,
        native_compact,
        image_paths,
        model,
        effort,
        permission,
        provider_id,
        run_id,
        memory_bot,
        None,
        false,
        context_off.unwrap_or_default(),
    )
    .await
}

#[allow(clippy::too_many_arguments)]
async fn send_message_inner_with_sink(
    state: &crate::EngineHostState,
    sink: Arc<event_sink::EventSink>,
    engine: String,
    workspace_path: String,
    session_id: Option<String>,
    prompt: String,
    prompt_contributions: Vec<PromptContribution>,
    native_compact: Option<bool>,
    image_paths: Option<Vec<String>>,
    model: Option<String>,
    effort: Option<String>,
    permission: Option<String>,
    provider_id: Option<String>,
    run_id: Option<String>,
    memory_bot: Option<String>,
    allowed_tools: Option<Vec<String>>,
    no_tools: bool,
    context_off: ContextOff,
) -> Result<SendResult, String> {
    // A claude process may still be alive for a background task's follow-up
    // turn on this very session. A new process would stop that task, so the
    // prompt goes into the live one instead and its events keep their run id.
    // Chat sends only: plugin turns report on their own event
    // streams, and the idle process reports on the chat one.
    if engine == "claude"
        && Arc::ptr_eq(&sink, &state.sink)
        && session_id.as_deref().is_some_and(|id| state.processes.session_awaits_followup(id))
    {
        let workspace = PathBuf::from(&workspace_path);
        let db = Arc::clone(&state.db);
        let dir = workspace.clone();
        let requested_permission = permission.clone();
        let session = session_id.clone();
        let requested_model = model.clone();
        let (context, followup_model) = tauri::async_runtime::spawn_blocking(move || {
            crate::config::ensure_engine_enabled("claude")?;
            ensure_launch_permission(&claude::ClaudeEngine::new(), requested_permission.as_deref())?;
            let model =
                requested_session_model(&db, "claude", session.as_deref(), requested_model)?;
            Ok::<_, String>((claude_context(&db, &dir), model))
        })
        .await
        .map_err(|e| e.to_string())??;
        let images = image_paths.clone().unwrap_or_default();
        let effective = effective_prompt(&prompt, prompt_contributions.clone());
        let prefs = registry::FollowupPrefs {
            model: followup_model,
            effort: effort.clone(),
            permission: permission.clone(),
            provider_id: provider_id.clone(),
            memory_bot: memory_bot.clone(),
            allowed_tools: allowed_tools.clone(),
            context_off: context_off.clone(),
            context,
        };
        if let Some(live_run) = deliver_to_idle_followup(
            &state.processes,
            session_id.as_deref(),
            &prefs,
            || images::claude_stdin_message(&effective, &images, &workspace),
        )
        .await?
        {
            return Ok(SendResult {
                run_id: live_run,
                session_id,
            });
        }
    }
    let run_id = run_id.unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    if run_id.is_empty()
        || run_id.len() > 128
        || !run_id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
    {
        return Err("invalid run id".into());
    }
    let (killed, reader_abort) = reserve_chat_run(&state, session_id.as_deref(), &run_id)?;
    let reserved = run_id.clone();
    let result = send_reserved(
        state,
        sink,
        engine,
        workspace_path,
        session_id,
        prompt,
        prompt_contributions,
        native_compact,
        image_paths,
        model,
        effort,
        permission,
        provider_id,
        run_id,
        killed,
        reader_abort,
        memory_bot,
        allowed_tools,
        no_tools,
        context_off,
    )
    .await;
    if result.is_err() {
        state.processes.remove_reservation(&reserved);
    }
    result
}
/// Reserve a chat run id atomically before the first await: the placeholder
/// owns the run's killed/reader_abort handles so Stop landing during launch
/// still settles the turn; every error path drops the reservation.
fn reserve_chat_run(
    state: &crate::EngineHostState,
    session_id: Option<&str>,
    run_id: &str,
) -> Result<
    (
        Arc<std::sync::atomic::AtomicBool>,
        Arc<std::sync::OnceLock<tokio::task::AbortHandle>>,
    ),
    String,
> {
    let killed = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let reader_abort = Arc::new(std::sync::OnceLock::new());
    let mut map = state.processes.0.lock().map_err(|e| e.to_string())?;
    state.processes.ensure_session_not_editing(session_id)?;
    if map.contains_key(run_id) {
        return Err("run id already active".into());
    }
    if registry::active_run_count(&map) >= MAX_CONCURRENT_RUNS {
        return Err(format!(
            "too many concurrent runs ({MAX_CONCURRENT_RUNS}); wait for one to finish"
        ));
    }
    let entry = ChildEntry {
        child: None,
        pid: 0,
        run_id: run_id.to_string(),
        killed: Arc::clone(&killed),
        reader_abort: Arc::clone(&reader_abort),
        stdin: None,
        questions: Arc::new(Mutex::new(HashMap::new())),
        plans: Arc::new(Mutex::new(HashMap::new())),
    };
    if let Some(session_id) = session_id {
        map.entry(session_id.to_string()).or_insert_with(|| entry.clone());
    }
    map.insert(run_id.to_string(), entry);
    Ok((killed, reader_abort))
}

/// Pre-warm the single-instance `omp --mode acp` daemon (and optionally load
/// an existing session via `session/resume`) while the user reads or composes.
/// Never creates a user turn; safe to call on pending tabs, existing tabs, or
/// workspace switch.
#[tauri::command]
pub async fn prewarm_omp_session(
    state: tauri::State<'_, crate::EngineHostState>,
    workspace_path: String,
    session_id: Option<String>,
    model: Option<String>,
    effort: Option<String>,
    permission: Option<String>,
    provider_id: Option<String>,
    memory_bot: Option<String>,
) -> Result<(), String> {
    if permission.as_deref() == Some("plan")
        || memory_bot.as_deref().is_some_and(|id| !id.trim().is_empty())
    {
        return Ok(());
    }
    let ws = workspace_path.clone();
    let session_for_launch = session_id.clone();
    let model_for_launch = model.clone();
    let effort_for_launch = effort.clone();
    let permission_for_launch = permission.clone();
    let provider_for_launch = provider_id.clone();
    let db = Arc::clone(&state.db);
    let (mut launch, child_search_path) =
        tauri::async_runtime::spawn_blocking(move || -> Result<_, String> {
            let launch = prepare_launch(
                &db,
                "omp",
                &ws,
                session_for_launch,
                String::new(),
                Vec::new(),
                None,
                None,
                model_for_launch,
                effort_for_launch,
                permission_for_launch,
                Vec::new(),
                provider_for_launch,
                None,
                None,
                false,
                ContextOff::default(),
            )?;
            Ok((launch, resolve::cli_search_path()))
        })
        .await
        .map_err(|e| format!("prepare omp prewarm failed: {e}"))??;
    let use_daemon = omp_daemon::should_use_daemon("omp", &launch.req);
    if let Some(restore) = &launch.built.mcp_restore {
        restore.restore();
    }
    cleanup_staged_files(&launch.built.cleanup_files);
    if !use_daemon {
        return Ok(());
    }
    pi_family_env::apply(&mut launch.built.command, "omp").await;
    let spec = omp_daemon::OmpDaemonSpec::from_launch(
        launch.bin,
        &launch.req,
        &launch.built.command,
        Some(child_search_path),
    )?;
    state
        .omp_daemon
        .prewarm(&spec, &launch.req.workspace, launch.req.session_id.as_deref())
        .await
}

/// Close an idle OMP session inside the shared ACP daemon (e.g. tab closed)
/// to free its memory without touching the daemon or any active sibling turns.
#[tauri::command]
pub async fn close_omp_session(
    state: tauri::State<'_, crate::EngineHostState>,
    session_id: String,
) -> Result<(), String> {
    state.omp_daemon.close_session(&session_id).await;
    Ok(())
}

/// Write a new prompt into the process that settled its turn but stays alive
/// for a background task's follow-up turn on `session_id`. Returns that run's
/// id, or None when no such process exists, its launch settings no longer
/// match this send (a live process cannot take new launch flags), or it can
/// no longer take input — a mismatched or unwritable one is killed so the
/// caller's normal `--resume` launch cannot race it on the same session.
async fn deliver_to_idle_followup(
    registry: &Arc<ProcessRegistry>,
    session_id: Option<&str>,
    prefs: &registry::FollowupPrefs,
    message: impl FnOnce() -> Result<String, String>,
) -> Result<Option<String>, String> {
    let Some(awaiting) = session_id.and_then(|id| registry.take_awaiting_followup(id)) else {
        return Ok(None);
    };
    let idle_run = awaiting.run_id;
    let kill_idle = |registry: &Arc<ProcessRegistry>, run: &str| {
        let registry = Arc::clone(registry);
        let run = run.to_string();
        async move {
            let _ = tauri::async_runtime::spawn_blocking(move || registry.kill(&run)).await;
        }
    };
    if prefs.context.is_none() || &awaiting.prefs != prefs {
        kill_idle(registry, &idle_run).await;
        return Ok(None);
    }
    let line = message()?;
    registry.forbid_parking(&idle_run);
    if registry.write_line(&idle_run, line).await.is_ok() {
        return Ok(Some(idle_run));
    }
    kill_idle(registry, &idle_run).await;
    Ok(None)
}
/// Body of [`send_message_inner`] once the run id is reserved: the caller id
/// is used as-is (never regenerated — the frontend pre-routes events by it),
/// and the placeholder's killed/reader_abort handles carry into the real
/// registry entry so an interrupt from the launch window is honored.
#[allow(clippy::too_many_arguments)]
async fn send_reserved(
    state: &crate::EngineHostState,
    sink: Arc<event_sink::EventSink>,
    engine: String,
    workspace_path: String,
    session_id: Option<String>,
    prompt: String,
    prompt_contributions: Vec<PromptContribution>,
    native_compact: Option<bool>,
    image_paths: Option<Vec<String>>,
    model: Option<String>,
    effort: Option<String>,
    permission: Option<String>,
    provider_id: Option<String>,
    run_id: String,
    killed: Arc<std::sync::atomic::AtomicBool>,
    reader_abort: Arc<std::sync::OnceLock<tokio::task::AbortHandle>>,
    memory_bot: Option<String>,
    allowed_tools: Option<Vec<String>>,
    no_tools: bool,
    context_off: ContextOff,
) -> Result<SendResult, String> {
    // Workspace probing, path resolution, config reads and temp file writes are all synchronous I/O (on Windows
    // also npm prefix probing and binary metadata reads), so run them on the blocking pool to avoid stalling
    // Tokio async workers and slowing down other sessions' sends and events.
    let db = Arc::clone(&state.db);
    let engine_for_launch = engine.clone();
    let workspace_for_launch = workspace_path.clone();
    // Pin the original request, not the adapter's alias or a provider report.
    // Side turns and compaction do not change the conversation's selection.
    let selection = if Arc::ptr_eq(&sink, &state.sink) && native_compact != Some(true) {
        model.as_ref().filter(|model| !model.trim().is_empty()).map(|model| {
            turn_store::RequestedModel {
                engine: engine.clone(),
                model: model.clone(),
                stamp: crate::db::next_write_stamp(),
                killed: Arc::clone(&killed),
            }
        })
    } else {
        None
    };
    let store = turn_store::turn_store(&db, selection);
    let (mut launch, child_search_path, context) =
        tauri::async_runtime::spawn_blocking(move || -> Result<_, String> {
            // Every user-granted directory rides along as a launch argument, so
            // a grant approved mid-conversation takes effect on the next send
            // (each send is a fresh process). Tool-less runs have no file tool
            // to hand them to.
            let additional_dirs = if no_tools {
                Vec::new()
            } else {
                db.granted_roots().unwrap_or_default()
            };
            // Read before the launch: a setting changed in between then differs
            // from this mark, and the process is not used again.
            let context = (engine_for_launch == "claude")
                .then(|| claude_context(&db, Path::new(&workspace_for_launch)))
                .flatten();
            let launch = prepare_launch(
                &db,
                &engine_for_launch,
                &workspace_for_launch,
                session_id,
                prompt,
                prompt_contributions,
                native_compact,
                image_paths,
                model,
                effort,
                permission,
                additional_dirs,
                provider_id,
                memory_bot,
                allowed_tools,
                no_tools,
                context_off,
            )?;
            launch.engine_impl.begin_turn(launch.req.session_id.as_deref());
            Ok((launch, resolve::cli_search_path(), context))
        })
        .await
        .map_err(|e| format!("prepare launch task failed: {e}"))??;
    if matches!(engine.as_str(), "pi" | "omp") {
        // Only query the login shell for variables in the current engine config: PI uses $VAR, OMP the bare name.
        // Injected only into this child process.
        pi_family_env::apply(&mut launch.built.command, &engine).await;
    }
    // Eligible local OMP turns run on the shared long-lived `omp --mode acp`
    // daemon: single process across sessions & workspaces, zero cold start on
    // new chat / session switch / model switch, concurrent sessions supported.
    if omp_daemon::should_use_daemon(&engine, &launch.req) {
        if let Some(restore) = &launch.built.mcp_restore {
            restore.restore();
        }
        cleanup_staged_files(&launch.built.cleanup_files);
        let spec = omp_daemon::OmpDaemonSpec::from_launch(
            launch.bin.clone(),
            &launch.req,
            &launch.built.command,
            Some(child_search_path),
        )?;
        return send_host_stream(
            state,
            sink,
            launch,
            engine,
            run_id,
            killed,
            reader_abort,
            Some(spec),
            store,
        )
        .await;
    }
    // Non-daemon OMP send (plan / memory-bot / tool-constrained):
    // close any idle handle the resident ACP daemon holds on this
    // session so `--resume` on the isolated process never collides with the
    // daemon's session lock file or cached state.
    if engine == "omp" {
        if let Some(sid) = launch.req.session_id.as_deref() {
            state.omp_daemon.close_session(sid).await;
        }
    }
    // pi/omp: the injected extension observes the provider response's own
    // `model` field and appends it to a per-run sidecar. The reader consults
    // that file when `message_end` has no `upstreamModel`. Runs without the
    // extension have nothing to write it.
    if pi_family::loads_served_model_bridge(&engine, &launch.req) {
        if let Some(path) = pi_family::prepare_served_models_file(&run_id) {
            launch.engine_impl.set_served_models_file(&path);
            launch
                .built
                .command
                .env("THOCK_SERVED_MODEL_FILE", path.as_os_str());
        }
    }
    // Host-stream engines drive their own transport: no child process — the
    // registry entry only routes interrupts to the transport task.
    // OMP explicit plan sessions always use the ACP transport (elicitation.form handshake + full plan file
    // text, see omp_acp.rs); other omp/pi requests keep the existing child-process path, not migrated.
    if launch.engine_impl.drives_own_transport()
        || (engine == "omp" && pi_family::acp_plan_requested(&launch.req))
    {
        // The app-server driver owns its own process, so codex's provider
        // credentials land on its command here.
        if engine == "codex" && !codex_read_only::requested(&launch.req) {
            codex_provider_env::apply(&mut launch.built.command).await;
        }
        return send_host_stream(
            state,
            sink,
            launch,
            engine,
            run_id,
            killed,
            reader_abort,
            None,
            store,
        )
        .await;
    }
    let mut command = launch.built.command;
    let cleanup_files = launch.built.cleanup_files;
    command
        .stdin(
            if launch.built.stdin_payload.is_some() || launch.built.keep_stdin_open {
                std::process::Stdio::piped()
            } else {
                std::process::Stdio::null()
            },
        )
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());
    command.current_dir(&launch.req.workspace);
    // Own process group so interrupt can kill the whole tree (grandchildren
    // inherit the stdout pipe and would otherwise block EOF forever).
    #[cfg(unix)]
    command.process_group(0);
    #[cfg(windows)]
    hide_console(&mut command);
    // Shebang shims (`#!/usr/bin/env node`) need the CLI search dirs in
    // PATH: when the login shell gave no PATH (failed/timed out, see
    // login_path), the inherited PATH is a stale launchd snapshot and an
    // absolute shim path alone cannot find the interpreter. Same dirs
    // find_cli_binary searched; appended after the login (or inherited)
    // PATH, so normal resolution order is unchanged.
    command.env("PATH", child_search_path);

    // Only chat turns share a process: plugin turns report on sinks of their own.
    let followup = (engine == "claude" && Arc::ptr_eq(&sink, &state.sink)).then(|| {
        registry::FollowupPrefs {
            model: launch.req.model.clone(),
            effort: launch.req.effort.clone(),
            permission: launch.req.permission.clone(),
            provider_id: launch.req.provider_id.clone(),
            memory_bot: launch.req.memory_bot.clone(),
            allowed_tools: launch.req.allowed_tools.clone(),
            context_off: launch.req.context_off.clone(),
            context,
        }
    });
    let signature = Arc::ptr_eq(&sink, &state.sink)
        .then(|| launch.engine_impl.launch_signature(&launch.req, &command, &cleanup_files))
        .flatten();
    if let Some(session_id) = launch.req.session_id.as_deref() {
        let parked = state.processes.4.lock().ok().and_then(|mut pool| {
            let idle = pool.get_mut(session_id)?;
            Some((idle.resume.take(), idle.signature, idle.history, idle.exited.clone()))
        });
        if let Some((resume, parked_signature, parked_history, mut exited)) = parked {
            // Same launch, and nobody touched the stored session since.
            let same = signature == Some(parked_signature)
                && launch.engine_impl.history_mark(session_id) == Ok(parked_history);
            if let (Some(resume), true, Some(payload)) =
                (resume, same, launch.built.stdin_payload.as_ref())
            {
                let (accept, accepted) = tokio::sync::oneshot::channel();
                let turn = registry::ResumeTurn {
                    run_id: run_id.clone(),
                    session_id: session_id.to_string(),
                    // The launch payload starts with the one-time CLI handshake.
                    payload: payload.rsplit('\n').next().unwrap_or(payload).to_owned(),
                    killed: Arc::clone(&killed),
                    reader_abort: Arc::clone(&reader_abort),
                    comparison_model: launch.comparison_model.clone(),
                    store: Arc::clone(&store),
                    followup: followup.clone(),
                    accept,
                };
                if resume.send(turn).is_ok() && accepted.await.is_ok() {
                    cleanup_staged_files(&cleanup_files);
                    return Ok(SendResult {
                        run_id,
                        session_id: Some(session_id.to_string()),
                    });
                }
            }
            // Reap a stale process before resuming from disk.
            if tokio::time::timeout(reader::READER_SETTLE_GRACE, exited.changed()).await.is_err() {
                cleanup_staged_files(&cleanup_files);
                return Err(format!("Timed out waiting for the previous {engine} process to exit"));
            }
        }
    }

    // Stop (or the app closing) may land before there is a process to kill, or
    // while a parked one is taking the message: the turn ends here, unsent.
    if killed.load(std::sync::atomic::Ordering::SeqCst) {
        cleanup_staged_files(&cleanup_files);
        if let Some(restore) = &launch.built.mcp_restore {
            restore.restore();
        }
        state.processes.remove_reservation(&run_id);
        reader::TurnState::new(launch.req.session_id.clone()).push(
            &sink,
            &run_id,
            &engine,
            "done",
            serde_json::json!({ "usage": null }),
        );
        return Ok(SendResult { run_id, session_id: launch.req.session_id });
    }

    let mut child = match command.spawn() {
        Ok(child) => child,
        Err(error) => {
            // Never strand the staging files build_command wrote (grok).
            cleanup_staged_files(&cleanup_files);
            if let Some(restore) = &launch.built.mcp_restore {
                restore.restore();
            }
            return Err(format!("failed to spawn {}: {error}", launch.bin));
        }
    };

    let kept_stdin = spawn_stdin_writer(
        &mut child,
        launch.built.stdin_payload,
        launch.built.keep_stdin_open,
    );
    let questions: Arc<Mutex<HashMap<String, Value>>> = Arc::new(Mutex::new(HashMap::new()));
    let plans: Arc<Mutex<HashMap<String, Value>>> = Arc::new(Mutex::new(HashMap::new()));

    // The reserved caller id keys the real entry too: inserting under the
    // same run_id replaces the placeholder, and the shared killed/reader_abort
    // Arcs keep interrupts from the launch window routed to this child.
    // Join a kill-on-close job before the run can settle: an orphaned
    // grandchild (claude's pwsh.exe/conhost.exe) must die with the run's
    // context, not accumulate outside every tree taskkill can still walk.
    #[cfg(windows)]
    let tree_guard = job::assign_kill_on_close(&child);
    let pid = child.id().unwrap_or(0);
    // Detach both pipes while we still own the child outright. A missing pipe
    // after spawn is fatal: kill the child so it cannot run unobserved and
    // unregistered.
    let (stdout, stderr) = {
        let pipes = child.stdout.take().zip(child.stderr.take());
        match pipes {
            Some(pair) => pair,
            None => {
                let _ = child.start_kill();
                cleanup_staged_files(&cleanup_files);
                if let Some(restore) = &launch.built.mcp_restore {
                    restore.restore();
                }
                return Err("missing stdout/stderr pipe after spawn".to_string());
            }
        }
    };
    let child = Arc::new(TokioMutex::new(child));
    state.processes.insert(
        run_id.clone(),
        ChildEntry {
            child: Some(Arc::clone(&child)),
            pid,
            run_id: run_id.clone(),
            killed: Arc::clone(&killed),
            reader_abort: Arc::clone(&reader_abort),
            stdin: kept_stdin.clone(),
            questions: Arc::clone(&questions),
            plans: Arc::clone(&plans),
        },
    );
    if let Some(session_id) = launch.built.preassigned_session_id.as_deref() {
        state.processes.insert_alias(
            session_id.to_string(),
            ChildEntry {
                child: Some(Arc::clone(&child)),
                pid,
                run_id: run_id.clone(),
                killed: Arc::clone(&killed),
                reader_abort: Arc::clone(&reader_abort),
                stdin: kept_stdin.clone(),
                questions: Arc::clone(&questions),
                plans: Arc::clone(&plans),
            },
        );
    }

    let (stderr_buf, stderr_reset) = if signature.is_some() {
        let (buffer, reset) = reader::spawn_reusable_stderr_capture(stderr);
        (buffer, Some(reset))
    } else {
        (spawn_stderr_capture(stderr), None)
    };
    let initial_model = if engine == "claude" {
        launch
            .req
            .model
            .clone()
            .or_else(|| Some(models::resolve_claude_launch_model("default")))
            .filter(|m| !m.is_empty())
    } else {
        launch.req.model.clone()
    };
    let initial_effort = launch.req.effort.clone().filter(|e| !e.trim().is_empty());
    // MCP runtime snapshots are workspace-scoped; the event dispatcher only
    // has the run id, so remember the mapping for the run's lifetime.
    crate::mcp::register_run(&run_id, &launch.req.workspace.to_string_lossy());
    let ctx = RunContext {
        core: TurnCore {
            sink: Arc::clone(&sink),
            registry: Arc::clone(&state.processes),
            engine_id: engine.clone(),
            run_id: run_id.clone(),
            plans: Some(store),
            // Only chat claude runs park for a background follow-up turn;
            // snapshot the launch settings so a later send can detect drift.
            followup,
        },
        engine_impl: launch.engine_impl,
        pid,
        preassigned_session_id: launch.built.preassigned_session_id.clone(),
        initial_model,
        comparison_model: launch.comparison_model,
        initial_effort,
        child,
        killed: Arc::clone(&killed),
        cleanup_files,
        mcp_restore: launch.built.mcp_restore,
        stderr_buf,
        stdout_plain_buf: Arc::new(Mutex::new(String::new())),
        #[cfg(windows)]
        _tree_guard: tree_guard,
    };
    let reader = tokio::spawn(run_process_reader(
        stdout,
        ctx,
        signature.map(|signature| (signature, workspace_path)),
        stderr_reset,
    ));
    // Registration order is unchanged (entries land before the task can
    // settle); the OnceLock just hands kill()/kill_all() the handle.
    let _ = reader_abort.set(reader.abort_handle());
    // A stop that came between the check above and the registration found no
    // process yet; the reader settles the turn as stopped.
    if killed.load(std::sync::atomic::Ordering::SeqCst) {
        let registry = Arc::clone(&state.processes);
        let run = run_id.clone();
        tauri::async_runtime::spawn_blocking(move || registry.kill(&run));
    }

    Ok(SendResult {
        run_id,
        session_id: launch.built.preassigned_session_id,
    })
}

/// Virtual run path for engines that drive their own transport
/// ([`Engine::drives_own_transport`]): register a child-less entry whose
/// `killed` flag and abort handle route interrupts into the transport task,
/// then detach it. The task dispatches the same event kinds as `run_reader`
/// and settles the turn itself (done/error + registry cleanup).
async fn send_host_stream(
    state: &crate::EngineHostState,
    sink: Arc<event_sink::EventSink>,
    launch: Launch,
    engine: String,
    run_id: String,
    killed: Arc<std::sync::atomic::AtomicBool>,
    reader_abort: Arc<std::sync::OnceLock<tokio::task::AbortHandle>>,
    omp_daemon_spec: Option<omp_daemon::OmpDaemonSpec>,
    store: Arc<dyn thock_engine_api::turn::TurnStore>,
) -> Result<SendResult, String> {
    let pid = next_virtual_pid();
    let entry = ChildEntry {
        child: None,
        pid,
        run_id: run_id.clone(),
        killed: Arc::clone(&killed),
        reader_abort: Arc::clone(&reader_abort),
        stdin: None,
        questions: Arc::new(Mutex::new(HashMap::new())),
        plans: Arc::new(Mutex::new(HashMap::new())),
    };
    state.processes.insert(run_id.clone(), entry.clone());
    // Same run → workspace mapping as process runs: the stored usage row of
    // each turn (and any workspace-scoped snapshot) needs it.
    crate::mcp::register_run(&run_id, &launch.req.workspace.to_string_lossy());
    if let Some(session_id) = launch.req.session_id.as_deref() {
        // A resumed host session is keyed up front (same contract as grok's
        // preassigned id): interrupt by conversation session id must route.
        state.processes.insert_alias(session_id.to_string(), entry);
    }

    let core = TurnCore {
        sink,
        registry: Arc::clone(&state.processes),
        engine_id: engine.clone(),
        run_id: run_id.clone(),
        plans: Some(store),
        // Host-stream engines never emit BackgroundTasks; no follow-up parking.
        followup: None,
    };
    let resume_session_id = launch.req.session_id.clone();
    let task = match engine.as_str() {
        "dsh" => tokio::spawn(dsh_session::run_host_turn(
            core,
            launch.req,
            state.dsh_host.clone(),
            killed,
            pid,
        )),
        "opencode" => tokio::spawn(opencode_session::run_server_turn(
            core,
            launch.req,
            launch.bin,
            state.opencode_server.clone(),
            killed,
            pid,
        )),
        "qoder" | "qoder-cn" => tokio::spawn(qoder_session::run_acp_turn(
            core, launch.req, launch.bin, killed, pid,
        )),
        "grok" | "kimi" => tokio::spawn(grok_acp::run_acp_turn(
            core,
            launch.req,
            launch.built,
            killed,
            pid,
            if engine == "kimi" {
                &kimi_acp::DIALECT
            } else {
                &thock_acp::dialect::NativeDialect
            },
        )),
        "minimax" => tokio::spawn(minimax_acp::run_acp_turn(
            core,
            launch.req,
            launch.built,
            killed,
            pid,
        )),
        "local" => {
            let settings = crate::settings::read_settings().unwrap_or_default();
            tokio::spawn(local_turn::run_turn(
                core,
                launch.req,
                local_turn::LocalConfig::new(&settings, launch.bin),
                Arc::clone(&state.local_server),
                killed,
                pid,
            ))
        }
        "codex" => tokio::spawn(codex_app::run_app_server_turn(
            core,
            launch.req,
            launch.built,
            killed,
            pid,
        )),
        "omp" => match omp_daemon_spec {
            Some(spec) => tokio::spawn(omp_daemon::run_daemon_turn(
                core,
                launch.req,
                spec,
                Arc::clone(&state.omp_daemon),
                killed,
                pid,
            )),
            None => tokio::spawn(pi_family::omp_acp::run_acp_turn(
                core,
                launch.req,
                launch.built,
                killed,
                pid,
            )),
        },
        _ => unreachable!("send_host_stream only routes drives_own_transport engines: {engine}"),
    };
    let _ = reader_abort.set(task.abort_handle());
    Ok(SendResult {
        run_id,
        session_id: resume_session_id,
    })
}
/// The session's tab was closed: end the process kept for its next turn. A
/// running turn is left alone.
#[tauri::command]
pub async fn close_idle_process(
    state: tauri::State<'_, crate::EngineHostState>,
    session_id: String,
) -> Result<(), String> {
    state.processes.close_idle_process(&session_id);
    Ok(())
}

/// Async + spawn_blocking: the kill waits for the Windows tree walk to
/// finish (see `kill_process_group`), and a synchronous command would hold
/// that wait on the UI thread — the app would visibly hitch on every Stop.
/// Stops a run without needing an app handle, so tests with a mock runtime
/// can drive the same path.
pub async fn interrupt_run(
    state: tauri::State<'_, crate::EngineHostState>,
    session_id: String,
) -> Result<bool, String> {
    let registry = Arc::clone(&state.processes);
    tauri::async_runtime::spawn_blocking(move || registry.kill(&session_id))
        .await
        .map_err(|e| e.to_string())
}
#[tauri::command]
pub async fn interrupt_session(
    app: tauri::AppHandle,
    state: tauri::State<'_, crate::EngineHostState>,
    session_id: String,
) -> Result<bool, String> {
    // A client waiting over MCP must hear "stopped", not a plain done.
    crate::host::note_interrupted(&app, &session_id);
    interrupt_run(state, session_id).await
}
/// Which of `run_ids` the host still runs. The frontend's orphan sweep asks
/// before settling a run that went silent: a long command or a question
/// waiting on the user emits nothing, and silence alone is not a dead run.
#[tauri::command]
pub async fn live_runs(
    state: tauri::State<'_, crate::EngineHostState>,
    run_ids: Vec<String>,
) -> Result<Vec<String>, String> {
    Ok(state.processes.live_run_ids(&run_ids))
}
/// Live activity facts for the given runs (see `engine/activity.rs`): when
/// the CLI last wrote output, whether a model response is open, which tools
/// are running and the retry history. The run-status panel polls this only
/// while it is open; runs the host no longer tracks are simply absent.
#[tauri::command]
pub async fn run_activity(run_ids: Vec<String>) -> Result<Vec<activity::RunActivity>, String> {
    Ok(activity::snapshot(&run_ids))
}
/// Stop one sub-agent or background command of a run; the conversation goes
/// on. Its end arrives as a `task` event. `run_id` may also be the session id,
/// like in `answer_question`.
#[tauri::command]
pub async fn stop_task(
    state: tauri::State<'_, crate::EngineHostState>,
    run_id: String,
    task_id: String,
) -> Result<(), String> {
    stop_running_task(&state.processes, &run_id, &task_id).await
}

async fn stop_running_task(
    processes: &ProcessRegistry,
    key: &str,
    task_id: &str,
) -> Result<(), String> {
    // A run whose turn ended stays registered while its tasks work. A process
    // parked for the next turn is not: nothing runs in it.
    let entry = processes.get(key).ok_or("the run has ended")?;
    let engine = processes.tasks().running_on(&entry.run_id, task_id)?;
    if engine != "claude" {
        return Err(format!("{engine} cannot stop a single task"));
    }
    processes.write_line(&entry.run_id, claude::stop_task_line(task_id)).await
}

/// The end of what a background command wrote. The file is the one the engine
/// itself named for that task (`thock_engine_api::tasks`).
#[tauri::command]
pub async fn task_output(
    state: tauri::State<'_, crate::EngineHostState>,
    run_id: String,
    task_id: String,
) -> Result<String, String> {
    let processes = Arc::clone(&state.processes);
    tauri::async_runtime::spawn_blocking(move || {
        let run_id = processes.get(&run_id).map_or(run_id, |entry| entry.run_id);
        processes.tasks().read_output(&run_id, &task_id)
    })
    .await
    .map_err(|e| format!("read task output: {e}"))?
}
/// Hand a message to the turn that is running, without stopping it. Ok means
/// written, not read: the `steered` event says when the model has it, and until
/// then the client keeps the message in its queue. Claude Code only.
#[tauri::command]
pub async fn steer_session(
    state: tauri::State<'_, crate::EngineHostState>,
    engine: String,
    workspace_path: String,
    session_id: String,
    message_id: String,
    prompt: String,
    image_paths: Vec<String>,
) -> Result<(), String> {
    if engine != "claude" {
        return Err(format!("{engine} cannot take a message while it works"));
    }
    if uuid::Uuid::parse_str(&message_id).is_err() {
        return Err("invalid message id".into());
    }
    let line = tauri::async_runtime::spawn_blocking(move || {
        images::claude_steer_message(&message_id, &prompt, &image_paths, Path::new(&workspace_path))
    })
    .await
    .map_err(|e| e.to_string())??;
    state.processes.write_line(&session_id, line).await
}
/// Answer a pending question card. Multiple transports share this command:
/// - claude / codebuddy (control protocol): the answers merge into the parked tool input
///   and ride stdin as a `control_response`.
/// - omp (rpc-ui): the parked value carries the dialog method; the answer is
///   an `extension_ui_response` frame on the CLI's stdin.
/// - dsh (host session): the parked value is an answer context (origin +
///   clientId + eventId + original request); the answer is an HTTP
///   `$events/result` outcome.
/// - grok (ACP) and codex (app-server): the parked value carries the server
///   request's JSON-RPC id — codex additionally the question-text→id map its
///   protocol answers by; the answer is the response frame on the CLI's stdin.
/// - Codex async questions: the app-server item id is the raw call id; the answer is sent via `turn/steer`
///   and acknowledged by the running app-server pump.
/// `answers` maps each question's text to the chosen option label — an array
/// of labels for multiSelect questions. `None` means the user
/// skipped/dismissed. Accepts either the run id or the conversation session
/// id, like `interrupt_session`.
#[tauri::command]
pub async fn answer_question(
    state: tauri::State<'_, crate::EngineHostState>,
    session_id: String,
    request_id: String,
    answers: Option<Value>,
) -> Result<(), String> {
    let entry = state
        .processes
        .get(&session_id)
        .ok_or_else(|| "no running session for this answer".to_string())?;
    // Peek, don't remove: a failed write leaves the question parked so the
    // user can retry (or the EOF drain settles the card honestly).
    let input = entry
        .questions
        .lock()
        .map_err(|_| "question state is poisoned".to_string())?
        .get(&request_id)
        .cloned()
        .ok_or_else(|| "question is no longer pending".to_string())?;
    // OMP's shared ACP daemon parks elicitations and permission asks: the
    // reply goes to the daemon instance that issued it, never the registry
    // stdin (the daemon outlives every run).
    let omp_parked = if let Some(context) = input.get("ompAcpElicitation") {
        Some((context, omp_daemon::answer_frame(context, answers.as_ref())?))
    } else if let Some(context) = input.get("ompAcpPermission") {
        Some((context, omp_daemon::permission_answer_frame(context, answers.as_ref())?))
    } else {
        None
    };
    if let Some((context, frame)) = omp_parked {
        return state.omp_daemon.answer_parked_question(
            context, &entry.run_id, request_id, frame, answers.is_some(),
        ).await;
    }
    if input.get("claudePermission").is_some() {
        return state.processes
            .answer_tool_permission(&entry.run_id, request_id, answers.as_ref())
            .await;
    }
    if input.get(codex_app::APPROVAL_CONTEXT).is_some() {
        return codex_app::answer_approval(
            &state.processes, &entry.run_id, &request_id, answers.as_ref(),
        ).await;
    }
    if let Some(context) = input.get("kimiAcp") {
        let frame = kimi_acp::answer_frame(context, answers.as_ref())?;
        state
            .processes
            .write_line(&session_id, frame.to_string())
            .await?;
        if let Ok(mut questions) = entry.questions.lock() {
            questions.remove(&request_id);
        }
        return Ok(());
    }
    // grok's ACP driver parks the server's `_x.ai/ask_user_question` request:
    // the answer is the JSON-RPC response line on the CLI's stdin.
    if let Some(acp) = input.get("grokAcp") {
        let frame = grok_acp::answer_frame(acp, answers.as_ref())?;
        state
            .processes
            .write_line(&session_id, frame.to_string())
            .await?;
        if let Ok(mut questions) = entry.questions.lock() {
            questions.remove(&request_id);
        }
        return Ok(());
    }
    // MiniMax's ACP driver parks `session/request_permission`: the answer is
    // the JSON-RPC response line on the CLI's stdin, selecting one of the
    // ask's advertised options.
    if let Some(acp) = input.get("minimaxAcp") {
        let frame = minimax_acp::answer_frame(acp, answers.as_ref())?;
        state
            .processes
            .write_line(&session_id, frame.to_string())
            .await?;
        if let Ok(mut questions) = entry.questions.lock() {
            questions.remove(&request_id);
        }
        return Ok(());
    }
    // A local model asks through the app itself: the turn waits here, in
    // this process.
    if let Some(context) = input.get(local_turn::QUESTION_CONTEXT) {
        state
            .local_server
            .answer(context, &request_id, answers.as_ref())?;
        if let Ok(mut questions) = entry.questions.lock() {
            questions.remove(&request_id);
        }
        return Ok(());
    }
    // Codex async questions are attached to an AgentMessage, not a pending JSON-RPC server request.
    // Send the choice to the current turn and collapse the question card once Codex acknowledges it.
    if let Some(app) = input.get("codexAppAsync") {
        let rpc_id = codex_app::next_async_question_rpc_id();
        let frame = codex_app::async_answer_request(app, &rpc_id, answers.as_ref())?;
        let response = state
            .processes
            .register_pending_rpc_reply(&entry.run_id, &rpc_id)?;
        if let Err(error) = state
            .processes
            .write_line(&session_id, frame.to_string())
            .await
        {
            state
                .processes
                .remove_pending_rpc_reply(&entry.run_id, &rpc_id);
            return Err(error);
        }
        let reply = tokio::time::timeout(codex_app::ASYNC_QUESTION_REPLY_TIMEOUT, response)
            .await
            .map_err(|_| {
                state
                    .processes
                    .remove_pending_rpc_reply(&entry.run_id, &rpc_id);
                "Codex did not acknowledge the question answer; it is still available to retry"
                    .to_string()
            })?
            .map_err(|_| "Codex app-server stopped before acknowledging the answer".to_string())??;
        if reply.get("turnId").and_then(Value::as_str).is_none() {
            return Err("Codex returned an invalid turn/steer response".to_string());
        }
        if let Ok(mut questions) = entry.questions.lock() {
            questions.remove(&request_id);
        }
        return Ok(());
    }
    // codex's app-server driver parks `item/tool/requestUserInput`: same stdin
    // response, but its answer map is keyed by the question ids the server
    // issued — the card answers by question text.
    if let Some(app) = input.get("codexApp") {
        let frame = codex_app::answer_frame(app, answers.as_ref())?;
        state
            .processes
            .write_line(&session_id, frame.to_string())
            .await?;
        if let Ok(mut questions) = entry.questions.lock() {
            questions.remove(&request_id);
        }
        return Ok(());
    }
    // pi/omp rpc sessions park the render input plus the dialog method: the
    // answer is an extension_ui_response frame on the CLI's stdin.
    if let Some(extui) = input.get("extui") {
        let method = extui.get("method").and_then(Value::as_str).unwrap_or("");
        let frame = pi_family::extension_ui_answer_frame(method, &request_id, answers.as_ref());
        // A failed write must surface: the frontend keeps the card pending on
        // Err instead of falsely marking the question answered.
        state
            .processes
            .write_line(&session_id, frame.to_string())
            .await?;
        if let Ok(mut questions) = entry.questions.lock() {
            questions.remove(&request_id);
        }
        return Ok(());
    }
    // opencode attached sessions park an answer context: the reply is an HTTP
    // POST to the managed server, not a stdin line.
    if let Some(opencode) = input.get("opencode") {
        let handle = opencode_server::ServerHandle::from_json(opencode)
            .ok_or_else(|| "question answer context is missing the server endpoint".to_string())?;
        let directory = opencode
            .get("directory")
            .and_then(Value::as_str)
            .unwrap_or("");
        // v2 asks through `form.created`, which is answered field-by-field
        // and cancelled with DELETE; v1 asks through the question routes.
        if let (Some(form), Some(form_id), Some(native_session_id)) = (
            opencode.get("form"),
            opencode.get("formId").and_then(Value::as_str),
            opencode.get("sessionID").and_then(Value::as_str),
        ) {
            let result = match answers.as_ref() {
                None => {
                    handle
                        .delete(
                            &format!("/api/session/{native_session_id}/form/{form_id}"),
                            directory,
                        )
                        .await
                }
                Some(answers) => {
                    let body = opencode_session::form_reply_body(form, answers)
                        .ok_or_else(|| "question answer context is malformed".to_string())?;
                    handle
                        .post(
                            &format!("/api/session/{native_session_id}/form/{form_id}/reply"),
                            directory,
                            Some(body),
                        )
                        .await
                }
            };
            result?;
            if let Ok(mut questions) = entry.questions.lock() {
                questions.remove(request_id.as_str());
            }
            return Ok(());
        }
        let request_id = opencode
            .get("requestId")
            .and_then(Value::as_str)
            .ok_or_else(|| "question answer context is missing the request id".to_string())?;
        let request = opencode.get("request").cloned().unwrap_or(Value::Null);
        // Ignore = reject (the tool side throws QuestionRejectedError, the model gets "user declined
        // to answer" and continues); otherwise reply, with answers in the same order as questions.
        let result = match answers.as_ref() {
            None => {
                handle
                    .post(&format!("/question/{request_id}/reject"), directory, None)
                    .await
            }
            Some(answers) => {
                let answers = opencode_session::reply_answers(&request, answers)
                    .ok_or_else(|| "question answer context is malformed".to_string())?;
                handle
                    .post(
                        &format!("/question/{request_id}/reply"),
                        directory,
                        Some(serde_json::json!({ "answers": answers })),
                    )
                    .await
            }
        };
        // A failed post must surface: the frontend keeps the card pending on
        // Err instead of falsely marking the question answered.
        result?;
        if let Ok(mut questions) = entry.questions.lock() {
            questions.remove(request_id);
        }
        return Ok(());
    }
    // dsh host sessions park an answer context instead of a tool input: the
    // answer is an HTTP outcome, not a stdin line.
    if let Some(dsh) = input.get("dsh") {
        let origin = dsh
            .get("origin")
            .and_then(Value::as_str)
            .ok_or_else(|| "question answer context is missing the host origin".to_string())?;
        let client_id = dsh
            .get("clientId")
            .and_then(Value::as_str)
            .ok_or_else(|| "question answer context is missing the events client id".to_string())?;
        let event_id = dsh
            .get("eventId")
            .and_then(Value::as_str)
            .ok_or_else(|| "question answer context is missing the event id".to_string())?;
        let request = dsh.get("request").cloned().unwrap_or(Value::Null);
        let outcome = dsh_session::question_outcome(&request, answers.as_ref());
        // A failed post must surface: the frontend keeps the card pending on
        // Err instead of falsely marking the question answered.
        crate::dsh_host::host_call(
            origin,
            "$events/result",
            serde_json::json!({
                "clientId": client_id,
                "eventId": event_id,
                "outcome": outcome,
            }),
        )
        .await?;
        // Delivered: drop the parked copy so the turn-end drain skips it.
        if let Ok(mut questions) = entry.questions.lock() {
            questions.remove(&request_id);
        }
        return Ok(());
    }
    if let Some(context) = input.get("codebuddyQuestion") {
        let frame = codebuddy::question_response(&request_id, context, answers)?;
        state
            .processes
            .write_line(&session_id, frame.to_string())
            .await?;
        if let Ok(mut questions) = entry.questions.lock() {
            questions.remove(&request_id);
        }
        return Ok(());
    }
    let input = input.get("claudeQuestion").cloned().unwrap_or(input);
    let mut updated = match input {
        Value::Object(map) => map,
        // Defensive: a non-object input cannot merge answers; rebuild the
        // minimal shape the question reader expects.
        questions => {
            let mut map = serde_json::Map::new();
            map.insert("questions".to_string(), questions);
            map
        }
    };
    if let Some(answers) = answers {
        updated.insert("answers".to_string(), answers);
    }
    let line = serde_json::json!({
        "type": "control_response",
        "response": {
            "subtype": "success",
            "request_id": request_id,
            "response": { "behavior": "allow", "updatedInput": Value::Object(updated) },
        },
    })
    .to_string();
    // A failed write must surface: the frontend keeps the card pending on
    // Err instead of falsely marking the question answered.
    state.processes.write_line(&session_id, line).await?;
    // Delivered: drop the parked copy so the EOF drain skips it.
    if let Ok(mut questions) = entry.questions.lock() {
        questions.remove(&request_id);
    }
    Ok(())
}

/// Result of respond_plan_review: the decision took effect, or a conflict (current state returned as is, so the
/// UI can show "superseded by another window/newer revision" instead of executing again). Repeated clicks return the same
/// result or an explicit conflict — PRD §4.2.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase", tag = "outcome")]
pub enum PlanRespondOutcome {
    Applied { review: PlanReview },
    Conflict { review: PlanReview },
}

/// Plan approval decision entry point. The frontend only submits planId + expectedRevision + decision +
/// optional feedback; the native reply context never leaves the backend. Flow:
/// 1. expectedRevision + state condition claimed atomically (plan_review::submit_decision),
///    with the decision intent persisted first;
/// 2. build the reply from the parked native context and write it — on pipe write failure revert to pending, keep the intent,
///    and never show an approval as successful;
/// 3. after native acknowledgement, mark_applied records it. Write success ≠ executed remotely: a lost connection can only be marked
///    unknown and reconciled upstream; this client guarantees it never resubmits the same approval.
#[tauri::command]
pub async fn respond_plan_review(
    state: tauri::State<'_, crate::EngineHostState>,
    plan_id: String,
    expected_revision: i64,
    decision: plan_review::PlanDecision,
    feedback: Option<String>,
) -> Result<PlanRespondOutcome, String> {
    let claimed = match plan_review::submit_decision(
        &state.db,
        &plan_id,
        expected_revision,
        decision,
        feedback.as_deref(),
    )? {
        plan_review::SubmitOutcome::Conflict(review) => {
            return Ok(PlanRespondOutcome::Conflict { review: *review });
        }
        plan_review::SubmitOutcome::Claimed { previous } => previous,
    };
    let fail = |message: String| -> Result<PlanRespondOutcome, String> {
        // Submission was claimed but routing/write failed: revert to pending, keeping the decision intent for recovery.
        plan_review::revert_submission(&state.db, &plan_id, expected_revision, claimed)?;
        Err(message)
    };
    let review = plan_review::get_review(&state.db, &plan_id, expected_revision)?
        .ok_or_else(|| "plan review vanished mid-decision".to_string())?;

    // Defer: no lifecycle needs a native reply written; the native wait point stays parked,
    // and the user can return to the same session to continue reviewing (deferred allows resubmission).
    if decision == plan_review::PlanDecision::Defer {
        plan_review::mark_applied(&state.db, &plan_id, expected_revision, decision)?;
        let review = plan_review::get_review(&state.db, &plan_id, expected_revision)?
            .ok_or_else(|| "plan review vanished mid-decision".to_string())?;
        return Ok(PlanRespondOutcome::Applied { review });
    }

    if review.review_kind == plan_review::PlanReviewKind::NextTurn {
        // next_turn: the plan turn already ended normally, no native request is parked; approve = atomically create
        // one default execution turn, revise = new plan turn carrying the feedback. The executor checks the thread
        // exists and the final plan item is unchanged (stale ones it expires in place). Today only codex
        // is next_turn; any other engine declaring next_turn without an executor is a programming error,
        // so fail closed rather than silently do nothing.
        if review.engine != "codex" {
            return fail(format!(
                "no next_turn plan executor is wired for engine {}",
                review.engine
            ));
        }
        let host = codex_app::PlanDecisionHost {
            db: Arc::clone(&state.db),
            sink: Arc::clone(&state.sink),
            processes: Arc::clone(&state.processes),
            plans: plan_review::plan_store(&state.db),
            engine_bin,
            max_concurrent_runs: MAX_CONCURRENT_RUNS,
        };
        if let Err(message) =
            codex_app::run_plan_decision(&host, &review, decision, feedback.as_deref()).await
        {
            return fail(format!("plan decision was NOT delivered: {message}"));
        }
        plan_review::mark_applied(&state.db, &plan_id, expected_revision, decision)?;
        if decision == plan_review::PlanDecision::Approve {
            // The execution turn was confirmed created by the server (atomically, once); completion/failure is driven by that run's
            // subsequent events, approved ≠ executed successfully.
            plan_review::mark_execution(
                &state.db,
                &plan_id,
                expected_revision,
                plan_review::PlanExecution::Starting,
            )?;
        }
        let review = plan_review::get_review(&state.db, &plan_id, expected_revision)?
            .ok_or_else(|| "plan review vanished mid-decision".to_string())?;
        return Ok(PlanRespondOutcome::Applied { review });
    }

    // native_request: take the parked context and verify it belongs to the same revision with unchanged body.
    let session_key = review.run_id.clone().unwrap_or_else(|| review.session_id.clone());
    let entry = state
        .processes
        .get(&session_key)
        .or_else(|| state.processes.get(&review.session_id))
        .ok_or_else(|| "no running session holds this plan's native request".to_string());
    let entry = match entry {
        Ok(entry) => entry,
        Err(message) => return fail(message),
    };
    let parked = entry
        .plans
        .lock()
        .map_err(|_| "plan state is poisoned".to_string())
        .ok()
        .and_then(|plans| plans.get(&plan_id).cloned());
    let Some(parked) = parked else {
        return fail("the native plan request is no longer parked for this session".to_string());
    };
    if parked.get("revision").and_then(Value::as_i64) != Some(expected_revision) {
        return fail("the parked native request belongs to a different plan revision".to_string());
    }
    if let Some(hash) = parked.get("contentHash").and_then(Value::as_str) {
        if hash != review.content_hash {
            // Body changed during review: the claimed revision must not proceed with the old body —
            // invalidate first and require a fresh review (PR §4.2 last item).
            let _ = plan_review::expire_reviews(&state.db, &[(plan_id.clone(), expected_revision)]);
            return Err("plan content changed while awaiting review; the revision was expired"
                .to_string());
        }
    }

    let frame_key = match decision {
        plan_review::PlanDecision::Approve => "approve",
        plan_review::PlanDecision::RequestChanges => "changes",
        plan_review::PlanDecision::Defer => unreachable!("defer returned above"),
    };
    let frame = parked
        .get("frames")
        .and_then(|frames| frames.get(frame_key))
        .cloned()
        .ok_or_else(|| {
            "the parked native context carries no reply frame for this decision".to_string()
        });
    let frame = match frame {
        Ok(frame) => frame,
        Err(message) => return fail(message),
    };
    let frame = substitute_plan_feedback(frame, feedback.as_deref());

    let written = match parked.get("route").and_then(Value::as_str) {
        Some("stdin") => state.processes.write_line(&session_key, frame_to_line(&frame)).await,
        Some("http") => {
            let origin = parked.get("origin").and_then(Value::as_str).unwrap_or("");
            let path = parked.get("path").and_then(Value::as_str).unwrap_or("");
            if origin.is_empty() || path.is_empty() {
                Err("the parked native context is missing its http origin/path".to_string())
            } else {
                crate::dsh_host::host_call(origin, path, frame).await.map(|_| ())
            }
        }
        _ => Err("the parked native context does not declare a reply route".to_string()),
    };
    if let Err(message) = written {
        return fail(format!("plan decision was NOT delivered: {message}"));
    }

    plan_review::mark_applied(&state.db, &plan_id, expected_revision, decision)?;
    if decision == plan_review::PlanDecision::Approve {
        // Native acknowledgement received, implementation starts; approved ≠ executed successfully, completion/failure is driven by
        // subsequent run events.
        plan_review::mark_execution(
            &state.db,
            &plan_id,
            expected_revision,
            plan_review::PlanExecution::Starting,
        )?;
    }
    if let Ok(mut plans) = entry.plans.lock() {
        plans.remove(&plan_id);
    }
    let review = plan_review::get_review(&state.db, &plan_id, expected_revision)?
        .ok_or_else(|| "plan review vanished mid-decision".to_string())?;
    Ok(PlanRespondOutcome::Applied { review })
}

#[tauri::command]
pub async fn list_pending_plan_reviews(state: tauri::State<'_, crate::EngineHostState>) -> Result<Vec<PlanReview>, String> {
    plan_review::list_pending_reviews(&state.db)
}

/// Plan approval history (loaded by the history page after restart): deduplicated by planId/revision primary key,
/// cleaned up when the session is deleted. Frontend localStorage is not the approval authority.
#[tauri::command]
pub async fn list_plan_reviews(
    state: tauri::State<'_, crate::EngineHostState>,
    engine: String,
    session_id: String,
) -> Result<Vec<PlanReview>, String> {
    plan_review::list_reviews(&state.db, &engine, &session_id)
}

/// Inject feedback text into the native reply frame (placeholder see thock_engine_api::plan_review).
pub(crate) use thock_engine_api::plan_review::PLAN_FEEDBACK_PLACEHOLDER;
fn substitute_plan_feedback(frame: Value, feedback: Option<&str>) -> Value {
    match frame {
        Value::String(text) if text.contains(PLAN_FEEDBACK_PLACEHOLDER) => {
            Value::String(text.replace(PLAN_FEEDBACK_PLACEHOLDER, feedback.unwrap_or("")))
        }
        Value::Array(items) => Value::Array(
            items
                .into_iter()
                .map(|item| substitute_plan_feedback(item, feedback))
                .collect(),
        ),
        Value::Object(map) => Value::Object(
            map.into_iter()
                .map(|(key, value)| (key, substitute_plan_feedback(value, feedback)))
                .collect(),
        ),
        other => other,
    }
}
fn frame_to_line(frame: &Value) -> String {
    match frame {
        Value::String(text) => text.clone(),
        other => other.to_string(),
    }
}
#[cfg(test)]
mod prompt_contribution_tests {
    use super::*;

    #[test]
    fn internal_contributions_append_after_the_visible_prompt_in_stable_order() {
        let prompt = effective_prompt(
            "visible",
            vec![
                PromptContribution {
                    id: "system".into(),
                    content: "system context".into(),
                    placement: PromptPlacement::SystemTail,
                    visibility: "internal".into(),
                    persistence: "turn".into(),
                },
                PromptContribution {
                    id: "request".into(),
                    content: "request context".into(),
                    placement: PromptPlacement::RequestTail,
                    visibility: "internal".into(),
                    persistence: "turn".into(),
                },
            ],
        );

        assert_eq!(
            prompt,
            "visible\n\n[THOCK internal system-tail]\nsystem context\n\n[THOCK internal request-tail]\nrequest context"
        );
    }
}

#[cfg(test)]
mod mcp_access_tests;

#[cfg(test)]
mod launch_tests {
    use super::*;

    struct ScratchHome {
        dir: PathBuf,
        previous_home: Option<std::ffi::OsString>,
        previous_profile: Option<std::ffi::OsString>,
        _lock: parking_lot::MutexGuard<'static, ()>,
    }

    impl ScratchHome {
        fn new() -> Self {
            let lock = crate::paths::HOME_ENV_LOCK.lock();
            let dir = std::env::temp_dir().join(format!(
                "thock-engine-launch-test-{}",
                uuid::Uuid::new_v4()
            ));
            std::fs::create_dir_all(&dir).unwrap();
            let previous_home = std::env::var_os("HOME");
            let previous_profile = std::env::var_os("USERPROFILE");
            std::env::set_var("HOME", &dir);
            std::env::set_var("USERPROFILE", &dir);
            Self {
                dir,
                previous_home,
                previous_profile,
                _lock: lock,
            }
        }
    }

    impl Drop for ScratchHome {
        fn drop(&mut self) {
            match &self.previous_home {
                Some(value) => std::env::set_var("HOME", value),
                None => std::env::remove_var("HOME"),
            }
            match &self.previous_profile {
                Some(value) => std::env::set_var("USERPROFILE", value),
                None => std::env::remove_var("USERPROFILE"),
            }
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    #[test]
    fn resumed_launch_prefers_the_recorded_request_model_over_the_engine_default() {
        let home = ScratchHome::new();
        let db = crate::db::Db::open_at(&home.dir.join("test.db")).unwrap();
        let workspace = home.dir.join("workspace");
        crate::paths::ensure_dirs().unwrap();
        let mut settings = crate::settings::AppSettings::default();
        settings
            .default_models
            .insert("omp".into(), "provider/default".into());
        crate::settings::persist_settings(&mut settings).unwrap();
        db.remember_session_model("omp", "resume", "relay/session-model", 1)
            .unwrap();
        db.remember_session_model("pi", "only-pi", "other-engine/model", 2)
            .unwrap();
        for (session, requested, expected) in [
            (Some("resume"), None, "relay/session-model"),
            (Some("resume"), Some(" "), "relay/session-model"),
            (Some("resume"), Some("provider/override"), "provider/override"),
            (Some("only-pi"), None, "provider/default"),
            (None, None, "provider/default"),
        ] {
            let launch = prepare_launch(
                &db,
                "omp",
                workspace.to_str().unwrap(),
                session.map(str::to_string),
                "hello".into(),
                Vec::new(),
                None,
                None,
                requested.map(str::to_string),
                None,
                None,
                Vec::new(),
                None,
                None,
                None,
                false,
                ContextOff::default(),
            )
            .unwrap();
            assert_eq!(launch.req.model.as_deref(), Some(expected), "{session:?} {requested:?}");
        }
    }

    #[test]
    fn launch_refuses_to_turn_an_unsupported_or_missing_permission_into_bypass() {
        let home = ScratchHome::new();
        let db = crate::db::Db::open_at(&home.dir.join("test.db")).unwrap();
        let workspace = home.dir.join("workspace");
        let launch = |engine, permission: Option<&str>| {
            prepare_launch(
                &db,
                engine,
                workspace.to_str().unwrap(),
                None,
                "hello".into(),
                Vec::new(),
                None,
                None,
                None,
                None,
                permission.map(str::to_string),
                Vec::new(),
                None,
                None,
                None,
                false,
                ContextOff::default(),
            )
        };
        for engine in ["grok", "qoder", "qoder-cn"] {
            for mode in [None, Some(" "), Some("auto"), Some("manual"), Some("plan"), Some("typo")] {
                assert!(launch(engine, mode).is_err(), "{engine}: {mode:?}");
            }
            assert_eq!(
                launch(engine, Some("bypass")).unwrap().req.permission.as_deref(),
                Some("bypass")
            );
        }
        assert!(launch("pi", Some("bypass")).is_err());
        assert!(launch("local", None).is_ok());
    }

    #[test]
    fn channel_model_reaches_overlay_when_request_has_no_model() {
        let home = ScratchHome::new();
        let mut config = crate::config::CliConfig::default();
        let section = config.section_mut("codebuddy").unwrap();
        section.providers.insert(
            "channel".into(),
            serde_json::json!({"model":"channel-model"}),
        );
        section.current = Some("channel".into());
        crate::paths::ensure_dirs().unwrap();
        crate::settings::atomic_write(
            &crate::paths::config_path(),
            &serde_json::to_string(&config).unwrap(),
        )
        .unwrap();

        let db = crate::db::Db::open_at(&home.dir.join("test.db")).unwrap();
        let launch = prepare_launch(
            &db,
            "codebuddy",
            home.dir.join("workspace").to_str().unwrap(),
            None,
            "hello".into(),
            Vec::new(),
            None,
            None,
            None,
            None,
            None,
            Vec::new(),
            None,
            None,
            None,
            false,
            ContextOff::default(),
        )
        .unwrap();
        assert_eq!(launch.req.model, None);
        assert_eq!(launch.built.cleanup_files.len(), 1);
        let overlay: Value = serde_json::from_slice(
            &std::fs::read(&launch.built.cleanup_files[0]).unwrap(),
        )
        .unwrap();
        assert_eq!(overlay["model"], "channel-model");
        assert_eq!(overlay["env"]["CODEBUDDY_MODEL"], "channel-model");
        cleanup_staged_files(&launch.built.cleanup_files);
    }
}

#[cfg(test)]
mod permission_tests {
    use super::*;

    #[test]
    fn list_engines_ipc_runs_off_handler_thread() {
        let app = tauri::test::mock_builder()
            .invoke_handler(tauri::generate_handler![list_engines])
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let window = tauri::WebviewWindowBuilder::new(&app, "engine-test", Default::default())
            .build()
            .unwrap();
        let handler_thread = std::thread::current().id();
        let (sender, receiver) = std::sync::mpsc::channel();
        let webview: &tauri::Webview<tauri::test::MockRuntime> = window.as_ref();
        webview.clone().on_message(
            tauri::webview::InvokeRequest {
                cmd: "list_engines".into(),
                callback: tauri::ipc::CallbackFn(0),
                error: tauri::ipc::CallbackFn(1),
                url: if cfg!(windows) {
                    "http://tauri.localhost"
                } else {
                    "tauri://localhost"
                }
                .parse()
                .unwrap(),
                body: tauri::ipc::InvokeBody::default(),
                headers: Default::default(),
                invoke_key: tauri::test::INVOKE_KEY.to_string(),
            },
            Box::new(move |_, _, response, _, _| {
                sender
                    .send((std::thread::current().id(), response))
                    .unwrap();
            }),
        );
        let (response_thread, response) = receiver
            .recv_timeout(std::time::Duration::from_secs(10))
            .unwrap();
        assert!(matches!(response, tauri::ipc::InvokeResponse::Ok(_)));
        assert_ne!(
            handler_thread, response_thread,
            "engine detection ran inline on the IPC handler"
        );
    }

    #[test]
    fn every_registered_engine_has_an_adapter() {
        for id in crate::config::ENGINES {
            assert!(engine_by_id(id).is_some(), "{id}");
        }
    }

    /// The tool allowlist is an explicit capability: only engines that implement the constraint may be used by
    /// the task workbench for read-only nodes; all other engines must be rejected at startup.
    #[test]
    fn tool_constraint_support_is_explicit() {
        assert!(engine_by_id("claude").unwrap().supports_tool_constraints());
        assert!(engine_by_id("pi").unwrap().supports_tool_constraints());
        for id in ["codex", "omp", "grok", "kimi"] {
            assert!(
                !engine_by_id(id).unwrap().supports_tool_constraints(),
                "{id}"
            );
        }
    }

    fn req(permission: Option<&str>) -> SendRequest {
        SendRequest {
            session_id: None,
            workspace: PathBuf::from("/tmp"),
            prompt: "hi".to_string(),
            prompt_contributions: Vec::new(),
            native_compact: false,
            images: Vec::new(),
            model: None,
            effort: None,
            service_tier: None,
            permission: permission.map(str::to_string),
            additional_dirs: Vec::new(),
            context_off: Default::default(),
            provider_id: None,
            memory_bot: None,
            allowed_tools: None,
            no_tools: false,
            app_server: None,
        }
    }

    #[test]
    fn pi_read_only_launch_disables_all_extensions_on_start_and_resume() {
        for session_id in [None, Some("existing-session".to_string())] {
            let mut request = req(None);
            request.session_id = session_id;
            request.allowed_tools = Some(vec![
                "read".into(),
                "grep".into(),
                "find".into(),
                "ls".into(),
            ]);
            let args = argv(&pi_family::pi(), &request);
            assert!(args
                .windows(2)
                .any(|args| args == ["--tools", "read,grep,find,ls"]));
            assert!(args.contains(&"--no-extensions".to_string()));
            assert!(!args.contains(&"--extension".to_string()));
            assert!(!args.contains(&"--auto-approve".to_string()));
        }
    }

    #[test]
    fn pi_read_only_rejects_empty_writable_and_custom_tools() {
        for tools in [
            vec![],
            vec![""],
            vec!["read", "bash"],
            vec!["write"],
            vec!["edit"],
            vec!["custom"],
            vec!["read,bash"],
        ] {
            let mut request = req(None);
            request.allowed_tools = Some(tools.into_iter().map(str::to_string).collect());
            assert!(pi_family::pi().build_command(&request, "pi").is_err());
        }
    }

    #[test]
    fn pi_read_only_rejects_omp_constraints() {
        let mut request = req(None);
        request.allowed_tools = Some(vec!["read".into()]);
        assert!(pi_family::omp().build_command(&request, "omp").is_err());
    }

    /// A stored conversation that tells itself keeps the tools listed, or its
    /// cache is lost; without a conversation there is nothing to keep.
    #[test]
    fn claude_summary_launch_keeps_the_cache_of_the_conversation() {
        let mut request = req(Some("bypass"));
        request.no_tools = true;
        request.context_off.measure_only = true;
        request.session_id = Some("s-1".into());
        let told = argv(&claude::ClaudeEngine::new(), &request);
        assert!(!told.contains(&"--tools".to_string()));
        assert!(told.contains(&"--append-system-prompt".to_string()));
        assert!(told.contains(&"--strict-mcp-config".to_string()));
        assert!(told.contains(&"--no-session-persistence".to_string()));
        assert!(told.windows(2).any(|w| w == ["--permission-mode", "default"]));
        assert!(!told.contains(&"--dangerously-skip-permissions".to_string()));
        assert!(!told.contains(&"--allowedTools".to_string()));

        request.session_id = None;
        let alone = argv(&claude::ClaudeEngine::new(), &request);
        assert!(alone.windows(2).any(|w| w == ["--tools", ""]));
    }

    /// Plain-text turn (plugin description translation): claude must drop all built-in tools, connect no MCP,
    /// pre-approve no tools and persist no session.
    #[test]
    fn claude_no_tools_launch_strips_tools_and_mcp() {
        let mut request = req(Some("bypass"));
        request.no_tools = true;
        let args = argv(&claude::ClaudeEngine::new(), &request);
        assert!(args.windows(2).any(|w| w == ["--tools", ""]));
        assert!(args.contains(&"--strict-mcp-config".to_string()));
        assert!(args.contains(&"--no-session-persistence".to_string()));
        assert!(args.windows(2).any(|w| w == ["--permission-mode", "default"]));
        for forbidden in [
            "--allowedTools",
            "--mcp-config",
            "--dangerously-skip-permissions",
            "--add-dir",
        ] {
            assert!(!args.contains(&forbidden.to_string()), "{forbidden} in {args:?}");
        }
    }

    #[test]
    fn pi_no_tools_launch_disables_tools_mcp_and_extensions() {
        let mut request = req(None);
        request.no_tools = true;
        let args = argv(&pi_family::pi(), &request);
        for flag in ["--no-tools", "--no-mcp", "--no-extensions", "--no-session"] {
            assert!(args.contains(&flag.to_string()), "{flag} missing from {args:?}");
        }
        assert!(!args.contains(&"--extension".to_string()));
        assert!(!args.contains(&"--tools".to_string()));
        assert!(!pi_family::loads_served_model_bridge("pi", &request));
    }

    #[test]
    fn no_tools_is_refused_where_it_cannot_be_honored() {
        let mut request = req(None);
        request.no_tools = true;
        request.allowed_tools = Some(vec!["read".into()]);
        assert!(pi_family::omp().build_command(&request, "omp").is_err());
        assert!(pi_family::pi().build_command(&request, "pi").is_err());
        for engine in ["codex", "grok", "kimi", "opencode", "codebuddy", "agy"] {
            let engine_impl = engine_by_id(engine).unwrap();
            assert!(!engine_impl.supports_no_tools(), "{engine} claims tool-less support");
        }
        assert!(engine_by_id("claude").unwrap().supports_no_tools());
        assert!(engine_by_id("pi").unwrap().supports_no_tools());
        assert!(engine_by_id("omp").unwrap().supports_no_tools());
    }

    #[test]
    fn pi_read_only_rejects_session_file_destinations() {
        for session in ["/tmp/plan.jsonl", "relative.jsonl", "../plan", "C:\\plan"] {
            let mut request = req(None);
            request.allowed_tools = Some(vec!["read".into()]);
            request.session_id = Some(session.into());
            assert!(
                pi_family::pi().build_command(&request, "pi").is_err(),
                "{session}"
            );
        }
    }

    #[test]
    fn pi_unrestricted_launch_keeps_the_ask_extension() {
        let args = argv(&pi_family::pi(), &req(None));
        assert!(args.contains(&"--extension".to_string()));
        assert!(!args.contains(&"--no-extensions".to_string()));
        assert!(!args.contains(&"--tools".to_string()));
    }

    fn argv(engine: &dyn Engine, req: &SendRequest) -> Vec<String> {
        let built = engine.build_command(req, "fake-bin").unwrap();
        built
            .command
            .as_std()
            .get_args()
            .map(|a| a.to_string_lossy().to_string())
            .collect()
    }

    #[test]
    fn claude_memory_mounts_tool_mcp_and_preapproves_it() {
        let mut request = req(None);
        request.memory_bot = Some("bot-1".into());
        let args = argv(&claude::ClaudeEngine::new(), &request);
        let at = args
            .iter()
            .position(|a| a == "--mcp-config")
            .unwrap_or_else(|| panic!("{args:?}"));
        let config: Value =
            serde_json::from_str(&args[at + 1]).expect("mcp config must be inline JSON");
        let server = &config["mcpServers"]["thock-memory"];
        assert_eq!(
            server["args"],
            serde_json::json!(["--memory-mcp", "--bot-id", "bot-1"])
        );
        // A single --allowedTools prefix covers all tools of this server.
        let tools_at = args
            .iter()
            .position(|a| a == "--allowedTools")
            .unwrap_or_else(|| panic!("{args:?}"));
        assert!(
            args[tools_at + 1..].contains(&"mcp__thock-memory".to_string()),
            "{args:?}"
        );
        // Not attached by default: and no mcp__ prefix is pre-approved either.
        let off = argv(&claude::ClaudeEngine::new(), &req(None));
        assert!(!off.contains(&"--mcp-config".to_string()));
        assert!(!off.iter().any(|a| a.starts_with("mcp__")));
    }

    #[test]
    fn codex_memory_mounts_tool_mcp_through_process_overrides() {
        let mut request = req(None);
        request.memory_bot = Some("bot-1".into());
        let built = codex::CodexEngine
            .host_command(&request, "fake-bin")
            .unwrap();
        let args: Vec<String> = built
            .command
            .as_std()
            .get_args()
            .map(|a| a.to_string_lossy().to_string())
            .collect();
        assert!(
            args.iter()
                .any(|a| a.starts_with("mcp_servers.thock-memory.command=")),
            "{args:?}"
        );
        let args_value = args
            .iter()
            .find(|a| a.starts_with("mcp_servers.thock-memory.args="))
            .unwrap_or_else(|| panic!("{args:?}"));
        assert!(args_value.contains("--memory-mcp"), "{args_value}");
        assert!(args_value.contains("\"bot-1\""), "{args_value}");
        // Not attached by default.
        let off = codex::CodexEngine.host_command(&req(None), "fake-bin").unwrap();
        assert!(!off.command.as_std().get_args().any(|a| a
            .to_string_lossy()
            .contains("thock-memory")));
    }

    #[test]
    fn engine_info_exposes_capabilities_under_camel_case_keys() {
        // The frontend reads capabilities off list_engines; a rename (or a
        // lost rename_all) would make a field read undefined. Pin the names.
        let info = EngineInfo {
            id: "claude".into(),
            available: true,
            enabled: true,
            plan: PlanApproval::Legacy,
            supports_images: true,
            supports_memory: true,
            supports_effort: true,
            supports_compact: true,
            supports_compact_instructions: false,
            supports_tool_constraints: false,
            permissions: vec!["auto".into()],
        };
        let json = serde_json::to_value(&info).expect("EngineInfo serializes");
        assert_eq!(json["supportsMemory"], serde_json::json!(true));
        assert!(json.get("supports_memory").is_none());
        assert_eq!(json["supportsCompact"], serde_json::json!(true));
        assert_eq!(json["supportsCompactInstructions"], serde_json::json!(false));
    }

    #[test]
    fn pi_prompt_rides_the_rpc_prompt_command() {
        // pi also uses rpc mode (needed by the question bridge extension): the prompt is the message field of a stdin NDJSON
        // command, so multi-line text is no longer truncated by the Windows cmd.exe shim.
        let mut request = req(None);
        request.prompt = "first line\nsecond line\n%PATH%".to_string();
        let built = pi_family::pi().build_command(&request, "fake-bin").unwrap();
        let args: Vec<String> = built
            .command
            .as_std()
            .get_args()
            .map(|a| a.to_string_lossy().to_string())
            .collect();
        assert!(args.windows(2).any(|w| w == ["--mode", "rpc"]), "{args:?}");
        // The ask bridge extension rides along via --extension.
        let at = args
            .iter()
            .position(|a| a == "--extension")
            .expect("{args:?}");
        assert!(args[at + 1].ends_with("thock-ask-bridge.ts"), "{args:?}");
        assert!(!args.iter().any(|a| a.contains("first line")), "{args:?}");
        let payload = built.stdin_payload.expect("rpc prompt must ride stdin");
        let mut lines = payload.lines();
        // pi only has v1: no negotiate_protocol preamble.
        let state: Value = serde_json::from_str(lines.next().unwrap()).unwrap();
        assert_eq!(state["type"], "get_state");
        let prompt: Value = serde_json::from_str(lines.next().unwrap()).unwrap();
        assert_eq!(prompt["type"], "prompt");
        assert_eq!(prompt["message"], request.prompt);
        assert!(
            lines.next().is_none(),
            "unexpected extra command: {payload}"
        );
        // Must not end with its own newline: the writer appends `\n`, and an extra one produces an empty line on rpc stdin,
        // to which pi replies with a `command:"parse"` failure frame (parse error warning banner).
        assert!(
            !payload.ends_with('\n'),
            "writer appends the terminator: {payload:?}"
        );
        assert!(built.keep_stdin_open);
    }

    #[test]
    fn omp_prompt_rides_the_rpc_prompt_command() {
        // rpc-ui mode rejects positional args and @file: the prompt is the message field of the stdin NDJSON
        // command, images are the base64 payload in the command, argv only carries protocol flags.
        // Images go in the prompt command's base64 field (load_image override), so plain text is enough here.
        let mut request = req(None);
        request.prompt = "first line\nsecond line".to_string();
        let built = pi_family::omp()
            .build_command(&request, "fake-bin")
            .unwrap();
        let args: Vec<String> = built
            .command
            .as_std()
            .get_args()
            .map(|a| a.to_string_lossy().to_string())
            .collect();
        assert!(
            args.windows(2).any(|w| w == ["--mode", "rpc-ui"]),
            "{args:?}"
        );
        assert!(!args.contains(&"--print".to_string()), "{args:?}");
        assert!(!args.iter().any(|a| a.contains("first line")), "{args:?}");
        let payload = built.stdin_payload.expect("rpc prompt must ride stdin");
        let mut lines = payload.lines();
        assert!(lines.next().unwrap().contains("negotiate_protocol"));
        assert!(lines.next().unwrap().contains("get_state"));
        let prompt: Value = serde_json::from_str(lines.next().unwrap()).unwrap();
        assert_eq!(prompt["type"], "prompt");
        assert_eq!(prompt["message"], "first line\nsecond line");
        assert!(
            lines.next().is_none(),
            "unexpected extra command: {payload}"
        );
        // The question answer frames write back over this same stdin.
        assert!(built.keep_stdin_open);
    }

    #[test]
    fn omp_fast_tier_is_explicit_and_independent_of_effort() {
        let mut request = req(None);
        request.model = Some("openai-codex/gpt-5.4".into());
        request.effort = Some("high".into());
        for tier in [None, Some("priority"), Some("default")] {
            request.service_tier = tier.map(str::to_string);
            let args = argv(&pi_family::omp(), &request);
            let actual = args
                .iter()
                .position(|a| a == "--service-tier")
                .map(|i| args[i + 1].as_str());
            assert_eq!(actual, tier);
            assert!(args.windows(2).any(|a| a == ["--thinking", "high"]));
        }
    }

    #[test]
    fn omp_fast_tier_does_not_leak_to_other_models_or_pi() {
        let mut request = req(None);
        request.service_tier = Some("priority".into());
        for model in [
            None,
            Some("anthropic/claude"),
            Some("google/gemini"),
            Some("gpt-5.4"),
            Some("openai/"),
            Some("openai/gpt-5.4"),
            Some("openai-codex/"),
            Some("custom/gpt-5.4"),
        ] {
            request.model = model.map(str::to_string);
            assert!(!argv(&pi_family::omp(), &request)
                .iter()
                .any(|a| a == "--service-tier"));
        }
        request.model = Some("openai-codex/gpt-5.4".into());
        assert!(!argv(&pi_family::pi(), &request)
            .iter()
            .any(|a| a == "--service-tier"));
        assert!(argv(&pi_family::omp(), &request)
            .iter()
            .any(|a| a == "--service-tier"));
        request.service_tier = Some("invalid".into());
        assert!(pi_family::omp()
            .build_command(&request, "fake-bin")
            .is_err());
    }

    #[test]
    fn omp_tier_settings_are_backward_compatible_and_roundtrip() {
        let mut settings: crate::settings::AppSettings = serde_json::from_str("{}").unwrap();
        assert_eq!(settings.omp_openai_service_tier, None);
        for tier in [Some("priority"), Some("default"), None] {
            settings.omp_openai_service_tier = tier.map(str::to_string);
            let encoded = serde_json::to_string(&settings).unwrap();
            let decoded: crate::settings::AppSettings = serde_json::from_str(&encoded).unwrap();
            assert_eq!(decoded.omp_openai_service_tier.as_deref(), tier);
        }
    }

    #[test]
    fn unsupported_mode_falls_back_to_first_supported() {
        // Typed plan adapters for codex/omp/dsh are wired: plan no longer falls back to auto.
        let codex = codex::CodexEngine;
        assert_eq!(codex.resolve_permission(Some("plan")), "plan");
        assert_eq!(codex.resolve_permission(Some("manual")), "manual");
        assert_eq!(codex.resolve_permission(None), "auto");
        assert_eq!(pi_family::omp().resolve_permission(Some("plan")), "plan");
        assert_eq!(dsh::DshEngine.resolve_permission(Some("plan")), "plan");
        // Unwired engines keep the fallback (the ensure_plan_approval gate rejects explicit plan first;
        // the fallback is only a defensive layer).
        assert_eq!(pi_family::pi().resolve_permission(Some("plan")), "auto");
        let grok = grok::GrokEngine;
        assert_eq!(grok.resolve_permission(Some("auto")), "bypass");
        assert_eq!(grok.resolve_permission(Some("plan")), "bypass");
    }

    #[test]
    fn claude_maps_modes_to_permission_flags() {
        let e = claude::ClaudeEngine::new();
        let auto = argv(&e, &req(Some("auto")));
        // The CLI's own auto mode, not acceptEdits, which asks for every command.
        assert!(auto.windows(2).any(|w| w == ["--permission-mode", "auto"]));
        assert!(!auto.contains(&"--dangerously-skip-permissions".to_string()));
        let accept = argv(&e, &req(Some("acceptEdits")));
        assert!(accept.windows(2).any(|w| w == ["--permission-mode", "acceptEdits"]));
        // Headless cannot prompt: the read-only network tools are pre-approved,
        // or every web call is denied.
        for args in [&auto, &accept] {
            assert!(args
                .windows(3)
                .any(|w| w == ["--allowedTools", "WebSearch", "WebFetch"]));
        }

        let dont_ask = argv(&e, &req(Some("dontAsk")));
        assert!(dont_ask.windows(2).any(|w| w == ["--permission-mode", "dontAsk"]));
        assert!(!dont_ask.contains(&"--allowedTools".to_string()));

        let manual = argv(&e, &req(Some("manual")));
        assert!(manual.contains(&"default".to_string()));
        assert!(!manual.contains(&"--allowedTools".to_string()));

        let plan = argv(&e, &req(Some("plan")));
        assert!(plan.contains(&"plan".to_string()));

        let bypass = argv(&e, &req(Some("bypass")));
        assert!(bypass.contains(&"--dangerously-skip-permissions".to_string()));
        assert!(!bypass.contains(&"--permission-mode".to_string()));
    }

    #[test]
    fn plan_capability_matrix_matches_the_adapter_evidence() {
        // Capability matrix (new form of the acceptance spec §2 last-row assertion): engines with wired adapters declare
        // Typed (reviewKind consistent with the protocol lifecycle) and the gate lets plan through; unwired ones
        // stay fail-closed, explicit plan requests are rejected in a controlled way before building the command and spawning,
        // never degrading to auto/bypass. Per-engine adapter detail assertions (command line/frames/body)
        // live in each module's tests; this only locks the matrix and the gate.
        let typed: Vec<(Box<dyn Engine>, plan_review::PlanReviewKind)> = vec![
            (
                Box::new(pi_family::omp()),
                plan_review::PlanReviewKind::NativeRequest,
            ),
            (
                Box::new(codex::CodexEngine),
                plan_review::PlanReviewKind::NextTurn,
            ),
            (
                Box::new(dsh::DshEngine),
                plan_review::PlanReviewKind::NativeRequest,
            ),
        ];
        for (engine, kind) in typed {
            let id = engine.id().to_string();
            match engine.plan_approval() {
                PlanApproval::Typed { review_kind, .. } => assert_eq!(review_kind, kind, "{id}"),
                other => panic!("{id} must be Typed, got {other:?}"),
            }
            assert!(
                engine.supported_permissions().contains(&"plan"),
                "{id} picker must offer plan"
            );
            assert!(
                ensure_plan_approval(&id, engine.as_ref(), Some("plan")).is_ok(),
                "{id} plan request must pass the gate"
            );
            assert!(ensure_plan_approval(&id, engine.as_ref(), Some("auto")).is_ok());
        }

        let unavailable: Vec<Box<dyn Engine>> = vec![
            Box::new(pi_family::pi()),
            Box::new(grok::GrokEngine),
            Box::new(qoder::QoderEngine::new(qoder::QoderDistribution::Global)),
            Box::new(qoder::QoderEngine::new(qoder::QoderDistribution::Cn)),
        ];
        for engine in unavailable {
            let id = engine.id().to_string();
            assert!(
                matches!(engine.plan_approval(), PlanApproval::Unavailable { .. }),
                "{id} must stay fail-closed until its adapter is proven"
            );
            assert!(
                !engine.supported_permissions().contains(&"plan"),
                "{id} picker must not offer plan"
            );
            let refusal = ensure_plan_approval(&id, engine.as_ref(), Some("plan"));
            let Err(message) = refusal else {
                panic!("{id} plan request must be refused before spawn");
            };
            assert!(message.contains("cannot run a human-approved plan"), "{message}");
            assert!(ensure_plan_approval(&id, engine.as_ref(), Some("auto")).is_ok());
        }

        // The real entry of an omp plan session is the ACP transport (--mode acp), not the auto-approving
        // --plan-yolo; detail assertions in pi_family::tests.
        let mut plan_req = req(Some("plan"));
        plan_req.model = Some("openai-codex/gpt-5.4".into());
        let plan = argv(&pi_family::omp(), &plan_req);
        assert!(plan.contains(&"--mode".to_string()));
        assert!(!plan.contains(&"--plan-yolo".to_string()));
        assert!(!plan.contains(&"--plan-yolo-into".to_string()));
        assert!(!plan.contains(&"--auto-approve".to_string()));

        // auto/bypass paths are unaffected by the plan gate: the model passes through as is, no forced downgrade.
        let mut auto_req = req(Some("auto"));
        auto_req.model = Some("openai-codex/gpt-5.4".into());
        let auto = argv(&pi_family::omp(), &auto_req);
        let pin = auto.iter().position(|a| a == "--model").expect("model flag");
        assert_eq!(auto[pin + 1], "openai-codex/gpt-5.4");
        assert!(!auto.contains(&"--auto-approve".to_string()));
        let bypass = argv(&pi_family::omp(), &req(Some("bypass")));
        assert!(bypass.contains(&"--auto-approve".to_string()));
        assert!(!bypass.contains(&"--plan-yolo".to_string()));

        // pi never receives approval flags either, whatever it is asked for.
        for mode in [Some("plan"), Some("bypass"), Some("manual")] {
            let args = argv(&pi_family::pi(), &req(mode));
            assert!(!args.contains(&"--plan-yolo".to_string()), "{args:?}");
            assert!(!args.contains(&"--auto-approve".to_string()), "{args:?}");
        }
    }

    #[test]
    fn claude_passes_granted_dirs_as_add_dir() {
        let e = claude::ClaudeEngine::new();
        let mut r = req(Some("auto"));
        // Workspace itself, blanks and duplicates must not reach argv.
        r.additional_dirs = vec![
            "/data/shared".to_string(),
            "/tmp".to_string(),
            "   ".to_string(),
            "/data/shared".to_string(),
        ];
        let args = argv(&e, &r);
        let pairs: Vec<&[String]> = args.windows(2).filter(|w| w[0] == "--add-dir").collect();
        assert_eq!(pairs.len(), 1, "{args:?}");
        assert_eq!(pairs[0][1], "/data/shared");

        // Other engines have no equivalent flag: the field stays inert.
        let codex_args: Vec<String> = codex::CodexEngine
            .host_command(&r, "fake-bin")
            .unwrap()
            .command
            .as_std()
            .get_args()
            .map(|a| a.to_string_lossy().to_string())
            .collect();
        assert!(!codex_args.iter().any(|a| a == "--add-dir"));
    }

    #[test]
    fn grok_always_approves_regardless_of_request() {
        let e = grok::GrokEngine;
        for mode in [
            Some("auto"),
            Some("manual"),
            Some("plan"),
            Some("bypass"),
            None,
        ] {
            let built = e.host_command(&req(mode), "fake-bin").unwrap();
            assert!(built
                .command
                .as_std()
                .get_args()
                .any(|a| a == "--always-approve"));
        }
    }
}
#[cfg(test)]
mod retry_lifecycle_tests {
    use super::*;
    use thock_engine_api::events::{TaskPatch, TaskStatus};

    #[derive(Default)]
    struct CollectingEmitter(Mutex<Vec<Value>>);

    impl event_sink::Emit for CollectingEmitter {
        fn emit_json(&self, _name: &str, raw_json: &str) {
            self.0
                .lock()
                .unwrap()
                .extend(serde_json::from_str::<Vec<Value>>(raw_json).unwrap());
        }
    }

    fn test_followup_prefs() -> registry::FollowupPrefs {
        registry::FollowupPrefs {
            model: None,
            effort: None,
            permission: None,
            provider_id: None,
            memory_bot: None,
            allowed_tools: None,
            context_off: Default::default(),
            context: Some([0; 32]),
        }
    }

    /// Done with a background task pending settles the turn but parks the run
    /// as idle-for-follow-up; the follow-up's first content reopens it, and a
    /// done with nothing pending closes it for good.
    #[tokio::test]
    async fn done_with_pending_background_task_parks_and_resumes_the_run() {
        let emitter = Arc::new(CollectingEmitter::default());
        let registry = Arc::new(ProcessRegistry::default());
        let core = TurnCore {
            sink: event_sink::EventSink::new(emitter.clone()),
            registry: Arc::clone(&registry),
            engine_id: "claude".to_string(),
            run_id: "bg-run".to_string(),
            plans: None,
            followup: Some(test_followup_prefs()),
        };
        let mut state = TurnState::new(Some("s-1".to_string()));
        let done = || EngineEvent::Done {
            session_id: None,
            usage: None,
        };

        core.dispatch_event(&mut state, EngineEvent::BackgroundTasks { pending: 1 });
        core.dispatch_event(&mut state, done());
        assert!(!state.saw_done, "the run must stay open for the follow-up turn");
        assert_eq!(
            registry.take_awaiting_followup("s-1").map(|a| a.run_id).as_deref(),
            Some("bg-run")
        );
        registry.set_awaiting_followup("s-1", "bg-run", test_followup_prefs());

        core.dispatch_event(&mut state, EngineEvent::BackgroundTasks { pending: 0 });
        // What the model was given comes first: the client drops everything a
        // closed run says, so the run opens before it.
        let arrival = thock_engine_api::arrivals::Arrival::from_line(&serde_json::json!({
            "type": "user",
            "origin": { "kind": "peer", "name": "Prices", "body": "They changed." },
            "message": { "role": "user", "content": "They changed." },
        }))
        .expect("a message of another chat");
        core.dispatch_event(&mut state, EngineEvent::Arrival(Box::new(arrival)));
        core.dispatch_event(&mut state, EngineEvent::Delta("later".to_string()));
        assert!(registry.take_awaiting_followup("s-1").is_none(), "resumed run is no longer idle");

        core.dispatch_event(&mut state, done());
        assert!(state.saw_done);
        core.sink.flush();
        let kinds: Vec<_> = emitter
            .0
            .lock()
            .unwrap()
            .iter()
            .map(|event| event["kind"].as_str().unwrap().to_string())
            .collect();
        assert_eq!(kinds, ["done", "turn_resumed", "arrival", "delta", "done"]);
    }

    #[tokio::test]
    async fn terminal_error_cannot_be_followed_by_live_retry_events() {
        let emitter = Arc::new(CollectingEmitter::default());
        let core = TurnCore {
            sink: event_sink::EventSink::new(emitter.clone()),
            registry: Arc::new(ProcessRegistry::default()),
            engine_id: "omp".to_string(),
            run_id: "settled-run".to_string(),
            plans: None,
            followup: None,
        };
        let mut state = TurnState::new(Some("session".to_string()));
        for event in [
            EngineEvent::Error("retry exhausted".to_string()),
            EngineEvent::Retry {
                attempt: 1,
                max: 50,
                message: "socket closed".to_string(),
            },
            EngineEvent::Warn("late request error".to_string()),
            EngineEvent::Done {
                session_id: None,
                usage: None,
            },
        ] {
            core.dispatch_event(&mut state, event);
        }
        core.sink.flush();
        let events = emitter.0.lock().unwrap();
        let kinds: Vec<_> = events
            .iter()
            .map(|event| event["kind"].as_str().unwrap())
            .collect();
        assert_eq!(kinds, ["error"], "a settled run must not send live events");
    }

    async fn replay_cli_output(lines: &[Value]) -> Vec<Value> {
        replay_engine_output("omp", Box::new(pi_family::omp()), lines).await
    }

    async fn replay_engine_output(
        engine_id: &str,
        engine_impl: Box<dyn Engine>,
        lines: &[Value],
    ) -> Vec<Value> {
        let path = std::env::temp_dir().join(format!("thock-retry-{}.jsonl", uuid::Uuid::new_v4()));
        let mut text = lines
            .iter()
            .map(Value::to_string)
            .collect::<Vec<_>>()
            .join("\n");
        text.push('\n');
        std::fs::write(&path, text).unwrap();
        let mut command = tokio::process::Command::new(if cfg!(windows) { "cmd" } else { "cat" });
        if cfg!(windows) {
            command.args(["/d", "/c", "type"]);
        }
        let mut child = command
            .arg(&path)
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::null())
            .spawn()
            .unwrap();
        let stdout = child.stdout.take().unwrap();
        let emitter = Arc::new(CollectingEmitter::default());
        let ctx = RunContext {
            core: TurnCore {
                sink: event_sink::EventSink::new(emitter.clone()),
                registry: Arc::new(ProcessRegistry::default()),
                engine_id: engine_id.to_string(),
                run_id: "pipe-retry-run".to_string(),
                plans: None,
                // Chat-eligible so claude replays exercise follow-up parking.
                followup: Some(test_followup_prefs()),
            },
            engine_impl,
            pid: child.id().unwrap(),
            preassigned_session_id: Some("session".to_string()),
            initial_model: None,
            comparison_model: None,
            initial_effort: None,
            child: Arc::new(TokioMutex::new(child)),
            killed: Arc::new(std::sync::atomic::AtomicBool::new(false)),
            cleanup_files: vec![path],
            mcp_restore: None,
            stderr_buf: Arc::new(Mutex::new(String::new())),
            stdout_plain_buf: Arc::new(Mutex::new(String::new())),
            // Windows-only guard field the production constructor fills; this
            // test spawns a plain child, so there is no job object to hold.
            #[cfg(windows)]
            _tree_guard: None,
        };
        reader::run_reader(stdout, ctx).await;
        let events = std::mem::take(&mut *emitter.0.lock().unwrap());
        events
    }

    /// Old CLIs print startup failures (usage/config errors, node crashes)
    /// to stdout as plain text: parse_line drops non-JSON lines, so the
    /// settle path must fall back to the captured plain tail when stderr
    /// is empty — otherwise the banner is a bare exit code.
    #[tokio::test]
    async fn plain_stdout_tail_surfaces_on_failed_exit_without_stderr() {
        let mut command = tokio::process::Command::new(if cfg!(windows) { "cmd" } else { "sh" });
        if cfg!(windows) {
            command.args(["/c", "echo error: unrecognized arguments: --json & exit 1"]);
        } else {
            command.args(["-c", "echo 'error: unrecognized arguments: --json'; exit 1"]);
        }
        let mut child = command
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::null())
            .spawn()
            .unwrap();
        let stdout = child.stdout.take().unwrap();
        let emitter = Arc::new(CollectingEmitter::default());
        let ctx = RunContext {
            core: TurnCore {
                sink: event_sink::EventSink::new(emitter.clone()),
                registry: Arc::new(ProcessRegistry::default()),
                engine_id: "codex".to_string(),
                run_id: "plain-stdout-run".to_string(),
                plans: None,
                followup: None,
            },
            engine_impl: Box::new(codex::CodexEngine),
            pid: child.id().unwrap(),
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
            // See the pipe-retry constructor above.
            #[cfg(windows)]
            _tree_guard: None,
        };
        reader::run_reader(stdout, ctx).await;
        let events = std::mem::take(&mut *emitter.0.lock().unwrap());
        let last = events.last().unwrap();
        assert_eq!(last["kind"], "error");
        let data = last["data"].as_str().unwrap();
        assert!(data.contains("codex exited with status"), "{data}");
        assert!(data.contains("unrecognized arguments"), "{data}");
    }

    fn claude_text_delta(text: &str) -> Value {
        serde_json::json!({"type":"stream_event","event":{
            "type":"content_block_delta","index":0,
            "delta":{"type":"text_delta","text":text}}})
    }

    fn claude_result() -> Value {
        serde_json::json!({"type":"result","subtype":"success","is_error":false,
            "usage":{"input_tokens":10,"output_tokens":1,"total_tokens":11}})
    }

    fn claude_tasks_changed(task_ids: &[&str]) -> Value {
        let tasks: Vec<Value> = task_ids
            .iter()
            .map(|id| serde_json::json!({"task_id":id,"task_type":"local_bash"}))
            .collect();
        serde_json::json!({"type":"system","subtype":"background_tasks_changed","tasks":tasks})
    }

    /// Event order captured from the real CLI (`run_in_background` Bash):
    /// result #1 lands while the task still runs, the CLI then starts a
    /// second turn on its own when the task completes and reports there.
    #[tokio::test]
    async fn claude_background_task_followup_turn_is_not_dropped() {
        let events = replay_engine_output(
            "claude",
            Box::new(claude::ClaudeEngine::new()),
            &[
                serde_json::json!({"type":"system","subtype":"init"}),
                claude_tasks_changed(&["bg1"]),
                serde_json::json!({"type":"system","subtype":"task_started","task_id":"bg1"}),
                claude_text_delta("started"),
                claude_result(),
                serde_json::json!({"type":"system","subtype":"task_notification","task_id":"bg1","status":"completed"}),
                claude_tasks_changed(&[]),
                serde_json::json!({"type":"system","subtype":"init"}),
                claude_text_delta("background task finished"),
                claude_result(),
            ],
        )
        .await;
        let kinds: Vec<_> = events
            .iter()
            .map(|event| event["kind"].as_str().unwrap())
            .collect();
        assert_eq!(
            kinds,
            ["task", "delta", "done", "task", "turn_resumed", "delta", "done"],
            "{events:?}"
        );
        assert_eq!(events[5]["data"], "background task finished");
    }

    /// Two sub-agents outlive the turn that started them: what they do reaches
    /// the UI after its `done`, and only the CLI's own follow-up reopens the run.
    #[tokio::test]
    async fn claude_subagents_report_after_the_turn_without_reopening_it() {
        let lines: Vec<Value> =
            include_str!("../../../thock-engine-claude/src/testdata/claude_subagents.jsonl")
                .lines()
                .map(|line| serde_json::from_str(line).unwrap())
                .collect();
        let events =
            replay_engine_output("claude", Box::new(claude::ClaudeEngine::new()), &lines).await;
        let kinds: Vec<_> = events.iter().map(|event| event["kind"].as_str().unwrap()).collect();
        let count = |kind: &str| kinds.iter().filter(|other| **other == kind).count();
        assert_eq!((count("done"), count("turn_resumed")), (3, 2), "{kinds:?}");
        assert_eq!(kinds.last(), Some(&"done"));

        let settled = |id: &str, status: &str| {
            events
                .iter()
                .position(|event| {
                    event["kind"] == "task" && event["data"]["id"] == id && event["data"]["status"] == status
                })
                .unwrap()
        };
        let dones: Vec<_> = (0..kinds.len()).filter(|index| kinds[*index] == "done").collect();
        let resumed = kinds.iter().rposition(|kind| *kind == "turn_resumed").unwrap();
        let stopped = settled("af56af6ace09e9bec", "stopped");
        assert!(dones[1] < stopped && stopped < resumed, "{kinds:?}");
        assert!(settled("b8bd1l3mm", "stopped") < resumed);
        assert!(settled("a95c0bbd0d35bf644", "completed") < dones[0]);

        // The conversation's rows are its two Agent calls and their answers.
        assert!(events.iter().filter(|event| event["kind"] == "message").all(|event| {
            event["data"]["text"] == "Agent"
        }), "{events:?}");
        let step = events.iter().find(|event| event["kind"] == "task_step").unwrap();
        assert_eq!(step["data"]["toolCallId"], "toolu_01BjcBQmmfFLKrGEZ3He83US");
        assert_eq!(step["data"]["step"]["name"], "Read");
        assert!(events.iter().any(|event| event["data"]["result"]["isError"] == true));
        // The path stays here.
        assert!(!events.iter().any(|event| event["kind"] == "task" && event.to_string().contains(".output")));
    }

    #[tokio::test]
    async fn a_task_the_cli_never_ended_stops_with_the_process() {
        let events = replay_engine_output(
            "claude",
            Box::new(claude::ClaudeEngine::new()),
            &[
                claude_tasks_changed(&["bg1"]),
                serde_json::json!({"type":"system","subtype":"task_started","task_id":"bg1","is_backgrounded":true}),
                claude_text_delta("started"),
                claude_result(),
            ],
        )
        .await;
        let last = events.last().unwrap();
        assert_eq!(last["kind"], "task", "{events:?}");
        assert_eq!(last["data"], serde_json::json!({"id":"bg1","status":"stopped"}));
    }

    #[tokio::test]
    async fn stopping_a_task_writes_its_request_to_the_run() {
        let registry = Arc::new(ProcessRegistry::default());
        let mut child = idle_followup_child(&registry, "bg-run", "s-1").await;
        let running = |id: &str| TaskPatch {
            status: Some(TaskStatus::Running),
            ..TaskPatch::new(id)
        };
        assert!(stop_running_task(&registry, "bg-run", "a1").await.is_err(), "unknown task");
        registry.tasks().note("bg-run", "claude", &running("a1"));
        assert!(stop_running_task(&registry, "gone", "a1").await.is_err(), "unknown run");
        stop_running_task(&registry, "bg-run", "a1").await.unwrap();

        registry.tasks().note("bg-run", "claude", &TaskPatch {
            status: Some(TaskStatus::Completed),
            ..TaskPatch::new("a1")
        });
        assert!(stop_running_task(&registry, "bg-run", "a1").await.is_err(), "already ended");
        // A task of another run is not this run's.
        registry.tasks().note("other", "claude", &running("a2"));
        assert!(stop_running_task(&registry, "bg-run", "a2").await.is_err());

        *registry.get("bg-run").unwrap().stdin.unwrap().lock().await = None;
        let mut echoed = String::new();
        tokio::io::AsyncReadExt::read_to_string(&mut child.stdout.take().unwrap(), &mut echoed)
            .await
            .unwrap();
        let lines: Vec<Value> = echoed.lines().map(|line| serde_json::from_str(line).unwrap()).collect();
        assert_eq!(lines.len(), 1, "refused stops write nothing: {echoed}");
        assert_eq!(lines[0]["request"], serde_json::json!({"subtype":"stop_task","task_id":"a1"}));
        let _ = child.wait().await;
    }

    #[tokio::test]
    async fn only_claude_can_stop_a_single_task() {
        let registry = Arc::new(ProcessRegistry::default());
        let mut child = idle_followup_child(&registry, "run", "s-1").await;
        registry.tasks().note("run", "codebuddy", &TaskPatch {
            status: Some(TaskStatus::Running),
            ..TaskPatch::new("a1")
        });
        assert!(stop_running_task(&registry, "run", "a1").await.unwrap_err().contains("codebuddy"));
        let _ = child.kill().await;
    }

    /// Raw stream captured from the real CLI (`run_in_background` Bash,
    /// `sleep 8`): the first result fires while the task runs, the follow-up
    /// turn arrives after `task_notification` and must reach the user.
    #[tokio::test]
    async fn claude_real_cli_background_capture_delivers_followup_text() {
        let lines: Vec<Value> = include_str!("testdata/claude_background_task.jsonl")
            .lines()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect();
        let events =
            replay_engine_output("claude", Box::new(claude::ClaudeEngine::new()), &lines).await;
        let kinds: Vec<_> = events
            .iter()
            .map(|event| event["kind"].as_str().unwrap())
            .collect();
        assert_eq!(
            kinds.iter().filter(|kind| **kind == "done").count(),
            2,
            "{events:?}"
        );
        assert_eq!(
            kinds.iter().filter(|kind| **kind == "turn_resumed").count(),
            1,
            "{events:?}"
        );
        assert_eq!(kinds.last(), Some(&"done"), "{events:?}");
        let first_done = kinds.iter().position(|kind| *kind == "done").unwrap();
        let resumed = kinds
            .iter()
            .position(|kind| *kind == "turn_resumed")
            .unwrap();
        assert!(first_done < resumed, "{events:?}");
        let text: String = events
            .iter()
            .filter(|event| event["kind"] == "delta")
            .filter_map(|event| event["data"].as_str())
            .collect();
        assert!(
            text.contains("BGFINISHED"),
            "follow-up turn text lost: {text:?}"
        );
    }

    /// Raw stream captured from a real `--resume` process started while a
    /// background task of the previous process was still pending: the CLI
    /// stops that task and emits an empty `num_turns: 0` result before it
    /// answers the new message. That result is not the end of the user's turn.
    #[tokio::test]
    async fn claude_resume_after_background_task_keeps_the_reply() {
        let lines: Vec<Value> = include_str!("testdata/claude_resume_after_background.jsonl")
            .lines()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect();
        let events =
            replay_engine_output("claude", Box::new(claude::ClaudeEngine::new()), &lines).await;
        let kinds: Vec<_> = events
            .iter()
            .map(|event| event["kind"].as_str().unwrap())
            .collect();
        let text: String = events
            .iter()
            .filter(|event| event["kind"] == "delta")
            .filter_map(|event| event["data"].as_str())
            .collect();
        assert_eq!(text, "PONG2", "{events:?}");
        assert_eq!(
            kinds.iter().filter(|kind| **kind == "done").count(),
            1,
            "{events:?}"
        );
        assert_eq!(kinds.last(), Some(&"done"), "{events:?}");
    }

    /// Raw stream captured from one real process that got a second user
    /// message while its background task was still running: both replies
    /// arrive in order, the task is never stopped, and the run is reopened for
    /// each turn that follows a settled one.
    #[tokio::test]
    async fn claude_message_during_background_task_gets_its_own_reply() {
        let lines: Vec<Value> = include_str!("testdata/claude_message_during_background.jsonl")
            .lines()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect();
        let events =
            replay_engine_output("claude", Box::new(claude::ClaudeEngine::new()), &lines).await;
        let kinds: Vec<_> = events
            .iter()
            .map(|event| event["kind"].as_str().unwrap())
            .collect();
        let replies: Vec<String> = events
            .iter()
            .fold(vec![String::new()], |mut replies, event| {
                match event["kind"].as_str().unwrap() {
                    "delta" => replies
                        .last_mut()
                        .unwrap()
                        .push_str(event["data"].as_str().unwrap()),
                    "done" => replies.push(String::new()),
                    _ => {}
                }
                replies
            })
            .into_iter()
            .filter(|reply| !reply.is_empty())
            .collect();
        assert_eq!(replies, ["started", "PONG2", "BGFINISHED"], "{events:?}");
        assert_eq!(
            kinds.iter().filter(|kind| **kind == "done").count(),
            3,
            "{events:?}"
        );
        assert_eq!(
            kinds.iter().filter(|kind| **kind == "turn_resumed").count(),
            2,
            "{events:?}"
        );
        assert_eq!(kinds.last(), Some(&"done"), "{events:?}");
    }

    async fn idle_followup_child(
        registry: &Arc<ProcessRegistry>,
        run_id: &str,
        session_id: &str,
    ) -> tokio::process::Child {
        idle_followup_child_with(registry, run_id, session_id, test_followup_prefs()).await
    }

    async fn idle_followup_child_with(
        registry: &Arc<ProcessRegistry>,
        run_id: &str,
        session_id: &str,
        prefs: registry::FollowupPrefs,
    ) -> tokio::process::Child {
        let mut command = if cfg!(windows) {
            tokio::process::Command::new("sort")
        } else {
            tokio::process::Command::new("cat")
        };
        let mut child = command
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::null())
            .spawn()
            .unwrap();
        let stdin = Arc::new(TokioMutex::new(child.stdin.take()));
        registry.insert(
            run_id.to_string(),
            ChildEntry {
                child: None,
                pid: child.id().unwrap(),
                run_id: run_id.to_string(),
                killed: Arc::new(std::sync::atomic::AtomicBool::new(false)),
                reader_abort: Arc::new(std::sync::OnceLock::new()),
                stdin: Some(stdin),
                questions: Arc::new(Mutex::new(HashMap::new())),
                plans: Arc::new(Mutex::new(HashMap::new())),
            },
        );
        registry.set_awaiting_followup(session_id, run_id, prefs);
        child
    }

    /// A send on a session whose process idles for a background follow-up goes
    /// into that live process under its own run id, so the task keeps running.
    #[tokio::test]
    async fn send_during_idle_followup_is_written_to_the_live_process() {
        use tokio::io::AsyncReadExt;
        let registry = Arc::new(ProcessRegistry::default());
        let mut child = idle_followup_child(&registry, "idle-run", "s-1").await;

        let delivered =
            deliver_to_idle_followup(&registry, Some("s-1"), &test_followup_prefs(), || {
                Ok("{\"type\":\"user\"}".to_string())
            })
            .await
            .unwrap();
        assert_eq!(delivered.as_deref(), Some("idle-run"));

        // EOF the process's stdin so it flushes what it received.
        registry
            .get("idle-run")
            .and_then(|entry| entry.stdin)
            .unwrap()
            .lock()
            .await
            .take();
        let mut echoed = String::new();
        let read = tokio::time::timeout(
            std::time::Duration::from_secs(20),
            child.stdout.take().unwrap().read_to_string(&mut echoed),
        )
        .await;
        let _ = child.kill().await;
        read.expect("process echoed its stdin before the timeout")
            .unwrap();
        assert_eq!(echoed.trim(), "{\"type\":\"user\"}");
    }

    /// Signed in to an MCP server while chats are open: a running Claude one is
    /// told on its own pipe, one that never named a server is left alone, and a
    /// process parked between turns ends so the next message reads the new state.
    #[tokio::test]
    async fn a_sign_in_reaches_the_open_chats() {
        use tokio::io::{AsyncBufReadExt, BufReader};
        let registry = Arc::new(ProcessRegistry::default());
        let mut running = idle_followup_child(&registry, "mcp-running", "s-1").await;
        let mut other = idle_followup_child(&registry, "mcp-other", "s-2").await;
        mcp_tools::note_run(&registry, "mcp-running");

        mcp_tools::refresh(&registry, "exa").await;

        let line = |child: &mut tokio::process::Child| BufReader::new(child.stdout.take().unwrap()).lines();
        let told = tokio::time::timeout(std::time::Duration::from_secs(20), line(&mut running).next_line()).await;
        registry.get("mcp-other").and_then(|entry| entry.stdin).unwrap().lock().await.take();
        let silent = tokio::time::timeout(std::time::Duration::from_secs(20), line(&mut other).next_line()).await;
        let _ = running.kill().await;
        let _ = other.kill().await;
        let told = told.unwrap().unwrap().unwrap();
        assert!(told.contains("mcp_reconnect") && told.contains("exa"), "{told}");
        assert_eq!(silent.unwrap().unwrap(), None);
    }

    /// No idle process, or one that can no longer take input, falls back to
    /// the normal launch; the unwritable one is left unregistered as idle.
    #[tokio::test]
    async fn send_without_a_writable_idle_process_falls_back_to_launch() {
        let registry = Arc::new(ProcessRegistry::default());
        let make = || Ok("{}".to_string());
        assert_eq!(
            deliver_to_idle_followup(&registry, Some("s-1"), &test_followup_prefs(), make)
                .await
                .unwrap(),
            None
        );
        assert_eq!(
            deliver_to_idle_followup(&registry, None, &test_followup_prefs(), make)
                .await
                .unwrap(),
            None
        );

        let mut child = idle_followup_child(&registry, "idle-run", "s-2").await;
        registry
            .get("idle-run")
            .and_then(|entry| entry.stdin)
            .unwrap()
            .lock()
            .await
            .take();
        assert_eq!(
            deliver_to_idle_followup(&registry, Some("s-2"), &test_followup_prefs(), make)
                .await
                .unwrap(),
            None
        );
        assert!(registry.take_awaiting_followup("s-2").is_none());
        let _ = child.kill().await;
    }

    /// A live process cannot take new launch flags: a send whose model (or
    /// any launch setting) drifted from the parked run's falls back to a
    /// fresh process, and the idle one is killed so the resume cannot race
    /// it on the same session. The message closure must not even run.
    #[tokio::test]
    async fn send_with_drifted_settings_kills_the_idle_process_and_falls_back() {
        let registry = Arc::new(ProcessRegistry::default());
        let mut child = idle_followup_child(&registry, "idle-run", "s-3").await;
        let drifted = registry::FollowupPrefs {
            model: Some("opus".to_string()),
            ..test_followup_prefs()
        };
        let delivered = deliver_to_idle_followup(&registry, Some("s-3"), &drifted, || {
            panic!("the prompt must not be built for a mismatched process")
        })
        .await
        .unwrap();
        assert_eq!(delivered, None);
        assert!(registry.take_awaiting_followup("s-3").is_none());
        // kill() goes through spawn_blocking; the run's killed flag is how a
        // child-less entry records it (the real path start_kills the child).
        let killed = registry.get("idle-run").unwrap().killed;
        for _ in 0..100 {
            if killed.load(std::sync::atomic::Ordering::SeqCst) {
                let _ = child.kill().await;
                return;
            }
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        }
        panic!("idle run was not killed after settings drift");
    }

    /// The first turn settles at its own result even with a task pending, so
    /// the UI is idle; a CLI that then dies without a follow-up adds nothing.
    #[tokio::test]
    async fn claude_pending_background_task_still_settles_on_eof() {
        let events = replay_engine_output(
            "claude",
            Box::new(claude::ClaudeEngine::new()),
            &[
                claude_tasks_changed(&["bg1"]),
                claude_text_delta("started"),
                claude_result(),
            ],
        )
        .await;
        let kinds: Vec<_> = events
            .iter()
            .map(|event| event["kind"].as_str().unwrap())
            .collect();
        assert_eq!(kinds, ["delta", "done"], "{events:?}");
    }

    /// No background task: the first result is the end of the turn, exactly
    /// as before.
    #[tokio::test]
    async fn claude_plain_turn_still_settles_on_first_result() {
        let events = replay_engine_output(
            "claude",
            Box::new(claude::ClaudeEngine::new()),
            &[claude_text_delta("hi"), claude_result()],
        )
        .await;
        let kinds: Vec<_> = events
            .iter()
            .map(|event| event["kind"].as_str().unwrap())
            .collect();
        assert_eq!(kinds, ["delta", "done"], "{events:?}");
    }

    #[tokio::test]
    async fn legacy_agent_end_can_retry_and_recover_before_eof() {
        let events = replay_cli_output(&[
            serde_json::json!({"type":"turn_end","message":{"role":"assistant","stopReason":"error","errorMessage":"socket closed"}}),
            serde_json::json!({"type":"agent_end","messages":[{"role":"assistant","stopReason":"error","errorMessage":"socket closed"}]}),
            serde_json::json!({"type":"auto_retry_start","attempt":1,"maxAttempts":50}),
            serde_json::json!({"type":"message_update","assistantMessageEvent":{"type":"text_delta","delta":"recovered"}}),
            serde_json::json!({"type":"turn_end","message":{"role":"assistant","stopReason":"stop"}}),
            serde_json::json!({"type":"agent_end","messages":[{"role":"assistant","stopReason":"stop"}]}),
        ]).await;
        let kinds: Vec<_> = events
            .iter()
            .map(|event| event["kind"].as_str().unwrap())
            .collect();
        assert_eq!(kinds, ["retry", "delta", "done"]);
        assert_eq!(events[1]["data"], "recovered");
    }

    #[tokio::test]
    async fn clean_eof_preserves_a_final_model_failure() {
        for failure in [
            serde_json::json!({"type":"turn_end","message":{"role":"assistant","stopReason":"error","errorMessage":"401 Invalid token"}}),
            serde_json::json!({"type":"auto_retry_end","success":false,"finalError":"socket closed"}),
        ] {
            let events = replay_cli_output(&[failure]).await;
            let last = events.last().unwrap();
            assert_eq!(
                last["kind"], "error",
                "clean process exit must not turn a failed request into success"
            );
            assert!(matches!(
                last["data"].as_str(),
                Some("401 Invalid token" | "socket closed")
            ));
            assert!(!events.iter().any(|event| event["kind"] == "done"));
        }
    }
    /// A background grandchild inheriting stdout keeps the pipe open after
    /// the CLI exits, so EOF never comes. The child-exit watch must settle
    /// the run anyway — drain the buffered lines, emit done, drain the
    /// registry — instead of parking the reader (and the run's concurrency
    /// slots) on the held pipe forever.
    #[cfg(unix)]
    #[tokio::test]
    async fn child_exit_settles_run_despite_pipe_holding_grandchild() {
        let done_lines = [
            serde_json::json!({"type":"turn_end","message":{"role":"assistant","stopReason":"stop"}}),
            serde_json::json!({"type":"agent_end","messages":[{"role":"assistant","stopReason":"stop"}]}),
        ];
        let script = format!(
            "printf '%s\\n' {}; sleep 600 & exit 0",
            done_lines
                .iter()
                .map(|line| format!("'{line}'"))
                .collect::<Vec<_>>()
                .join(" ")
        );
        let mut command = tokio::process::Command::new("sh");
        command
            .arg("-c")
            .arg(script)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::null());
        // Match production: own process group, so the settle path's group
        // sweep also reaps the pipe-holding grandchild.
        command.process_group(0);
        let mut child = command.spawn().unwrap();
        let pid = child.id().unwrap();
        let stdout = child.stdout.take().unwrap();
        let child = Arc::new(TokioMutex::new(child));
        let emitter = Arc::new(CollectingEmitter::default());
        let registry = Arc::new(ProcessRegistry::default());
        let killed = Arc::new(std::sync::atomic::AtomicBool::new(false));
        for key in ["pipe-held-run", "session-held"] {
            registry.insert(
                key.to_string(),
                ChildEntry {
                    child: Some(Arc::clone(&child)),
                    pid,
                    run_id: "pipe-held-run".to_string(),
                    killed: Arc::clone(&killed),
                    reader_abort: Arc::new(std::sync::OnceLock::new()),
                    stdin: None,
                    questions: Arc::new(Mutex::new(HashMap::new())),
                    plans: Arc::new(Mutex::new(HashMap::new())),
                },
            );
        }
        let ctx = RunContext {
            core: TurnCore {
                sink: event_sink::EventSink::new(emitter.clone()),
                registry: Arc::clone(&registry),
                engine_id: "omp".to_string(),
                run_id: "pipe-held-run".to_string(),
                plans: None,
                followup: None,
            },
            engine_impl: Box::new(pi_family::omp()),
            pid,
            preassigned_session_id: Some("session-held".to_string()),
            initial_model: None,
            comparison_model: None,
            initial_effort: None,
            child,
            killed,
            cleanup_files: Vec::new(),
            mcp_restore: None,
            stderr_buf: Arc::new(Mutex::new(String::new())),
            stdout_plain_buf: Arc::new(Mutex::new(String::new())),
            // See the pipe-retry constructor above.
            #[cfg(windows)]
            _tree_guard: None,
        };
        // Unbounded on the old EOF-only reader: the sleep holds the pipe
        // for 600s. POST_EXIT_DRAIN settles this in well under a second.
        tokio::time::timeout(std::time::Duration::from_secs(5), reader::run_reader(stdout, ctx))
            .await
            .expect("reader must settle after child exit, not park on the held pipe");
        let events = std::mem::take(&mut *emitter.0.lock().unwrap());
        let kinds: Vec<_> = events
            .iter()
            .map(|event| event["kind"].as_str().unwrap())
            .collect();
        assert_eq!(
            kinds,
            ["done"],
            "buffered turn events must survive the drain"
        );
        assert_eq!(
            registry.0.lock().unwrap().len(),
            0,
            "settled run must drain its registry entries"
        );
    }
}
#[cfg(test)]
mod codex_home_bin_tests {
    use super::*;

    #[test]
    fn engine_bin_prefers_codex_home_bin() {
        let dir =
            std::env::temp_dir().join(format!("thock-codex-home-bin-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(dir.join("bin")).unwrap();
        let candidate = dir.join("bin").join("codex");
        std::fs::write(&candidate, "#!/bin/sh\n").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&candidate, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        let mut settings = crate::settings::AppSettings::default();
        settings.codex_home = Some(dir.to_string_lossy().into_owned());
        let resolved = engine_bin(&settings, "codex");
        assert_eq!(PathBuf::from(&resolved), candidate);

        // An explicit codexBin override (set before the home row existed, or
        // hand-edited) still wins over $home/bin/codex.
        #[cfg(unix)]
        {
            settings.bin_overrides.insert(
                "codexBin".to_string(),
                serde_json::Value::String("/bin/sh".to_string()),
            );
            // The override is validated and canonicalized: on usrmerge distros
            // /bin/sh resolves to e.g. /usr/bin/dash, so compare resolved paths.
            let expected = std::fs::canonicalize("/bin/sh").unwrap();
            assert_eq!(PathBuf::from(engine_bin(&settings, "codex")), expected);
        }
        let _ = std::fs::remove_dir_all(&dir);
    }
}
#[cfg(test)]
mod plan_respond_tests {
    //! Delivery-path tests for respond_plan_review: approve/revise frames really written to the child's
    //! stdin, write failure reverts to pending, duplicate submission conflicts. Parking a context needs the pub(crate)
    //! registry insert, hence inside the crate; IPC shape and fail-closed see
    //! tests/plan_review.rs.
    use super::*;
    use crate::engine::plan_review::{self, PlanDecision, PlanReview};
    use serde_json::json;
    use std::sync::{Arc, Mutex};
    use tauri::Manager;

    fn build_state(tag: &str) -> (tauri::App<tauri::test::MockRuntime>, Arc<crate::db::Db>) {
        let app = tauri::test::mock_builder()
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let dir = std::env::temp_dir().join(format!(
            "thock-plan-respond-{tag}-{}-{:?}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis())
                .unwrap_or(0)
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let db = Arc::new(crate::db::Db::open_at(&dir.join("app.db")).unwrap());
        app.manage(crate::EngineHostState {
            db: Arc::clone(&db),
            sink: crate::event_sink::EventSink::new(Arc::new(app.handle().clone())),
            processes: Arc::new(registry::ProcessRegistry::default()),
            dsh_host: Arc::new(crate::dsh_host::DshHostState::default()),
            opencode_server: Arc::new(opencode_server::OpencodeServerState::default()),
            omp_daemon: Arc::new(omp_daemon::OmpDaemonState::default()),
            local_server: Default::default(),
        });
        (app, db)
    }

    fn review(plan_id: &str, session_id: &str) -> PlanReview {
        PlanReview {
            plan_id: plan_id.into(),
            engine: "dsh".into(),
            session_id: session_id.into(),
            workspace_path: "/tmp/thock-plan-respond-ws".into(),
            run_id: None,
            revision: 0,
            title: "Test plan".into(),
            content: "# Plan\n\ndo the thing".into(),
            content_hash: plan_review::content_hash("# Plan\n\ndo the thing"),
            complete: true,
            review_kind: plan_review::PlanReviewKind::NativeRequest,
            native_plan_id: Some(format!("native-{plan_id}")),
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

    /// Park a native_request context and (optionally) attach a real stdin.
    fn park(
        app: &tauri::App<tauri::test::MockRuntime>,
        key: &str,
        plan_id: &str,
        stdin: Option<Arc<tokio::sync::Mutex<Option<tokio::process::ChildStdin>>>>,
        extra: serde_json::Value,
    ) {
        let state = app.state::<crate::EngineHostState>();
        let mut parked = json!({
            "revision": 1,
            "route": "stdin",
            "frames": {
                "approve": {"jsonrpc": "2.0", "id": 9, "result": {"outcome": "approved"}},
                "changes": {"jsonrpc": "2.0", "id": 9, "result": {"outcome": "changes", "custom": PLAN_FEEDBACK_PLACEHOLDER}},
            },
        });
        if let Some(obj) = extra.as_object() {
            for (k, v) in obj {
                parked[k] = v.clone();
            }
        }
        let mut plans = std::collections::HashMap::new();
        plans.insert(plan_id.to_string(), parked);
        state.processes.insert(
            key.to_string(),
            registry::ChildEntry {
                child: None,
                pid: 4242,
                run_id: key.to_string(),
                killed: Arc::new(std::sync::atomic::AtomicBool::new(false)),
                reader_abort: Arc::new(std::sync::OnceLock::new()),
                stdin,
                questions: Arc::new(Mutex::new(std::collections::HashMap::new())),
                plans: Arc::new(Mutex::new(plans)),
            },
        );
    }

    /// A child process that copies stdin verbatim to stdout; stdout goes to a file, returns
    /// (child, stdin, output path). Unix uses `cat`; Windows has no `cat`, and `more`
    /// paginates and expands tabs — these three cases assert the frames the app writes to the native process, any rewrite
    /// would make the assertions meaningless, so let PowerShell copy the standard streams byte for byte.
    fn frame_sink_command() -> tokio::process::Command {
        if cfg!(windows) {
            let mut command = tokio::process::Command::new("powershell");
            command.args([
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                "[Console]::OpenStandardInput().CopyTo([Console]::OpenStandardOutput())",
            ]);
            command
        } else {
            tokio::process::Command::new("cat")
        }
    }

    fn spawn_frame_sink(
        tag: &str,
    ) -> (
        tokio::process::Child,
        Arc<tokio::sync::Mutex<Option<tokio::process::ChildStdin>>>,
        std::path::PathBuf,
    ) {
        let out_path = std::env::temp_dir().join(format!(
            "thock-plan-frames-{tag}-{}",
            std::process::id()
        ));
        let out_file = std::fs::File::create(&out_path).unwrap();
        let mut child = frame_sink_command()
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::from(out_file))
            .spawn()
            .unwrap();
        let stdin = Arc::new(tokio::sync::Mutex::new(child.stdin.take()));
        (child, stdin, out_path)
    }

    async fn drain_frames(
        app: &tauri::App<tauri::test::MockRuntime>,
        key: &str,
        mut child: tokio::process::Child,
        out_path: &std::path::Path,
    ) -> String {
        let entry = app.state::<crate::EngineHostState>().processes.get(key).unwrap();
        if let Some(stdin) = entry.stdin {
            *stdin.lock().await = None;
        }
        child.wait().await.unwrap();
        std::fs::read_to_string(out_path).unwrap()
    }

    #[tokio::test]
    async fn approve_delivers_the_native_frame_then_conflicts_on_repeat() {
        let (app, db) = build_state("approve");
        plan_review::record_review(&db, &review("plan-a", "sess-a")).unwrap();
        let (child, stdin, out_path) = spawn_frame_sink("approve");
        park(&app, "sess-a", "plan-a", Some(stdin), json!({}));

        let outcome = respond_plan_review(
            app.state::<crate::EngineHostState>(),
            "plan-a".to_string(),
            1,
            PlanDecision::Approve,
            None,
        )
        .await
        .expect("approve must apply");
        let PlanRespondOutcome::Applied { review } = outcome else {
            panic!("approve must apply, got {outcome:?}");
        };
        assert_eq!(review.status, plan_review::PlanStatus::Approved);
        assert_eq!(review.execution, plan_review::PlanExecution::Starting);

        let written = drain_frames(&app, "sess-a", child, &out_path).await;
        assert!(written.contains("\"outcome\":\"approved\""), "{written}");

        // The parked context was removed; resubmitting the same revision returns a conflict instead of executing again.
        let entry = app.state::<crate::EngineHostState>().processes.get("sess-a").unwrap();
        assert!(entry.plans.lock().unwrap().is_empty());
        let again = respond_plan_review(
            app.state::<crate::EngineHostState>(),
            "plan-a".to_string(),
            1,
            PlanDecision::Approve,
            None,
        )
        .await
        .expect("repeat respond must not error");
        assert!(
            matches!(again, PlanRespondOutcome::Conflict { .. }),
            "double submit must conflict: {again:?}"
        );
    }

    #[tokio::test]
    async fn request_changes_substitutes_feedback_into_the_frame() {
        let (app, db) = build_state("changes");
        plan_review::record_review(&db, &review("plan-b", "sess-b")).unwrap();
        let (child, stdin, out_path) = spawn_frame_sink("changes");
        park(&app, "sess-b", "plan-b", Some(stdin), json!({}));

        let outcome = respond_plan_review(
            app.state::<crate::EngineHostState>(),
            "plan-b".to_string(),
            1,
            PlanDecision::RequestChanges,
            Some("Narrow the scope, don't touch the auth module".to_string()),
        )
        .await
        .expect("changes must apply");
        let PlanRespondOutcome::Applied { review } = outcome else {
            panic!("changes must apply, got {outcome:?}");
        };
        assert_eq!(review.status, plan_review::PlanStatus::ChangesRequested);

        let written = drain_frames(&app, "sess-b", child, &out_path).await;
        assert!(written.contains("Narrow the scope, don't touch the auth module"), "{written}");
        assert!(!written.contains(PLAN_FEEDBACK_PLACEHOLDER), "{written}");
    }

    #[tokio::test]
    async fn a_closed_stdin_reverts_to_pending_and_keeps_the_intent() {
        let (app, db) = build_state("revert");
        plan_review::record_review(&db, &review("plan-c", "sess-c")).unwrap();
        // stdin is closed: pipe write fails, an approval is never shown as successful.
        park(
            &app,
            "sess-c",
            "plan-c",
            Some(Arc::new(tokio::sync::Mutex::new(None))),
            json!({}),
        );

        let result = respond_plan_review(
            app.state::<crate::EngineHostState>(),
            "plan-c".to_string(),
            1,
            PlanDecision::Approve,
            None,
        )
        .await;
        let Err(message) = result else {
            panic!("a closed stdin must fail the respond");
        };
        assert!(message.contains("NOT delivered"), "{message}");

        let reverted = plan_review::get_review(&db, "plan-c", 1).unwrap().unwrap();
        assert_eq!(reverted.status, plan_review::PlanStatus::AwaitingReview);
        assert_eq!(reverted.execution, plan_review::PlanExecution::NotStarted);
        assert!(reverted.decision_intent_at.is_some());
        assert!(reverted.applied_at.is_none());
        // The parked context is kept, the user can retry.
        let entry = app.state::<crate::EngineHostState>().processes.get("sess-c").unwrap();
        assert!(entry.plans.lock().unwrap().contains_key("plan-c"));
    }

    #[tokio::test]
    async fn a_changed_body_expires_the_revision_instead_of_executing() {
        let (app, db) = build_state("stale-body");
        plan_review::record_review(&db, &review("plan-d", "sess-d")).unwrap();
        let (_child, stdin, _out) = spawn_frame_sink("stale-body");
        // The body hash recorded in the parked context differs from the persisted record: the body changed during review,
        // so invalidate first and require a fresh review, never execute with the old body (PRD §4.2 last item).
        park(
            &app,
            "sess-d",
            "plan-d",
            Some(stdin),
            json!({"contentHash": "different-hash"}),
        );

        let result = respond_plan_review(
            app.state::<crate::EngineHostState>(),
            "plan-d".to_string(),
            1,
            PlanDecision::Approve,
            None,
        )
        .await;
        let Err(message) = result else {
            panic!("a changed body must not execute");
        };
        assert!(message.contains("expired"), "{message}");
        let expired = plan_review::get_review(&db, "plan-d", 1).unwrap().unwrap();
        assert_eq!(expired.status, plan_review::PlanStatus::Expired);
    }
}
