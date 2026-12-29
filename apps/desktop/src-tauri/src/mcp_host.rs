//! Ciò che del dominio MCP resta all'host: il comando dell'inventario (gli
//! serve `engine::list_engines`), l'accesso ai server (gli serve il binario
//! di Claude) e i controlli prestati a thock-mcp
//! (`files::ensure_allowed`, consenso sui file di configurazione).

use std::path::{Path, PathBuf};
use std::sync::Arc;

use thock_mcp::login::{self, McpLoginRequest, McpLoginResult};
use thock_mcp::{McpError, McpInventory};

/// Da chiamare all'avvio, prima che un comando MCP possa arrivare.
pub(crate) fn install() {
    fn ensure_allowed(path: &str, db: &crate::db::Db) -> Result<PathBuf, String> {
        crate::files::ensure_registered(path, db)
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

/// The part `mcp_login` and `mcp_logout` share: the CLI off the async threads,
/// then the open chats are told.
async fn with_claude(
    db: &Arc<crate::db::Db>,
    engines: &crate::engine::EngineHostState,
    request: McpLoginRequest,
    work: fn(&crate::db::Db, &McpLoginRequest, &str) -> Result<McpLoginResult, McpError>,
) -> Result<McpLoginResult, McpError> {
    let db = Arc::clone(db);
    let server = login::server_name(&request).map(str::to_string);
    let result = off_thread(move || {
        let settings = crate::settings::read_settings().unwrap_or_default();
        let bin = crate::engine::engine_bin(&settings, "claude");
        work(&db, &request, &bin)
    })
    .await?;
    if let (Some(server), "connected" | "signedOut") = (server, result.status) {
        crate::engine::mcp_tools::refresh(&engines.processes, &server).await;
    }
    Ok(result)
}

async fn off_thread<T: Send + 'static>(work: impl FnOnce() -> Result<T, McpError> + Send + 'static) -> Result<T, McpError> {
    tauri::async_runtime::spawn_blocking(work).await.map_err(|error| McpError::internal(error.to_string()))?
}

/// Sign in to a remote server through the user's Claude CLI, on the user's
/// click only (see `thock_mcp::login`). Answers when it is over.
#[tauri::command]
pub(crate) async fn mcp_login(
    db: tauri::State<'_, Arc<crate::db::Db>>,
    engines: tauri::State<'_, crate::engine::EngineHostState>,
    request: McpLoginRequest,
) -> Result<McpLoginResult, McpError> {
    with_claude(&db, &engines, request, login::login).await
}

/// Sign out: the CLI forgets the token it kept for this server.
#[tauri::command]
pub(crate) async fn mcp_logout(
    db: tauri::State<'_, Arc<crate::db::Db>>,
    engines: tauri::State<'_, crate::engine::EngineHostState>,
    request: McpLoginRequest,
) -> Result<McpLoginResult, McpError> {
    with_claude(&db, &engines, request, login::logout).await
}

#[tauri::command]
pub(crate) async fn mcp_login_cancel(
    db: tauri::State<'_, Arc<crate::db::Db>>,
    request: McpLoginRequest,
) -> Result<(), McpError> {
    login::cancel(&db, &request)
}

/// The link of the sign-in under way, for when the browser did not open.
#[tauri::command]
pub(crate) async fn mcp_login_link(
    db: tauri::State<'_, Arc<crate::db::Db>>,
    request: McpLoginRequest,
) -> Result<Option<String>, McpError> {
    let db = Arc::clone(&db);
    off_thread(move || login::link(&db, &request)).await
}

/// The address the browser ended on, pasted by the user. It holds the access
/// code: straight to the CLI, never in a log or an error.
#[tauri::command]
pub(crate) async fn mcp_login_answer(
    db: tauri::State<'_, Arc<crate::db::Db>>,
    request: McpLoginRequest,
    address: String,
) -> Result<(), McpError> {
    let db = Arc::clone(&db);
    off_thread(move || login::answer(&db, &request, &address)).await
}
