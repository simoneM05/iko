//! MCP runtime inventory: observations from real sessions, not guesses.
//!
//! Data source: the Claude CLI `system/init` event (`mcp_servers` + `tools`).
//! The engine layer turns the event into `EngineEvent::McpServers`; here it is stored as a snapshot keyed by
//! workspace, with capture time and session. When the session ends the state is only marked "session ended"; the snapshot
//! is kept (the user can still see the latest real connection state) and never passes itself off as live.
//!
//! Codex has no runtime probe channel in the current architecture: `mcp_inventory` reports the
//! unsupported reason directly and starts no extra CLI.

use super::{now_ms, McpRuntimeEntry, McpRuntimeSection};
use std::collections::HashMap;
use std::sync::OnceLock;

#[derive(Clone)]
struct Snapshot {
    session_id: Option<String>,
    collected_at: i64,
    ended: bool,
    entries: Vec<McpRuntimeEntry>,
}

fn run_workspace() -> &'static parking_lot::Mutex<HashMap<String, String>> {
    static CELL: OnceLock<parking_lot::Mutex<HashMap<String, String>>> = OnceLock::new();
    CELL.get_or_init(|| parking_lot::Mutex::new(HashMap::new()))
}

fn snapshots() -> &'static parking_lot::Mutex<HashMap<String, Snapshot>> {
    static CELL: OnceLock<parking_lot::Mutex<HashMap<String, Snapshot>>> = OnceLock::new();
    CELL.get_or_init(|| parking_lot::Mutex::new(HashMap::new()))
}

/// The workspace registered for a run. Init-time snapshots other than MCP
/// (e.g. the `/` picker's `slash_commands`) need the same run → workspace
/// mapping, and this registry is already established at spawn.
pub fn workspace_for_run(run_id: &str) -> Option<String> {
    run_workspace().lock().get(run_id).cloned()
}

/// Record run → workspace: `dispatch_event` only has the run_id; the workspace is known at spawn.
pub fn register_run(run_id: &str, workspace: &str) {
    if run_id.is_empty() || workspace.is_empty() {
        return;
    }
    run_workspace()
        .lock()
        .insert(run_id.to_string(), workspace.to_string());
}

/// Record a session's MCP snapshot (claude `system/init`).
pub fn record_from_run(
    run_id: &str,
    session_id: Option<&str>,
    servers: Vec<(String, Option<String>)>,
    tools: Vec<String>,
) {
    let Some(workspace) = run_workspace().lock().get(run_id).cloned() else {
        // Unregistered run (e.g. a task workbench's temporary run): don't guess the workspace; better not to show it.
        return;
    };
    let entries: Vec<McpRuntimeEntry> = servers
        .into_iter()
        .map(|(name, status)| {
            let prefix = format!("mcp__{name}__");
            let lowered = prefix.to_lowercase();
            let mut tool_names: Vec<String> = tools
                .iter()
                .filter_map(|tool| {
                    if tool.to_lowercase().starts_with(&lowered) {
                        Some(tool[prefix.len()..].to_string())
                    } else {
                        None
                    }
                })
                .collect();
            tool_names.sort();
            tool_names.dedup();
            McpRuntimeEntry {
                name,
                status,
                tool_names,
                resources_count: 0,
                templates_count: 0,
            }
        })
        .collect();
    let collected_at = now_ms();
    let mut snapshots = snapshots().lock();
    let replace = snapshots
        .get(&workspace)
        .map(|existing| collected_at >= existing.collected_at)
        .unwrap_or(true);
    if replace {
        snapshots.insert(
            workspace,
            Snapshot {
                session_id: session_id.map(str::to_string),
                collected_at,
                ended: false,
                entries,
            },
        );
    }
}

/// Session settled (done/error): keep the snapshot but mark it ended; clean up the run mapping.
pub fn mark_run_ended(run_id: &str) {
    let workspace = run_workspace().lock().remove(run_id);
    let Some(workspace) = workspace else {
        return;
    };
    if let Some(snapshot) = snapshots().lock().get_mut(&workspace) {
        if !snapshot.ended {
            snapshot.ended = true;
        }
    }
}

/// Claude's runtime section. No workspace / no session / no snapshot each gives a specific reason.
pub fn claude_section(workspace: Option<&str>) -> McpRuntimeSection {
    let Some(workspace) = workspace else {
        return McpRuntimeSection {
            status: "no_session".to_string(),
            reason: None,
            workspace: None,
            session_id: None,
            collected_at: None,
            entries: Vec::new(),
        };
    };
    match snapshots().lock().get(workspace).cloned() {
        Some(snapshot) => McpRuntimeSection {
            // Statuses are enumerable; the UI localizes them. `reason` stays
            // for genuinely unexpected diagnostics only.
            status: if snapshot.ended {
                "session_ended"
            } else {
                "ready"
            }
            .to_string(),
            reason: None,
            workspace: Some(workspace.to_string()),
            session_id: snapshot.session_id,
            collected_at: Some(snapshot.collected_at),
            entries: snapshot.entries,
        },
        None => McpRuntimeSection {
            // The status key carries the explanation; the UI localizes it.
            status: "no_session".to_string(),
            reason: None,
            workspace: Some(workspace.to_string()),
            session_id: None,
            collected_at: None,
            entries: Vec::new(),
        },
    }
}
