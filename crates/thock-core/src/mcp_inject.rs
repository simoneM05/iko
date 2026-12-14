//! App-served MCP entries for engines that only discover MCP servers from
//! fixed files.
//!
//! omp discovers MCP servers only from fixed files (mcp.json / .mcp.json /
//! .omp/mcp.json / ~/.omp/agent/mcp.json — there is no launch flag), so an
//! omp send merge-writes the workspace's `.omp/mcp.json` and restores it when
//! the run ends. The journal survives a crash mid-run: the next app start
//! restores every recorded injection (sweep_mcp_injections).
//!
//! The machinery is generic: the per-bot memory tool and the on-demand MCP
//! entries both ride it, and a run may inject several (one file, several
//! entries, one journal ref each). omp's local driver cannot run on a WSL remote; callers must refuse it.

use std::path::{Path, PathBuf};

/// Server name of the removed computer-use driver. Journal records written
/// before the memory tool existed carry no `server` field and were always
/// computer-use injections: the startup sweep still has to clean them up.
const LEGACY_COMPUTER_USE_SERVER: &str = "thock-computer";

const MCP_SCHEMA_URL: &str = "https://raw.githubusercontent.com/can1357/oh-my-pi/main/packages/coding-agent/src/config/mcp-schema.json";

/// One app-served MCP entry to merge into the workspace file. `command` is
/// an app-shipped binary; `args`/`env` are what that child needs to know
/// (which mode to serve, which bot it acts for).
#[derive(Debug, Clone)]
pub struct McpServerSpec {
    pub name: String,
    pub command: String,
    pub args: Vec<String>,
    pub env: Vec<(String, String)>,
}

/// The `mcpServers` entry for claude's inline `--mcp-config` JSON.
pub fn mcp_server_json(spec: &McpServerSpec) -> serde_json::Value {
    let mut server = serde_json::json!({
        "command": spec.command,
        "args": spec.args,
    });
    if !spec.env.is_empty() {
        server["env"] = serde_json::Value::Object(
            spec.env
                .iter()
                .map(|(key, value)| (key.clone(), serde_json::Value::String(value.clone())))
                .collect(),
        );
    }
    server
}

/// Handle restoring every entry one run injected into a workspace file.
#[derive(Debug, Clone)]
pub struct McpRestore {
    refs: Vec<RestoreRef>,
}

#[derive(Debug, Clone)]
struct RestoreRef {
    path: PathBuf,
    /// We created the file (vs. merged into the user's): a final restore
    /// deletes it when nothing but the skeleton remains.
    created_file: bool,
    server: String,
}

fn default_server_name() -> String {
    LEGACY_COMPUTER_USE_SERVER.to_string()
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct InjectionRecord {
    path: PathBuf,
    created_file: bool,
    /// Concurrent runs in one workspace share one injection per server.
    count: u32,
    /// Which entry this ref counts. Records written before the memory tool
    /// existed carry no field and are (legacy) computer-use injections.
    #[serde(default = "default_server_name")]
    server: String,
}

static JOURNAL_LOCK: parking_lot::Mutex<()> = parking_lot::Mutex::new(());

/// The file name predates the removal of computer use; it is kept so a
/// journal left by an older build is still swept at startup.
fn injections_path() -> PathBuf {
    crate::paths::app_home().join("computer-use-injections.json")
}

fn journal_read() -> Vec<InjectionRecord> {
    std::fs::read_to_string(injections_path())
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

fn journal_write(records: &[InjectionRecord]) {
    let path = injections_path();
    let Ok(json) = serde_json::to_string_pretty(records) else {
        return;
    };
    // The app home exists in production (ensure_dirs at startup); tests and
    // odd environments get it created on demand.
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let tmp = path.with_extension("tmp");
    if std::fs::write(&tmp, json).is_ok() {
        let _ = std::fs::rename(&tmp, &path);
    }
}

/// Merge our MCP entries into the workspace's `.omp/mcp.json`. One spec per
/// server; entries the user's own file already names are skipped (the user's
/// entry always wins, and nothing then needs restoring). Returns None when
/// this call injected nothing.
pub fn inject_workspace_mcp(
    workspace: &Path,
    specs: &[McpServerSpec],
) -> Result<Option<McpRestore>, String> {
    if specs.is_empty() {
        return Ok(None);
    }
    let _guard = JOURNAL_LOCK.lock();
    let path = workspace.join(".omp").join("mcp.json");
    let mut records = journal_read();
    let mut refs = Vec::new();
    let mut doc: Option<serde_json::Value> = None;
    for spec in specs {
        // Already injected by a concurrent run in this workspace: just take a
        // reference; the file write happened on the first inject.
        if let Some(record) = records
            .iter_mut()
            .find(|r| r.path == path && r.server == spec.name)
        {
            record.count += 1;
            refs.push(RestoreRef {
                path: path.clone(),
                created_file: record.created_file,
                server: spec.name.clone(),
            });
            continue;
        }
        // A file an earlier inject created stays "ours" for deletion even
        // when this second entry found it already on disk.
        let created_file = records
            .iter()
            .find(|r| r.path == path)
            .map(|r| r.created_file)
            .unwrap_or(!path.exists());
        if doc.is_none() {
            doc = Some(load_workspace_doc(&path)?);
        }
        let servers = doc
            .as_mut()
            .expect("the doc was loaded above")
            .get_mut("mcpServers")
            .and_then(serde_json::Value::as_object_mut)
            .ok_or_else(|| format!("{}: mcpServers is not an object", path.display()))?;
        if servers.contains_key(&spec.name) {
            continue;
        }
        let mut server = serde_json::json!({
            "type": "stdio",
            "command": spec.command,
            "args": spec.args,
        });
        if !spec.env.is_empty() {
            server["env"] = serde_json::Value::Object(
                spec.env
                    .iter()
                    .map(|(key, value)| (key.clone(), serde_json::Value::String(value.clone())))
                    .collect(),
            );
        }
        servers.insert(spec.name.clone(), server);
        records.push(InjectionRecord {
            path: path.clone(),
            created_file,
            count: 1,
            server: spec.name.clone(),
        });
        refs.push(RestoreRef {
            path: path.clone(),
            created_file,
            server: spec.name.clone(),
        });
    }
    if refs.is_empty() {
        return Ok(None);
    }
    if let Some(doc) = doc {
        if refs.iter().any(|r| r.created_file) {
            let parent = path.parent().unwrap();
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("create {}: {e}", parent.display()))?;
        }
        let tmp = path.with_extension("json.thock-tmp");
        let json = serde_json::to_string_pretty(&doc).map_err(|e| e.to_string())?;
        std::fs::write(&tmp, json).map_err(|e| format!("write {}: {e}", tmp.display()))?;
        std::fs::rename(&tmp, &path).map_err(|e| format!("replace {}: {e}", path.display()))?;
    }
    journal_write(&records);
    Ok(Some(McpRestore { refs }))
}

/// If the file exists, merge into it (even if it was created earlier in this run); only if absent use the skeleton. `created_file`
/// only decides whether restore deletes the file and plays no part in reading: the second injection gets the same merged
/// document and won't overwrite entries written by the previous one.
fn load_workspace_doc(path: &Path) -> Result<serde_json::Value, String> {
    if !path.exists() {
        return Ok(serde_json::json!({ "$schema": MCP_SCHEMA_URL, "mcpServers": {} }));
    }
    let text =
        std::fs::read_to_string(path).map_err(|e| format!("read {}: {e}", path.display()))?;
    serde_json::from_str(&text).map_err(|e| format!("parse {}: {e}", path.display()))
}

impl McpRestore {
    /// Fold another injection of the same run into this handle, so one
    /// restore at run end releases both (on-demand MCP and memory share one restore).
    pub fn absorb(&mut self, other: McpRestore) {
        self.refs.extend(other.refs);
    }

    /// Release this run's references; the last holder of an entry removes it
    /// from the workspace file (deleting the file when we created it and
    /// nothing but the skeleton remains).
    pub fn restore(&self) {
        let _guard = JOURNAL_LOCK.lock();
        let mut records = journal_read();
        for reference in &self.refs {
            if let Some(record) = records
                .iter_mut()
                .find(|r| r.path == reference.path && r.server == reference.server)
            {
                record.count = record.count.saturating_sub(1);
                if record.count > 0 {
                    continue;
                }
            }
            records.retain(|r| !(r.path == reference.path && r.server == reference.server));
            // Delete the file only when no other run still refs this path;
            // otherwise just drop our entry and keep the rest.
            let delete_when_empty = reference.created_file
                && !records.iter().any(|r| r.path == reference.path);
            remove_server_entry(
                &reference.path,
                std::slice::from_ref(&reference.server),
                delete_when_empty,
            );
        }
        journal_write(&records);
    }
}

fn remove_server_entry(path: &Path, servers_to_remove: &[String], delete_when_empty: bool) {
    let Ok(text) = std::fs::read_to_string(path) else {
        return;
    };
    let Ok(mut doc) = serde_json::from_str::<serde_json::Value>(&text) else {
        return;
    };
    let Some(servers) = doc
        .get_mut("mcpServers")
        .and_then(serde_json::Value::as_object_mut)
    else {
        return;
    };
    for server in servers_to_remove {
        servers.remove(server);
    }
    // A file we created goes away once it carries nothing but the skeleton;
    // the user's file keeps everything else it ever had, edits included.
    let skeleton_only = servers.is_empty()
        && doc
            .as_object()
            .map(|o| o.keys().all(|k| k == "$schema" || k == "mcpServers"))
            .unwrap_or(false);
    if delete_when_empty && skeleton_only {
        let _ = std::fs::remove_file(path);
        // The .omp dir we created for it goes too; non-empty is a no-op.
        if let Some(parent) = path.parent() {
            let _ = std::fs::remove_dir(parent);
        }
        return;
    }
    if let Ok(json) = serde_json::to_string_pretty(&doc) {
        let tmp = path.with_extension("json.thock-tmp");
        if std::fs::write(&tmp, json).is_ok() {
            let _ = std::fs::rename(&tmp, path);
        }
    }
}

/// Crash recovery: the app died between inject and restore, so every
/// journaled workspace file still carries our entries. Restore them all at
/// startup; runs never outlive the app, so none can still be active.
pub fn sweep_mcp_injections() {
    let _guard = JOURNAL_LOCK.lock();
    let records = journal_read();
    let mut by_path: Vec<(PathBuf, bool, Vec<String>)> = Vec::new();
    for record in &records {
        match by_path.iter_mut().find(|(path, _, _)| *path == record.path) {
            Some((_, created_file, servers)) => {
                *created_file = *created_file || record.created_file;
                servers.push(record.server.clone());
            }
            None => by_path.push((
                record.path.clone(),
                record.created_file,
                vec![record.server.clone()],
            )),
        }
    }
    for (path, created_file, servers) in &by_path {
        remove_server_entry(path, servers, *created_file);
    }
    journal_write(&[]);
}

// ==================== Tests ====================

#[cfg(test)]
mod tests {
    use super::*;

    // ---- omp MCP injection ----

    fn steer_home(tag: &str) -> PathBuf {
        let home = std::env::temp_dir().join(format!("thock-inject-home-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        std::fs::create_dir_all(&home).unwrap();
        std::env::set_var("HOME", &home);
        home
    }

    fn temp_workspace(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("thock-inject-ws-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn mcp_json(workspace: &Path) -> serde_json::Value {
        serde_json::from_str(
            &std::fs::read_to_string(workspace.join(".omp").join("mcp.json")).unwrap(),
        )
        .unwrap()
    }

    const TEST_SERVER: &str = "thock-test-tool";
    /// Name the app's memory tool serves under (memory/mcp.rs SERVER_NAME).
    const MEMORY_SERVER: &str = "thock-memory";

    /// Test spec: ignores the local exe, only checks the inject/restore bookkeeping.
    fn test_spec() -> McpServerSpec {
        McpServerSpec {
            name: TEST_SERVER.to_string(),
            command: "/tmp/thock-test-tool".to_string(),
            args: Vec::new(),
            env: Vec::new(),
        }
    }

    fn memory_spec() -> McpServerSpec {
        McpServerSpec {
            name: MEMORY_SERVER.to_string(),
            command: "/tmp/thock-test".to_string(),
            args: vec!["--memory-mcp".to_string()],
            env: Vec::new(),
        }
    }

    #[test]
    fn inject_creates_then_restore_deletes_workspace_file() {
        let _guard = crate::paths::HOME_ENV_LOCK.lock();
        steer_home("create");
        let ws = temp_workspace("create");
        let restore = inject_workspace_mcp(&ws, &[test_spec()])
            .unwrap()
            .expect("must inject");
        let doc = mcp_json(&ws);
        let server = &doc["mcpServers"][TEST_SERVER];
        assert_eq!(server["type"], "stdio");
        assert_eq!(server["command"], "/tmp/thock-test-tool");
        assert_eq!(server["args"], serde_json::json!([]));
        restore.restore();
        assert!(!ws.join(".omp").join("mcp.json").exists());
        assert!(journal_read().is_empty());
    }

    #[test]
    fn inject_merges_and_restore_preserves_user_servers() {
        let _guard = crate::paths::HOME_ENV_LOCK.lock();
        steer_home("merge");
        let ws = temp_workspace("merge");
        std::fs::create_dir_all(ws.join(".omp")).unwrap();
        std::fs::write(
            ws.join(".omp").join("mcp.json"),
            r#"{"mcpServers":{"mine":{"type":"stdio","command":"user-tool"}}}"#,
        )
        .unwrap();
        let restore = inject_workspace_mcp(&ws, &[test_spec()])
            .unwrap()
            .expect("must inject");
        let doc = mcp_json(&ws);
        assert!(doc["mcpServers"].get("mine").is_some());
        assert!(doc["mcpServers"].get(TEST_SERVER).is_some());
        restore.restore();
        let doc = mcp_json(&ws);
        assert!(doc["mcpServers"].get("mine").is_some());
        assert!(doc["mcpServers"].get(TEST_SERVER).is_none());
    }

    #[test]
    fn user_defined_server_entry_wins_untouched() {
        let _guard = crate::paths::HOME_ENV_LOCK.lock();
        steer_home("win");
        let ws = temp_workspace("win");
        std::fs::create_dir_all(ws.join(".omp")).unwrap();
        let original = r#"{"mcpServers":{"thock-test-tool":{"type":"stdio","command":"mine"}}}"#;
        std::fs::write(ws.join(".omp").join("mcp.json"), original).unwrap();
        assert!(inject_workspace_mcp(&ws, &[test_spec()]).unwrap().is_none());
        assert_eq!(
            std::fs::read_to_string(ws.join(".omp").join("mcp.json")).unwrap(),
            original
        );
        assert!(journal_read().is_empty());
    }

    #[test]
    fn concurrent_runs_share_one_injection_by_refcount() {
        let _guard = crate::paths::HOME_ENV_LOCK.lock();
        steer_home("shared");
        let ws = temp_workspace("shared");
        let first = inject_workspace_mcp(&ws, &[test_spec()]).unwrap().unwrap();
        let second = inject_workspace_mcp(&ws, &[test_spec()]).unwrap().unwrap();
        // Two injections write the file once and leave one record.
        assert_eq!(journal_read().len(), 1);
        first.restore();
        assert!(mcp_json(&ws)["mcpServers"].get(TEST_SERVER).is_some());
        second.restore();
        assert!(!ws.join(".omp").join("mcp.json").exists());
        assert!(journal_read().is_empty());
    }

    #[test]
    fn sweep_restores_crash_leftovers() {
        let _guard = crate::paths::HOME_ENV_LOCK.lock();
        steer_home("sweep");
        let ws = temp_workspace("sweep");
        let _restore = inject_workspace_mcp(&ws, &[test_spec()]).unwrap().unwrap();
        // Simulated crash: sweep up without restore.
        sweep_mcp_injections();
        assert!(!ws.join(".omp").join("mcp.json").exists());
        assert!(journal_read().is_empty());
    }

    #[test]
    fn two_tools_share_one_file_and_restore_independently() {
        let _guard = crate::paths::HOME_ENV_LOCK.lock();
        steer_home("two-tools");
        let ws = temp_workspace("two-tools");
        // Two tools inject the same workspace file one after another: two entries, two records, each owned separately.
        let tool = inject_workspace_mcp(&ws, &[test_spec()]).unwrap().unwrap();
        let memory = inject_workspace_mcp(&ws, &[memory_spec()]).unwrap().unwrap();
        let doc = mcp_json(&ws);
        assert!(doc["mcpServers"].get(TEST_SERVER).is_some());
        assert!(doc["mcpServers"]
            .get(MEMORY_SERVER)
            .is_some());
        assert_eq!(journal_read().len(), 2);
        // Restore only the memory one: the file stays, the other entry is untouched.
        memory.restore();
        let doc = mcp_json(&ws);
        assert!(doc["mcpServers"].get(TEST_SERVER).is_some());
        assert!(doc["mcpServers"]
            .get(MEMORY_SERVER)
            .is_none());
        tool.restore();
        assert!(!ws.join(".omp").join("mcp.json").exists());
        assert!(journal_read().is_empty());
    }

    #[test]
    fn same_tool_twice_counts_as_one_entry() {
        let _guard = crate::paths::HOME_ENV_LOCK.lock();
        steer_home("two-runs");
        let ws = temp_workspace("two-runs");
        // One run mounts two tools at once: one file, two entries, two records.
        let both = inject_workspace_mcp(&ws, &[test_spec(), memory_spec()])
            .unwrap()
            .expect("must inject");
        assert_eq!(journal_read().len(), 2);
        both.restore();
        assert!(!ws.join(".omp").join("mcp.json").exists());
        assert!(journal_read().is_empty());
    }

    #[test]
    fn sweep_cleans_legacy_records_without_server_field() {
        let _guard = crate::paths::HOME_ENV_LOCK.lock();
        steer_home("legacy");
        let ws = temp_workspace("legacy");
        let path = ws.join(".omp").join("mcp.json");
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(
            &path,
            r#"{"mcpServers":{"thock-computer":{"type":"stdio","command":"x"},"mine":{"command":"y"}}}"#,
        )
        .unwrap();
        // Journal written by a build that still had computer use (no `server`).
        let journal = serde_json::json!([{ "path": path, "createdFile": false, "count": 1 }]);
        std::fs::create_dir_all(injections_path().parent().unwrap()).unwrap();
        std::fs::write(injections_path(), journal.to_string()).unwrap();
        sweep_mcp_injections();
        let doc = mcp_json(&ws);
        assert!(doc["mcpServers"].get(LEGACY_COMPUTER_USE_SERVER).is_none());
        assert!(doc["mcpServers"].get("mine").is_some());
        assert!(journal_read().is_empty());
    }
}
