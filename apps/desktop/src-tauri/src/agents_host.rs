//! Funzioni dell'host prestate a thock-agents: guardia dei percorsi e cestino
//! (files), modello del canale Claude (motore), annuncio delle impostazioni a
//! ogni emettitore (BroadcastEmit).

use tauri::Manager;

/// Da chiamare all'avvio, prima che un comando degli agenti possa arrivare.
pub(crate) fn install() {
    fn ensure_allowed(path: &str, db: &crate::db::Db) -> Result<std::path::PathBuf, String> {
        crate::files::ensure_registered(path, db)
    }
    fn move_to_trash(path: &std::path::Path) -> Result<(), String> {
        crate::files::move_to_trash(path).map_err(|error| error.to_string())
    }
    fn announce_settings_changed(app: &tauri::AppHandle) {
        use crate::event_sink::Emit;
        if let Some(emitters) = app.try_state::<std::sync::Arc<crate::event_sink::BroadcastEmit>>() {
            emitters.emit_json("settings://changed", "null");
        }
    }
    thock_agents::install_host(thock_agents::Host {
        ensure_allowed,
        move_to_trash,
        resolve_claude_channel_model: crate::engine::resolve_claude_channel_model,
        announce_settings_changed,
    });
}
