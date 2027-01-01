//! Richiesta di invio del motore: SendRequest, BuiltCommand, contributi al prompt.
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

/// What a conversation leaves out of its context, and when it is summed up: skills the model does not
/// see (the user can still type them) and MCP servers that are not connected.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ContextOff {
    pub skills: Vec<String>,
    pub mcp: Vec<String>,
    /// Whole plugins, by id (`name@marketplace`).
    pub plugins: Vec<String>,
    /// How full the context gets, in percent, before the CLI sums the
    /// conversation up by itself; none leaves it to the CLI.
    pub compact_at: Option<u8>,
    /// Launch that only measures (never a turn): the user's hooks stay out.
    #[serde(skip)]
    pub measure_only: bool,
}

#[derive(Clone)]
pub struct SendRequest {
    pub session_id: Option<String>,
    pub workspace: PathBuf,
    pub prompt: String,
    pub prompt_contributions: Vec<PromptContribution>,
    /// True only for thock's intercepted `/compact`; a user-defined catalog
    /// command with the same text remains an ordinary CLI prompt. The prompt is
    /// then the command itself, with what to keep after it
    /// ([`SendRequest::compact_instructions`]). Set only for engines that
    /// declare `Engine::supports_compact`.
    pub native_compact: bool,
    pub images: Vec<String>,
    pub model: Option<String>,
    /// Reasoning effort ("low" | "medium" | "high" | "xhigh" | "max" | "ultra"); engines without an
    /// effort knob ignore it. Engines that accept a level pass the requested string through.
    pub effort: Option<String>,
    /// OpenAI service tier override (OMP `--service-tier` / Codex `-c service_tier`),
    /// independent of reasoning effort.
    pub service_tier: Option<String>,
    /// Permission mode ("auto" | "manual" | "acceptEdits" |
    /// "plan" | "dontAsk" | "bypass"); each engine
    /// resolves it against the modes it can actually honor at spawn (see
    /// `Engine::resolve_permission`).
    pub permission: Option<String>,
    /// User-granted extra directories (db `granted_roots`), handed over in
    /// each engine's own way: `--add-dir` for Claude Code, CodeBuddy and
    /// Antigravity, a field of the session for Kimi and Codex, the reading
    /// tools of a local model. The others do not keep to the project folder,
    /// so for them there is nothing to open.
    pub additional_dirs: Vec<String>,
    /// Skills and MCP servers the user switched off for this conversation
    /// (context map); only claude can honor it.
    pub context_off: ContextOff,
    /// Session-scoped channel id. Official / empty injects nothing; spawn
    /// falls back to the engine's `current` when this is None.
    pub provider_id: Option<String>,
    /// Memory: mount the `memory` MCP tool (memory/mcp.rs) for this session, bound to
    /// this Bot's ledger. Passed in by the send path only when the selected Bot has
    /// memory enabled and the engine can mount MCP; when the engine cannot honor it,
    /// prepare_launch filters it out (the memory block in the prompt is still
    /// injected, the model just gets no write tool).
    pub memory_bot: Option<String>,
    /// Per-call tool allowlist (read-only task-board nodes): the engine must really
    /// enforce it as a runtime constraint, otherwise prepare_launch refuses outright -
    /// faking it via the node name is not allowed.
    pub allowed_tools: Option<Vec<String>>,
    /// Text-only turn (plugin description translation, translate.rs): no tools for
    /// the model, no MCP, no extensions loaded. The input is untrusted third-party
    /// text, so it must truly have zero tools; when the engine
    /// cannot honor it (`Engine::supports_no_tools`) prepare_launch refuses outright.
    pub no_tools: bool,
    /// The server that acts on Kitsubi's window (`app_mcp`), when the user turned it
    /// on and the turn is not restricted: decided once by prepare_launch. An
    /// engine that mounts servers on its command line gets it from
    /// `mount_on_demand`; the others read it here.
    pub app_server: Option<crate::on_demand::OnDemandServer>,
}

impl SendRequest {
    /// `mcpServers` of an ACP `session/new`, `session/load` or `session/resume`.
    pub fn acp_servers(&self) -> serde_json::Value {
        self.app_server.iter().map(crate::on_demand::OnDemandServer::acp_json).collect()
    }

    /// This turn is a compaction and nothing else.
    pub fn is_compaction(&self) -> bool {
        self.native_compact && self.images.is_empty()
    }

    /// What the user asked the summary to keep: the text after `/compact`.
    pub fn compact_instructions(&self) -> Option<&str> {
        let rest = self.prompt.trim().strip_prefix("/compact")?;
        let wanted = rest.trim();
        (rest.starts_with(char::is_whitespace) && !wanted.is_empty()).then_some(wanted)
    }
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
