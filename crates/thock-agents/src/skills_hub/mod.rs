//! Skills hub backend: migrated from the Rust port `skills_hub/` of the reference project desktop-cc-gui
//! (MIT, Copyright (c) 2026 Thomas Ricouard / zhukunpenglinyutong (朱昆鹏)),
//! traceable upstream to TokenTracker's `skills-manager.js` / `skill-usage.js` (MIT).
//!
//! Exposes only two Tauri commands; their semantics match the reference implementation's HTTP endpoints, but the frontend
//! consumes them as discriminated unions (see `src/lib/ipc.ts`):
//! - [`skills_hub_query`]: installed / updates / skill_content / arriving
//! - [`skills_hub_mutate`]: install / uninstall / restore / set_targets /
//!   import_local / delete_local / set_claude
//!
//! In mutation responses, multi-target sync reports `targetResults` per target; `ok` only describes whether the main operation
//! (the registry change) succeeded, and partial target failures never masquerade as overall success.
//! Errors are uniformly serialized as `{ code, message }`, with code distinguishing rate_limited /
//! invalid_input / invalid_config / not_found / conflict / readonly / permission / network /
//! http / internal, so the frontend can offer the matching recovery path.

use serde::Serialize;
use serde_json::{json, Value};

mod arriving;
mod core;
mod discover;
mod fsutil;
mod http;
mod lifecycle;
mod registry;
mod scan;
mod target_sync;
mod updates_popular;

pub(crate) use arriving::remember_bundled;
use arriving::*;
use core::*;
#[cfg(test)]
use discover::*;
use fsutil::*;
use lifecycle::*;
#[cfg(test)]
use registry::*;
#[cfg(test)]
use scan::*;
use target_sync::*;
use updates_popular::*;

/// Lets `creator_skill` reuse the same engine target table (built-in skills land in every installed CLI).
pub use core::installed_engine_skill_roots;

/// Normalized error: Tauri hands the serialized value of `Err` to the frontend (not a string).
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HubError {
    code: &'static str,
    message: String,
}

impl From<SkillError> for HubError {
    fn from(error: SkillError) -> Self {
        match error {
            SkillError::RateLimited(message) => Self {
                code: "rate_limited",
                message,
            },
            SkillError::Coded(code, message) => Self { code, message },
            SkillError::Other(message) => Self {
                code: "internal",
                message,
            },
        }
    }
}

/// The query's `force` only takes effect for the string "1" (matching upstream `get("force") === "1"`).
fn param_force(params: &Value) -> bool {
    params.get("force").and_then(Value::as_str) == Some("1")
}

/// String-array parameter from the payload; missing key / not an array -> None (the caller picks the default).
fn string_array_param(payload: &Value, key: &str) -> Option<Vec<String>> {
    payload.get(key).and_then(Value::as_array).map(|arr| {
        arr.iter()
            .filter_map(Value::as_str)
            .map(str::to_string)
            .collect()
    })
}

/// Skills Hub query endpoint.
#[cfg_attr(feature = "tauri", tauri::command)]
pub async fn skills_hub_query(mode: String, params: Value) -> Result<Value, HubError> {
    let mode = if mode.is_empty() {
        "installed"
    } else {
        mode.as_str()
    };
    match mode {
        "installed" => {
            let payload = tokio::task::spawn_blocking(|| {
                json!({
                    "targets": target_list(),
                    "skills": list_installed_skills(),
                    "generatedAt": now_ms(),
                })
            })
            .await
            .map_err(|e| HubError::from(SkillError::other(format!("skills task failed: {e}"))))?;
            Ok(payload)
        }
        "arriving" => tokio::task::spawn_blocking(arriving)
            .await
            .map_err(|e| HubError::from(SkillError::other(format!("skills task failed: {e}")))),
        "updates" => check_updates(param_force(&params))
            .await
            .map_err(HubError::from),
        "skill_content" => {
            let directory = js_string(params.get("directory"));
            let plugin = js_string(params.get("plugin"));
            let read = move || {
                if plugin.is_empty() {
                    read_skill_content(&directory)
                } else {
                    plugin_skill_content(&plugin, &directory)
                }
            };
            let payload = tokio::task::spawn_blocking(read)
                .await
                .map_err(|e| HubError::from(SkillError::other(format!("skills task failed: {e}"))))?
                .map_err(HubError::from)?;
            Ok(payload)
        }
        _ => Err(HubError::from(SkillError::coded(
            "invalid_input",
            "Unknown skills mode",
        ))),
    }
}

/// Skills Hub mutation endpoint.
#[cfg_attr(feature = "tauri", tauri::command)]
pub async fn skills_hub_mutate(action: String, payload: Value) -> Result<Value, HubError> {
    match action.as_str() {
        "install" => {
            let skill = payload.get("skill").cloned().unwrap_or(Value::Null);
            let targets = string_array_param(&payload, "targets")
                .unwrap_or_else(|| vec!["claude".to_string(), "codex".to_string()]);
            // `force` acknowledges that a locally modified managed copy will
            // be overwritten (updates); without it the backend refuses.
            let force = payload
                .get("force")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            install_skill(&skill, &targets, force)
                .await
                .map_err(HubError::from)
        }
        "uninstall" => uninstall_skill(&js_string(payload.get("id"))).map_err(HubError::from),
        "restore" => restore_skill(&js_string(payload.get("id"))).map_err(HubError::from),
        "set_targets" => {
            let targets = string_array_param(&payload, "targets").unwrap_or_default();
            set_skill_targets(&js_string(payload.get("id")), &targets).map_err(HubError::from)
        }
        "import_local" => {
            let targets = string_array_param(&payload, "targets").unwrap_or_default();
            import_local_skill(&js_string(payload.get("directory")), &targets)
                .map_err(HubError::from)
        }
        "delete_local" => {
            let targets = string_array_param(&payload, "targets").unwrap_or_default();
            delete_local_skill(&js_string(payload.get("directory")), &targets)
                .map_err(HubError::from)
        }
        "set_claude" => set_claude(&payload).map_err(HubError::from),
        _ => Err(HubError::from(SkillError::coded(
            "invalid_input",
            "Unknown skills action",
        ))),
    }
}

#[cfg(test)]
mod tests;
