//! Enable/disable writes: only open for sources whose semantics were verified on the real CLI (grok / opencode / omp).
//!
//! Three invariants: compare the file hash before writing (reject on external change), change only that one field
//! of the target entry, and after the atomic replace re-read the file as the returned state.

use super::read::{is_jsonc, read_dsh_profile, read_json_source, read_toml_source, string_array};
use super::{
    candidate_paths, first_existing, omp_server_lists, source_spec, Source, Toggle,
    REASON_OMP_SERVER_LIST, SOURCES,
};
use crate::mcp::config::{file_hash, read_text};
use crate::mcp::write_target::{opencode_file, project_toggle_file};
use crate::mcp::{parse_json, McpConfigEntry, McpError, WRITE_LOCK};
use serde_json::Value;
use std::path::Path;
use toml_edit::{value as toml_value, Array, DocumentMut};

pub fn write_enabled(
    source_id: &str,
    name: &str,
    enabled: bool,
    expected_version: &str,
    workspace: Option<&str>,
) -> Result<McpConfigEntry, McpError> {
    let spec = source_spec(source_id).ok_or_else(|| McpError::invalid("unknown MCP source"))?;
    if !spec.writable {
        return Err(McpError::new(
            "readonly",
            spec.readonly_reason
                .or(spec.readonly_reason_code)
                .unwrap_or("this MCP source is read-only"),
        ));
    }
    let source = SOURCES
        .iter()
        .find(|source| source.id == source_id)
        .ok_or_else(|| McpError::invalid("unknown MCP source"))?;
    let _guard = WRITE_LOCK.lock();
    let path = if source.engine == "opencode" {
        opencode_file(source_id, workspace).map_err(|reason| McpError::new("readonly", reason))?
    } else if source_id == "omp_project" {
        let workspace = workspace.ok_or_else(|| McpError::invalid("Workspace required"))?;
        project_toggle_file(source_id, Path::new(workspace))?
    } else {
        first_existing(candidate_paths(source_id, workspace))
            .ok_or_else(|| McpError::not_found("The config file does not exist; nothing changed"))?
    };
    // Same rule as the inventory (apply_omp_server_lists): for names on the lists, changing `enabled` alone has no effect.
    if source.engine == "omp" {
        if let Some(user_path) = first_existing(candidate_paths("omp_user", workspace)) {
            let (disabled, enabled_list) = omp_server_lists(&user_path);
            if disabled.iter().chain(&enabled_list).any(|listed| listed == name) {
                return Err(McpError::new(
                    "readonly",
                    format!(
                        "{REASON_OMP_SERVER_LIST}: \"{name}\" is on OMP's disabledServers/enabledServers list; use /mcp enable or /mcp disable in OMP"
                    ),
                ));
            }
        }
    }
    match source_id {
        "grok_user" => set_grok_user_enabled(&path, name, enabled, expected_version)?,
        "opencode_user" | "opencode_project" => {
            set_opencode_enabled(source, &path, name, enabled, expected_version, workspace)?;
        }
        "omp_user" | "omp_project" => {
            set_json_enabled(source, &path, name, enabled, expected_version)?
        }
        _ => {
            return Err(McpError::new(
                "readonly",
                "this MCP source is read-only in the current build",
            ))
        }
    }
    reread_entry(source, &path, name)
}

fn reread_entry(source: &Source, path: &Path, name: &str) -> Result<McpConfigEntry, McpError> {
    let entries = match source.format {
        "toml" => read_toml_source(source, path)?,
        "yaml" => read_dsh_profile(path)?,
        _ => read_json_source(source, path)?,
    };
    entries
        .into_iter()
        .find(|entry| entry.name == name)
        .ok_or_else(|| McpError::not_found(format!("MCP server \"{name}\" not found after writing")))
}

pub fn verify_version(raw: &str, expected_version: &str) -> Result<(), McpError> {
    let current = file_hash(raw.as_bytes());
    if !expected_version.is_empty() && current != expected_version {
        return Err(McpError::conflict("The config file was changed externally; refresh and try again"));
    }
    Ok(())
}

/// JSON source: change only that entry's enable field in the server table, leaving other keys and key order alone.
pub(super) fn set_json_enabled(
    source: &Source,
    path: &Path,
    name: &str,
    enabled: bool,
    expected_version: &str,
) -> Result<(), McpError> {
    let raw = read_text(path)?;
    let text = json_with_enabled(source, path, &raw, name, enabled, expected_version)?;
    let write = if source.scope == "project" {
        crate::settings::atomic_replace
    } else {
        crate::settings::atomic_write
    };
    write(path, &text).map_err(McpError::internal)
}

fn set_opencode_enabled(
    source: &Source,
    path: &Path,
    name: &str,
    enabled: bool,
    expected_version: &str,
    workspace: Option<&str>,
) -> Result<(), McpError> {
    let raw = read_text(path)?;
    let text = json_with_enabled(source, path, &raw, name, enabled, expected_version)?;
    let current = opencode_file(source.id, workspace)
        .map_err(|reason| McpError::new("readonly", reason))?;
    if current != path || read_text(path)? != raw {
        return Err(McpError::conflict("The config file was changed externally; refresh and try again"));
    }
    let write = if source.scope == "project" {
        crate::settings::atomic_replace
    } else {
        crate::settings::atomic_write
    };
    write(path, &text).map_err(McpError::internal)
}

fn json_with_enabled(
    source: &Source,
    path: &Path,
    raw: &str,
    name: &str,
    enabled: bool,
    expected_version: &str,
) -> Result<String, McpError> {
    if is_jsonc(path) {
        return Err(McpError::new(
            "readonly",
            "The JSONC file has comments that writing would lose; nothing changed",
        ));
    }
    verify_version(raw, expected_version)?;
    let mut root = parse_json(raw, &path.to_string_lossy())?;
    let servers = root
        .get_mut(source.servers_key)
        .and_then(Value::as_object_mut)
        .ok_or_else(|| McpError::not_found(format!("The config file has no {} table", source.servers_key)))?;
    let entry = servers
        .get_mut(name)
        .and_then(Value::as_object_mut)
        .ok_or_else(|| McpError::not_found(format!("MCP server \"{name}\" not found in the config file")))?;
    match source.toggle {
        Some(Toggle::Enabled) => {
            entry.insert("enabled".to_string(), Value::Bool(enabled));
        }
        Some(Toggle::Disabled) => {
            entry.insert("disabled".to_string(), Value::Bool(!enabled));
        }
        None => return Err(McpError::new("readonly", "This source has no native enable/disable switch")),
    }
    let mut text = serde_json::to_string_pretty(&root)
        .map_err(|error| McpError::internal(error.to_string()))?;
    text.push('\n');
    Ok(text)
}

/// Grok user level: `[mcp_servers.<name>] enabled` + the `disabled_mcp_servers` list
/// (both are shapes the CLI writes itself and both are required; changing only one leaves a false state).
fn set_grok_user_enabled(
    path: &Path,
    name: &str,
    enabled: bool,
    expected_version: &str,
) -> Result<(), McpError> {
    let raw = read_text(path)?;
    verify_version(&raw, expected_version)?;
    let mut document = raw
        .parse::<DocumentMut>()
        .map_err(|error| McpError::format(format!("{}: invalid TOML: {error}", path.display())))?;
    {
        let servers = document
            .get_mut("mcp_servers")
            .and_then(|item| item.as_table_like_mut())
            .ok_or_else(|| McpError::not_found("The config file has no mcp_servers table"))?;
        let server = servers
            .get_mut(name)
            .and_then(|item| item.as_table_like_mut())
            .ok_or_else(|| McpError::not_found(format!("MCP server \"{name}\" not found in the config file")))?;
        server.insert("enabled", toml_value(enabled));
    }
    set_grok_disabled(&mut document, name, !enabled)?;
    crate::settings::atomic_write(path, &document.to_string()).map_err(McpError::internal)
}

fn set_grok_disabled(document: &mut DocumentMut, name: &str, disable: bool) -> Result<(), McpError> {
    let disabled = string_array(document, "disabled_mcp_servers")?;
    let key = "disabled_mcp_servers";
    if disabled.iter().any(|item| item == name) == disable {
        return Ok(());
    }
    if disable {
        let array = document.as_table_mut().entry(key).or_insert_with(|| toml_value(Array::new()));
        array.as_array_mut().ok_or_else(|| McpError::format("Invalid disabled_mcp_servers array"))?.push(name);
    } else {
        let array = document.get_mut(key).and_then(|item| item.as_array_mut())
            .ok_or_else(|| McpError::format("Invalid disabled_mcp_servers array"))?;
        let matching: Vec<_> = array.iter().enumerate().filter_map(|(index, item)| {
            (item.as_str() == Some(name)).then_some(index)
        }).collect();
        for index in matching.into_iter().rev() {
            array.remove(index);
        }
        if array.is_empty() {
            document.remove(key);
        }
    }
    Ok(())
}
