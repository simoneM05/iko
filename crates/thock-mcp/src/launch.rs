//! Launch mode: each MCP entry can be "start with session" (default) or "start on demand".
//!
//! The setting lives in thock's own `AppSettings.mcp_launch_modes`, never in the CLI config;
//! it only affects the engine process this app spawns. At send time [`on_demand_servers`] uses
//! the engine's own scope precedence to find the entry that actually wins for each name, keeps the
//! enabled, stdio, on-demand ones, and hands them to the engine adapters, which use the per-run override channel to launch them via the `--mcp-lazy` proxy.

use super::{McpConfigEntry, McpConfigSection, McpError};

pub use thock_engine_api::on_demand::ON_DEMAND;
pub const EAGER: &str = "eager";

/// Engines with a per-run override channel (claude/codebuddy `--mcp-config`, codex `-c`,
/// omp workspace `.omp/mcp.json`).
pub fn engine_supports(engine: &str) -> bool {
    matches!(engine, "claude" | "codebuddy" | "codex" | "omp")
}

/// Reason codes for why on-demand launch is unavailable (UI localizes `mcp.launch.unsupported.<code>`).
pub fn unsupported_reason(entry: &McpConfigEntry) -> Option<&'static str> {
    if !engine_supports(&entry.engine) {
        return Some("engine");
    }
    if !is_stdio(entry.transport.as_deref(), entry.command.is_some()) {
        return Some("transport");
    }
    // omp's override goes into the workspace `.omp/mcp.json`; when the entry itself lives in that file
    // we cannot do "override same name + restore verbatim at turn end".
    if entry.source == "omp_project" {
        return Some("workspace_file");
    }
    // Same as above: omp's only per-run channel is a file in the project, so an entry with env would need its env (often holding tokens)
    // copied in verbatim and left there for a whole turn, and `git add -A` would commit it. The env must also be
    // resolved by OMP itself (var names / commands / envPolicy), so it cannot be moved into the proxy and set verbatim.
    if entry.engine == "omp" && !entry.env_keys.is_empty() {
        return Some("workspace_env");
    }
    // Codex only reads `.codex/config.toml` in trusted projects; a `-c` override is on the command line,
    // bypasses that check, and in an untrusted project would conjure a server that would never have run.
    if entry.source == "codex_project" {
        return Some("project_trust");
    }
    // `-c mcp_servers.<name>.…` is a dotted path: `.` or quotes in the name would break it.
    if entry.engine == "codex" && !plain_name(&entry.name) {
        return Some("name");
    }
    None
}

fn is_stdio(transport: Option<&str>, has_command: bool) -> bool {
    match transport {
        Some(kind) => matches!(kind, "stdio" | "local"),
        None => has_command,
    }
}

/// Settings key: user scope = entry id; project scope adds the normalized workspace prefix,
/// so same-named project entries in different workspaces do not affect each other.
pub fn mode_key(entry_id: &str, scope: &str, workspace: Option<&str>) -> Option<String> {
    if scope != "project" {
        return Some(entry_id.to_string());
    }
    let workspace = workspace?;
    let canonical = dunce::canonicalize(workspace)
        .map(|path| path.to_string_lossy().into_owned())
        .unwrap_or_else(|_| workspace.to_string());
    Some(format!("{canonical}|{entry_id}"))
}

/// Inventory backfill: attach each entry's current launch mode and unavailability reason.
pub fn annotate(section: &mut McpConfigSection, workspace: Option<&str>) {
    let modes = crate::settings::read_settings()
        .map(|settings| settings.mcp_launch_modes)
        .unwrap_or_default();
    let shadowed = shadowed_ids(&section.entries);
    for entry in &mut section.entries {
        entry.launch_mode_unsupported = blocked_reason(entry, &shadowed).map(str::to_string);
        let on_demand = mode_key(&entry.id, &entry.scope, workspace)
            .and_then(|key| modes.get(&key))
            .is_some_and(|mode| mode == ON_DEMAND);
        entry.launch_mode = if on_demand { ON_DEMAND } else { EAGER }.to_string();
    }
}

/// Why an entry cannot be switched to on-demand: its own limitation, or shadowed by a same-named entry.
fn blocked_reason(
    entry: &McpConfigEntry,
    shadowed: &std::collections::HashSet<String>,
) -> Option<&'static str> {
    unsupported_reason(entry).or_else(|| shadowed.contains(&entry.id).then_some("shadowed"))
}

/// Write one launch mode. `eager` deletes the key (absent = start with session). `entries` is the full
/// inventory from the same read, used to check shadowing by a same-named entry (same rule as the inventory backfill).
pub fn write_mode(
    entry: &McpConfigEntry,
    entries: &[McpConfigEntry],
    mode: &str,
    workspace: Option<&str>,
) -> Result<(), McpError> {
    if mode != ON_DEMAND && mode != EAGER {
        return Err(McpError::invalid(format!("unknown launch mode: {mode}")));
    }
    if mode == ON_DEMAND {
        if let Some(code) = blocked_reason(entry, &shadowed_ids(entries)) {
            return Err(McpError::new("unsupported", format!("launch mode unsupported: {code}")));
        }
    }
    let key = mode_key(&entry.id, &entry.scope, workspace)
        .ok_or_else(|| McpError::invalid("project MCP entries need a workspace"))?;
    let _guard = crate::settings::settings_write_lock();
    let mut settings = crate::settings::read_settings().map_err(McpError::internal)?;
    if mode == ON_DEMAND {
        settings.mcp_launch_modes.insert(key, ON_DEMAND.to_string());
    } else {
        settings.mcp_launch_modes.remove(&key);
    }
    crate::settings::persist_settings_committed(&mut settings)
        .map(|_| ())
        .map_err(McpError::internal)
}

/// Entries shadowed by a higher-precedence entry with the same engine and name: the engine only spawns the winning one,
/// so choosing on-demand for them has no effect (consistent with the winning rule in [`on_demand_servers`]).
fn shadowed_ids(entries: &[McpConfigEntry]) -> std::collections::HashSet<String> {
    let mut best: std::collections::HashMap<(&str, &str), u8> = Default::default();
    for entry in entries {
        let rank = rank(&entry.engine, &entry.source);
        best.entry((entry.engine.as_str(), entry.name.as_str()))
            .and_modify(|current| *current = (*current).min(rank))
            .or_insert(rank);
    }
    entries
        .iter()
        .filter(|entry| {
            best.get(&(entry.engine.as_str(), entry.name.as_str()))
                .is_some_and(|winner| *winner < rank(&entry.engine, &entry.source))
        })
        .map(|entry| entry.id.clone())
        .collect()
}

/// Scope precedence (lower number wins). Of same-named entries, only the winning one is spawned by the engine.
pub(crate) fn rank(engine: &str, source: &str) -> u8 {
    let scope = source.rsplit('_').next().unwrap_or_default();
    match (engine, scope) {
        // Claude Code: local > project > user (code.claude.com/docs/en/mcp
        // "Scope hierarchy and precedence"); CodeBuddy uses the same file layout.
        ("claude" | "codebuddy", "local") => 0,
        ("claude" | "codebuddy", "project") => 1,
        (_, "project") => 1,
        _ => 2,
    }
}

pub use thock_engine_api::on_demand::OnDemandServer;
use thock_engine_api::on_demand::plain_name;

/// Called at send time: this engine's winning entries in this workspace that are on-demand, enabled and stdio.
/// Returns empty right away when there are no on-demand settings, without reading the CLI config.
pub fn on_demand_servers(engine: &str, workspace: &std::path::Path) -> Vec<OnDemandServer> {
    if !engine_supports(engine) {
        return Vec::new();
    }
    let modes = match crate::settings::read_settings() {
        Ok(settings) if !settings.mcp_launch_modes.is_empty() => settings.mcp_launch_modes,
        _ => return Vec::new(),
    };
    let workspace = workspace.to_string_lossy().into_owned();
    let mut section = super::config::read_config_entries(Some(&workspace));
    super::sources::append_entries(&mut section, Some(&workspace));
    let mut winners: std::collections::BTreeMap<String, &McpConfigEntry> = Default::default();
    for entry in section.entries.iter().filter(|entry| entry.engine == engine) {
        let slot = winners.entry(entry.name.clone()).or_insert(entry);
        if rank(engine, &entry.source) < rank(engine, &slot.source) {
            *slot = entry;
        }
    }
    winners
        .into_values()
        .filter(|entry| entry.enabled && unsupported_reason(entry).is_none())
        .filter(|entry| {
            mode_key(&entry.id, &entry.scope, Some(&workspace))
                .and_then(|key| modes.get(&key))
                .is_some_and(|mode| mode == ON_DEMAND)
        })
        .filter_map(|entry| {
            let target = super::probe_target(&entry.id, Some(&workspace)).ok()?;
            // The proxy command is wrapped here: engine adapters only write the override channel and do not know `--mcp-lazy`.
            let command = target.command.as_deref()?;
            let (command, args) = super::lazy::wrap(command, &target.args).ok()?;
            Some(OnDemandServer {
                name: entry.name.clone(),
                command,
                args,
                env: target.env,
                cwd: target.cwd,
                tool_timeout_sec: None,
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn project_keys_are_workspace_scoped_and_user_keys_are_not() {
        assert_eq!(mode_key("claude_user:a", "user", Some("/ws")).unwrap(), "claude_user:a");
        let key = mode_key("claude_project:a", "project", Some("/no/such/ws")).unwrap();
        assert_eq!(key, "/no/such/ws|claude_project:a");
        assert!(mode_key("claude_project:a", "project", None).is_none());
    }

    fn entry(engine: &str, source: &str, name: &str) -> McpConfigEntry {
        McpConfigEntry {
            id: format!("{source}:{name}"),
            engine: engine.to_string(),
            name: name.to_string(),
            source: source.to_string(),
            scope: if source.ends_with("_user") { "user" } else { "project" }.to_string(),
            workspace_file: crate::mcp::source_in_workspace(source),
            path: String::new(),
            format: "json".to_string(),
            enabled: true,
            transport: Some("stdio".to_string()),
            command: Some("npx".to_string()),
            args_count: 0,
            url: None,
            env_keys: Vec::new(),
            header_keys: Vec::new(),
            writable: true,
            readonly_reason: None,
            readonly_reason_code: None,
            version: String::new(),
            launch_mode: EAGER.to_string(),
            launch_mode_unsupported: None,
            access_level: None,
            access_unsupported: None,
            updatable: true,
            deletable: true,
            crud_reason_code: None,
            entry_version: String::new(),
        }
    }

    #[test]
    fn omp_env_codex_project_and_dotted_codex_names_cannot_go_on_demand() {
        // OMP's override is written to the project's .omp/mcp.json: an entry with env would copy tokens into it.
        let mut omp = entry("omp", "omp_user", "gh");
        assert_eq!(unsupported_reason(&omp), None);
        omp.env_keys = vec!["GITHUB_TOKEN".to_string()];
        assert_eq!(unsupported_reason(&omp), Some("workspace_env"));
        // Codex does not read .codex/config.toml in untrusted projects; a `-c` override would bypass that check.
        assert_eq!(unsupported_reason(&entry("codex", "codex_project", "a")), Some("project_trust"));
        assert_eq!(unsupported_reason(&entry("codex", "codex_user", "a-b_1")), None);
        assert_eq!(unsupported_reason(&entry("codex", "codex_user", "a.b")), Some("name"));
        // Other engines' names are not subject to Codex's dotted-path limit.
        assert_eq!(unsupported_reason(&entry("claude", "claude_user", "a.b")), None);
    }

    #[test]
    fn entries_hidden_by_a_same_name_higher_precedence_entry_are_shadowed() {
        let entries = vec![
            entry("claude", "claude_user", "fx"),
            entry("claude", "claude_local", "fx"),
            entry("claude", "claude_project", "fx"),
            entry("claude", "claude_user", "solo"),
            entry("omp", "omp_user", "fx"),
            entry("omp", "omp_project", "fx"),
            entry("codex", "codex_user", "fx"),
        ];
        let mut shadowed: Vec<_> = shadowed_ids(&entries).into_iter().collect();
        shadowed.sort();
        assert_eq!(
            shadowed,
            vec!["claude_project:fx", "claude_user:fx", "omp_user:fx"],
            "local wins for Claude, project wins for OMP; other engines are independent"
        );
        // Backend writes follow the inventory backfill rule: shadowed entries cannot be set to on-demand (switching back to eager is unrestricted).
        let error = write_mode(&entries[0], &entries, ON_DEMAND, None).unwrap_err();
        assert_eq!(error.code, "unsupported");
    }

    #[test]
    fn claude_local_beats_project_beats_user() {
        assert!(rank("claude", "claude_local") < rank("claude", "claude_project"));
        assert!(rank("claude", "claude_project") < rank("claude", "claude_user"));
        assert!(rank("codex", "codex_project") < rank("codex", "codex_user"));
    }
}
