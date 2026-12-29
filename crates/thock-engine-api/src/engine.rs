//! Il trait `Engine`: ogni motore (crate `thock-engine-*`) lo implementa; l'host
//! (engine/mod.rs dell'app) lo usa per costruire il comando, leggere lo stream
//! e decidere permessi/trasporto.
use crate::events::EngineEvent;
use crate::on_demand::OnDemandServer;
use crate::plan_review::PlanApproval;
use crate::request::{BuiltCommand, SendRequest};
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
    /// Identity of everything fixed at launch, when the process can take
    /// further turns on stdin; `None` (default) runs one process per turn.
    /// Two sends share a process only on equal signatures, so whatever grants
    /// rights to the process must be part of it. `files` are the launch's
    /// staged files: compared by content, their names are random.
    fn launch_signature(
        &self,
        _req: &SendRequest,
        _command: &Command,
        _files: &[std::path::PathBuf],
    ) -> Option<[u8; 32]> {
        None
    }
    /// Mark of the stored session, to notice that somebody else continued or
    /// rewrote it while the process was parked. An error means "cannot tell"
    /// and rules reuse out. Default: the engine has no such check.
    fn history_mark(&self, _session_id: &str) -> Result<[u8; 32], String> {
        Ok([0; 32])
    }
    /// False once the process left its launch state in a way the signature
    /// cannot show (e.g. it switched permission mode by itself).
    fn can_take_another_turn(&self) -> bool {
        true
    }
    /// A line printed while no turn runs. True ends the parked process: it
    /// started working on its own, with no run to show or approve it.
    fn idle_line_ends_process(&self, _line: &str) -> bool {
        false
    }
    /// A turn is about to start, in a new process or in a parked one: drop the
    /// parser state of the previous turn.
    fn begin_turn(&self, _session_id: Option<&str>) {}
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
    /// Whether this engine can sum up a conversation on request
    /// (`SendRequest::native_compact`). Engines that return false are rejected
    /// before spawn: `/compact` sent as a plain prompt is one more message to
    /// the model, not a compaction.
    fn supports_compact(&self) -> bool {
        false
    }
    /// Whether `/compact <what to keep>` reaches the summary. Elsewhere the
    /// request is refused rather than dropped in silence.
    fn supports_compact_instructions(&self) -> bool {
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
    /// "acceptEdits" | "plan" | "dontAsk" | "bypass"). These are one-shot headless launches that cannot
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
