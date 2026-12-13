//! Motore opencode: un server `opencode serve` condiviso per l'app
//! (`opencode_server`), turni via HTTP/SSE (`opencode_session`), comando di
//! avvio e capacità (`opencode`). Livello motore: usa thock-engine-api e
//! thock-core, mai un altro motore.
//!
//! I file vengono da engine/ dell'app: dentro usano `super::…` e
//! `crate::engine::…` per i simboli che stavano in engine/mod.rs; gli alias
//! nascosti qui sotto li fanno risolvere senza riscrivere i file.

pub mod opencode;
pub mod opencode_server;
pub mod opencode_session;

#[doc(hidden)]
pub(crate) use thock_engine_api::engine::Engine;
#[doc(hidden)]
pub(crate) use thock_engine_api::events::{
    tool_call_message, tool_call_message_with_id, tool_call_patch_with_id, tool_result_patch,
    tool_result_patch_with_id, EngineEvent,
};
#[doc(hidden)]
pub(crate) use thock_engine_api::images;
#[doc(hidden)]
pub(crate) use thock_engine_api::request::{BuiltCommand, SendRequest};
#[doc(hidden)]
pub(crate) use thock_engine_api::turn::{TurnCore, TurnState};

/// `crate::event_sink::…` nei test di opencode_session.
#[cfg(test)]
pub(crate) use thock_core::event_sink;

/// `crate::engine::…` dentro opencode_server/opencode_session.
#[doc(hidden)]
pub(crate) mod engine {
    #[cfg(windows)]
    pub(crate) use thock_core::process::{hide_console, job};
    pub(crate) use thock_core::process::resolve::{self, command_for_binary};
    pub(crate) use thock_engine_api::registry::kill_process_group;
    #[cfg(test)]
    pub(crate) use thock_engine_api::registry::{self, ProcessRegistry};
}
