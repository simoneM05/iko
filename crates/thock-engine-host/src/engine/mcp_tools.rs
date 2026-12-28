//! Asks a live Claude chat what its MCP servers' tools declare, for the MCP
//! page and the access levels (`thock_mcp::session_tools`), and has it take up a
//! sign-in done while it is open.

use std::collections::HashSet;
use std::sync::{Arc, LazyLock};
use thock_engine_api::registry::ProcessRegistry;
use thock_engine_api::turn::TurnCore;
use thock_mcp::session_tools;

/// The Claude runs whose session said it has MCP servers: only these understand
/// [`refresh`].
static RUNS: LazyLock<parking_lot::Mutex<HashSet<String>>> = LazyLock::new(Default::default);

/// Sees every output line of a Claude chat: asks after each `init` (a server
/// still connecting then is found at the next message), records the answer.
/// Best effort: without an answer the last known tools stay.
pub(super) fn follow(core: &TurnCore, line: &str) {
    if let Some(servers) = session_tools::parse_answer(line) {
        let run_id = core.run_id.clone();
        // Reads the CLI config and may write the app's list.
        tokio::task::spawn_blocking(move || crate::mcp::record_tools_from_run(&run_id, &servers));
        return;
    }
    let started = session_tools::starts_with_servers(line);
    if started {
        note_run(&core.registry, &core.run_id);
    }
    if started || session_tools::answers_reconnect(line) {
        let registry = Arc::clone(&core.registry);
        let run_id = core.run_id.clone();
        tokio::spawn(async move {
            let _ = registry.write_line(&run_id, session_tools::request_line()).await;
        });
    }
}

pub(super) fn note_run(registry: &ProcessRegistry, run_id: &str) {
    let mut runs = RUNS.lock();
    runs.retain(|run_id| registry.get(run_id).is_some());
    runs.insert(run_id.to_string());
}

/// The user signed in to `server`, or out of it: open chats must notice without
/// being restarted. A running one connects to it again on its own pipe; a
/// process parked between two turns ends, and the next message starts one that
/// reads the new state.
pub async fn refresh(registry: &ProcessRegistry, server: &str) {
    let parked: Vec<String> = registry.4.lock().unwrap_or_else(|e| e.into_inner()).keys().cloned().collect();
    for session_id in parked {
        registry.close_idle_process(&session_id);
    }
    let runs: Vec<String> = RUNS.lock().iter().filter(|run_id| registry.get(run_id).is_some()).cloned().collect();
    for run_id in runs {
        if let Err(error) = registry.write_line(&run_id, session_tools::reconnect_line(server)).await {
            // It is ending: its next turn is a new process.
            eprintln!("[mcp] open chat not told to reconnect: {error}");
        }
    }
}
