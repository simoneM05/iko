//! Reading, redaction and safe writing of MCP config sources.
//!
//! Sources and scopes mirror the two CLIs' native files:
//! - Claude `~/.claude.json` top-level `mcpServers` (user) and
//!   `projects.<workspace>.mcpServers` (local): both read-only;
//! - Claude workspace `.mcp.json` (project): enabled/disabled via `.claude/settings.local.json`
//!   `enabledMcpjsonServers` / `disabledMcpjsonServers`;
//! - Codex `$CODEX_HOME/config.toml` and workspace `.codex/config.toml`
//!   `[mcp_servers.<name>] enabled`: the field is changed directly.
//!
//! Writes never rebuild the whole file: TOML goes through toml_edit (keeps comments and unrelated fields), JSON
//! through serde_json's preserve_order (keeps key order), then `settings::atomic_write`
//! replaces atomically. Every write first compares a content hash and refuses to overwrite external changes.

use super::probe::ProbeTarget;
use super::sources::{
    probe_target_from_json, probe_target_from_toml, source_spec, SourceSpec, CLAUDE_FIELDS,
    CODEX_FIELDS,
    SOURCE_CLAUDE_LOCAL, SOURCE_CLAUDE_PROJECT, SOURCE_CLAUDE_USER, SOURCE_CODEX_PROJECT,
    SOURCE_CODEX_USER, REASON_NEEDS_WORKSPACE,
};
use super::write_target::project_toggle_file;
use super::{parse_json, McpConfigEntry, McpConfigSection, McpError, McpSourceError, WRITE_LOCK};
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use toml_edit::{value as toml_value, DocumentMut};

pub fn file_hash(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    format!("{:x}", hasher.finalize())
}

/// Version of a single JSON server definition (same algorithm as `McpConfigEntry::entry_version`).
pub fn json_entry_version(spec: &Map<String, Value>) -> String {
    file_hash(serde_json::to_string(spec).unwrap_or_default().as_bytes())
}

/// Version of a single TOML server table (same algorithm as `McpConfigEntry::entry_version`).
pub fn toml_entry_version(item: &toml_edit::Item) -> String {
    file_hash(item.to_string().as_bytes())
}

fn read_bytes(path: &Path) -> Result<Vec<u8>, McpError> {
    std::fs::read(path).map_err(|error| McpError::from_io(error, path))
}

pub fn read_text(path: &Path) -> Result<String, McpError> {
    let bytes = read_bytes(path)?;
    String::from_utf8(bytes)
        .map_err(|error| McpError::format(format!("{}: invalid UTF-8: {error}", path.display())))
}

/// User-level Claude config: `CLAUDE_CONFIG_DIR` overrides the default directory, including on first creation.
pub fn claude_user_config_path() -> PathBuf {
    if let Some(dir) = std::env::var_os("CLAUDE_CONFIG_DIR").filter(|value| !value.is_empty()) {
        return PathBuf::from(dir).join(".claude.json");
    }
    crate::paths::home_dir().join(".claude.json")
}

pub fn codex_user_config_path() -> PathBuf {
    crate::engine::codex_home().join("config.toml")
}

pub fn claude_project_config_path(workspace: &Path) -> PathBuf {
    workspace.join(".mcp.json")
}
pub(super) fn claude_project_settings_path(workspace: &Path) -> PathBuf {
    workspace.join(".claude").join("settings.local.json")
}
pub fn codex_project_config_path(workspace: &Path) -> PathBuf {
    workspace.join(".codex").join("config.toml")
}

// ===== Reading and parsing =====

/// Claude / Codex source file list (including preferred paths not created yet).
pub(super) fn engine_source_infos(
    engine: &str,
    workspace: Option<&str>,
) -> Vec<super::McpSourceInfo> {
    let info = |source: &str, path: PathBuf| {
        super::crud::source_info(source, &path, workspace)
    };
    match engine {
        "claude" => {
            let user_path = claude_user_config_path();
            let mut sources = vec![
                info(SOURCE_CLAUDE_USER, user_path.clone()),
                info(SOURCE_CLAUDE_LOCAL, user_path),
            ];
            if let Some(workspace) = workspace {
                sources.push(info(
                    SOURCE_CLAUDE_PROJECT,
                    claude_project_config_path(Path::new(workspace)),
                ));
            }
            sources
        }
        "codex" => {
            let mut sources = vec![info(SOURCE_CODEX_USER, codex_user_config_path())];
            if let Some(workspace) = workspace {
                sources.push(info(
                    SOURCE_CODEX_PROJECT,
                    codex_project_config_path(Path::new(workspace)),
                ));
            }
            sources
        }
        _ => Vec::new(),
    }
}

/// For connection checks: re-read the config for the raw entry (not redacted, used only in this backend).
pub(super) fn probe_target(
    source: &str,
    name: &str,
    workspace: Option<&str>,
    // Connection checks include Codex's env-var headers; on-demand launch uses the static definition.
    env_headers: bool,
) -> Result<ProbeTarget, McpError> {
    let missing = || McpError::not_found(format!("MCP server \"{name}\" not found in the config file"));
    match source {
        SOURCE_CLAUDE_USER | SOURCE_CLAUDE_LOCAL => {
            let path = claude_user_config_path();
            let raw = read_text(&path)?;
            let root = parse_json(&raw, &path.to_string_lossy())?;
            let servers = if source == SOURCE_CLAUDE_USER {
                root.get("mcpServers")
            } else {
                let workspace = require_workspace(workspace)?;
                root.get("projects")
                    .and_then(Value::as_object)
                    .and_then(|projects| project_entry(projects, workspace))
                    .and_then(|entry| entry.get("mcpServers"))
            };
            let object = servers
                .and_then(Value::as_object)
                .and_then(|servers| servers.get(name))
                .and_then(Value::as_object)
                .ok_or_else(missing)?;
            Ok(probe_target_from_json(object, false, CLAUDE_FIELDS))
        }
        SOURCE_CLAUDE_PROJECT => {
            let workspace = require_workspace(workspace)?;
            let path = claude_project_config_path(Path::new(workspace));
            let raw = read_text(&path)?;
            let root = parse_json(&raw, &path.to_string_lossy())?;
            let object = root
                .get("mcpServers")
                .and_then(Value::as_object)
                .and_then(|servers| servers.get(name))
                .and_then(Value::as_object)
                .ok_or_else(missing)?;
            Ok(probe_target_from_json(object, false, CLAUDE_FIELDS))
        }
        SOURCE_CODEX_USER | SOURCE_CODEX_PROJECT => {
            let path = if source == SOURCE_CODEX_USER {
                codex_user_config_path()
            } else {
                let workspace = require_workspace(workspace)?;
                codex_project_config_path(Path::new(workspace))
            };
            let raw = read_text(&path)?;
            let document = raw.parse::<DocumentMut>().map_err(|error| {
                McpError::format(format!("{}: invalid TOML: {error}", path.display()))
            })?;
            let table = document
                .get("mcp_servers")
                .and_then(|item| item.as_table_like())
                .and_then(|servers| servers.get(name))
                .and_then(|item| item.as_table_like())
                .ok_or_else(missing)?;
            let mut target = probe_target_from_toml(table, CODEX_FIELDS);
            if env_headers {
                target.headers = codex_http_headers(table);
            }
            Ok(target)
        }
        _ => super::sources::probe_target(source, name, workspace),
    }
}

pub fn read_config_entries(workspace: Option<&str>) -> McpConfigSection {
    let mut section = McpConfigSection {
        entries: Vec::new(),
        errors: Vec::new(),
    };

    let claude_user_path = claude_user_config_path();
    if claude_user_path.is_file() {
        match read_claude_json(&claude_user_path, workspace) {
            Ok(mut entries) => section.entries.append(&mut entries),
            Err(error) => section.errors.push(McpSourceError {
                source: SOURCE_CLAUDE_USER.to_string(),
                path: claude_user_path.to_string_lossy().into_owned(),
                message: error.message,
            }),
        }
    }

    if let Some(workspace) = workspace {
        let workspace_path = PathBuf::from(workspace);
        let project_path = claude_project_config_path(&workspace_path);
        if project_path.is_file() {
            match read_claude_project(&workspace_path) {
                Ok(mut entries) => section.entries.append(&mut entries),
                Err(error) => section.errors.push(McpSourceError {
                    source: SOURCE_CLAUDE_PROJECT.to_string(),
                    path: project_path.to_string_lossy().into_owned(),
                    message: error.message,
                }),
            }
        }
    }

    let codex_user_path = codex_user_config_path();
    if codex_user_path.is_file() {
        match read_codex_toml(&codex_user_path, SOURCE_CODEX_USER) {
            Ok(mut entries) => section.entries.append(&mut entries),
            Err(error) => section.errors.push(McpSourceError {
                source: SOURCE_CODEX_USER.to_string(),
                path: codex_user_path.to_string_lossy().into_owned(),
                message: error.message,
            }),
        }
    }

    if let Some(workspace) = workspace {
        let project_path = codex_project_config_path(Path::new(workspace));
        if project_path.is_file() {
            match read_codex_toml(&project_path, SOURCE_CODEX_PROJECT) {
                Ok(mut entries) => section.entries.append(&mut entries),
                Err(error) => section.errors.push(McpSourceError {
                    source: SOURCE_CODEX_PROJECT.to_string(),
                    path: project_path.to_string_lossy().into_owned(),
                    message: error.message,
                }),
            }
        }
    }

    section
}

/// `~/.claude.json`: top-level user servers + the current workspace's local servers. Disabled state comes from
/// `projects[<workspace>].disabledMcpServers` (Claude Code TUI's "Disable (this project)"
/// writes exactly this key; cross-checked with `claude mcp list`: the list shows ⊘ Disabled).
pub fn read_claude_json(
    path: &Path,
    workspace: Option<&str>,
) -> Result<Vec<McpConfigEntry>, McpError> {
    let raw = read_text(path)?;
    let version = file_hash(raw.as_bytes());
    let root = parse_json(&raw, &path.to_string_lossy())?;
    let project = workspace.and_then(|workspace| {
        root.get("projects")
            .and_then(Value::as_object)
            .and_then(|projects| project_entry(projects, workspace))
    });
    let project_disabled = disabled_names(project.and_then(|entry| entry.get("disabledMcpServers")));
    let mut entries = parse_claude_servers(
        root.get("mcpServers"),
        path,
        SOURCE_CLAUDE_USER,
        &version,
        &[],
        &project_disabled,
        workspace.is_some(),
    )?;
    // local scope: projects[<workspace>].mcpServers, belongs only to the current workspace.
    if let Some(entry) = project {
        let mut local = parse_claude_servers(
            entry.get("mcpServers"),
            path,
            SOURCE_CLAUDE_LOCAL,
            &version,
            &[],
            &project_disabled,
            true,
        )?;
        entries.append(&mut local);
    }
    Ok(entries)
}

/// The project key may be a normalized path (Claude Code keys by realpath): look up as-is first,
/// then try canonicalize, so symlinked paths still find the local config.
fn project_entry<'a>(projects: &'a Map<String, Value>, workspace: &str) -> Option<&'a Value> {
    workspace_key(projects, workspace).and_then(|key| projects.get(&key))
}

fn disabled_names(value: Option<&Value>) -> Vec<String> {
    value
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(Value::as_str)
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default()
}

/// Workspace `.mcp.json`: project servers; enabled state comes from the approval lists in `.claude/settings.local.json`
/// and the project disabled list in `.claude.json`.
pub fn read_claude_project(workspace: &Path) -> Result<Vec<McpConfigEntry>, McpError> {
    let path = claude_project_config_path(workspace);
    let raw = read_text(&path)?;
    let version = file_hash(raw.as_bytes());
    let root = parse_json(&raw, &path.to_string_lossy())?;
    let settings_path = claude_project_settings_path(workspace);
    let settings = read_approval_lists(&settings_path)?;
    let disabled = read_project_disabled(&claude_user_config_path(), workspace);
    parse_claude_servers(
        root.get("mcpServers"),
        &path,
        SOURCE_CLAUDE_PROJECT,
        &version,
        &settings,
        &disabled,
        true,
    )
}

/// This workspace's `disabledMcpServers` in `.claude.json` (empty list if unreadable).
fn read_project_disabled(claude_json_path: &Path, workspace: &Path) -> Vec<String> {
    let Some(workspace) = workspace.to_str() else {
        return Vec::new();
    };
    let Ok(raw) = read_text(claude_json_path) else {
        return Vec::new();
    };
    let Ok(root) = parse_json(&raw, &claude_json_path.to_string_lossy()) else {
        return Vec::new();
    };
    root.get("projects")
        .and_then(Value::as_object)
        .and_then(|projects| project_entry(projects, workspace))
        .map(|entry| disabled_names(entry.get("disabledMcpServers")))
        .unwrap_or_default()
}

#[allow(clippy::too_many_arguments)]
fn parse_claude_servers(
    servers: Option<&Value>,
    path: &Path,
    source: &str,
    version: &str,
    approval: &[Value],
    project_disabled: &[String],
    has_workspace: bool,
) -> Result<Vec<McpConfigEntry>, McpError> {
    let spec = source_spec(source).ok_or_else(|| McpError::internal("unknown MCP source"))?;
    let mut entries = Vec::new();
    let Some(Value::Object(servers)) = servers else {
        // Missing or not an object: no entries to show, and not file corruption either (other keys still usable).
        return Ok(entries);
    };
    let disabled_list = approval.get(1);
    let listed = |list: Option<&Value>, name: &str| {
        list.and_then(Value::as_array)
            .map(|items| items.iter().any(|item| item.as_str() == Some(name)))
            .unwrap_or(false)
    };
    for (name, raw_spec) in servers {
        if name.trim().is_empty() {
            continue;
        }
        let Some(spec_object) = raw_spec.as_object() else {
            continue;
        };
        // The disabled list wins; unlisted servers keep Claude Code's project server default (available);
        // neither `enableAllProjectMcpServers` nor the explicit enable list changes that. The project key's
        // `disabledMcpServers` applies to every scope (the TUI's "Disable (this project)").
        let enabled = if project_disabled.iter().any(|item| item == name) {
            false
        } else if source == SOURCE_CLAUDE_PROJECT {
            !listed(disabled_list, name)
        } else {
            true
        };
        let mut entry = build_entry(&spec, name, path, version, enabled, spec_object);
        // User / local scope toggles write a per-project list: no workspace means nowhere to write.
        if matches!(source, SOURCE_CLAUDE_USER | SOURCE_CLAUDE_LOCAL) && !has_workspace {
            entry.writable = false;
            entry.readonly_reason_code = Some(REASON_NEEDS_WORKSPACE.to_string());
        }
        entries.push(entry);
    }
    Ok(entries)
}

fn build_entry(
    spec: &SourceSpec,
    name: &str,
    path: &Path,
    version: &str,
    enabled: bool,
    spec_object: &Map<String, Value>,
) -> McpConfigEntry {
    let transport = spec_object
        .get("type")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string);
    let command = spec_object
        .get("command")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string);
    let url = spec_object
        .get("url")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(redact_url);
    let args_count = spec_object
        .get("args")
        .and_then(Value::as_array)
        .map(|items| items.len())
        .unwrap_or(0);
    let env_keys = object_keys(spec_object.get("env"));
    let header_keys = object_keys(spec_object.get("headers"));
    McpConfigEntry {
        id: format!("{}:{}", spec.id, name),
        engine: spec.engine.to_string(),
        name: name.to_string(),
        source: spec.id.to_string(),
        scope: spec.scope.to_string(),
        workspace_file: super::source_in_workspace(spec.id),
        path: path.to_string_lossy().into_owned(),
        format: "json".to_string(),
        enabled,
        transport,
        command,
        args_count,
        url,
        env_keys,
        header_keys,
        writable: spec.writable,
        readonly_reason: spec.readonly_reason.map(str::to_string),
        readonly_reason_code: spec.readonly_reason_code.map(str::to_string),
        version: version.to_string(),
        entry_version: json_entry_version(spec_object),
        launch_mode: super::launch::EAGER.to_string(),
        launch_mode_unsupported: None,
        ..McpConfigEntry::default()
    }
}

pub(super) fn object_keys(value: Option<&Value>) -> Vec<String> {
    let mut keys: Vec<String> = value
        .and_then(Value::as_object)
        .map(|object| object.keys().cloned().collect())
        .unwrap_or_default();
    keys.sort();
    keys
}

/// Codex HTTP headers are not called `headers`: static values are in `http_headers`, env-sourced values
/// in `env_http_headers` (header name -> var name), and `bearer_token_env_var` names the var holding
/// the Bearer token. The latter two become `${VAR}` placeholders, reusing the probe's existing expansion rules
/// (entries from workspace files are not expanded; the placeholder is sent verbatim). Returns key/value pairs sorted and deduped by header name.
pub(super) fn codex_http_headers(table: &dyn toml_edit::TableLike) -> Vec<(String, String)> {
    let strings = |key: &str| -> Vec<(String, String)> {
        table
            .get(key)
            .and_then(|item| item.as_table_like())
            .map(|map| {
                map.iter()
                    .filter_map(|(name, item)| {
                        item.as_str().map(|value| (name.to_string(), value.to_string()))
                    })
                    .collect()
            })
            .unwrap_or_default()
    };
    let mut headers = strings("http_headers");
    for (name, var) in strings("env_http_headers") {
        headers.push((name, format!("${{{var}}}")));
    }
    if let Some(var) = table
        .get("bearer_token_env_var")
        .and_then(|item| item.as_str())
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        headers.push(("Authorization".to_string(), format!("Bearer ${{{var}}}")));
    }
    headers.sort_by(|a, b| a.0.to_lowercase().cmp(&b.0.to_lowercase()));
    headers.dedup_by(|a, b| a.0.eq_ignore_ascii_case(&b.0));
    headers
}

pub fn read_codex_toml(path: &Path, source: &str) -> Result<Vec<McpConfigEntry>, McpError> {
    let spec = source_spec(source).ok_or_else(|| McpError::internal("unknown MCP source"))?;
    let raw = read_text(path)?;
    let version = file_hash(raw.as_bytes());
    let document = raw
        .parse::<DocumentMut>()
        .map_err(|error| McpError::format(format!("{}: invalid TOML: {error}", path.display())))?;
    let mut entries = Vec::new();
    let Some(servers) = document
        .get("mcp_servers")
        .and_then(|item| item.as_table_like())
    else {
        return Ok(entries);
    };
    for (name, item) in servers.iter() {
        if name.trim().is_empty() {
            continue;
        }
        let Some(table) = item.as_table_like() else {
            continue;
        };
        let enabled = table
            .get("enabled")
            .and_then(|item| item.as_bool())
            .unwrap_or(true);
        let command = table
            .get("command")
            .and_then(|item| item.as_str())
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_string);
        let url = table
            .get("url")
            .and_then(|item| item.as_str())
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(redact_url);
        let transport = match (command.is_some(), url.is_some()) {
            (true, false) => Some("stdio".to_owned()),
            (false, true) => Some("http".to_owned()),
            _ => None,
        };
        let args_count = table
            .get("args")
            .and_then(|item| item.as_array())
            .map(|items| items.len())
            .unwrap_or(0);
        let env_keys: Vec<String> = table
            .get("env")
            .and_then(|item| item.as_table_like())
            .map(|table| table.iter().map(|(key, _)| key.to_string()).collect())
            .unwrap_or_default();
        let mut entry = McpConfigEntry {
            id: format!("{}:{}", spec.id, name),
            engine: spec.engine.to_string(),
            name: name.to_string(),
            source: spec.id.to_string(),
            scope: spec.scope.to_string(),
            workspace_file: super::source_in_workspace(spec.id),
            path: path.to_string_lossy().into_owned(),
            format: "toml".to_string(),
            enabled,
            transport,
            command,
            args_count,
            url,
            env_keys,
            header_keys: codex_http_headers(table)
                .into_iter()
                .map(|(key, _)| key)
                .collect(),
            writable: spec.writable,
            readonly_reason: spec.readonly_reason.map(str::to_string),
            readonly_reason_code: spec.readonly_reason_code.map(str::to_string),
            version: version.clone(),
            entry_version: toml_entry_version(item),
            launch_mode: super::launch::EAGER.to_string(),
            launch_mode_unsupported: None,
            ..McpConfigEntry::default()
        };
        entry.env_keys.sort();
        entries.push(entry);
    }
    Ok(entries)
}

// ===== Redaction =====

/// Whether a key name is a sensitive credential (case-insensitive, matches words like `key`/`token`/`secret`
/// or forms with a `_`/`-` prefix/suffix).
pub(super) fn is_sensitive_key(key: &str) -> bool {
    const SENSITIVE: [&str; 16] = [
        "key",
        "apikey",
        "api_key",
        "api-key",
        "token",
        "access_token",
        "auth",
        "authorization",
        "password",
        "passwd",
        "secret",
        "client_secret",
        "credential",
        "credentials",
        "signature",
        "sig",
    ];
    let lowered = key.to_lowercase();
    if SENSITIVE.contains(&lowered.as_str()) {
        return true;
    }
    SENSITIVE.iter().any(|needle| {
        lowered
            .strip_suffix(needle)
            .map(|prefix| prefix.ends_with('_') || prefix.ends_with('-') || prefix.ends_with('.'))
            .unwrap_or(false)
    })
}

/// Default URL redaction: strip userinfo, replace sensitive query parameter values with `***`.
/// On parse failure conservatively wipe the whole query string, keeping only origin + path.
pub(super) fn redact_url(raw: &str) -> String {
    match reqwest::Url::parse(raw) {
        Ok(url) => {
            let mut url = url;
            let user = if url.username().is_empty() {
                None
            } else {
                Some("***")
            };
            let password = url.password().map(|_| "***".to_string());
            let _ = url.set_username(user.unwrap_or(""));
            if let Some(password) = password {
                let _ = url.set_password(Some(&password));
            }
            let pairs: Vec<(String, String)> = url
                .query_pairs()
                .map(|(key, value)| {
                    if is_sensitive_key(&key) {
                        (key.into_owned(), "***".to_string())
                    } else {
                        (key.into_owned(), value.into_owned())
                    }
                })
                .collect();
            if !pairs.is_empty() {
                let mut serializer = url.query_pairs_mut();
                serializer.clear();
                for (key, value) in pairs {
                    serializer.append_pair(&key, &value);
                }
                drop(serializer);
            }
            url.to_string()
        }
        Err(_) => match raw.split_once('?') {
            Some((head, _)) => format!("{head}?***"),
            None => raw.to_string(),
        },
    }
}

// ===== Writing =====

pub(super) fn write_enabled(
    entry_id: &str,
    enabled: bool,
    expected_version: &str,
    workspace: Option<&str>,
) -> Result<McpConfigEntry, McpError> {
    let (source, name) = entry_id
        .split_once(':')
        .ok_or_else(|| McpError::invalid("invalid MCP entry id"))?;
    let spec = source_spec(source).ok_or_else(|| McpError::invalid("unknown MCP source"))?;
    if !spec.writable {
        return Err(McpError::new(
            "readonly",
            spec.readonly_reason
                .or(spec.readonly_reason_code)
                .unwrap_or("this MCP source is read-only"),
        ));
    }
    let name = super::sources::entry_name_for_source(source, name);
    if name.trim().is_empty() {
        return Err(McpError::invalid("MCP server name must not be empty"));
    }

    // New engine sources take WRITE_LOCK themselves in sources::write_enabled; the lock is not reentrant,
    // so taking it first and handing off would hang the grok / opencode / omp toggles forever.
    if !matches!(
        source,
        SOURCE_CODEX_USER
            | SOURCE_CODEX_PROJECT
            | SOURCE_CLAUDE_PROJECT
            | SOURCE_CLAUDE_USER
            | SOURCE_CLAUDE_LOCAL
    ) {
        return super::sources::write_enabled(source, name, enabled, expected_version, workspace);
    }
    let _guard = WRITE_LOCK.lock();
    match source {
        SOURCE_CODEX_USER => {
            let path = codex_user_config_path();
            set_codex_enabled_in(&path, name, enabled, expected_version, false)?;
            reread_entry(&path, source, name, None)
        }
        SOURCE_CODEX_PROJECT => {
            let workspace = Path::new(require_workspace(workspace)?);
            let path = project_toggle_file(source, workspace)?;
            set_codex_enabled_in(&path, name, enabled, expected_version, true)?;
            reread_entry(&path, source, name, Some(workspace))
        }
        SOURCE_CLAUDE_PROJECT => {
            let workspace = require_workspace(workspace)?;
            let workspace_path = Path::new(workspace);
            let config_path = claude_project_config_path(workspace_path);
            let settings_path = project_toggle_file(source, workspace_path)?;
            set_claude_project_enabled(
                &config_path,
                &settings_path,
                name,
                enabled,
                expected_version,
            )?;
            reread_entry(&config_path, source, name, Some(workspace_path))
        }
        SOURCE_CLAUDE_USER | SOURCE_CLAUDE_LOCAL => {
            let workspace = require_workspace(workspace)?;
            let path = claude_user_config_path();
            set_claude_disabled_in(&path, workspace, name, enabled, expected_version)?;
            reread_entry(&path, source, name, Some(Path::new(workspace)))
        }
        _ => unreachable!("new-engine sources returned above"),
    }
}

fn require_workspace(workspace: Option<&str>) -> Result<&str, McpError> {
    workspace
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| McpError::invalid("a workspace is required for project-scoped MCP config"))
}

fn reread_entry(
    config_path: &Path,
    source: &str,
    name: &str,
    workspace: Option<&Path>,
) -> Result<McpConfigEntry, McpError> {
    let entries = if config_path
        .extension()
        .map(|ext| ext.eq_ignore_ascii_case("toml"))
        .unwrap_or(false)
    {
        read_codex_toml(config_path, source)?
    } else if matches!(source, SOURCE_CLAUDE_USER | SOURCE_CLAUDE_LOCAL) {
        // `.claude.json`: writes the project disabled list, reads back both user + local scopes.
        read_claude_json(
            config_path,
            workspace.and_then(|path| path.to_str()),
        )?
    } else {
        let raw = read_text(config_path)?;
        let version = file_hash(raw.as_bytes());
        let root = parse_json(&raw, &config_path.to_string_lossy())?;
        if root
            .get("mcpServers")
            .and_then(Value::as_object)
            .map(|servers| servers.contains_key(name))
            .unwrap_or(false)
        {
            let settings_path = config_path
                .parent()
                .map(|workspace| workspace.join(".claude").join("settings.local.json"));
            let settings = settings_path
                .as_deref()
                .map(read_approval_lists)
                .transpose()?
                .unwrap_or_default();
            parse_claude_servers(
                root.get("mcpServers"),
                config_path,
                source,
                &version,
                &settings,
                &[],
                true,
            )?
        } else {
            Vec::new()
        }
    };
    entries
        .into_iter()
        .find(|entry| entry.name == name && entry.source == source)
        .ok_or_else(|| McpError::not_found(format!("MCP server \"{name}\" not found after write")))
}

/// Read the three approval fields from Claude project settings, returning `[enabled, disabled, enableAll]`.
fn read_approval_lists(path: &Path) -> Result<Vec<Value>, McpError> {
    if !path.is_file() {
        return Ok(vec![Value::Null, Value::Null, Value::Bool(false)]);
    }
    let raw = read_text(path)?;
    let root = parse_json(&raw, &path.to_string_lossy())?;
    Ok(vec![
        root.get("enabledMcpjsonServers")
            .cloned()
            .unwrap_or(Value::Null),
        root.get("disabledMcpjsonServers")
            .cloned()
            .unwrap_or(Value::Null),
        root.get("enableAllProjectMcpServers")
            .cloned()
            .unwrap_or(Value::Bool(false)),
    ])
}

pub(super) fn validate_claude_project_approvals(workspace: &Path) -> Result<(), McpError> {
    read_approval_lists(&claude_project_settings_path(workspace)).map(|_| ())
}

/// Codex: `[mcp_servers.<name>] enabled = <bool>`. Missing table / missing server
/// both return not_found; never creates a server or a table.
fn set_codex_enabled_in(
    path: &Path,
    name: &str,
    enabled: bool,
    expected_version: &str,
    project_file: bool,
) -> Result<(), McpError> {
    let raw = read_text(path)?;
    let current = file_hash(raw.as_bytes());
    if !expected_version.is_empty() && current != expected_version {
        return Err(McpError::conflict("The config file was changed externally; refresh and try again"));
    }
    let mut document = raw
        .parse::<DocumentMut>()
        .map_err(|error| McpError::format(format!("{}: invalid TOML: {error}", path.display())))?;
    let Some(servers) = document
        .get_mut("mcp_servers")
        .and_then(|item| item.as_table_like_mut())
    else {
        return Err(McpError::not_found("The config file has no mcp_servers table"));
    };
    let Some(server) = servers
        .get_mut(name)
        .and_then(|item| item.as_table_like_mut())
    else {
        return Err(McpError::not_found(format!(
            "MCP server \"{name}\" not found in the config file"
        )));
    };
    server.insert("enabled", toml_value(enabled));
    let write = if project_file {
        crate::settings::atomic_replace
    } else {
        crate::settings::atomic_write
    };
    write(path, &document.to_string()).map_err(McpError::internal)
}

/// Claude user / local scope toggle: write this project's `disabledMcpServers` list in `~/.claude.json`
/// (the same switch as Claude Code TUI's "Disable (this project)";
/// cross-checked with `claude mcp list`: the list shows µDisable). The server definition itself is untouched;
/// a missing project record is not created (the user may never have started the CLI in that directory).
fn set_claude_disabled_in(
    path: &Path,
    workspace: &str,
    name: &str,
    enabled: bool,
    expected_version: &str,
) -> Result<(), McpError> {
    let raw = read_text(path)?;
    let current = file_hash(raw.as_bytes());
    if !expected_version.is_empty() && current != expected_version {
        return Err(McpError::conflict("The config file was changed externally; refresh and try again"));
    }
    let mut root = parse_json(&raw, &path.to_string_lossy())?;
    let exists = root
        .get("mcpServers")
        .and_then(Value::as_object)
        .map(|servers| servers.contains_key(name))
        .unwrap_or(false)
        || root
            .get("projects")
            .and_then(Value::as_object)
            .and_then(|projects| project_entry(projects, workspace))
            .and_then(|entry| entry.get("mcpServers"))
            .and_then(Value::as_object)
            .map(|servers| servers.contains_key(name))
            .unwrap_or(false);
    if !exists {
        return Err(McpError::not_found(format!(
            "MCP server \"{name}\" not found in the config file"
        )));
    }
    let projects = root
        .get_mut("projects")
        .and_then(Value::as_object_mut)
        .ok_or_else(|| McpError::not_found("The config file has no entry for this project; nothing changed"))?;
    let key = workspace_key(projects, workspace)
        .ok_or_else(|| McpError::not_found("The config file has no entry for this project; nothing changed"))?;
    let project = projects
        .get_mut(&key)
        .and_then(Value::as_object_mut)
        .ok_or_else(|| McpError::format("The projects entry is not an object; nothing changed"))?;
    let mut disabled = match project.get("disabledMcpServers") {
        None => Vec::new(),
        Some(Value::Array(items)) => items
            .iter()
            .filter_map(Value::as_str)
            .map(str::to_string)
            .collect(),
        Some(_) => {
            return Err(McpError::format(
                "disabledMcpServers is not an array; nothing changed",
            ))
        }
    };
    disabled.retain(|item| item != name);
    if !enabled {
        disabled.push(name.to_string());
    }
    if disabled.is_empty() {
        project.remove("disabledMcpServers");
    } else {
        project.insert(
            "disabledMcpServers".to_string(),
            Value::Array(disabled.into_iter().map(Value::String).collect()),
        );
    }
    let mut text = serde_json::to_string_pretty(&root)
        .map_err(|error| McpError::internal(error.to_string()))?;
    text.push('\n');
    crate::settings::atomic_write(path, &text).map_err(McpError::internal)
}

/// Find the key in `projects` matching `workspace` (returns the key as written in the file, not renamed on write-back).
/// The two sides spell it differently: Claude Code on Windows stores `S:/a/b`, while the workspace passed by this app after
/// `ensure_allowed` normalization is `\\?\S:\a\b`. Before comparing, strip the `\\?\` prefix, turn separators
/// into `/`, drop trailing separators, and ignore case on Windows; if still no match, fall back to canonicalize
/// (symlinks).
pub(super) fn workspace_key(projects: &Map<String, Value>, workspace: &str) -> Option<String> {
    if projects.contains_key(workspace) {
        return Some(workspace.to_string());
    }
    let find = |target: &str| {
        let wanted = comparable_path(target);
        projects.keys().find(|key| comparable_path(key) == wanted).cloned()
    };
    find(workspace).or_else(|| {
        let canonical = std::fs::canonicalize(workspace).ok()?;
        find(&canonical.to_string_lossy())
    })
}

/// Path form used only for comparison: never written to disk or back.
fn comparable_path(path: &str) -> String {
    let normalized = claude_workspace_path(path);
    let trimmed = normalized.trim_end_matches('/');
    let trimmed = if trimmed.is_empty() { normalized.as_str() } else { trimmed };
    if cfg!(windows) { trimmed.to_lowercase() } else { trimmed.to_string() }
}

pub(super) fn claude_workspace_path(path: &str) -> String {
    let path = path
        .strip_prefix(r"\\?\UNC\")
        .map(|rest| format!(r"\\{rest}"))
        .unwrap_or_else(|| path.strip_prefix(r"\\?\").unwrap_or(path).to_string());
    path.replace('\\', "/")
}

/// Claude project level: the server definition stays in `.mcp.json`; toggles are written to
/// the enabled/disabled lists in `.claude/settings.local.json` (a personal file;
/// the team-shared `settings.json` is not changed).
fn set_claude_project_enabled(
    config_path: &Path,
    settings_path: &Path,
    name: &str,
    enabled: bool,
    expected_version: &str,
) -> Result<(), McpError> {
    let raw = read_text(config_path)?;
    let current = file_hash(raw.as_bytes());
    if !expected_version.is_empty() && current != expected_version {
        return Err(McpError::conflict("The config file was changed externally; refresh and try again"));
    }
    let root = parse_json(&raw, &config_path.to_string_lossy())?;
    let exists = root
        .get("mcpServers")
        .and_then(Value::as_object)
        .map(|servers| servers.contains_key(name))
        .unwrap_or(false);
    if !exists {
        return Err(McpError::not_found(format!(
            "MCP server \"{name}\" not found in the config file"
        )));
    }

    let mut settings: Value = if settings_path.is_file() {
        let settings_raw = read_text(settings_path)?;
        parse_json(&settings_raw, &settings_path.to_string_lossy())?
    } else {
        Value::Object(Map::new())
    };
    let object = settings
        .as_object_mut()
        .ok_or_else(|| McpError::format("The settings.local.json root is not an object"))?;

    let list = |key: &str| -> Result<Vec<String>, McpError> {
        match object.get(key) {
            None => Ok(Vec::new()),
            Some(Value::Array(items)) => Ok(items
                .iter()
                .filter_map(Value::as_str)
                .map(str::to_string)
                .collect()),
            Some(_) => Err(McpError::format(format!("{key} is not an array; nothing changed"))),
        }
    };
    let mut enabled_list = list("enabledMcpjsonServers")?;
    let mut disabled_list = list("disabledMcpjsonServers")?;
    enabled_list.retain(|item| item != name);
    disabled_list.retain(|item| item != name);
    if enabled {
        enabled_list.push(name.to_string());
    } else {
        disabled_list.push(name.to_string());
    }
    let write_list = |object: &mut Map<String, Value>, key: &str, items: Vec<String>| {
        if items.is_empty() {
            object.remove(key);
        } else {
            object.insert(
                key.to_string(),
                Value::Array(items.into_iter().map(Value::String).collect()),
            );
        }
    };
    write_list(object, "enabledMcpjsonServers", enabled_list);
    write_list(object, "disabledMcpjsonServers", disabled_list);

    if let Some(parent) = settings_path.parent() {
        std::fs::create_dir_all(parent).map_err(|error| McpError::from_io(error, parent))?;
    }
    let mut text = serde_json::to_string_pretty(&settings)
        .map_err(|error| McpError::internal(error.to_string()))?;
    text.push('\n');
    crate::settings::atomic_replace(settings_path, &text).map_err(McpError::internal)
}

#[cfg(test)]
mod tests {
    use super::*;

    struct TempDir(PathBuf);
    impl TempDir {
        fn new(tag: &str) -> Self {
            let path =
                std::env::temp_dir().join(format!("thock-mcp-test-{}-{tag}", std::process::id()));
            let _ = std::fs::remove_dir_all(&path);
            std::fs::create_dir_all(&path).unwrap();
            Self(path)
        }
        fn path(&self) -> &Path {
            &self.0
        }
    }
    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn redacts_sensitive_url_parts() {
        assert_eq!(
            redact_url("https://user:pass@example.com/mcp?api_key=abc&x=1"),
            "https://***:***@example.com/mcp?api_key=***&x=1"
        );
        assert_eq!(
            redact_url("https://example.com/mcp?token=abc"),
            "https://example.com/mcp?token=***"
        );
        // No query string → unchanged.
        assert_eq!(
            redact_url("https://example.com/mcp"),
            "https://example.com/mcp"
        );
        // Not a URL: conservatively wipe the query string.
        assert_eq!(redact_url("not a url?token=abc"), "not a url?***");
    }

    #[test]
    fn sensitive_key_detection() {
        for key in [
            "API_KEY",
            "apiKey",
            "access_token",
            "MY_SECRET",
            "auth-token",
            "password",
            "Authorization",
        ] {
            assert!(is_sensitive_key(key), "{key} should be sensitive");
        }
        for key in ["path", "url", "command", "user", "secretary"] {
            assert!(!is_sensitive_key(key), "{key} should not be sensitive");
        }
    }

    #[test]
    fn codex_toml_roundtrip_preserves_comments_and_unrelated_fields() {
        let dir = TempDir::new("codex-toggle");
        let path = dir.path().join("config.toml");
        std::fs::write(
            &path,
            "# keep me\ntop_level = 1\n\n[mcp_servers.alpha]\ncommand = \"npx\"\nargs = [\"-y\", \"pkg\"]\nenv = { API_KEY = \"secret\", PLAIN = \"x\" }\n\n[other]\nvalue = true\n",
        )
        .unwrap();
        let version = file_hash(&std::fs::read(&path).unwrap());

        let before = read_codex_toml(&path, SOURCE_CODEX_USER).unwrap();
        assert_eq!(before.len(), 1);
        assert!(before[0].enabled);
        assert_eq!(before[0].env_keys, vec!["API_KEY", "PLAIN"]);
        assert_eq!(before[0].args_count, 2);

        set_codex_enabled_in(&path, "alpha", false, &version, false).unwrap();
        let raw = std::fs::read_to_string(&path).unwrap();
        assert!(raw.contains("# keep me"), "comment preserved: {raw}");
        assert!(raw.contains("top_level = 1"));
        assert!(raw.contains("[other]"));
        let disabled = read_codex_toml(&path, SOURCE_CODEX_USER).unwrap();
        assert!(!disabled[0].enabled);

        let version = file_hash(raw.as_bytes());
        set_codex_enabled_in(&path, "alpha", true, &version, false).unwrap();
        let enabled = read_codex_toml(&path, SOURCE_CODEX_USER).unwrap();
        assert!(enabled[0].enabled);
    }

    #[test]
    fn codex_version_conflict_blocks_write() {
        let dir = TempDir::new("codex-conflict");
        let path = dir.path().join("config.toml");
        std::fs::write(&path, "[mcp_servers.alpha]\ncommand = \"npx\"\n").unwrap();
        let error = set_codex_enabled_in(&path, "alpha", false, "stale-hash", false).unwrap_err();
        assert_eq!(error.code, "conflict");
        // File not rewritten.
        assert!(std::fs::read_to_string(&path).unwrap().contains("command"));
    }

    #[test]
    fn codex_missing_server_and_table_are_not_found_without_writing() {
        let dir = TempDir::new("codex-missing");
        let path = dir.path().join("config.toml");
        let original = "[mcp_servers.alpha]\ncommand = \"npx\"\n";
        std::fs::write(&path, original).unwrap();
        let version = file_hash(original.as_bytes());
        let error = set_codex_enabled_in(&path, "ghost", false, &version, false).unwrap_err();
        assert_eq!(error.code, "not_found");
        assert_eq!(std::fs::read_to_string(&path).unwrap(), original);

        std::fs::write(&path, "top = 1\n").unwrap();
        let version = file_hash(b"top = 1\n");
        let error = set_codex_enabled_in(&path, "alpha", false, &version, false).unwrap_err();
        assert_eq!(error.code, "not_found");
    }

    #[test]
    fn codex_invalid_toml_is_format_error_without_writing() {
        let dir = TempDir::new("codex-broken");
        let path = dir.path().join("config.toml");
        std::fs::write(&path, "not = [valid").unwrap();
        let error = read_codex_toml(&path, SOURCE_CODEX_USER).unwrap_err();
        assert_eq!(error.code, "format");
        let version = file_hash(b"not = [valid");
        let error = set_codex_enabled_in(&path, "alpha", false, &version, false).unwrap_err();
        assert_eq!(error.code, "format");
    }

    /// Escape the path as a JSON string before inserting it into JSON text: Windows paths contain `\`, and plain
    /// concatenation would produce invalid JSON (invalid escape).
    fn json_key(value: &str) -> String {
        serde_json::to_string(value).expect("json string")
    }

    #[test]
    fn claude_project_toggle_writes_personal_settings_only() {
        // read_claude_project reads process-level env via claude_user_config_path(); share one lock with
        // the other HOME / CLAUDE_CONFIG_DIR tests so it never reads a value mid-switch.
        let _guard = crate::paths::HOME_ENV_LOCK.lock();
        let dir = TempDir::new("claude-project-toggle");
        let mcp = dir.path().join(".mcp.json");
        let settings = dir.path().join(".claude").join("settings.local.json");
        std::fs::write(
            &mcp,
            r#"{"mcpServers":{"alpha":{"command":"npx","env":{"TOKEN":"x"}},"beta":{"url":"https://x/mcp?key=1"}}}"#,
        )
        .unwrap();
        let version = file_hash(&std::fs::read(&mcp).unwrap());

        set_claude_project_enabled(&mcp, &settings, "alpha", false, &version).unwrap();
        let written: Value =
            serde_json::from_str(&std::fs::read_to_string(&settings).unwrap()).unwrap();
        assert_eq!(
            written["disabledMcpjsonServers"],
            serde_json::json!(["alpha"])
        );

        let entries = read_claude_project(dir.path()).unwrap();
        let alpha = entries.iter().find(|entry| entry.name == "alpha").unwrap();
        assert!(!alpha.enabled);
        assert_eq!(alpha.env_keys, vec!["TOKEN"]);
        assert!(alpha.writable);
        let beta = entries.iter().find(|entry| entry.name == "beta").unwrap();
        assert!(beta.enabled);
        assert_eq!(beta.url.as_deref(), Some("https://x/mcp?key=***"));

        // Re-enable: the disabled list is cleared, the enabled list gets the name.
        let version = file_hash(&std::fs::read(&mcp).unwrap());
        set_claude_project_enabled(&mcp, &settings, "alpha", true, &version).unwrap();
        let written: Value =
            serde_json::from_str(&std::fs::read_to_string(&settings).unwrap()).unwrap();
        assert!(written.get("disabledMcpjsonServers").is_none());
        assert_eq!(
            written["enabledMcpjsonServers"],
            serde_json::json!(["alpha"])
        );
    }

    #[test]
    fn claude_project_missing_server_or_conflict_refuses() {
        let dir = TempDir::new("claude-refuse");
        let mcp = dir.path().join(".mcp.json");
        let settings = dir.path().join(".claude").join("settings.local.json");
        std::fs::write(&mcp, r#"{"mcpServers":{"alpha":{"command":"npx"}}}"#).unwrap();
        let version = file_hash(&std::fs::read(&mcp).unwrap());
        let error =
            set_claude_project_enabled(&mcp, &settings, "ghost", false, &version).unwrap_err();
        assert_eq!(error.code, "not_found");
        assert!(!settings.exists());

        let error =
            set_claude_project_enabled(&mcp, &settings, "alpha", false, "stale").unwrap_err();
        assert_eq!(error.code, "conflict");
    }

    #[test]
    fn claude_json_scopes_share_the_project_disable_list() {
        let dir = TempDir::new("claude-json");
        let path = dir.path().join(".claude.json");
        let workspace = dir.path().join("ws");
        std::fs::create_dir_all(&workspace).unwrap();
        let workspace_key = workspace.to_string_lossy().into_owned();
        let workspace_json = json_key(&workspace_key);
        std::fs::write(
            &path,
            format!(
                r#"{{"mcpServers":{{"user-server":{{"command":"npx"}}}},"projects":{{{workspace_json}:{{"mcpServers":{{"local-server":{{"url":"https://x/mcp"}}}},"disabledMcpServers":["user-server"]}}}}}}"#
            ),
        )
        .unwrap();
        let entries = read_claude_json(&path, Some(&workspace_key)).unwrap();
        let user = entries
            .iter()
            .find(|entry| entry.source == SOURCE_CLAUDE_USER)
            .unwrap();
        // A user-level server turned off by the project disabled list, and it can now be toggled in place.
        assert!(!user.enabled);
        assert!(user.writable);
        let local = entries
            .iter()
            .find(|entry| entry.source == SOURCE_CLAUDE_LOCAL)
            .unwrap();
        assert_eq!(local.name, "local-server");
        assert!(local.writable);
        assert!(local.enabled);

        // No workspace: readable but not writable (the disabled list is per project).
        let without = read_claude_json(&path, None).unwrap();
        assert!(!without[0].writable);
        assert_eq!(
            without[0].readonly_reason_code.as_deref(),
            Some(REASON_NEEDS_WORKSPACE)
        );
    }

    #[test]
    fn claude_user_toggle_writes_the_project_disable_list() {
        // `write_enabled` goes through claude_user_config_path(): point CLAUDE_CONFIG_DIR at a
        // temp dir, so the real ~/.claude.json is never touched and the whole dispatch + write + read-back chain is covered.
        let _guard = crate::paths::HOME_ENV_LOCK.lock();
        let dir = TempDir::new("claude-toggle");
        let path = dir.path().join(".claude.json");
        let workspace = dir.path().join("ws");
        std::fs::create_dir_all(&workspace).unwrap();
        let workspace_key = workspace.to_string_lossy().into_owned();
        let workspace_json = json_key(&workspace_key);
        let original = format!(
            "{{\n  \"mcpServers\": {{\n    \"alpha\": {{ \"command\": \"npx\" }}\n  }},\n  \"projects\": {{\n    {workspace_json}: {{}}\n  }}\n}}\n"
        );
        std::fs::write(&path, &original).unwrap();
        std::env::set_var("CLAUDE_CONFIG_DIR", dir.path());

        // Like Claude Code TUI's "Disable (this project)": write disabledMcpServers under the project key.
        let entry = write_enabled(
            "claude_user:alpha",
            false,
            &file_hash(original.as_bytes()),
            Some(&workspace_key),
        )
        .unwrap();
        assert!(!entry.enabled);
        let written: Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(
            written["projects"][&workspace_key]["disabledMcpServers"],
            serde_json::json!(["alpha"])
        );
        // The server definition itself is untouched: no enabled field is stuffed into the entry.
        assert!(written["mcpServers"]["alpha"]["command"] == "npx");
        assert!(written["mcpServers"]["alpha"].get("enabled").is_none());

        // Re-enable: the name disappears from the list (an empty list removes the whole key).
        let entry = write_enabled(
            "claude_user:alpha",
            true,
            &file_hash(&std::fs::read(&path).unwrap()),
            Some(&workspace_key),
        )
        .unwrap();
        assert!(entry.enabled);
        let written: Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        assert!(
            written["projects"][&workspace_key]
                .get("disabledMcpServers")
                .is_none(),
            "empty list is dropped"
        );

        std::env::remove_var("CLAUDE_CONFIG_DIR");
    }

    #[test]
    fn claude_project_keys_match_across_windows_path_spellings() {
        // Claude Code on Windows stores `S:/a/b`; this app's workspace after ensure_allowed
        // is `\\?\S:\a\b`. Both must resolve to the same project key, otherwise toggling always fails with "no record
        // for this project". The key is returned as written in the file, not renamed on write-back.
        let projects: Map<String, Value> = serde_json::from_str(
            r#"{ "S:/AIWorker/Proj": {}, "/home/u/ws": {} }"#,
        )
        .unwrap();
        assert_eq!(
            workspace_key(&projects, r"\\?\S:\AIWorker\Proj").as_deref(),
            Some("S:/AIWorker/Proj")
        );
        assert_eq!(
            workspace_key(&projects, r"S:\AIWorker\Proj\").as_deref(),
            Some("S:/AIWorker/Proj")
        );
        assert_eq!(workspace_key(&projects, "/home/u/ws/").as_deref(), Some("/home/u/ws"));
        assert!(workspace_key(&projects, r"S:\AIWorker\Other").is_none());
        assert!(project_entry(&projects, r"\\?\S:\AIWorker\Proj").is_some());
        if cfg!(windows) {
            // Windows paths are case-insensitive.
            assert_eq!(
                workspace_key(&projects, r"\\?\s:\aiworker\proj").as_deref(),
                Some("S:/AIWorker/Proj")
            );
        }
    }

    #[test]
    fn claude_user_toggle_needs_a_workspace_and_a_known_server() {
        let _guard = crate::paths::HOME_ENV_LOCK.lock();
        let dir = TempDir::new("claude-toggle-guard");
        let path = dir.path().join(".claude.json");
        let workspace = dir.path().join("ws");
        std::fs::create_dir_all(&workspace).unwrap();
        let workspace_key = workspace.to_string_lossy().into_owned();
        let workspace_json = json_key(&workspace_key);
        std::fs::write(
            &path,
            r#"{"mcpServers":{"alpha":{"command":"npx"}},"projects":{}}"#,
        )
        .unwrap();
        std::env::set_var("CLAUDE_CONFIG_DIR", dir.path());

        // No workspace: the disabled list is per project, so there is nowhere to write.
        let error = write_enabled("claude_user:alpha", false, "", None).unwrap_err();
        assert_eq!(error.code, "invalid_input");
        // Project record missing: neither created nor written.
        let error =
            write_enabled("claude_user:alpha", false, "", Some(&workspace_key)).unwrap_err();
        assert_eq!(error.code, "not_found");

        std::fs::write(
            &path,
            format!(
                r#"{{"mcpServers":{{"alpha":{{"command":"npx"}}}},"projects":{{{workspace_json}:{{}}}}}}"#
            ),
        )
        .unwrap();
        // Server missing: rejected.
        let error = write_enabled(
            "claude_user:ghost",
            false,
            &file_hash(&std::fs::read(&path).unwrap()),
            Some(&workspace_key),
        )
        .unwrap_err();
        assert_eq!(error.code, "not_found");
        // Version conflict: refuse to overwrite the external change; the file stays as it was.
        let error =
            write_enabled("claude_user:alpha", false, "stale", Some(&workspace_key)).unwrap_err();
        assert_eq!(error.code, "conflict");
        assert!(std::fs::read_to_string(&path).unwrap().contains("alpha"));

        std::env::remove_var("CLAUDE_CONFIG_DIR");
    }

    #[test]
    fn write_enabled_rejects_readonly_and_unknown_sources() {
        let error = write_enabled("kimi_user:alpha", true, "", None).unwrap_err();
        assert_eq!(error.code, "readonly");
        let error = write_enabled("bogus:alpha", true, "", None).unwrap_err();
        assert_eq!(error.code, "invalid_input");
        let error = write_enabled("codex_project:alpha", true, "", None).unwrap_err();
        assert_eq!(error.code, "invalid_input");
    }

    #[test]
    fn new_engine_toggle_through_the_command_path_does_not_deadlock() {
        // mcp_set_enabled → config::write_enabled → sources::write_enabled: if the outer layer
        // took WRITE_LOCK first, the inner one would deadlock. Run it in a thread with a time limit so a hang fails the test instead of stalling.
        let _guard = crate::paths::HOME_ENV_LOCK.lock();
        let dir = TempDir::new("omp-toggle-command-path");
        let path = dir.path().join("mcp.json");
        let original = "{\n  \"mcpServers\": {\n    \"alpha\": { \"command\": \"npx\" }\n  }\n}\n";
        std::fs::write(&path, original).unwrap();
        std::env::set_var("OMP_CODING_AGENT_DIR", dir.path());
        let version = file_hash(original.as_bytes());
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let _ = tx.send(write_enabled("omp_user:alpha", false, &version, None));
        });
        let result = rx
            .recv_timeout(std::time::Duration::from_secs(10))
            .expect("toggle deadlocked on WRITE_LOCK");
        std::env::remove_var("OMP_CODING_AGENT_DIR");
        assert!(!result.unwrap().enabled);
        let written: Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(written["mcpServers"]["alpha"]["enabled"], serde_json::json!(false));
    }
}
