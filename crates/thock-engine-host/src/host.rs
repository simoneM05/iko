//! Ciò che i comandi dei motori prendevano da `AppState` dell'app, e le
//! funzioni che l'app presta al crate (stesso schema di thock-history e
//! thock-mcp).

use std::sync::{Arc, OnceLock};

use thock_core::event_sink::EventSink;
use thock_db::Db;
use thock_engine_api::registry::ProcessRegistry;
use thock_engine_dsh::dsh_host::DshHostState;
use thock_engine_local::server::LocalServerState;
use thock_engine_opencode::opencode_server::OpencodeServerState;
use thock_engine_pi::omp_daemon::OmpDaemonState;

/// Stato dei motori, gestito dall'app con `app.manage(...)`.
pub struct EngineHostState {
    pub db: Arc<Db>,
    /// Il flusso degli eventi della chat (`engine://event`).
    pub sink: Arc<EventSink>,
    /// I processi dei CLI in corso, per run id e id di sessione.
    pub processes: Arc<ProcessRegistry>,
    pub dsh_host: Arc<DshHostState>,
    pub opencode_server: Arc<OpencodeServerState>,
    pub omp_daemon: Arc<OmpDaemonState>,
    /// Il `llama-server` dei modelli locali.
    pub local_server: Arc<LocalServerState>,
}

/// Funzioni dell'app che il crate non può raggiungere.
pub struct Host {
    /// L'utente ha fermato un run in Thock (`key`: run o id di sessione):
    /// il server MCP dell'app lo riferisce come "stopped" a chi aspetta.
    pub note_interrupted: fn(&tauri::AppHandle, &str),
}

static HOST: OnceLock<Host> = OnceLock::new();

/// Da chiamare all'avvio, prima che un comando dei motori possa arrivare.
/// Le chiamate successive alla prima sono ignorate.
pub fn install_host(host: Host) {
    let _ = HOST.set(host);
}

pub(crate) fn note_interrupted(app: &tauri::AppHandle, key: &str) {
    if let Some(host) = HOST.get() {
        (host.note_interrupted)(app, key);
    }
}
