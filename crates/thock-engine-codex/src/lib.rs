//! Motore codex: comando `codex exec` e canali (`codex`), client app-server
//! con revisione dei piani (`codex_app`), sandbox in sola lettura per i turni
//! dei plugin (`codex_read_only`), variabili d'ambiente del provider
//! (`codex_provider_env`) e coda dell'uso dai rollout (`codex_usage`).
//! Livello motore: thock-acp, thock-settings, thock-engine-api, thock-db e
//! thock-core; mai un altro motore né l'app (ciò che serve dell'host arriva
//! con `codex_app::PlanDecisionHost`).
//!
//! I file vengono da engine/ dell'app: dentro usano `super::…` e
//! `crate::engine::…` per i simboli che stavano in engine/mod.rs; gli alias
//! nascosti qui sotto li fanno risolvere senza riscrivere i file.

pub mod codex;
pub mod codex_app;
pub mod codex_provider_env;
pub mod codex_read_only;
pub mod codex_usage;

#[doc(hidden)]
pub(crate) use thock_acp::qoder_session;
#[doc(hidden)]
pub(crate) use thock_core::event_sink;
#[doc(hidden)]
pub(crate) use thock_core::process::io::{read_line_capped, spawn_stderr_capture, LineRead, MAX_LINE_BYTES};
#[doc(hidden)]
pub(crate) use thock_core::process::resolve::command_for_binary;
#[doc(hidden)]
pub(crate) use thock_core::process::shell_env;
#[cfg(windows)]
#[doc(hidden)]
pub(crate) use thock_core::process::{hide_console, job};
#[doc(hidden)]
pub(crate) use thock_engine_api::engine::Engine;
#[doc(hidden)]
pub(crate) use thock_engine_api::events::{
    assistant_message, push_session_id, tool_call_message, tool_call_message_with_id, tool_result_patch,
    tool_result_patch_with_id, EngineEvent,
};
#[doc(hidden)]
pub(crate) use thock_engine_api::registry::{self, next_virtual_pid, ChildEntry};
#[doc(hidden)]
pub(crate) use thock_engine_api::request::{cleanup_staged_files, BuiltCommand, SendRequest, Transport};
#[doc(hidden)]
pub(crate) use thock_engine_api::turn::{TurnCore, TurnState, VirtualRunGuard};
#[doc(hidden)]
pub(crate) use thock_engine_api::{images, plan_review};
#[doc(hidden)]
pub(crate) use thock_settings::settings::codex_home;
#[doc(hidden)]
pub(crate) use thock_settings::{config, provider_files, settings};

/// `crate::memory::mcp::…` dentro codex.rs.
#[doc(hidden)]
pub(crate) mod memory {
    pub(crate) use thock_engine_api::memory_mcp as mcp;
}

/// `crate::engine::…` dentro i file del motore.
#[doc(hidden)]
pub(crate) mod engine {
    pub(crate) use crate::codex_home;
    #[cfg(all(test, target_os = "macos"))]
    pub(crate) use crate::codex;
    #[cfg(test)]
    pub(crate) use crate::{plan_review, registry, Engine, EngineEvent};
    #[cfg(test)]
    pub(crate) use thock_engine_api::registry::ProcessRegistry;
}
