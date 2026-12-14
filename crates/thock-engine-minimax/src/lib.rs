//! Motore MiniMax: `minimax` costruisce il comando `mcode acp`; `minimax_acp`
//! è il driver ACP
//! (turno, risposta alle richieste di permesso parcheggiate, sonda dei modelli
//! per il catalogo dell'host). Livello: motore (thock-acp, thock-engine-api,
//! thock-core).

pub mod minimax;
pub mod minimax_acp;

// Alias nascosti: i file spostati continuano a scrivere `super::…` come
// quando stavano in engine/mod.rs dell'app.
#[doc(hidden)]
pub(crate) use thock_acp::qoder_session;
#[doc(hidden)]
pub(crate) use thock_core::process::command_for_binary;
#[doc(hidden)]
pub(crate) use thock_engine_api::engine::Engine;
#[doc(hidden)]
pub(crate) use thock_engine_api::events::{
    tool_call_message, tool_result_patch, EngineEvent,
};
#[doc(hidden)]
pub(crate) use thock_engine_api::images;
#[doc(hidden)]
pub(crate) use thock_engine_api::request::{cleanup_staged_files, BuiltCommand, SendRequest};
#[doc(hidden)]
pub(crate) use thock_engine_api::turn::{TurnCore, TurnState, VirtualRunGuard};
