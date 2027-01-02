//! Pannello git del workspace (git: stato, diff, stage, commit, push/pull,
//! rami, `git init`), cronologia dei commit (history), stash e worktree (git_worktree: elenco, creazione annullabile,
//! rimozione, PR), più gli avatar GitHub dei workspace scaricati una volta e
//! tenuti in cache (avatar). Livello 4 della matrice: usa thock-files (confini dei
//! workspace, immagini) e thock-history (registrazione del worktree nella
//! barra laterale). I comandi che prima prendevano `AppState` ricevono un
//! [`GitState`], gestito dall'app come stato Tauri a sé.

pub mod avatar;
pub mod clone;
pub mod git;
pub mod git_worktree;
pub mod gh_login;
pub mod history;
pub mod issues;
pub mod refs;
pub mod rewrite;
pub mod stash;

use std::sync::Arc;

use thock_core::event_sink::EventSink;
use thock_db::Db;

/// Ciò che i comandi dei worktree usano dello stato dell'app.
pub struct GitState {
    pub db: Arc<Db>,
    pub sink: Arc<EventSink>,
    /// Creazioni di worktree in corso per creationId: il comando di
    /// annullamento segnala attraverso questo registro.
    pub worktree_creations: git_worktree::CreationRegistry,
    /// Repositories being copied, by the id the window gave them.
    pub clones: git_worktree::CreationRegistry,
}

// Alias nascosti: i file vengono dall'app e usano `crate::db::…`,
// `crate::files::…` come prima.
#[doc(hidden)]
pub(crate) use thock_db as db;
#[doc(hidden)]
pub(crate) use thock_files::files;
