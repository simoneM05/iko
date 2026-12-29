//! MiniMax Code CLI (`mcode`). Every workspace drives the `mcode acp`
//! transport (`minimax_acp`); this module holds the engine adapter.

use super::{command_for_binary, BuiltCommand, Engine, EngineEvent, SendRequest};

pub struct MiniMaxEngine;

impl Engine for MiniMaxEngine {
    fn id(&self) -> &'static str {
        "minimax"
    }

    fn drives_own_transport(&self) -> bool {
        true
    }

    fn host_command(&self, _req: &SendRequest, bin: &str) -> Result<BuiltCommand, String> {
        let mut command = command_for_binary(bin);
        command.arg("acp");
        Ok(BuiltCommand {
            command,
            stdin_payload: None,
            keep_stdin_open: true,
            cleanup_files: Vec::new(),
            mcp_restore: None,
            preassigned_session_id: None,
        })
    }

    /// Never invoked: minimax drives its own transport (`minimax_acp`), so
    /// `send_host_stream` branches before any child command is built.
    fn build_command(&self, _req: &SendRequest, _bin: &str) -> Result<BuiltCommand, String> {
        Err("minimax runs on its ACP transport; no child process to build".to_string())
    }

    /// Never invoked: ACP frames are projected in `minimax_acp`.
    fn parse_line(&self, _line: &str, _out: &mut Vec<EngineEvent>) {}

    fn supports_images(&self) -> bool {
        // Absolute paths injected into the ACP prompt (minimax_acp).
        true
    }
    fn supports_effort(&self) -> bool {
        true
    }
    fn supported_permissions(&self) -> &'static [&'static str] {
        &["auto", "manual", "plan", "bypass"]
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request() -> SendRequest {
        SendRequest {
            session_id: None,
            workspace: std::env::temp_dir(),
            prompt: "run the tests".into(),
            prompt_contributions: Vec::new(),
            native_compact: false,
            images: vec![],
            model: Some("minimax/MiniMax-M2.7".into()),
            effort: Some("medium".into()),
            service_tier: None,
            permission: Some("auto".into()),
            additional_dirs: vec![],
            context_off: Default::default(),
            provider_id: None,
            memory_bot: None,
            allowed_tools: None,
            no_tools: false,
            app_server: None,
        }
    }

    fn argv(built: &BuiltCommand) -> Vec<String> {
        built
            .command
            .as_std()
            .get_args()
            .map(|s| s.to_string_lossy().into_owned())
            .collect()
    }

    #[test]
    fn local_transport_is_acp() {
        let built = MiniMaxEngine.host_command(&request(), "mcode").unwrap();
        assert_eq!(argv(&built), ["acp"]);
        assert!(built.keep_stdin_open);
    }
}
