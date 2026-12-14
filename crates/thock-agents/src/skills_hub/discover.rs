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

use serde_json::Value;

// ===== Locate skill directories in the repo tree (shared by install and update) =====

/// upstream's `/(^|\/)SKILL\.md$/i` check (case-insensitive).
pub(super) fn is_skill_md_path(path: &str) -> bool {
    let bytes = path.as_bytes();
    if bytes.len() == "skill.md".len() {
        return bytes.eq_ignore_ascii_case(b"skill.md");
    }
    bytes.len() >= "/skill.md".len()
        && bytes[bytes.len() - "/skill.md".len()..].eq_ignore_ascii_case(b"/skill.md")
}

/// Equivalent to upstream's `docPath.replace(/(^|\/)(?:SKILL|skill)\.md$/i, "")`.
pub(super) fn strip_skill_md_suffix(doc_path: &str) -> &str {
    let bytes = doc_path.as_bytes();
    if bytes.len() == "skill.md".len() && bytes.eq_ignore_ascii_case(b"skill.md") {
        return "";
    }
    if bytes.len() >= "/skill.md".len()
        && bytes[bytes.len() - "/skill.md".len()..].eq_ignore_ascii_case(b"/skill.md")
    {
        return &doc_path[..doc_path.len() - "/skill.md".len()];
    }
    doc_path
}

// ===== skills.sh details: find SKILL.md in the repo and read back its body =====

/// Normalize a skills.sh skill id: lowercase, `:` -> `-` (the site's
/// `react:components` is `react-components` in the repo).
pub(super) fn normalize_skill_id(value: &str) -> String {
    value.trim().to_lowercase().replace(':', "-")
}

/// Match score between a directory name and a skill id: 3 = identical; 2 = one is the other with the repo prefix
/// stripped (`vercel-react-best-practices` <-> `react-best-practices`); 0 = no match.
fn skill_dir_score(folder: &str, wanted: &str) -> u8 {
    let folder = normalize_skill_id(folder);
    if folder.is_empty() {
        return 0;
    }
    if folder == wanted {
        return 3;
    }
    if wanted.ends_with(&format!("-{folder}")) || folder.ends_with(&format!("-{wanted}")) {
        return 2;
    }
    0
}

/// Find, by directory name in the repo tree, the directory holding `SKILL.md` for a skills.sh skill id
/// (returns the directory path without `/SKILL.md`; a root SKILL.md returns an empty string, since skills.sh
/// only points at it when the id equals the repo name).
///
/// The matching rules accept only three cases: "same name / repo prefix stripped / `:` replaced by `-`"; with several hits the shallowest wins;
/// if nothing matches, return None: better to report not_found and send people to GitHub than to pass off another skill's
/// body as this one.
pub(super) fn resolve_skill_dir_in_tree(tree: &[Value], skill_id: &str) -> Option<String> {
    let wanted = normalize_skill_id(skill_id);
    if wanted.is_empty() {
        return None;
    }
    let mut best: Option<(u8, usize, String)> = None;
    for entry in tree {
        if entry.get("type").and_then(Value::as_str) != Some("blob") {
            continue;
        }
        let Some(path) = entry.get("path").and_then(Value::as_str) else {
            continue;
        };
        if !is_skill_md_path(path) {
            continue;
        }
        let dir = strip_skill_md_suffix(path).trim_end_matches('/');
        let folder = dir.rsplit('/').next().unwrap_or("");
        let score = skill_dir_score(folder, &wanted);
        if score == 0 {
            continue;
        }
        let depth = dir.matches('/').count();
        let better = match &best {
            None => true,
            Some((best_score, best_depth, best_dir)) => {
                score > *best_score
                    || (score == *best_score
                        && (depth < *best_depth
                            || (depth == *best_depth && dir < best_dir.as_str())))
            }
        };
        if better {
            best = Some((score, depth, dir.to_string()));
        }
    }
    best.map(|(_, _, dir)| dir)
}

/// All blobs in the same directory (install uses the same check when downloading a directory's files).
pub(super) fn skill_dir_files<'a>(tree: &'a [Value], dir: &str) -> Vec<&'a Value> {
    let prefix = format!("{dir}/");
    tree.iter()
        .filter(|entry| {
            entry.get("type").and_then(Value::as_str) == Some("blob")
                && entry
                    .get("path")
                    .and_then(Value::as_str)
                    .map(|path| path == dir || path.starts_with(&prefix))
                    .unwrap_or(false)
        })
        .collect()
}

/// Whether the directory has a `SKILL.md` (uppercase first, then `skill.md`).
pub(super) fn dir_has_skill_md(tree: &[Value], dir: &str) -> bool {
    skill_dir_files(tree, dir).iter().any(|entry| {
        entry
            .get("path")
            .and_then(Value::as_str)
            .map(is_skill_md_path)
            .unwrap_or(false)
    })
}

/// When the given directory has no SKILL.md, resolve again in the tree using the skills.sh id rules
/// (`vercel-react-best-practices` → `skills/react-best-practices`).
pub(super) fn resolve_existing_skill_dir(tree: &[Value], requested: &str) -> Option<String> {
    if dir_has_skill_md(tree, requested) {
        return Some(requested.to_string());
    }
    let skill_id = requested.rsplit('/').next().unwrap_or(requested);
    let resolved = resolve_skill_dir_in_tree(tree, skill_id)?;
    if resolved.is_empty() || !dir_has_skill_md(tree, &resolved) {
        return None;
    }
    Some(resolved)
}

