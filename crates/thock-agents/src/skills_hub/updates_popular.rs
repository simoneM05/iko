//! Skills hub backend: migrated from the Rust port `skills_hub/` of the reference project desktop-cc-gui
//! (MIT, Copyright (c) 2026 Thomas Ricouard / zhukunpenglinyutong (朱昆鹏)),
//! traceable upstream to TokenTracker's `skills-manager.js` / `skill-usage.js` (MIT).
//!
//! Differences from the reference implementation (all adaptations to this repo):
//! 1. The SSOT root is `skills-hub/` under this app's data directory (`paths::app_home()`),
//!    overridable with env `THOCK_SKILLS_HUB_HOME` (test injection point). The reference uses
//!    `~/.ccgui/skills`; it is kept apart from this app's writable storage and shares no registry.
//! 2. Target engines in the first phase are only Claude Code / Codex; engine directories resolve via `engine::engine_home`
//!    and `engine::codex_home`, honouring `CLAUDE_CONFIG_DIR` / `CODEX_HOME` and the settings page's
//!    Codex directory override. Targets that only appear in CLI directories and are not managed by this app are read-only sources
//!    (Codex `.system`, plugin caches, bundled built-in skills).
//! 3. Delete/uninstall entry points always refuse read-only sources (built-in, system, plugin), protecting
//!    the bundled skills installed by `creator_skill.rs`.

use serde_json::{json, Map, Value};
use std::collections::HashMap;

use super::core::*;
use super::fsutil::*;
use super::http::*;
use super::registry::*;
use super::scan::*;
/// Cache hit check: `fingerprint` equal + `<key>` timestamp within the TTL + type check on the given fields.
pub(super) fn cache_hit(
    cached: &Value,
    fingerprint: &str,
    ts_key: &str,
    ttl_ms: i64,
    payload_key: &str,
    want_object: bool,
) -> bool {
    let fresh = cached
        .get(ts_key)
        .and_then(Value::as_f64)
        .map(|ts| now_ms() as f64 - ts < ttl_ms as f64)
        .unwrap_or(false);
    if cached.get("fingerprint").and_then(Value::as_str) != Some(fingerprint) || !fresh {
        return false;
    }
    match cached.get(payload_key) {
        Some(Value::Array(_)) => !want_object,
        Some(v) => want_object && v.is_object(),
        None => false,
    }
}

/// upstream checkUpdates: candidates = `!trashedAt && repoOwner && repoName && sourceSignature`;
/// group by `"owner/name@branch".toLowerCase()` and fetch trees with concurrency 2; a null sig writes no key.
pub(super) async fn check_updates(force: bool) -> SkillResult<Value> {
    let registry = read_registry();
    let managed: Vec<Value> = registry
        .skills
        .iter()
        .filter(|skill| {
            trashed_at_of(skill).is_none()
                && !js_string(skill.get("repoOwner")).is_empty()
                && !js_string(skill.get("repoName")).is_empty()
                && !js_string(skill.get("sourceSignature")).is_empty()
        })
        .cloned()
        .collect();
    let mut fingerprint_parts: Vec<String> = managed
        .iter()
        .map(|skill| {
            format!(
                "{}@{}",
                js_string(skill.get("id")),
                js_string(skill.get("sourceSignature"))
            )
        })
        .collect();
    fingerprint_parts.sort();
    let fingerprint = fingerprint_parts.join("|");

    if !force {
        if let Some(cached) = read_json(&updates_cache_path()) {
            if cache_hit(
                &cached,
                &fingerprint,
                "checkedAt",
                UPDATE_CACHE_TTL_MS,
                "updates",
                true,
            ) {
                let updates = cached.get("updates").cloned().unwrap_or_else(|| json!({}));
                let checked_at = cached.get("checkedAt").cloned().unwrap_or(Value::Null);
                return Ok(json!({"updates": updates, "checkedAt": checked_at, "cached": true}));
            }
        }
    }

    // Group by repo (keeping insertion order).
    let mut groups: Vec<(String, String, String, Vec<Value>)> = Vec::new();
    let mut group_index: HashMap<String, usize> = HashMap::new();
    for skill in &managed {
        let owner = js_string(skill.get("repoOwner"));
        let name = js_string(skill.get("repoName"));
        let branch = {
            let branch = js_string(skill.get("repoBranch"));
            if branch.is_empty() {
                "main".to_string()
            } else {
                branch
            }
        };
        let key = format!("{owner}/{name}@{branch}").to_lowercase();
        let index = match group_index.get(&key) {
            Some(&i) => i,
            None => {
                group_index.insert(key, groups.len());
                groups.push((owner, name, branch, Vec::new()));
                groups.len() - 1
            }
        };
        groups[index].3.push(skill.clone());
    }

    let client = http_client()?;
    let worker_client = client.clone();
    let results = map_with_concurrency(
        groups,
        UPDATE_CHECK_CONCURRENCY,
        move |(owner, name, branch, skills): (String, String, String, Vec<Value>)| {
            let client = worker_client.clone();
            async move {
                let tree = match get_repo_tree(&client, &owner, &name, &branch).await {
                    Ok((_, tree)) => tree,
                    Err(error) => {
                        if error.is_rate_limited() {
                            return Err(error);
                        }
                        // Non-RateLimit failures are skipped silently (no key is written for that repo's skills).
                        return Ok(Vec::new());
                    }
                };
                let mut updates: Vec<(String, bool)> = Vec::new();
                for skill in &skills {
                    let source = {
                        let source_directory = js_string(skill.get("sourceDirectory"));
                        if source_directory.is_empty() {
                            js_string(skill.get("directory"))
                        } else {
                            source_directory
                        }
                    };
                    if let Some(signature) = source_signature_from_tree(&tree, &source) {
                        updates.push((
                            js_string(skill.get("id")),
                            signature != js_string(skill.get("sourceSignature")),
                        ));
                    }
                }
                Ok(updates)
            }
        },
    )
    .await;

    let mut updates = Map::new();
    for result in results {
        for (id, has_update) in result? {
            updates.insert(id, json!(has_update));
        }
    }
    let checked_at = now_ms();
    write_json(
        &updates_cache_path(),
        &json!({"fingerprint": fingerprint, "checkedAt": checked_at, "updates": Value::Object(updates.clone())}),
    )?;
    Ok(json!({"updates": Value::Object(updates), "checkedAt": checked_at, "cached": false}))
}

