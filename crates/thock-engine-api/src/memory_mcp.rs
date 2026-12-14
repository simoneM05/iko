//! Come i motori montano il server memoria dell'app (`<exe> --memory-mcp`,
//! memory/mcp.rs dell'app): nome del server, variabile d'ambiente del bot e
//! specifica di avvio.

/// Env var name: the workspace mcp.json injected for omp carries no per-run Bot
/// id, so the identity reaches the MCP subprocess through this variable,
/// inherited from the parent CLI process.
pub const BOT_ENV: &str = "THOCK_MEMORY_BOT";

/// MCP server name. Mounting and preapproval (`mcp__thock-memory`) for
/// claude/codex both key off it.
pub const SERVER_NAME: &str = "thock-memory";

fn spec_with(args: Vec<String>) -> Result<thock_core::mcp_inject::McpServerSpec, String> {
    let exe = std::env::current_exe().map_err(|e| format!("resolve own exe for memory: {e}"))?;
    Ok(thock_core::mcp_inject::McpServerSpec {
        name: SERVER_NAME.to_string(),
        command: exe.to_string_lossy().into_owned(),
        args,
        env: Vec::new(),
    })
}

/// Injected mount (omp's workspace `.omp/mcp.json`): the document carries no
/// per-run Bot id; the identity is inherited by the subprocess from the parent's
/// [`BOT_ENV`] (see engine/pi_family.rs).
pub fn server_spec() -> Result<thock_core::mcp_inject::McpServerSpec, String> {
    spec_with(vec!["--memory-mcp".to_string()])
}

/// Argument mount (claude's --mcp-config / codex's -c): the Bot id goes straight
/// into argv.
pub fn bound_spec(bot_id: &str) -> Result<thock_core::mcp_inject::McpServerSpec, String> {
    spec_with(vec![
        "--memory-mcp".to_string(),
        "--bot-id".to_string(),
        bot_id.to_string(),
    ])
}
