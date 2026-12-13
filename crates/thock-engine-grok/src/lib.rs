//! Motore Grok: `grok` costruisce il comando e prepara il canale isolato
//! (config.toml in una cartella di staging); `grok_acp` è il driver ACP
//! nativo. L'host lo usa anche per kimi passandogli il dialetto di kimi
//! (`thock_acp::dialect::AcpDialect`): questo crate non conosce kimi.
//! Livello: motore (thock-acp, thock-settings, thock-engine-api, thock-core).

pub mod grok;
pub mod grok_acp;

// Alias nascosti: i file spostati continuano a scrivere `super::…` e
// `crate::paths` / `crate::provider_files` come quando stavano nell'app.
#[doc(hidden)]
pub(crate) use thock_acp::qoder_session;
#[doc(hidden)]
pub(crate) use thock_core::homes::engine_home;
#[doc(hidden)]
pub(crate) use thock_core::paths;
#[doc(hidden)]
pub(crate) use thock_core::process::command_for_binary;
#[doc(hidden)]
pub(crate) use thock_engine_api::engine::Engine;
#[doc(hidden)]
pub(crate) use thock_engine_api::events::{safe_prompt_arg, tool_call_message, tool_result_patch, EngineEvent};
#[doc(hidden)]
pub(crate) use thock_engine_api::{images, plan_review};
#[doc(hidden)]
pub(crate) use thock_engine_api::request::{cleanup_staged_files, BuiltCommand, SendRequest, Transport};
#[doc(hidden)]
pub(crate) use thock_engine_api::turn::{TurnCore, TurnState, VirtualRunGuard};
#[doc(hidden)]
pub(crate) use thock_settings::provider_files;
