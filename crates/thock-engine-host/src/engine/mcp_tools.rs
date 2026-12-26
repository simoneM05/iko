//! Asks a live Claude chat what its MCP servers' tools declare, for the MCP
//! page and the access levels (`thock_mcp::session_tools`).

use std::sync::Arc;
use thock_engine_api::turn::TurnCore;
use thock_mcp::session_tools;

/// Sees every output line of a Claude chat: asks after each `init` (a server
/// still connecting then is found at the next message), records the answer.
/// Best effort: without an answer the last known tools stay.
pub(super) fn follow(core: &TurnCore, line: &str) {
    if let Some(servers) = session_tools::parse_answer(line) {
        let run_id = core.run_id.clone();
        // Reads the CLI config and may write the app's list.
        tokio::task::spawn_blocking(move || crate::mcp::record_tools_from_run(&run_id, &servers));
    } else if session_tools::starts_with_servers(line) {
        let registry = Arc::clone(&core.registry);
        let run_id = core.run_id.clone();
        tokio::spawn(async move {
            let _ = registry.write_line(&run_id, session_tools::request_line()).await;
        });
    }
}
