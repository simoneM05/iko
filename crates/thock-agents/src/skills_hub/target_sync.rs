//! Skills hub backend: migrated from the Rust port `skills_hub/` of the reference project desktop-cc-gui
//! (MIT, Copyright (c) 2026 Thomas Ricouard / zhukunpenglinyutong (朱昆鹏)),
//! traceable upstream to TokenTracker's `skills-manager.js` / `skill-usage.js` (MIT).
//!
//! Differences from the reference implementation (all adaptations to this repo):
//! 1. The SSOT root is `skills-hub/` under this app's data directory (`paths::app_home()`),
//!    overridable with env `THOCK_SKILLS_HUB_HOME` (test injection point). The reference uses
//!    `~/.ccgui/skills`; it is kept apart from this app's writable storage and shares no registry.
//! 2. Sync targets cover every CLI this app integrates (Claude / Codex / Kimi / Grok / PI /
//!    OMP / dsh / Antigravity / Gemini / OpenCode / Qoder / Qoder CN / Hermes)
//!    plus the cross-agent `~/.agents`; engine directories resolve via `engine::engine_home` and
//!    `engine::codex_home`, honouring each CLI's own env (`CLAUDE_CONFIG_DIR` /
//!    `CODEX_HOME` / `GROK_HOME` / `PI_CODING_AGENT_DIR`...) and the settings page's Codex
//!    directory override. Targets that only appear in CLI directories and are not managed by this app are read-only sources
//!    (Codex / dsh `.system`, Codex plugin cache, bundled built-in skills).
//! 3. skill_usage statistics are scoped to Claude Code session transcripts
//!    (`<claude home>/projects/**/*.jsonl`), and the response carries a scope field explaining it; other
//!    engines have no reliably readable Skill invocation records, so when unavailable it shows "no data available yet".
//! 4. Delete/uninstall entry points always refuse read-only sources (built-in, system, plugin), protecting
//!    the bundled skills installed by `creator_skill.rs`.

use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

use super::core::*;
use super::fsutil::*;
use super::registry::*;
use super::scan::*;
// ===== classify / scan / sync / remove / installed list =====

/// On-disk tri-state of a single (skill, target) (multi-directory core of upstream classifyTargetSkill):
/// exists under any baseDir (resolvable symlink or real entity) -> "synced" (short-circuit);
/// otherwise if the candidate is a dangling symlink -> "orphan"; otherwise "off".
pub(super) fn classify_in_dirs(directory: &str, base_dirs: &[PathBuf]) -> &'static str {
    let mut state = "off";
    for base_dir in base_dirs {
        let Some(candidate) = target_skill_path(base_dir, directory) else {
            continue;
        };
        if candidate.exists() {
            return "synced";
        }
        if is_symlink(&candidate) {
            state = "orphan";
        }
    }
    state
}

pub(super) fn classify_target_skill(directory: &str, target_id: &str) -> &'static str {
    let Some(target) = target_by_id(target_id) else {
        return "off";
    };
    classify_in_dirs(directory, &target_dirs(target))
}

/// upstream scanTargetSkill: true if the candidate exists (symlinks included) under any baseDir.
pub(super) fn scan_target_skill(directory: &str, target_id: &str) -> bool {
    let Some(target) = target_by_id(target_id) else {
        return false;
    };
    target_dirs(target).iter().any(|base_dir| {
        target_skill_path(base_dir, directory)
            .map(|candidate| candidate.exists() || is_symlink(&candidate))
            .unwrap_or(false)
    })
}

/// Local source directory recorded at import: these are the user's own files, and sync and remove must both avoid them,
/// otherwise "taking it under management" would silently overwrite/delete the user's local copy (hard requirement of migration plan §3.2).
fn preserved_source_for(directory: &str) -> Option<PathBuf> {
    let registry = read_registry();
    registry
        .skills
        .iter()
        .filter(|entry| trashed_at_of(entry).is_none())
        .find(|entry| eq_ignore_case(&js_string(entry.get("directory")), directory))
        .and_then(|entry| entry.get("sourcePath"))
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
}

/// upstream syncSkillToTarget: SSOT -> target symlink; on any failure fall back to a recursive copy of the whole directory.
pub(super) fn sync_skill_to_target(directory: &str, target_id: &str) -> SkillResult<()> {
    let target = target_by_id(target_id)
        .ok_or_else(|| SkillError::other(format!("Unsupported target: {target_id}")))?;
    let source = managed_skill_path(directory)?;
    if !source.exists() {
        return Err(SkillError::other(format!(
            "Managed skill not found: {directory}"
        )));
    }
    let preserved = preserved_source_for(directory);
    for base_dir in target_dirs(target) {
        let dest = target_skill_path(&base_dir, directory)
            .ok_or_else(|| SkillError::other(format!("Invalid skill directory: {directory}")))?;
        // The user's own source copy is left as is; it already counts as a copy for this target.
        if preserved.as_deref() == Some(dest.as_path()) {
            continue;
        }
        assert_not_nested(&source, &dest)?;
        if let Some(parent) = dest.parent() {
            ensure_dir(parent)?;
        }
        remove_path(&dest);
        if symlink_dir(&source, &dest).is_err() {
            copy_dir(&source, &dest)?;
        }
    }
    Ok(())
}

/// upstream removeSkillFromTarget: removePath + clean up empty ancestors level by level up to baseDir.
pub(super) fn remove_skill_from_target(directory: &str, target_id: &str) {
    let Some(target) = target_by_id(target_id) else {
        return;
    };
    let preserved = preserved_source_for(directory);
    for base_dir in target_dirs(target) {
        let Some(target_path) = target_skill_path(&base_dir, directory) else {
            continue;
        };
        if preserved.as_deref() == Some(target_path.as_path()) {
            continue;
        }
        remove_path(&target_path);
        if let Some(parent) = target_path.parent() {
            remove_empty_ancestors(parent, &base_dir);
        }
    }
}

// ===== Multi-target sync results (reported per target; an overall ok never hides partial failures) =====

/// Sync per target and collect the results. The caller (UI) uses them to tell "all synced" apart from "partial failure"
/// instead of getting a vague success.
pub(super) fn sync_targets_with_results(
    directory: &str,
    target_ids: &[String],
) -> (bool, Vec<Value>) {
    let mut all_ok = true;
    let mut results = Vec::new();
    for target_id in target_ids {
        match sync_skill_to_target(directory, target_id) {
            Ok(()) => results.push(json!({"target": target_id, "ok": true, "error": Value::Null})),
            Err(error) => {
                all_ok = false;
                results.push(json!({"target": target_id, "ok": false, "error": error.to_string()}));
            }
        }
    }
    (all_ok, results)
}

/// Remove per target and read back the result: ok = no entity/dangling link of the skill remains under that target.
/// The deletion itself is best-effort (same as upstream), but the result is not silent: the UI can tell the user
/// which engine copy was not fully removed. `kept` marks that the target is the user's own source copy (never
/// in scope for deletion, so keeping it is the correct result); the UI uses it to avoid saying "removed".
pub(super) fn remove_targets_with_results(directory: &str, target_ids: &[String]) -> Vec<Value> {
    let preserved = preserved_source_for(directory);
    let mut results = Vec::new();
    for target_id in target_ids {
        // The user's own source copy is not in scope for deletion: keeping it is the correct result.
        let keep_preserved = preserved.as_deref().is_some_and(|path| {
            target_by_id(target_id).is_some_and(|target| {
                target_dirs(target)
                    .iter()
                    .any(|base_dir| target_skill_path(base_dir, directory).as_deref() == Some(path))
            })
        });
        remove_skill_from_target(directory, target_id);
        let gone = !scan_target_skill(directory, target_id);
        results.push(json!({
            "target": target_id,
            "ok": gone || keep_preserved,
            "kept": keep_preserved,
            "error": if gone || keep_preserved { Value::Null } else { json!("copy still present") },
        }));
    }
    results
}

/// Validate the target list sent by the frontend: unknown ids are rejected outright (not silently filtered).
pub(super) fn validate_targets(target_ids: &[String]) -> SkillResult<()> {
    for id in target_ids {
        if target_by_id(id).is_none() {
            return Err(SkillError::coded(
                "invalid_input",
                format!("Unsupported target: {id}"),
            ));
        }
    }
    Ok(())
}

/// Look up in registry skills by `id == id || key == id` (shared by several upstream mutations).
pub(super) fn find_skill_position(skills: &[Value], id: &str) -> Option<usize> {
    skills.iter().position(|entry| {
        entry.get("id").and_then(Value::as_str) == Some(id)
            || entry.get("key").and_then(Value::as_str) == Some(id)
    })
}

/// upstream listInstalledSkills: purge trash first, then merge managed + unmanaged and sort by name.
pub(super) fn list_installed_skills() -> Vec<Value> {
    purge_expired_trash();
    let registry = read_registry();
    let mut managed: Vec<Value> = Vec::new();
    for skill in &registry.skills {
        if trashed_at_of(skill).is_some() {
            continue;
        }
        let directory = js_string(skill.get("directory"));
        let intended: HashSet<String> = skill
            .get("targets")
            .and_then(Value::as_array)
            .map(|arr| {
                arr.iter()
                    .filter_map(Value::as_str)
                    .map(str::to_string)
                    .collect()
            })
            .unwrap_or_default();
        let mut target_states = Map::new();
        let mut targets: Vec<Value> = Vec::new();
        for target in TARGETS.iter() {
            let mut state = classify_target_skill(&directory, target.id);
            // The registry intends it but it is missing on disk -> orphan.
            if state == "off" && intended.contains(target.id) {
                state = "orphan";
            }
            target_states.insert(target.id.to_string(), json!(state));
            if state == "synced" {
                targets.push(json!(target.id));
            }
        }
        let mut entry = skill.as_object().cloned().unwrap_or_default();
        entry.insert("managed".to_string(), json!(true));
        entry.insert("targets".to_string(), Value::Array(targets));
        entry.insert("targetStates".to_string(), Value::Object(target_states));
        managed.push(Value::Object(entry));
    }

    let managed_dirs: HashSet<String> = managed
        .iter()
        .map(|skill| js_string(skill.get("directory")).to_lowercase())
        .collect();

    // unmanaged: scan the local skills of every target + read-only sources (Codex `.system`,
    // Codex plugin cache), merged across sources by lowercased directory. Skills from read-only sources
    // are marked sourceKind/readonly, and the UI disables delete entry points accordingly.
    let mut unmanaged: Vec<Value> = Vec::new();
    let mut unmanaged_index: HashMap<String, usize> = HashMap::new();

    /// Source priority when merging same-kind entries: read-only protection outranks plain local entries.
    fn kind_rank(kind: &str) -> u8 {
        match kind {
            "builtin" | "account" => 4,
            "system" => 3,
            "plugin" => 2,
            _ => 1,
        }
    }

    let mut roots: Vec<(PathBuf, Option<&'static Target>, Option<&'static str>)> = Vec::new();
    for target in TARGETS.iter() {
        for base_dir in target_dirs(target) {
            roots.push((base_dir, Some(target), None));
        }
    }
    for source in readonly_sources() {
        roots.push((source.dir, None, Some(source.kind.as_str())));
    }

    for (base_dir, target, readonly_kind) in roots {
        for directory in scan_skill_directories(&base_dir) {
            if directory.is_empty() || managed_dirs.contains(&directory.to_lowercase()) {
                continue;
            }
            let Some(marker) = find_skill_marker(&base_dir.join(&directory)) else {
                continue;
            };
            let markdown = read_text(&marker).unwrap_or_default();
            let fallback =
                install_name_from_directory(&directory).unwrap_or_else(|| directory.clone());
            let metadata = read_skill_metadata(&markdown, &fallback);
            // Built-in skill names are reserved (creator_skill installs them into each engine's skills root),
            // and the read-only source directories themselves are treated as read-only too.
            let kind = if is_bundled_skill_name(&directory) {
                "builtin".to_string()
            } else if let Some(kind) = readonly_kind {
                kind.to_string()
            } else if is_synced_dir(&directory) {
                ReadonlyKind::Account.as_str().to_string()
            } else {
                "local".to_string()
            };
            let key = directory.to_lowercase();
            let index = match unmanaged_index.get(&key) {
                Some(&i) => i,
                None => {
                    let target_states: Map<String, Value> = TARGETS
                        .iter()
                        .map(|t| (t.id.to_string(), json!("off")))
                        .collect();
                    unmanaged.push(json!({
                        "id": format!("local:{directory}"),
                        "key": format!("local:{directory}"),
                        "name": metadata.name,
                        "description": metadata.description,
                        "directory": directory,
                        "readmeUrl": Value::Null,
                        "repoOwner": Value::Null,
                        "repoName": Value::Null,
                        "repoBranch": Value::Null,
                        "installedAt": Value::Null,
                        "managed": false,
                        "sourceKind": kind,
                        "readonly": kind != "local",
                        "targets": [],
                        "targetStates": Value::Object(target_states),
                        "targetPaths": {},
                    }));
                    unmanaged_index.insert(key, unmanaged.len() - 1);
                    unmanaged.len() - 1
                }
            };
            let entry = &mut unmanaged[index];
            let current_kind = js_string(entry.get("sourceKind"));
            if kind_rank(&kind) > kind_rank(&current_kind) {
                entry["sourceKind"] = json!(kind);
                entry["readonly"] = json!(kind != "local");
            }
            // A read-only source is not a managed copy of any engine: it does not take part in targetStates' synced marking.
            let Some(target) = target else {
                if let Some(paths) = entry.get_mut("targetPaths").and_then(Value::as_object_mut) {
                    let label = format!("{}:{}", kind, base_dir.to_string_lossy());
                    paths
                        .entry(label)
                        .or_insert_with(|| json!(base_dir.join(&directory).to_string_lossy()));
                }
                continue;
            };
            if let Some(targets) = entry.get_mut("targets").and_then(Value::as_array_mut) {
                if !targets.iter().any(|t| t.as_str() == Some(target.id)) {
                    targets.push(json!(target.id));
                }
            }
            if let Some(states) = entry.get_mut("targetStates").and_then(Value::as_object_mut) {
                states.insert(target.id.to_string(), json!("synced"));
            }
            if let Some(paths) = entry.get_mut("targetPaths").and_then(Value::as_object_mut) {
                // Record only the first matching target path.
                paths
                    .entry(target.id.to_string())
                    .or_insert_with(|| json!(base_dir.join(&directory).to_string_lossy()));
            }
        }
    }

    managed.extend(unmanaged);
    // codepoint ordering (a planned deviation from upstream's localeCompare); Rust sort_by is stable.
    managed.sort_by(|a, b| js_string(a.get("name")).cmp(&js_string(b.get("name"))));
    managed
}

/// Read the SKILL.md of an installed/local skill (for the detail panel). The directory parameter goes through the same
/// relative-path sanitization and symlink protection as the other entry points; returns only the text and a truncation flag,
/// and does not accept absolute paths supplied by the frontend.
pub(super) const SKILL_CONTENT_MAX_BYTES: usize = 512 * 1024;

pub(super) fn read_skill_content(directory: &str) -> SkillResult<Value> {
    let Some(safe) = sanitize_local_skill_path(directory) else {
        return Err(SkillError::coded(
            "invalid_input",
            "Invalid skill directory",
        ));
    };
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(managed) = managed_skill_path(&safe) {
        candidates.push(managed);
    }
    for target in TARGETS.iter() {
        for base_dir in target_dirs(target) {
            if let Some(path) = target_skill_path(&base_dir, &safe) {
                candidates.push(path);
            }
        }
    }
    for source in readonly_sources() {
        if let Some(path) = target_skill_path(&source.dir, &safe) {
            candidates.push(path);
        }
    }
    for candidate in candidates {
        let Some(marker) = find_skill_marker(&candidate) else {
            continue;
        };
        return content_of(&marker, &safe);
    }
    Err(SkillError::coded(
        "not_found",
        "SKILL.md not found for this skill",
    ))
}

/// The text of a SKILL.md, cut when it is too long.
pub(super) fn content_of(marker: &Path, directory: &str) -> SkillResult<Value> {
    let bytes = fs::read(marker).map_err(SkillError::from)?;
    let truncated = bytes.len() > SKILL_CONTENT_MAX_BYTES;
    let slice = if truncated {
        &bytes[..SKILL_CONTENT_MAX_BYTES]
    } else {
        &bytes[..]
    };
    Ok(json!({
        "directory": directory,
        "path": marker.to_string_lossy(),
        "markdown": String::from_utf8_lossy(slice).into_owned(),
        "truncated": truncated,
    }))
}
