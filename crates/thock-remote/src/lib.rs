//! Accesso remoto (LAN): il server HTTP + WebSocket che porta l'interfaccia
//! nel browser di un telefono (web). Livello 6 della matrice: sta sopra
//! thock-engine-host, thock-git, thock-agents, thock-terminal. La tabella che
//! instrada i comandi ricevuti (web/dispatch.rs) resta nell'app e arriva qui
//! con [`web::install_dispatch`]; lo stato è [`web::WebAccessState`], gestito
//! dall'app come stato Tauri a sé.

pub mod web;

// Alias nascosti: il file viene dall'app e usa `crate::…` come prima.
#[doc(hidden)]
pub(crate) use thock_core::{event_sink, paths};
#[doc(hidden)]
pub(crate) use thock_settings::settings;
