//! How free an MCP server is in Claude's turns: only read, ask before every
//! change, or free.
//!
//! The level lives in `AppSettings.mcp_access_levels` (same keys as the launch
//! mode), the last known tools of each server in `<app home>/mcp-tools.json`;
//! nothing goes into the CLI's config. [`rules`] turns them into permission
//! rules when a turn is launched. No level: no rule, the chat's own permission
//! mode decides as before.
//!
//! A tool the server does not declare read-only counts as able to modify.
//! Whenever something is unknown the restrictions widen and the freedoms go.

use super::{launch, McpConfigEntry, McpConfigSection, McpError, McpToolDetail};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

pub const READ: &str = "read";
pub const ASK: &str = "ask";
pub const FREE: &str = "free";

/// Tool list of a server beyond this size is not kept: it counts as unknown.
pub const MAX_KNOWN_TOOLS: usize = 1000;
/// The model API takes no tool name anywhere near this long, so such a tool
/// can never be called.
const MAX_TOOL_NAME: usize = 256;

/// Why no level can be chosen (`engine` | `workspace_file`): a level on a name
/// a repo can define would be a level on the repo's server.
fn blocked(entry: &McpConfigEntry) -> Option<&'static str> {
    if entry.engine != "claude" {
        Some("engine")
    } else if super::source_in_workspace(&entry.source) {
        Some("workspace_file")
    } else {
        None
    }
}

// ---------------------------------------------------------------- known tools

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct KnownTool {
    name: String,
    read_only: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct KnownServer {
    /// `entryVersion` of the definition that gave these tools: another command
    /// or address is another server.
    version: String,
    tools: Vec<KnownTool>,
}

type KnownTools = BTreeMap<String, KnownServer>;

static STORE_LOCK: parking_lot::Mutex<()> = parking_lot::Mutex::new(());

fn store_path() -> PathBuf {
    crate::paths::app_home().join("mcp-tools.json")
}

/// Missing or unreadable: nothing is known, which restricts more, never less.
fn read_store() -> KnownTools {
    std::fs::read_to_string(store_path())
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

fn write_store(store: &KnownTools) -> Result<(), String> {
    let text = serde_json::to_string(store).map_err(|e| e.to_string())?;
    crate::settings::atomic_write(&store_path(), &text)
}

fn known<'a>(store: &'a KnownTools, key: &str, entry: &McpConfigEntry) -> Option<&'a [KnownTool]> {
    store
        .get(key)
        .filter(|server| server.version == entry.entry_version)
        .map(|server| server.tools.as_slice())
}

/// Keep the complete tool list a server just gave.
pub(crate) fn learn(entry: &McpConfigEntry, workspace: Option<&str>, tools: &[McpToolDetail]) {
    if blocked(entry).is_some() {
        return;
    }
    let Some(key) = launch::mode_key(&entry.id, &entry.scope, workspace) else {
        return;
    };
    let mut list: Vec<KnownTool> = tools
        .iter()
        .filter(|tool| !tool.name.is_empty() && tool.name.len() <= MAX_TOOL_NAME)
        .map(|tool| KnownTool { name: tool.name.clone(), read_only: tool.read_only == Some(true) })
        .collect();
    list.sort_by(|a, b| a.name.cmp(&b.name));
    let _guard = STORE_LOCK.lock();
    let mut store = read_store();
    let changed = if list.len() > MAX_KNOWN_TOOLS {
        store.remove(&key).is_some()
    } else {
        let server = KnownServer { version: entry.entry_version.clone(), tools: list };
        let changed = store.get(&key) != Some(&server);
        store.insert(key, server);
        changed
    };
    if changed {
        if let Err(error) = write_store(&store) {
            eprintln!("[mcp-access] tool list not saved: {error}");
        }
    }
}

/// Keep what a session reported about its own servers.
pub fn learn_from_session(workspace: &str, servers: &[super::session_tools::ServerTools]) {
    let section = super::read_config_entries(Some(workspace));
    for server in servers {
        let Some(tools) = server.tools.as_deref().filter(|_| server.status == "connected") else {
            continue;
        };
        let same_name = || section.entries.iter().filter(|e| e.engine == "claude" && e.name == server.name);
        let entry = match server.scope.as_deref() {
            Some("user") => same_name().find(|entry| entry.source == "claude_user"),
            Some("local") => same_name().find(|entry| entry.source == "claude_local"),
            // This app's on-demand override takes the place of the entry that wins.
            Some("dynamic") => same_name().min_by_key(|entry| launch::rank("claude", &entry.source)),
            _ => None,
        };
        if let Some(entry) = entry {
            learn(entry, Some(workspace), tools);
        }
    }
}

// ---------------------------------------------------------------------- level

/// Inventory backfill: each entry's level, and why it cannot have one.
pub fn annotate(section: &mut McpConfigSection, workspace: Option<&str>) {
    let levels = crate::settings::read_settings()
        .map(|settings| settings.mcp_access_levels)
        .unwrap_or_default();
    let store = read_store();
    for entry in &mut section.entries {
        annotate_one(entry, workspace, &levels, &store);
    }
}

fn annotate_one(
    entry: &mut McpConfigEntry,
    workspace: Option<&str>,
    levels: &std::collections::HashMap<String, String>,
    store: &KnownTools,
) {
    entry.access_level = None;
    entry.access_unsupported = blocked(entry).map(str::to_string);
    if entry.access_unsupported.is_some() {
        return;
    }
    let key = launch::mode_key(&entry.id, &entry.scope, workspace);
    if !key.as_deref().is_some_and(|key| known(store, key, entry).is_some()) {
        entry.access_unsupported = Some("tools_unknown".to_string());
    }
    entry.access_level = key.and_then(|key| levels.get(&key)).filter(|level| is_level(level)).cloned();
}

fn is_level(level: &str) -> bool {
    matches!(level, READ | ASK | FREE)
}

pub(crate) fn write_level(
    entry: &McpConfigEntry,
    level: Option<&str>,
    workspace: Option<&str>,
) -> Result<(), McpError> {
    if let Some(level) = level.filter(|level| !is_level(level)) {
        return Err(McpError::invalid(format!("unknown access level: {level}")));
    }
    let unsupported = |code| McpError::new("unsupported", format!("access level unsupported: {code}"));
    if let Some(code) = blocked(entry) {
        return Err(unsupported(code));
    }
    let key = launch::mode_key(&entry.id, &entry.scope, workspace)
        .ok_or_else(|| McpError::invalid("project MCP entries need a workspace"))?;
    if level == Some(READ) && known(&read_store(), &key, entry).is_none() {
        return Err(unsupported("tools_unknown"));
    }
    save_level(&key, level)
}

fn save_level(key: &str, level: Option<&str>) -> Result<(), McpError> {
    let _guard = crate::settings::settings_write_lock();
    let mut settings = crate::settings::read_settings().map_err(McpError::internal)?;
    if settings.mcp_access_levels.get(key).map(String::as_str) == level {
        return Ok(());
    }
    match level {
        Some(level) => settings.mcp_access_levels.insert(key.to_string(), level.to_string()),
        None => settings.mcp_access_levels.remove(key),
    };
    crate::settings::persist_settings_committed(&mut settings)
        .map(|_| ())
        .map_err(McpError::internal)
}

/// The entry is gone, or a new one takes its name: nothing chosen, nothing known.
pub(crate) fn forget(entry_id: &str, workspace: Option<&str>) -> Result<(), McpError> {
    let source = entry_id.split_once(':').map_or("", |(source, _)| source);
    let scope = super::sources::source_spec(source).map_or("project", |spec| spec.scope);
    let Some(key) = launch::mode_key(entry_id, scope, workspace) else {
        return Ok(());
    };
    {
        let _guard = STORE_LOCK.lock();
        let mut store = read_store();
        if store.remove(&key).is_some() {
            write_store(&store).map_err(McpError::internal)?;
        }
    }
    save_level(&key, None)
}

// ---------------------------------------------------------------------- rules

/// The name the CLI gives a server or a tool inside `mcp__<server>__<tool>`.
pub(crate) fn cli_name(name: &str) -> String {
    let plain: String = name
        .chars()
        // One per UTF-16 unit, as the CLI's own replacement does.
        .flat_map(|c| {
            let ok = c.is_ascii_alphanumeric() || c == '_' || c == '-';
            std::iter::repeat_n(if ok { c } else { '_' }, if ok { 1 } else { c.len_utf16() })
        })
        .collect();
    if !name.starts_with("claude.ai ") {
        return plain;
    }
    // Connectors: runs of `_` become one.
    plain.split('_').filter(|part| !part.is_empty()).collect::<Vec<_>>().join("_")
}

/// The CLI's `permissions` for a Claude turn in this workspace; `None` when no
/// server here has a level (the launch stays exactly as it was).
///
/// `constrained`: the turn runs on a tool allowlist, which a free server must
/// not widen.
///
/// `deny` and `ask` win over every `allow` and hold in every permission mode,
/// bypass included (checked with Claude Code 2.1.358). In a turn without a chat
/// an `ask` is answered with a refusal by the engine host.
pub fn rules(workspace: &Path, constrained: bool) -> Option<Value> {
    let levels = crate::settings::read_settings().ok()?.mcp_access_levels;
    if levels.is_empty() {
        return None;
    }
    let workspace = workspace.to_string_lossy();
    let mut section = super::read_config_entries(Some(&workspace));
    section.entries.retain(|entry| entry.engine == "claude");
    build_rules(&section.entries, &levels, &read_store(), &workspace, constrained)
}

fn build_rules(
    entries: &[McpConfigEntry],
    levels: &std::collections::HashMap<String, String>,
    store: &KnownTools,
    workspace: &str,
    constrained: bool,
) -> Option<Value> {
    let mut by_name: BTreeMap<&str, Vec<&McpConfigEntry>> = BTreeMap::new();
    for entry in entries {
        by_name.entry(&entry.name).or_default().push(entry);
    }
    let (mut deny, mut ask, mut allow) = (Vec::new(), Vec::new(), Vec::new());
    for (name, mut same_name) in by_name {
        same_name.sort_by_key(|entry| launch::rank("claude", &entry.source));
        // A project's server of the same name may win, or not be approved: the
        // user's restriction holds either way, the user's trust does not.
        let from_repo = blocked(same_name[0]).is_some();
        let Some(entry) = same_name.into_iter().find(|entry| blocked(entry).is_none()) else {
            continue;
        };
        let Some(key) = launch::mode_key(&entry.id, &entry.scope, Some(workspace)) else {
            continue;
        };
        let server = format!("mcp__{}", cli_name(name));
        // Without a list there is no telling the tools apart: all of them.
        let changing = || match known(store, &key, entry) {
            Some(tools) => tools
                .iter()
                .filter(|tool| !tool.read_only)
                .map(|tool| format!("{server}__{}", cli_name(&tool.name)))
                .collect(),
            None => vec![server.clone()],
        };
        match levels.get(&key).map(String::as_str) {
            Some(READ) => deny.extend(changing()),
            Some(ASK) => ask.extend(changing()),
            Some(FREE) if !constrained && !from_repo && !reaches_others(&server, name, entries) => {
                allow.push(server);
            }
            _ => {}
        }
    }
    let mut permissions = serde_json::Map::new();
    for (kind, mut list) in [("deny", deny), ("ask", ask), ("allow", allow)] {
        if !list.is_empty() {
            list.sort();
            list.dedup();
            permissions.insert(kind.to_string(), json!(list));
        }
    }
    (!permissions.is_empty()).then_some(Value::Object(permissions))
}

/// A server rule matches by prefix: `mcp__a` also covers a server `a__b`, and
/// `a.b` and `a_b` have one name for the CLI.
fn reaches_others(server: &str, name: &str, entries: &[McpConfigEntry]) -> bool {
    entries.iter().filter(|other| other.name != name).any(|other| {
        let other = format!("mcp__{}", cli_name(&other.name));
        other == server || other.starts_with(&format!("{server}__"))
    })
}

#[cfg(test)]
mod tests;
