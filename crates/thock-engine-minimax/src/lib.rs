//! Motore MiniMax: `minimax` costruisce il comando `exec` (stream-json, per i
//! workspace remoti) e mappa le righe; `minimax_acp` è il driver ACP locale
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
    assistant_message, push_session_id, safe_prompt_arg, tool_call_message, tool_result_patch, EngineEvent,
};
#[doc(hidden)]
pub(crate) use thock_engine_api::images;
#[doc(hidden)]
pub(crate) use thock_engine_api::request::{cleanup_staged_files, BuiltCommand, SendRequest, Transport};
#[doc(hidden)]
pub(crate) use thock_engine_api::turn::{TurnCore, TurnState, VirtualRunGuard};
