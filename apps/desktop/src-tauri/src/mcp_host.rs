//! Ciò che del dominio MCP resta all'host: il comando dell'inventario (gli
//! serve `engine::list_engines`) e i controlli prestati a thock-mcp
//! (`files::ensure_allowed`, consenso sui file di configurazione).

use std::path::{Path, PathBuf};
use std::sync::Arc;

use thock_mcp::{McpError, McpInventory};

/// Da chiamare all'avvio, prima che un comando MCP possa arrivare.
pub(crate) fn install() {
    fn ensure_allowed(path: &str, db: &crate::db::Db) -> Result<PathBuf, String> {
        crate::files::ensure_allowed(path, db)
    }
    fn require_config_consent(path: &Path, confirmed_path: Option<&str>) -> Result<(), String> {
        use crate::usage_limits::consent::{require, CredentialAccess};
        require(CredentialAccess::McpConfig {
            path,
            confirmed_path,
        })
    }
    thock_mcp::install_host(thock_mcp::Host {
        ensure_allowed,
        require_config_consent,
    });
}

/// Config inventory: each engine has its own section (see `thock_mcp::inventory`).
#[tauri::command]
pub(crate) async fn mcp_inventory(
    db: tauri::State<'_, Arc<crate::db::Db>>,
    workspace: Option<String>,
) -> Result<McpInventory, McpError> {
    let engines = crate::engine::list_engines()
        .await
        .map_err(|error| McpError::new("internal", error))?;
    thock_mcp::inventory(&db, workspace, |id| {
        engines
            .iter()
            .find(|engine| engine.id == id)
            .map(|engine| engine.available)
            .unwrap_or(false)
    })
}
