//! Il trait `Engine`: ogni motore (crate `thock-engine-*`) lo implementa; l'host
//! (engine/mod.rs dell'app) lo usa per costruire il comando, leggere lo stream
//! e decidere permessi/trasporto.
use crate::events::EngineEvent;
use crate::on_demand::OnDemandServer;
use crate::plan_review::PlanApproval;
use crate::request::{BuiltCommand, SendRequest, Transport};
use tokio::process::Command;

pub trait Engine: Send + Sync {
    fn id(&self) -> &'static str;
    fn build_command(&self, req: &SendRequest, bin: &str) -> Result<BuiltCommand, String>;
    /// The command a host-transport driver spawns, for engines whose `Own`
    /// transport is a process of their own (codex app-server, grok ACP). The
    /// driver spawns it verbatim, so channel flags/env land here exactly as
    /// they do for a child command.
    ///
    /// Default: the placeholder a driver that spawns no local child (qoder,
    /// dsh, opencode) never touches.
    fn host_command(&self, _req: &SendRequest, _bin: &str) -> Result<BuiltCommand, String> {
        Ok(BuiltCommand {
            command: Command::new("unused-virtual-engine"),
            stdin_payload: None,
            keep_stdin_open: false,
            cleanup_files: Vec::new(),
            mcp_restore: None,
            preassigned_session_id: None,
        })
    }
    /// Parse one NDJSON stdout line into zero or more events.
    fn parse_line(&self, line: &str, out: &mut Vec<EngineEvent>);
    /// Attach this run's served-model sidecar before the reader starts.
    /// Engines whose injected extension records the provider's own `model`
    /// read it back; the default is a no-op.
    fn set_served_models_file(&self, _path: &std::path::Path) {}
    /// True when this run's stream can report what served it (`Served`).
    /// The response check keeps its badge while that report is pending;
    /// a run that can never report shows nothing until evidence arrives,
    /// instead of an "unreported" badge on every turn.
    fn reports_served(&self) -> bool {
        false
    }
    /// True when the engine drives its own transport (e.g. a host WS session)
    /// instead of spawning a child process. send_message routes these to a
    /// virtual run: no spawn, no pid — the registry entry carries only the
    /// abort handle, and the transport task settles the turn itself.
    fn drives_own_transport(&self) -> bool {
        false
    }
    /// Transport for one send. Default: an engine that drives its own
    /// transport keeps it for every workspace, so a WSL one has to be
    /// rejected — the driver spawns locally and its session has no remote
    /// path. codex and grok override this: their native harness protocol
    /// carries the question channel for a local workspace, while a remote one
    /// keeps today's one-shot CLI child, which the ssh wrapper owns.
    fn transport_for(&self, _wsl: bool) -> Transport {
        if self.drives_own_transport() {
            Transport::Own
        } else {
            Transport::Child
        }
    }
    /// Whether this engine accepts image attachments.
    fn supports_images(&self) -> bool;
    /// Whether the engine can mount the app's per-bot `memory` MCP server for
    /// one launch (an MCP-server launch flag or file the CLI honors); a false answer means the
    /// prompt block still carries MEMORY/USER but no tool claims to write.
    fn supports_memory(&self) -> bool {
        false
    }
    /// Mount the user's "start on demand" MCP entries for this launch: re-point each
    /// winning definition at `--mcp-lazy` through the engine's own per-launch
    /// channel (the host picks them in mcp/launch.rs). Default: no channel, nothing to do.
    fn mount_on_demand(
        &self,
        _built: &mut BuiltCommand,
        _servers: &[OnDemandServer],
        _workspace: &std::path::Path,
    ) -> Result<(), String> {
        Ok(())
    }
    /// Whether this engine supports reasoning effort configuration.
    fn supports_effort(&self) -> bool {
        false
    }
    /// Whether this engine can enforce a per-call tool whitelist. Engines that return false are rejected before
    /// spawn rather than silently running without the constraint.
    fn supports_tool_constraints(&self) -> bool {
        false
    }
    /// Whether this engine can run a turn with zero tools and zero MCP
    /// servers (`SendRequest::no_tools`). Engines that return false are
    /// rejected before spawn: a text-only turn fed untrusted input must not
    /// silently fall back to the default tool set.
    fn supports_no_tools(&self) -> bool {
        false
    }
    /// Permission modes this engine can honor at spawn ("auto" | "manual" |
    /// "plan" | "bypass"). These are one-shot headless launches that cannot
    /// ask mid-turn, so most engines support only a subset; the UI greys out
    /// the rest rather than promising a mode the CLI would silently ignore.
    fn supported_permissions(&self) -> &'static [&'static str] {
        &["auto"]
    }
    /// Effective mode for one send: the requested mode when this engine
    /// supports it, otherwise the engine's first supported mode.
    fn resolve_permission(&self, requested: Option<&str>) -> &'static str {
        let supported = self.supported_permissions();
        requested
            .and_then(|mode| supported.iter().copied().find(|m| *m == mode))
            .unwrap_or(supported[0])
    }
    /// Plan preview and human approval capability (plan_review.rs). Default Legacy:
    /// the engine's own native plan entry point keeps its existing behaviour. When it
    /// returns Unavailable, an explicit plan request must be refused in a controlled
    /// way before sending - plan approval is a user decision, and auto/bypass, silent
    /// fallback or auto-approve flags cannot replace it (OMP/Codex/DSH/Grok/Qoder are
    /// Unavailable until their adapters are wired; PRD §1 principles 1/4).
    fn plan_approval(&self) -> PlanApproval {
        PlanApproval::Legacy
    }
}
