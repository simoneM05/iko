//! Motore Kimi: `kimi` costruisce il comando e applica il canale; `kimi_acp`
//! è il dialetto (`DIALECT`) che l'host passa al driver ACP nativo di grok, e
//! la risposta alle domande parcheggiate. Il crate non conosce grok: lo
//! collega l'host. Livello: motore (thock-acp, thock-engine-api, thock-core).

pub mod kimi;
pub mod kimi_acp;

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
    assistant_message, push_session_id, safe_prompt_arg, tool_call_message, EngineEvent,
};
#[doc(hidden)]
pub(crate) use thock_engine_api::images;
#[doc(hidden)]
pub(crate) use thock_engine_api::request::{BuiltCommand, SendRequest, Transport};
#[doc(hidden)]
pub(crate) use thock_engine_api::turn::{TurnCore, TurnState};
