//! Qoder engine — ACP host-session variant.
//!
//! `qodercli --acp` speaks the Agent Client Protocol (JSON-RPC over stdio)
//! and stays resident across requests, so the engine drives its own
//! transport ([`Engine::drives_own_transport`]): each send spawns one child
//! inside `thock_acp::qoder_session::run_acp_turn`, which owns the handshake
//! (spawned in bypass mode → initialize → session/new|resume → set_model?
//! → set_mode bypassPermissions if not already → session/prompt) and
//! projects session/update notifications to engine events.


use super::{BuiltCommand, Engine, SendRequest};

/// Qoder ships two distributions with independent binaries and config dirs
/// (reference qoder_provider_profile.rs): Global (`qodercli`, `~/.qoder`)
/// and CN (`qoderclicn`, `~/.qoder-cn`). Each is a sibling engine id sharing
/// the one ACP driver — the pi/omp family pattern: sessions key off the
/// engine id, so `qoder/<id>` and `qoder-cn/<id>` never collide and no
/// profile-qualified identity is needed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum QoderDistribution {
    Global,
    Cn,
}

impl QoderDistribution {
    pub fn engine_id(self) -> &'static str {
        match self {
            Self::Global => "qoder",
            Self::Cn => "qoder-cn",
        }
    }

    /// CLI binary behind the engine id (the `qoder` binary is the IDE
    /// launcher and speaks no ACP).
    pub fn cli_name(self) -> &'static str {
        match self {
            Self::Global => "qodercli",
            Self::Cn => "qoderclicn",
        }
    }

    /// Default config/session home (the CLI's own default; sessions are
    /// scanned from `<home>/projects`).
    pub fn default_config_dir_name(self) -> &'static str {
        match self {
            Self::Global => ".qoder",
            Self::Cn => ".qoder-cn",
        }
    }
}

pub struct QoderEngine {
    distribution: QoderDistribution,
}

impl QoderEngine {
    pub fn new(distribution: QoderDistribution) -> Self {
        Self { distribution }
    }
}

impl Engine for QoderEngine {
    fn id(&self) -> &'static str {
        self.distribution.engine_id()
    }

    fn drives_own_transport(&self) -> bool {
        true
    }

    /// Never invoked on the virtual path (`send_host_stream` branches before
    /// the process spawn); a stub keeps the trait contract honest.
    fn build_command(&self, _req: &SendRequest, _bin: &str) -> Result<BuiltCommand, String> {
        Err("qoder runs as an ACP host session; no child command to build".to_string())
    }

    /// Never invoked on the virtual path: ACP frames are JSON-RPC, parsed by
    /// the turn driver, not line-mapped here.
    fn parse_line(&self, _line: &str, _out: &mut Vec<super::EngineEvent>) {}

    fn supports_images(&self) -> bool {
        // session/prompt carries image content blocks (base64).
        true
    }
    fn supports_effort(&self) -> bool {
        true
    }

    fn supported_permissions(&self) -> &'static [&'static str] {
        // A headless ACP turn cannot honor an approval flow: the driver
        // always runs the session in bypass mode (startup flag, set_mode
        // fallback; permission requests, if any still arrive, are
        // auto-allowed). Only "bypass" is honest.
        &["bypass"]
    }

    /// Qoder's manual plan approval (ACP session/set_mode plan + ExitPlanMode's
    /// request_permission) has only docs and binary-strings evidence: the international CLI is not
    /// installed (neither PATH nor npm, and per constraints not installed), CN evidence comes from the qoderclicn 1.0.41
    /// bundled in QoderWork CN.app cross-checked with the official docs, ACP traffic details were not captured live,
    /// and that bundled CLI's --help lists no --acp/plan entry (possibly gated). Currently
    /// the driver pins bypassPermissions: an explicit plan request must be rejected in a controlled way, not
    /// silently run as bypass (P0 evidence, Qoder section; prerequisites to wire it: a live machine that can log in +
    /// confirming the old and new CLI entry points). Both distributions stay Unavailable until each is verified.
    fn plan_approval(&self) -> super::plan_review::PlanApproval {
        super::plan_review::PlanApproval::Unavailable {
            reason: match self.distribution {
                QoderDistribution::Global => "Qoder (international) CLI is not installed on this machine; its ACP plan mode is documented but never verified against a live session. Install/login first — the app will not silently fall back to bypassPermissions",
                QoderDistribution::Cn => "Qoder CN plan approval is evidenced only by the QoderWork-bundled qoderclicn 1.0.41 and docs; its ACP plan messages were never captured on a live session, and the bundled CLI does not advertise --acp. The current driver always sets bypassPermissions, so a plan request would silently degrade",
            },
        }
    }
}

// is_qoder_ide_launcher_bin sta in thock-acp: lo usa il trasporto ACP per
// rifiutare il launcher dell'IDE.
#[cfg(test)]
use thock_acp::is_qoder_ide_launcher_bin;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn distributions_carry_independent_identities() {
        assert_eq!(QoderDistribution::Global.engine_id(), "qoder");
        assert_eq!(QoderDistribution::Cn.engine_id(), "qoder-cn");
        assert_eq!(QoderDistribution::Global.cli_name(), "qodercli");
        assert_eq!(QoderDistribution::Cn.cli_name(), "qoderclicn");
        assert_eq!(
            QoderDistribution::Global.default_config_dir_name(),
            ".qoder"
        );
        assert_eq!(QoderDistribution::Cn.default_config_dir_name(), ".qoder-cn");
    }

    #[test]
    fn ide_launcher_stem_is_rejected() {
        assert!(is_qoder_ide_launcher_bin("/Applications/Qoder.app/qoder"));
        assert!(is_qoder_ide_launcher_bin("qoder"));
        assert!(!is_qoder_ide_launcher_bin("/usr/local/bin/qodercli"));
        assert!(!is_qoder_ide_launcher_bin("qodercli"));
    }
}
