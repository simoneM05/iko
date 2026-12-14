//! Host dei motori: registro e rilevamento dei CLI (`list_engines`), invio e
//! instradamento dei turni (`send_message`), interruzioni, domande, revisione
//! dei piani lato db, cataloghi dei modelli, immagini incollate. Livello 5
//! della matrice: usa i crate motore, thock-mcp, thock-fork, thock-files; i
//! motori non si usano mai tra loro, li collega solo questo crate.
//! I comandi prendono [`EngineHostState`], gestito dall'app come stato Tauri.

pub mod host;
pub use host::{install_host, EngineHostState, Host};

// I comandi Tauri non possono stare nella radice di una lib: il corpo sta nel
// modulo `engine`, riesportato qui per intero.
mod engine;
pub use engine::*;

// Alias nascosti: i file vengono da engine/ dell'app e usano `crate::…`
// come prima (`crate::engine::…`, `crate::settings::…`, …).
#[doc(hidden)]
pub(crate) use thock_core::{event_sink, mcp_inject, paths};
#[doc(hidden)]
pub(crate) use thock_db as db;
#[doc(hidden)]
pub(crate) use thock_engine_dsh::dsh_host;
#[doc(hidden)]
pub(crate) use thock_files::open_app;
#[doc(hidden)]
#[allow(unused_imports)] // solo i test lo usano
pub(crate) use thock_history as history;
#[doc(hidden)]
pub(crate) use thock_settings::{config, provider_files, settings};
#[doc(hidden)]
pub(crate) use thock_mcp as mcp;

