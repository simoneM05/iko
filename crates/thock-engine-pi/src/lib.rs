//! Motori della famiglia PI: `pi` e `omp` (stesso formato rpc, stesse
//! credenziali in `~/.pi`/`~/.omp`), il driver ACP di omp per i piani
//! (`pi_family::omp_acp`) e il demone omp a lunga vita (`omp_daemon`).
//! Livello motore: usa thock-acp, thock-settings, thock-engine-api, thock-core.
//!
//! I file sono stati spostati da engine/ dell'app senza riscriverli: dentro
//! usano ancora `super::…` / `crate::engine::…` / `crate::paths` ecc.; gli
//! alias nascosti qui sotto li fanno risolvere.
//!
//! I comandi tauri delle credenziali (`pi_family_auth::pi_family_*`) sono
//! funzioni normali: lib.rs dell'app le avvolge in `#[tauri::command]` e dopo
//! le scritture invalida il catalogo dei modelli (engine::models, nell'host).

pub mod omp_daemon;
pub mod pi_family;
pub mod pi_family_auth;
pub mod pi_family_env;

// ---- alias per `super::…` dai moduli a radice (prima: engine/mod.rs) ----
#[doc(hidden)]
pub(crate) use thock_core::homes::engine_home;
#[doc(hidden)]
pub(crate) use thock_core::process::command_for_binary;
#[doc(hidden)]
pub(crate) use thock_core::process::shell_env;
#[doc(hidden)]
pub(crate) use thock_engine_api::events::{push_session_id, tool_call_message_with_id, tool_result_patch_with_id, EngineEvent};
#[doc(hidden)]
pub(crate) use thock_engine_api::request::{BuiltCommand, SendRequest};
#[doc(hidden)]
pub(crate) use thock_engine_api::{engine::Engine, images};
#[cfg(test)]
pub(crate) use thock_engine_api::activity;

// ---- alias per `crate::…` (prima: moduli dell'app) ----
#[doc(hidden)]
pub(crate) use thock_core::{mcp_inject, paths};
#[cfg(test)]
pub(crate) use thock_core::event_sink;
#[doc(hidden)]
pub(crate) use thock_settings::settings;

/// `crate::engine::…` com'era in engine/mod.rs.
#[doc(hidden)]
pub(crate) mod engine {
    #[cfg(windows)]
    pub(crate) use thock_core::process::{hide_console, job};
    pub(crate) use thock_core::process::io::spawn_stderr_capture;
    pub(crate) use thock_core::process::{command_for_binary, kill_process_group};
    pub(crate) use thock_acp::qoder_session;
    pub(crate) use thock_engine_api::events::{tool_call_message_with_id, tool_result_patch_with_id, EngineEvent};
    #[cfg(test)]
    pub(crate) use thock_engine_api::registry::{self, ChildEntry, ProcessRegistry};
    pub(crate) use thock_engine_api::request::{cleanup_staged_files, BuiltCommand, SendRequest};
    pub(crate) use thock_engine_api::turn::{TurnCore, TurnState, VirtualRunGuard};
    pub(crate) use thock_engine_api::{images, plan_review};

    pub(crate) use crate::pi_family;
}

/// `crate::memory::mcp::…` (forma del server `memory`, in thock-engine-api).
#[doc(hidden)]
pub(crate) mod memory {
    pub(crate) use thock_engine_api::memory_mcp as mcp;
}

/// `crate::mcp::launch::ON_DEMAND` / `crate::mcp::lazy::wrap` (in thock-engine-api).
#[doc(hidden)]
pub(crate) mod mcp {
    pub(crate) mod launch {
        pub(crate) use thock_engine_api::on_demand::ON_DEMAND;
    }
    pub(crate) mod lazy {
        pub(crate) use thock_engine_api::on_demand::lazy_wrap as wrap;
    }
}
