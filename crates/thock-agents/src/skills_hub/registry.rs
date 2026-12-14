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

use serde_json::{json, Value};

use super::core::*;
use super::fsutil::*;
// ===== registry read/write and trash purge =====

pub(super) struct Registry {
    pub(super) repos: Vec<Value>,
    pub(super) skills: Vec<Value>,
}

/// upstream DEFAULT_REPOS.
pub(super) fn default_repos() -> Vec<Value> {
    vec![
        json!({"owner": "anthropics", "name": "skills", "branch": "main", "enabled": true}),
        json!({"owner": "ComposioHQ", "name": "awesome-claude-skills", "branch": "master", "enabled": true}),
        json!({"owner": "cexll", "name": "myclaude", "branch": "master", "enabled": true}),
        json!({"owner": "JimLiu", "name": "baoyu-skills", "branch": "main", "enabled": true}),
    ]
}

/// upstream readRegistry: file missing / parse failure -> default; repos not an array -> DEFAULT_REPOS;
/// skills not an array -> [].
pub(super) fn read_registry() -> Registry {
    if let Some(value) = read_json(&registry_path()) {
        if value.is_object() {
            let repos = value
                .get("repos")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_else(default_repos);
            let skills = value
                .get("skills")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            return Registry { repos, skills };
        }
    }
    Registry {
        repos: default_repos(),
        skills: Vec::new(),
    }
}

pub(super) fn save_registry(registry: &Registry) -> SkillResult<()> {
    write_json(
        &registry_path(),
        &json!({"repos": &registry.repos, "skills": &registry.skills}),
    )
}

/// The entry's trashedAt (JS truthy semantics: only a non-zero number counts as trashed).
pub(super) fn trashed_at_of(skill: &Value) -> Option<f64> {
    skill
        .get("trashedAt")
        .and_then(Value::as_f64)
        .filter(|n| *n != 0.0)
}

/// upstream purgeExpiredTrash: trashedAt at least TRASH_TTL_MS ago -> delete the trash directory + remove the registry
/// entry; best-effort overall.
pub(super) fn purge_expired_trash() {
    let now = now_ms();
    let mut registry = read_registry();
    let mut dirty = false;
    registry.skills.retain(|skill| {
        let Some(trashed_at) = trashed_at_of(skill) else {
            return true;
        };
        if now as f64 - trashed_at < TRASH_TTL_MS as f64 {
            return true;
        }
        if let Some(trashed_directory) = skill.get("trashedDirectory").and_then(Value::as_str) {
            if !trashed_directory.is_empty() {
                remove_path(&trash_dir().join(trashed_directory));
            }
        }
        dirty = true;
        false
    });
    if dirty {
        let _ = save_registry(&registry);
    }
}
