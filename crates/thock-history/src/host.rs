//! Ciò che i comandi della cronologia prendevano da `AppState` dell'app:
//! l'app costruisce un [`HistoryState`] con i campi che servono e lo passa
//! alle funzioni (stesso schema di thock-terminal).

use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;

use thock_core::event_sink::EventSink;
use thock_db::Db;
use thock_engine_api::registry::ProcessRegistry;

pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// Il demone ACP residente di omp (thock-engine-pi), visto dalla cronologia:
/// rilascia o chiude una sessione prima di leggerne, scriverne o
/// cancellarne il transcript. L'implementazione sta nell'app.
pub trait OmpSessions: Send + Sync {
    fn release_session_for_edit<'a>(&'a self, session_id: &'a str) -> BoxFuture<'a, Result<(), String>>;
    fn ensure_session_unloaded_for_write<'a>(&'a self, session_id: &'a str) -> BoxFuture<'a, Result<(), String>>;
    fn finish_session_edit(&self, session_id: &str);
    fn close_session<'a>(&'a self, session_id: &'a str) -> BoxFuture<'a, ()>;
}

/// Lo stato dei comandi della cronologia, gestito dall'app come stato Tauri a sé.
pub struct HistoryState {
    pub db: Arc<Db>,
    pub sink: Arc<EventSink>,
    pub processes: Arc<ProcessRegistry>,
    pub omp_daemon: Arc<dyn OmpSessions>,
}
