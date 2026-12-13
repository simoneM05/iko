//! Richiesta di invio del motore: SendRequest, BuiltCommand, Transport, contributi al prompt.
//! Il trait `Engine` resta per ora in engine/mod.rs dell'app: la sua firma usa
//! `mcp::launch::OnDemandServer` (vedi taglio R3 dell'analisi).
use serde::Deserialize;
use std::path::PathBuf;
use tokio::process::Command;

#[derive(Clone, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum PromptPlacement {
    SystemTail,
    RequestTail,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PromptContribution {
    pub id: String,
    pub content: String,
    pub placement: PromptPlacement,
    pub visibility: String,
    pub persistence: String,
}

pub fn effective_prompt(prompt: &str, contributions: Vec<PromptContribution>) -> String {
    let mut effective = prompt.to_string();
    for (placement, label) in [
        (PromptPlacement::SystemTail, "system-tail"),
        (PromptPlacement::RequestTail, "request-tail"),
    ] {
        for contribution in contributions.iter().filter(|contribution| {
            matches!(
                (&contribution.placement, &placement),
                (PromptPlacement::SystemTail, PromptPlacement::SystemTail)
                    | (PromptPlacement::RequestTail, PromptPlacement::RequestTail)
            )
        }) {
            if contribution.visibility != "internal" || contribution.content.trim().is_empty() {
                continue;
            }
            effective.push_str("\n\n[THOCK internal ");
            effective.push_str(label);
            effective.push_str("]\n");
            effective.push_str(&contribution.content);
        }
    }
    effective
}

#[derive(Clone)]
pub struct SendRequest {
    pub session_id: Option<String>,
    pub workspace: PathBuf,
    pub prompt: String,
    pub prompt_contributions: Vec<PromptContribution>,
    /// True only for thock's intercepted `/compact`; a user-defined catalog
    /// command with the same text remains an ordinary CLI prompt.
    pub native_compact: bool,
    pub images: Vec<String>,
    pub model: Option<String>,
    /// Reasoning effort ("low" | "medium" | "high" | "xhigh" | "max" | "ultra"); engines without an
    /// effort knob ignore it. Engines that accept a level pass the requested string through.
    pub effort: Option<String>,
    /// OpenAI service tier override (OMP `--service-tier` / Codex `-c service_tier`),
    /// independent of reasoning effort.
    pub service_tier: Option<String>,
    /// Permission mode ("auto" | "manual" | "plan" | "bypass"); each engine
    /// resolves it against the modes it can actually honor at spawn (see
    /// `Engine::resolve_permission`).
    pub permission: Option<String>,
    /// User-granted extra directories (db `granted_roots`); claude launches
    /// pass them as `--add-dir` so reads outside the workspace stop hitting
    /// headless permission denials. Engines without an equivalent flag
    /// ignore them.
    pub additional_dirs: Vec<String>,
    /// Session-scoped channel id. Official / empty injects nothing; spawn
    /// falls back to the engine's `current` when this is None.
    pub provider_id: Option<String>,
    /// 记忆：把 `memory` MCP 工具（memory/mcp.rs）挂给本次会话，并绑定到这
    /// 个 Bot 的账本。只在选中的 Bot 开启记忆、且引擎能挂 MCP 时由发送路径
    /// 传入；引擎不能兑现时 prepare_launch 过滤掉（提示词里的记忆区块仍然
    /// 注入，只是模型拿不到写入工具）。
    pub memory_bot: Option<String>,
    /// 逐次调用的工具白名单（任务工作台只读节点）：引擎必须真正把它兑现
    /// 为运行时约束，否则 prepare_launch 直接拒绝——不允许用节点名假装。
    pub allowed_tools: Option<Vec<String>>,
    /// 纯文本轮次（插件介绍翻译，translate.rs）：不给模型任何工具、不挂
    /// MCP、不加载扩展。输入是不可信的第三方文本，必须真正零工具；引擎
    /// 不能兑现（`Engine::supports_no_tools`）时 prepare_launch 直接拒绝。
    pub no_tools: bool,
}
pub struct BuiltCommand {
    pub command: Command,
    /// Written to stdin after spawn; stdin is then closed.
    pub stdin_payload: Option<String>,
    /// Keep the child's stdin open after the payload instead of closing it:
    /// claude answers control-protocol requests (permission asks, the
    /// AskUserQuestion dialog) on the same pipe via `control_response` lines.
    pub keep_stdin_open: bool,
    /// Private staging files/directories to remove once the process exits.
    pub cleanup_files: Vec<PathBuf>,
    /// omp workspace injection into `.omp/mcp.json` (memory, on-demand MCP);
    /// restored once the process exits (same funnel as cleanup_files).
    pub mcp_restore: Option<thock_core::mcp_inject::McpRestore>,
    /// Session id assigned before spawn (grok `-s <uuid>`).
    pub preassigned_session_id: Option<String>,
}
/// Which transport one send uses. On `Own` the app spawns no engine child:
/// the host driver task owns the process (or the connection) and settles the
/// turn itself.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Transport {
    /// The app spawns the CLI and reads its stdout.
    Child,
    /// The engine drives its own transport (host session, ACP, app-server).
    Own,
}

/// Remove the per-launch staging files/dirs a `BuiltCommand` listed in
/// `cleanup_files` (missing ones are fine).
pub fn cleanup_staged_files(paths: &[std::path::PathBuf]) {
    for path in paths {
        let result = if path.is_dir() {
            std::fs::remove_dir_all(path)
        } else {
            std::fs::remove_file(path)
        };
        if let Err(error) = result {
            if error.kind() != std::io::ErrorKind::NotFound {
                eprintln!(
                    "[engine] failed to remove staging path {}: {error}",
                    path.display()
                );
            }
        }
    }
}
