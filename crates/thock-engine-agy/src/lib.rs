//! Motore agy (Antigravity CLI). Livello motore: usa thock-engine-api e
//! thock-core, mai un altro motore.
//!
//! `agy.rs` viene da engine/ dell'app: dentro usa `super::…` e
//! `crate::engine::…` per i simboli che stavano in engine/mod.rs; gli alias
//! nascosti qui sotto li fanno risolvere senza riscrivere il file.

pub mod agy;

#[doc(hidden)]
pub(crate) use thock_core::process::resolve::command_for_binary;
#[doc(hidden)]
pub(crate) use thock_engine_api::engine::Engine;
#[doc(hidden)]
pub(crate) use thock_engine_api::events::{
    parse_tool_args_value, safe_prompt_arg, tool_call_message, tool_result_patch, EngineEvent,
};
#[doc(hidden)]
pub(crate) use thock_engine_api::images;
#[doc(hidden)]
pub(crate) use thock_engine_api::request::{BuiltCommand, SendRequest};

/// `crate::engine::…` nei test di agy.rs.
#[cfg(test)]
pub(crate) mod engine {
    pub(crate) use thock_engine_api::images;
}
