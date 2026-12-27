//! MCP source registry + declarative config read/write for the other CLIs.
//!
//! Claude / Codex read/write lives in `config.rs` (both have special scope rules); here one
//! declaration table covers the other engines: file locations, server table key, field names and toggle semantics are all in the table,
//! and reading only parses files, never starts a CLI.
//!
//! Reading (read) and writing (write) are in separate files; writing is only open for sources whose semantics were verified on the real CLI (grok: `enabled` +
//! `disabled_mcp_servers`; opencode: `enabled`); other sources return `writable=false`
//! plus a reason code, localized by the UI, instead of a fake switch that would corrupt someone else's config.

use super::{parse_json, McpConfigEntry, McpConfigSection, McpSourceError, McpSourceInfo};
use serde_json::Value;
use std::path::{Path, PathBuf};

pub mod read;
pub mod write;

pub(super) use read::{probe_target_from_json, probe_target_from_toml};
pub(super) use write::write_enabled;
use read::{read_dsh_profile, read_json_source, read_toml_source};

#[cfg(test)]
mod tests;

// ===== Source registry =====

pub(super) const SOURCE_CLAUDE_USER: &str = "claude_user";
pub(super) const SOURCE_CLAUDE_LOCAL: &str = "claude_local";
pub(super) const SOURCE_CLAUDE_PROJECT: &str = "claude_project";
pub(super) const SOURCE_CODEX_USER: &str = "codex_user";
pub(super) const SOURCE_CODEX_PROJECT: &str = "codex_project";
pub(super) const SOURCE_OMP_USER: &str = "omp_user";
pub(super) const SOURCE_OMP_PROJECT: &str = "omp_project";

pub(super) fn entry_name_for_source<'a>(source: &str, name: &'a str) -> &'a str {
    match source {
        SOURCE_CODEX_USER | SOURCE_CODEX_PROJECT | SOURCE_CLAUDE_USER | SOURCE_CLAUDE_LOCAL
        | SOURCE_CLAUDE_PROJECT | SOURCE_OMP_USER | SOURCE_OMP_PROJECT | "opencode_user"
        | "opencode_project" | "grok_user" => name,
        _ => name.trim(),
    }
}

/// Read-only reason codes: the UI localizes `mcp.readonlyReason.<code>`.
pub(super) const REASON_UNVERIFIED_WRITE: &str = "unverified_write";
pub(super) const REASON_SHARED_PROJECT_FILE: &str = "shared_project_file";
pub(super) const REASON_GROK_PROJECT: &str = "grok_project_toggle";
pub(super) const REASON_DSH_PLUGIN: &str = "dsh_plugin";
pub(super) const REASON_JSONC_READONLY: &str = "jsonc_readonly";
/// Toggles are stored per project (Claude user/local); without an active workspace there is nowhere to write.
pub(super) const REASON_NEEDS_WORKSPACE: &str = "needs_workspace";
/// The name is on the `disabledServers` / `enabledServers` lists of OMP's user-level mcp.json:
/// the lists decide the real state, so changing only the entry's `enabled` field may have no effect.
pub(super) const REASON_OMP_SERVER_LIST: &str = "omp_server_list";

/// A config source: entry id prefix, engine, scope and write capability.
pub struct SourceSpec {
    pub id: &'static str,
    pub engine: &'static str,
    pub scope: &'static str,
    pub writable: bool,
    /// Description text for legacy sources (kept verbatim, not translated).
    pub readonly_reason: Option<&'static str>,
    /// Reason code for new sources (localized by the UI).
    pub readonly_reason_code: Option<&'static str>,
}

/// Field names in the server table (all CLI spelling differences live here; `*_alt` is a second key name
/// with the same meaning: `x` is checked first, then `x_alt`).
#[derive(Clone, Copy)]
pub struct Fields {
    pub command: &'static str,
    pub args: &'static str,
    pub env: &'static str,
    pub cwd: &'static str,
    pub url: &'static str,
    pub url_alt: &'static str,
    pub headers: &'static str,
    pub transport: &'static str,
    pub transport_alt: &'static str,
}

/// Claude shape: `command` string + `args` array.
pub const CLAUDE_FIELDS: Fields = Fields {
    command: "command",
    args: "args",
    env: "env",
    cwd: "cwd",
    url: "url",
    url_alt: "",
    headers: "headers",
    transport: "type",
    transport_alt: "",
};
/// Codex: the server table has no `type` (`command` means stdio, `url` means streamable
/// HTTP); static headers are called `http_headers`. `env_http_headers` / `bearer_token_env_var`
/// are outside what the form manages and are kept verbatim on update.
pub const CODEX_FIELDS: Fields = Fields {
    headers: "http_headers",
    transport: "",
    ..CLAUDE_FIELDS
};
/// Kimi CLI: the transport key is `transport` (`type` is also accepted).
pub(super) const KIMI_FIELDS: Fields = Fields {
    transport: "transport",
    transport_alt: "type",
    ..CLAUDE_FIELDS
};
/// Antigravity CLI: the remote address must be `serverUrl` (the docs explicitly do not support `url`).
pub(super) const AGY_FIELDS: Fields = Fields {
    url: "serverUrl",
    url_alt: "url",
    ..CLAUDE_FIELDS
};
/// OpenCode: `command` is an array (first element is the command), the env var key is `environment`.
pub(super) const OPENCODE_FIELDS: Fields = Fields {
    command: "command",
    args: "args",
    env: "environment",
    cwd: "cwd",
    url: "url",
    url_alt: "",
    headers: "headers",
    transport: "type",
    transport_alt: "",
};

/// Native toggle semantics: `enabled` defaults to true; `disabled` defaults to false.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Toggle {
    Enabled,
    Disabled,
}

pub struct Source {
    pub id: &'static str,
    pub engine: &'static str,
    pub scope: &'static str,
    /// json | toml | yaml
    pub format: &'static str,
    pub servers_key: &'static str,
    pub fields: Fields,
    /// `command` is an array (opencode local form).
    pub command_is_array: bool,
    pub toggle: Option<Toggle>,
    pub writable: bool,
    pub readonly_reason_code: &'static str,
}

macro_rules! json_source {
    ($id:literal, $engine:literal, $scope:literal, $toggle:expr, $array:expr, $writable:expr, $reason:expr) => {
        Source {
            id: $id,
            engine: $engine,
            scope: $scope,
            format: "json",
            servers_key: "mcpServers",
            fields: CLAUDE_FIELDS,
            command_is_array: $array,
            toggle: $toggle,
            writable: $writable,
            readonly_reason_code: $reason,
        }
    };
}

/// New source table. `paths()` resolves each source to candidate files (the first existing one wins).
pub const SOURCES: &[Source] = &[
    Source {
        id: "kimi_user",
        engine: "kimi",
        scope: "user",
        format: "json",
        servers_key: "mcpServers",
        fields: KIMI_FIELDS,
        command_is_array: false,
        toggle: Some(Toggle::Enabled),
        writable: false,
        readonly_reason_code: REASON_UNVERIFIED_WRITE,
    },
    Source {
        id: "kimi_local",
        engine: "kimi",
        scope: "project",
        format: "json",
        servers_key: "mcpServers",
        fields: KIMI_FIELDS,
        command_is_array: false,
        toggle: Some(Toggle::Enabled),
        writable: false,
        readonly_reason_code: REASON_UNVERIFIED_WRITE,
    },
    Source {
        id: "kimi_project",
        engine: "kimi",
        scope: "project",
        format: "json",
        servers_key: "mcpServers",
        fields: KIMI_FIELDS,
        command_is_array: false,
        toggle: Some(Toggle::Enabled),
        writable: false,
        readonly_reason_code: REASON_SHARED_PROJECT_FILE,
    },
    Source {
        id: "grok_user",
        engine: "grok",
        scope: "user",
        format: "toml",
        servers_key: "mcp_servers",
        fields: CLAUDE_FIELDS,
        command_is_array: false,
        toggle: Some(Toggle::Enabled),
        writable: true,
        readonly_reason_code: "",
    },
    Source {
        id: "grok_project",
        engine: "grok",
        scope: "project",
        format: "toml",
        servers_key: "mcp_servers",
        fields: CLAUDE_FIELDS,
        command_is_array: false,
        toggle: Some(Toggle::Enabled),
        writable: false,
        readonly_reason_code: REASON_GROK_PROJECT,
    },
    // OMP's own mcp.json: `enabled: false` means disabled (the same field `/mcp disable` writes,
    // docs mcp-config "Server fields"), so it can be toggled in place.
    json_source!(
        "omp_user",
        "omp",
        "user",
        Some(Toggle::Enabled),
        false,
        true,
        ""
    ),
    json_source!(
        "omp_project",
        "omp",
        "project",
        Some(Toggle::Enabled),
        false,
        true,
        ""
    ),
    Source {
        id: "opencode_user",
        engine: "opencode",
        scope: "user",
        format: "json",
        servers_key: "mcp",
        fields: OPENCODE_FIELDS,
        command_is_array: true,
        toggle: Some(Toggle::Enabled),
        writable: true,
        readonly_reason_code: "",
    },
    Source {
        id: "opencode_project",
        engine: "opencode",
        scope: "project",
        format: "json",
        servers_key: "mcp",
        fields: OPENCODE_FIELDS,
        command_is_array: true,
        toggle: Some(Toggle::Enabled),
        writable: true,
        readonly_reason_code: "",
    },
    Source {
        id: "agy_user",
        engine: "agy",
        scope: "user",
        format: "json",
        servers_key: "mcpServers",
        fields: AGY_FIELDS,
        command_is_array: false,
        toggle: Some(Toggle::Disabled),
        writable: false,
        readonly_reason_code: REASON_UNVERIFIED_WRITE,
    },
    Source {
        id: "agy_project",
        engine: "agy",
        scope: "project",
        format: "json",
        servers_key: "mcpServers",
        fields: AGY_FIELDS,
        command_is_array: false,
        toggle: Some(Toggle::Disabled),
        writable: false,
        readonly_reason_code: REASON_UNVERIFIED_WRITE,
    },
    json_source!(
        "qoder_user",
        "qoder",
        "user",
        Some(Toggle::Disabled),
        false,
        false,
        REASON_UNVERIFIED_WRITE
    ),
    json_source!(
        "qoder_local",
        "qoder",
        "project",
        Some(Toggle::Disabled),
        false,
        false,
        REASON_UNVERIFIED_WRITE
    ),
    json_source!(
        "qoder_project",
        "qoder",
        "project",
        Some(Toggle::Disabled),
        false,
        false,
        REASON_SHARED_PROJECT_FILE
    ),
    json_source!(
        "qoder_cn_user",
        "qoder-cn",
        "user",
        Some(Toggle::Disabled),
        false,
        false,
        REASON_UNVERIFIED_WRITE
    ),
    json_source!(
        "qoder_cn_local",
        "qoder-cn",
        "project",
        Some(Toggle::Disabled),
        false,
        false,
        REASON_UNVERIFIED_WRITE
    ),
    json_source!(
        "qoder_cn_project",
        "qoder-cn",
        "project",
        Some(Toggle::Disabled),
        false,
        false,
        REASON_SHARED_PROJECT_FILE
    ),
    Source {
        id: "dsh_profile",
        engine: "dsh",
        scope: "user",
        format: "yaml",
        servers_key: "",
        fields: CLAUDE_FIELDS,
        command_is_array: false,
        toggle: Some(Toggle::Disabled),
        writable: false,
        readonly_reason_code: REASON_DSH_PLUGIN,
    },
    // CodeBuddy natively supports MCP (official .codebuddy directory docs:
    // ~/.codebuddy/mcp.json and project .mcp.json, the CLI has a codebuddy mcp subcommand).
    // Write semantics not yet cross-checked on the real CLI, so wired in read-only for now.
    json_source!(
        "codebuddy_user",
        "codebuddy",
        "user",
        Some(Toggle::Enabled),
        false,
        false,
        REASON_UNVERIFIED_WRITE
    ),
    json_source!(
        "codebuddy_local",
        "codebuddy",
        "project",
        Some(Toggle::Enabled),
        false,
        false,
        REASON_UNVERIFIED_WRITE
    ),
    json_source!(
        "codebuddy_project",
        "codebuddy",
        "project",
        Some(Toggle::Enabled),
        false,
        false,
        REASON_SHARED_PROJECT_FILE
    ),
];

/// In dsh one MCP server = one `dsh-mcp-client` plugin instance.
const DSH_MCP_PLUGIN: &str = "@deepseek-ai/dsh-mcp-client";

/// All sources (Claude / Codex special sources + the declaration table).
pub fn source_spec(id: &str) -> Option<SourceSpec> {
    match id {
        SOURCE_CLAUDE_USER => Some(SourceSpec {
            id: SOURCE_CLAUDE_USER,
            engine: "claude",
            scope: "user",
            // Toggles are written to `projects[<ws>].disabledMcpServers` in `~/.claude.json`
            // (the TUI's "Disable (this project)" uses the same switch, cross-checked with `claude mcp list`),
            // so a workspace is needed to know where to write.
            writable: true,
            readonly_reason: None,
            readonly_reason_code: None,
        }),
        SOURCE_CLAUDE_LOCAL => Some(SourceSpec {
            id: SOURCE_CLAUDE_LOCAL,
            engine: "claude",
            scope: "project",
            writable: true,
            readonly_reason: None,
            readonly_reason_code: None,
        }),
        SOURCE_CLAUDE_PROJECT => Some(SourceSpec {
            id: SOURCE_CLAUDE_PROJECT,
            engine: "claude",
            scope: "project",
            writable: true,
            readonly_reason: None,
            readonly_reason_code: None,
        }),
        SOURCE_CODEX_USER => Some(SourceSpec {
            id: SOURCE_CODEX_USER,
            engine: "codex",
            scope: "user",
            writable: true,
            readonly_reason: None,
            readonly_reason_code: None,
        }),
        SOURCE_CODEX_PROJECT => Some(SourceSpec {
            id: SOURCE_CODEX_PROJECT,
            engine: "codex",
            scope: "project",
            writable: true,
            readonly_reason: None,
            readonly_reason_code: None,
        }),
        _ => SOURCES.iter().find(|source| source.id == id).map(|source| {
            SourceSpec {
                id: source.id,
                engine: source.engine,
                scope: source.scope,
                writable: source.writable,
                readonly_reason: None,
                readonly_reason_code: if source.readonly_reason_code.is_empty() {
                    None
                } else {
                    Some(source.readonly_reason_code)
                },
            }
        }),
    }
}

pub(super) fn engine_of_source(id: &str) -> Option<&'static str> {
    source_spec(id).map(|spec| spec.engine)
}

/// Connection check target: re-read the file for the raw entry (not redacted, backend only).
pub(super) fn probe_target(
    source_id: &str,
    name: &str,
    workspace: Option<&str>,
) -> Result<super::probe::ProbeTarget, super::McpError> {
    let source = SOURCES
        .iter()
        .find(|source| source.id == source_id)
        .ok_or_else(|| super::McpError::invalid("unknown MCP source"))?;
    read::probe_target_for_source(source, name, workspace)
}

/// Source files an engine actually reads (including preferred paths not created yet), used by the empty state
/// to explain "which files this page looks at".
pub(super) fn engine_source_infos(engine: &str, workspace: Option<&str>) -> Vec<McpSourceInfo> {
    SOURCES
        .iter()
        .filter(|source| source.engine == engine)
        .filter_map(|source| {
            let candidates = candidate_paths(source.id, workspace);
            // Show the candidate actually in effect (the first existing one), otherwise the first expected location.
            let path = first_existing(candidates.clone())
                .or_else(|| candidates.into_iter().next())?;
            Some(super::crud::source_info(source.id, &path, workspace))
        })
        .collect()
}

/// Whether the engine provides MCP config: native / plugin (provided by a plugin) / none.
pub(super) fn engine_support(id: &str) -> &'static str {
    match id {
        // PI CLI explicitly has no built-in MCP (upstream docs: No MCP); this project doesn't fake a source.
        "pi" => "none",
        "dsh" => "plugin",
        // mcode manages its own MCP config in ~/.minimax/config.yaml; this project does not yet
        // take over reading/writing it, so it is honestly marked none rather than posing as native with an empty source list.
        "minimax" => "none",
        // The app itself gives a local model its tools; there is no CLI to configure.
        "local" => "none",
        _ => "native",
    }
}

// ===== Path resolution =====

fn kimi_home() -> PathBuf {
    crate::engine::engine_home(Some("KIMI_CODE_HOME"), ".kimi-code")
}
fn grok_home() -> PathBuf {
    crate::engine::engine_home(Some("GROK_HOME"), ".grok")
}
fn omp_profile_name() -> Option<String> {
    let selected = std::env::var("OMP_PROFILE")
        .or_else(|_| std::env::var("PI_PROFILE"))
        .ok()?;
    let name = selected.trim();
    let alphanumeric = |byte: u8| byte.is_ascii_lowercase() || byte.is_ascii_digit();
    let valid_name = name != "default"
        && !name.ends_with('.')
        && name.len() <= 64
        && name.bytes().next().is_some_and(alphanumeric)
        && name.bytes().all(|byte| alphanumeric(byte) || matches!(byte, b'.' | b'_' | b'-'));
    if !valid_name {
        return None;
    }
    let stem = name.split('.').next()?;
    let reserved = matches!(stem, "con" | "prn" | "aux" | "nul")
        || (stem.len() == 4
            && (stem.starts_with("com") || stem.starts_with("lpt"))
            && stem.as_bytes()[3].is_ascii_digit());
    (!reserved).then(|| name.to_owned())
}

/// OMP's agent directory (the user-level mcp.json lives under it).
fn omp_agent_dir() -> Option<PathBuf> {
    let profile = omp_profile_name();
    if profile.is_none() {
        for key in ["PI_CODING_AGENT_DIR", "OMP_CODING_AGENT_DIR"] {
            if let Some(dir) = std::env::var_os(key).filter(|value| !value.is_empty()) {
                return Some(PathBuf::from(dir));
            }
        }
    }
    let config = std::env::var_os("PI_CONFIG_DIR")
        .filter(|value| !value.is_empty())
        .map_or_else(|| PathBuf::from(".omp"), PathBuf::from);
    if config.has_root()
        || matches!(config.components().next(), Some(std::path::Component::Prefix(_)))
    {
        return None;
    }
    let root = crate::paths::home_dir().join(config);
    Some(match profile {
        Some(profile) => root.join("profiles").join(profile).join("agent"),
        None => root.join("agent"),
    })
}
fn opencode_home() -> PathBuf {
    crate::engine::engine_home(Some("XDG_CONFIG_HOME"), ".config").join("opencode")
}
fn antigravity_home() -> PathBuf {
    crate::engine::engine_home(Some("ANTIGRAVITY_HOME"), ".gemini/antigravity-cli")
}
fn qoder_home(cn: bool) -> PathBuf {
    crate::engine::engine_home(None, if cn { ".qoder-cn" } else { ".qoder" })
}
fn dsh_home() -> PathBuf {
    crate::engine::engine_home(Some("DSH_HOME"), ".dsh")
}

fn codebuddy_home() -> PathBuf {
    crate::engine::engine_home(Some("CODEBUDDY_CONFIG_DIR"), ".codebuddy")
}

fn join_all(home: PathBuf, names: &[&str]) -> Vec<PathBuf> {
    names.iter().map(|name| home.join(name)).collect()
}

/// Candidate files of a source (by priority; reading takes the first existing one).
pub(super) fn candidate_paths(id: &str, workspace: Option<&str>) -> Vec<PathBuf> {
    let workspace_path = workspace.map(PathBuf::from);
    match id {
        "kimi_user" => vec![kimi_home().join("mcp.json")],
        "kimi_local" => workspace_path
            .map(|path| vec![path.join(".kimi-code").join("mcp.json")])
            .unwrap_or_default(),
        "kimi_project" | "qoder_project" | "qoder_cn_project" | "codebuddy_project" => {
            workspace_path
                .map(|path| vec![path.join(".mcp.json")])
                .unwrap_or_default()
        }
        "codebuddy_user" => vec![codebuddy_home().join("mcp.json")],
        "codebuddy_local" => workspace_path
            .map(|path| vec![path.join(".codebuddy").join("mcp.json")])
            .unwrap_or_default(),
        "grok_user" => vec![grok_home().join("config.toml")],
        "grok_project" => workspace_path
            .map(|path| vec![path.join(".grok").join("config.toml")])
            .unwrap_or_default(),
        SOURCE_OMP_USER => omp_agent_dir()
            .into_iter()
            .map(|dir| dir.join("mcp.json"))
            .collect(),
        SOURCE_OMP_PROJECT => workspace_path
            .map(|path| vec![path.join(".omp").join("mcp.json")])
            .unwrap_or_default(),
        "opencode_user" => join_all(opencode_home(), &["opencode.json", "opencode.jsonc"]),
        "opencode_project" => workspace_path
            .map(|path| {
                let mut paths = join_all(path.clone(), &["opencode.json", "opencode.jsonc"]);
                paths.extend(join_all(path.join(".opencode"), &["opencode.json", "opencode.jsonc"]));
                paths
            })
            .unwrap_or_default(),
        "agy_user" => {
            let mut paths = vec![crate::engine::engine_home(None, ".gemini")
                .join("config")
                .join("mcp_config.json")];
            paths.push(antigravity_home().join("config").join("mcp_config.json"));
            paths
        }
        "agy_project" => workspace_path
            .map(|path| vec![path.join(".agents").join("mcp_config.json")])
            .unwrap_or_default(),
        "qoder_user" => vec![qoder_home(false).join("settings.json")],
        "qoder_local" => workspace_path
            .map(|path| vec![path.join(".qoder").join("settings.local.json")])
            .unwrap_or_default(),
        "qoder_cn_user" => vec![qoder_home(true).join("settings.json")],
        "qoder_cn_local" => workspace_path
            .map(|path| vec![path.join(".qoder-cn").join("settings.local.json")])
            .unwrap_or_default(),
        "dsh_profile" => join_all(
            dsh_home().join("profiles").join("web"),
            &["cordis.yml", "cordis.patch.yml"],
        ),
        _ => Vec::new(),
    }
}

fn first_existing(paths: Vec<PathBuf>) -> Option<PathBuf> {
    paths.into_iter().find(|path| path.is_file())
}

// ===== Reading =====

pub(super) fn append_entries(section: &mut McpConfigSection, workspace: Option<&str>) {
    for source in SOURCES {
        let Some(path) = first_existing(candidate_paths(source.id, workspace)) else {
            continue;
        };
        let result = match source.format {
            "toml" => read_toml_source(source, &path),
            "yaml" => read_dsh_profile(&path),
            _ => read_json_source(source, &path),
        };
        match result {
            Ok(mut entries) => section.entries.append(&mut entries),
            Err(error) => section.errors.push(McpSourceError {
                source: source.id.to_string(),
                path: path.to_string_lossy().into_owned(),
                message: error.message,
            }),
        }
    }
    if let Some(path) = first_existing(candidate_paths("omp_user", workspace)) {
        apply_omp_server_lists(&mut section.entries, &path);
    }
}

/// OMP decides disabled state not only from the entry's `enabled` (omp 18.12 `mcp/config.ts` suppress
/// rules, applying to both user-level and workspace entries): the user-level mcp.json `disabledServers`
/// list disables directly; an entry with `enabled: false` stays enabled when it is on the `enabledServers` list.
/// Names on the lists show their real state per this rule and become read-only: changing only the `enabled` field
/// cannot override the lists, so the switch would seem to do nothing. Unreadable / parse failure: leave as is (the source itself already reports the error).
pub(super) fn apply_omp_server_lists(entries: &mut [McpConfigEntry], user_path: &Path) {
    let (disabled, enabled) = omp_server_lists(user_path);
    if disabled.is_empty() && enabled.is_empty() {
        return;
    }
    for entry in entries.iter_mut().filter(|entry| entry.engine == "omp") {
        let in_disabled = disabled.contains(&entry.name);
        let in_enabled = enabled.contains(&entry.name);
        if !in_disabled && !in_enabled {
            continue;
        }
        entry.enabled = !in_disabled && (entry.enabled || in_enabled);
        entry.writable = false;
        entry.readonly_reason = None;
        entry.readonly_reason_code = Some(REASON_OMP_SERVER_LIST.to_string());
    }
}

/// OMP user-level mcp.json `(disabledServers, enabledServers)`; unreadable means two empty lists.
pub(super) fn omp_server_lists(user_path: &Path) -> (Vec<String>, Vec<String>) {
    let root = std::fs::read_to_string(user_path)
        .ok()
        .and_then(|raw| parse_json(&raw, &user_path.to_string_lossy()).ok());
    let names = |key: &str| -> Vec<String> {
        root.as_ref()
            .and_then(|root| root.get(key))
            .and_then(Value::as_array)
            .map(|items| items.iter().filter_map(Value::as_str).map(str::to_string).collect())
            .unwrap_or_default()
    };
    (names("disabledServers"), names("enabledServers"))
}

