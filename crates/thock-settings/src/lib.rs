//! Impostazioni dell'app (settings.json), configurazione dei canali
//! (config.json), file dei provider dei CLI, elenco modelli e proxy.
//! Livello 2 della matrice: usa solo thock-db e thock-core.
pub mod config;
pub mod provider_files;
pub mod provider_models;
pub mod proxy;
pub mod settings;

// Alias interni: il codice spostato continua a scrivere crate::paths / crate::db.
#[doc(hidden)]
pub use thock_core::{event_sink, paths};
#[doc(hidden)]
pub use thock_db as db;
