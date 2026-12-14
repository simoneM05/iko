//! Motore DeepSeek Harness (`dsh`): adattatore (`dsh`), sessione sul server
//! `dsh web` (`dsh_session`, HTTP + WebSocket), immagini del prompt
//! (`dsh_images`) e manutenzione dell'host locale (`dsh_host`: sonda, adotta,
//! avvia, ferma). Livello motore: usa thock-settings, thock-engine-api,
//! thock-core.
//!
//! La forchetta delle sessioni dsh (`engine::fork_dsh`) resta nell'app: vive
//! sopra engine::fork e history, che non sono ancora crate.
//!
//! I file sono stati spostati senza riscriverli (dentro usano `super::…`,
//! `crate::engine::…`, `crate::settings` ecc.): gli alias nascosti qui sotto li
//! fanno risolvere. I comandi tauri dell'host (`dsh_host::dsh_host_*`) sono
//! funzioni normali che lib.rs dell'app avvolge (stato in EngineHostState, sonda
//! della versione del CLI in cli_lifecycle).

pub mod dsh;
pub mod dsh_host;
pub mod dsh_images;
pub mod dsh_session;

// ---- alias per `super::…` dai moduli a radice (prima: engine/mod.rs) ----
#[doc(hidden)]
pub(crate) use thock_engine_api::events::{tool_call_message_with_id, tool_result_patch_with_id, EngineEvent};
#[doc(hidden)]
pub(crate) use thock_engine_api::plan_review::{self, PLAN_FEEDBACK_PLACEHOLDER};
#[doc(hidden)]
pub(crate) use thock_engine_api::request::{BuiltCommand, SendRequest};
#[doc(hidden)]
pub(crate) use thock_engine_api::turn::{TurnCore, TurnState, VirtualRunGuard};
#[doc(hidden)]
pub(crate) use thock_engine_api::engine::Engine;

// ---- alias per `crate::…` (prima: moduli dell'app) ----
#[doc(hidden)]
pub(crate) use thock_core::paths;
#[cfg(test)]
pub(crate) use thock_core::event_sink;
#[doc(hidden)]
pub(crate) use thock_settings::{config, settings};

/// `crate::engine::…` com'era in engine/mod.rs.
#[doc(hidden)]
pub(crate) mod engine {
    #[cfg(windows)]
    pub(crate) use thock_core::process::{hide_console, job};
    pub(crate) use thock_core::process::{command_for_binary, kill_process_group, resolve};
    pub(crate) use thock_engine_api::images;
    #[cfg(test)]
    pub(crate) use thock_engine_api::plan_review::{self, PLAN_FEEDBACK_PLACEHOLDER};
    #[cfg(test)]
    pub(crate) use thock_engine_api::registry::{self, ProcessRegistry};
}
