//! Agenti: bot (`bots`), memoria persistente e suo server MCP (`memory`),
//! prompt salvati (`prompts`), comandi `/` (`slash_commands`), skill hub
//! (`skills_hub`, `creator_skill`) e catalogo degli agenti integrati
//! (`agent_catalog`). Livello agents: può usare thock-mcp e, sotto, settings,
//! engine-api, db, core.
//!
//! Ciò che sta ancora nell'host (la guardia dei percorsi di files, il cestino,
//! la risoluzione del modello del canale Claude, l'annuncio delle impostazioni
//! a tutti gli emettitori) arriva tramite [`Host`], installato dall'app
//! all'avvio con [`install_host`].

pub mod agent_catalog;
pub mod app_control;
pub mod bots;
pub mod creator_skill;
pub mod memory;
pub mod prompts;
pub mod skills_hub;
pub mod slash_commands;

use std::collections::HashMap;
use std::path::{Path, PathBuf};

// Alias nascosti: i file vengono da src/ dell'app e usano `crate::db`,
// `crate::paths`, `crate::engine::…`, `crate::files::…` come prima.
#[doc(hidden)]
pub(crate) use thock_core::paths;
#[doc(hidden)]
pub(crate) use thock_db as db;
#[doc(hidden)]
pub(crate) use thock_mcp as mcp;
#[doc(hidden)]
pub(crate) use thock_settings::{config, provider_files};
#[doc(hidden)]
#[allow(unused_imports)]
pub(crate) use thock_settings::settings;

#[doc(hidden)]
pub(crate) mod engine {
    pub(crate) use thock_core::homes::engine_home;
    pub(crate) use thock_settings::settings::codex_home;

    pub(crate) fn resolve_claude_channel_model(
        selected: Option<&str>,
        provider: &serde_json::Value,
        env: &std::collections::HashMap<String, String>,
    ) -> Option<String> {
        (crate::host().resolve_claude_channel_model)(selected, provider, env)
    }
}

#[doc(hidden)]
pub(crate) mod files {
    use std::path::{Path, PathBuf};

    pub(crate) fn ensure_allowed(path: &str, db: &crate::db::Db) -> Result<PathBuf, String> {
        (crate::host().ensure_allowed)(path, db)
    }

    pub(crate) use thock_core::paths::canonicalize_lenient;

    pub(crate) fn move_to_trash(path: &Path) -> Result<(), String> {
        (crate::host().move_to_trash)(path)
    }
}

/// Funzioni che l'host presta al crate.
#[derive(Clone, Copy)]
pub struct Host {
    /// `files::ensure_allowed`: il percorso deve stare dentro i workspace
    /// registrati o le cartelle concesse; restituisce il percorso canonico.
    pub ensure_allowed: fn(&str, &db::Db) -> Result<PathBuf, String>,
    /// `files::move_to_trash` (cestino del sistema).
    pub move_to_trash: fn(&Path) -> Result<(), String>,
    /// `engine::resolve_claude_channel_model` (motore Claude, livello host).
    pub resolve_claude_channel_model:
        fn(Option<&str>, &serde_json::Value, &HashMap<String, String>) -> Option<String>,
    /// `settings://changed` alla webview e a ogni browser collegato (il BroadcastEmit gestito dall'app).
    #[cfg(feature = "tauri")]
    pub announce_settings_changed: fn(&tauri::AppHandle),
}

static HOST: std::sync::OnceLock<Host> = std::sync::OnceLock::new();

/// Installa le funzioni dell'host (una volta; le chiamate successive non cambiano nulla).
pub fn install_host(host: Host) {
    let _ = HOST.set(host);
}

/// Senza host installato è un errore di avvio dell'app, non un caso da gestire.
pub(crate) fn host() -> &'static Host {
    #[cfg(test)]
    install_test_host();
    HOST.get().expect("thock-agents: host not installed (thock_agents::install_host)")
}

/// Host per i test del crate: stessa regola di `files::ensure_allowed` sui
/// workspace registrati nel db; il cestino cancella; modello Claude dal crate del motore.
#[cfg(test)]
fn install_test_host() {
    use thock_core::paths::canonicalize_lenient;
    fn ensure_allowed(path: &str, db: &db::Db) -> Result<PathBuf, String> {
        if path.trim().is_empty() {
            return Err("empty path".to_string());
        }
        let resolved = canonicalize_lenient(Path::new(path))?;
        let mut roots = db.workspace_paths().unwrap_or_default();
        roots.extend(db.granted_roots().unwrap_or_default());
        roots
            .iter()
            .filter_map(|root| canonicalize_lenient(Path::new(root)).ok())
            .any(|root| resolved.starts_with(root))
            .then_some(resolved)
            .ok_or_else(|| format!("path is outside the registered workspaces: {path}"))
    }
    fn move_to_trash(path: &Path) -> Result<(), String> {
        std::fs::remove_dir_all(path).map_err(|error| error.to_string())
    }
    fn resolve_claude_channel_model(
        selected: Option<&str>,
        provider: &serde_json::Value,
        env: &HashMap<String, String>,
    ) -> Option<String> {
        thock_engine_claude::claude_channel::resolve_model(selected, Some(provider), env)
    }
    #[cfg(feature = "tauri")]
    fn announce_settings_changed(_: &tauri::AppHandle) {}
    install_host(Host {
        ensure_allowed,
        move_to_trash,
        resolve_claude_channel_model,
        #[cfg(feature = "tauri")]
        announce_settings_changed,
    });
}
