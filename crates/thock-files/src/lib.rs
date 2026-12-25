//! File del workspace: albero e operazioni sui file con i permessi delle
//! radici concesse (files), appunti di sistema (clipboard), protocollo delle
//! anteprime (preview_protocol), "apri con" e browser (open_app), filtro
//! .gitignore (git_ignore), lettura dei font locali (fonts), ricerca di nomi
//! e righe (search).
//! Livello 3 della matrice: usa thock-settings (scrittura atomica,
//! artifacts), thock-db e thock-core. I comandi Tauri prendono `State<Arc<Db>>`, non
//! AppState, quindi stanno qui.

pub mod artifacts;
pub mod clipboard;
pub mod files;
pub mod fonts;
pub mod git_ignore;
pub mod open_app;
pub mod preview_protocol;
pub mod search;

// Alias nascosto: i file vengono dall'app e usano `crate::db::Db` come prima.
#[doc(hidden)]
pub(crate) use thock_db as db;
