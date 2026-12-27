//! Motore Claude Code (`claude`) e CodeBuddy (`codebuddy`, stesso protocollo
//! stream-json): costruzione del comando, lettura dello stream, canale del
//! provider (claude_channel) e catalogo dei modelli dal CLI (claude_models).
//! Livello motore: può usare thock-acp e thock-settings; oggi gli bastano
//! thock-engine-api e thock-core.

mod arrivals;
pub mod browser;
pub mod claude;
pub mod claude_channel;
pub mod claude_models;
pub mod claude_plugins;
pub mod codebuddy;
mod file_draft;
pub mod claude_reuse;
mod launch_signature;
mod tasks;

// Alias nascosti: i file vengono da engine/ dell'app e usano `super::…` e
// `crate::…` come prima.
#[doc(hidden)]
pub(crate) use thock_engine_api::prelude::*;
#[cfg(test)]
pub(crate) use thock_settings::provider_files;

/// `super::models::resolve_claude_launch_model` dentro claude_channel.
#[doc(hidden)]
pub(crate) mod models {
    pub(crate) use crate::claude_models::resolve_launch_model as resolve_claude_launch_model;
}
