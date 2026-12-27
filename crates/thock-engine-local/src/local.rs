//! The engine as the host sees it. Everything real happens in `turn`.

use thock_engine_api::engine::Engine;
use thock_engine_api::events::EngineEvent;
use thock_engine_api::plan_review::PlanApproval;
use thock_engine_api::request::{BuiltCommand, SendRequest};

pub const ENGINE_ID: &str = "local";
/// The program behind the engine, looked up in PATH or set by the user.
pub const SERVER_BINARY: &str = "llama-server";

pub struct LocalEngine;

impl Engine for LocalEngine {
    fn id(&self) -> &'static str {
        ENGINE_ID
    }

    fn drives_own_transport(&self) -> bool {
        true
    }

    /// Never invoked: the server is started and kept by `server`.
    fn build_command(&self, _req: &SendRequest, _bin: &str) -> Result<BuiltCommand, String> {
        Err("local models run on the app's own server; no child command to build".to_string())
    }

    /// Never invoked: there is no NDJSON stdout.
    fn parse_line(&self, _line: &str, _out: &mut Vec<EngineEvent>) {}

    fn supports_images(&self) -> bool {
        false
    }

    /// A turn without tools sends none to the model and touches no file.
    fn supports_no_tools(&self) -> bool {
        true
    }

    /// Reading is free inside the open folder; every new file is asked for.
    fn supported_permissions(&self) -> &'static [&'static str] {
        &["manual"]
    }

    fn plan_approval(&self) -> PlanApproval {
        PlanApproval::Unavailable {
            reason: "local models have no plan mode",
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Whatever mode a chat carries over from another engine, a local model
    /// never gets one that skips the question.
    #[test]
    fn every_requested_mode_ends_up_asking() {
        for mode in [None, Some("auto"), Some("bypass"), Some("acceptEdits"), Some("dontAsk")] {
            assert_eq!(LocalEngine.resolve_permission(mode), "manual", "{mode:?}");
        }
    }
}
