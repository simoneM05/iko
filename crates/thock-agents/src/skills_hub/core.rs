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
//!    plus the cross-agent `~/.agents`; each CLI's home follows its own env and the settings page
//!    override (see `engine::engine_home` / `engine::codex_home`). Targets whose home does not exist
//!    are marked `available: false` and hidden by the UI. Targets that only appear in CLI directories and are not
//!    managed by this app are read-only sources (Codex `.system` and plugin caches, dsh `.system`,
//!    bundled built-in skills).
//! 3. skill_usage statistics are scoped to Claude Code session transcripts
//!    (`<claude home>/projects/**/*.jsonl`), and the response carries a scope field explaining it; other
//!    engines have no reliably readable Skill invocation records, so when unavailable it shows "no data available yet".
//! 4. Delete/uninstall entry points always refuse read-only sources (built-in, system, plugin), protecting
//!    the bundled skills installed by `creator_skill.rs`.

use serde_json::{json, Value};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use super::fsutil::*;
// ===== Constants (aligned with upstream skills-manager.js / skill-usage.js) =====

pub(super) const FETCH_TIMEOUT: Duration = Duration::from_secs(20); // upstream FETCH_TIMEOUT_MS
pub(super) const UPDATE_CACHE_TTL_MS: i64 = 60 * 60 * 1000; // 1 hour
pub(super) const UPDATE_CHECK_CONCURRENCY: usize = 2; // upstream UPDATE_CHECK_CONCURRENCY
pub(super) const TRASH_TTL_MS: i64 = 5 * 60 * 1000; // 5 minutes
pub(super) const MAX_LOCAL_SKILL_SCAN_DEPTH: usize = 3; // upstream MAX_LOCAL_SKILL_SCAN_DEPTH
pub(super) const HASH_IGNORE: [&str; 4] = [".git", ".DS_Store", "Thumbs.db", ".gitignore"];

// ===== Error type: RateLimit must be recognised and propagated separately under allSettled semantics =====

#[derive(Debug)]
pub(super) enum SkillError {
    /// GitHub / skills.sh rate limit (HTTP 429|403); the message must match upstream.
    RateLimited(String),
    /// Failure with an error code: the frontend uses it to offer the matching recovery path.
    Coded(&'static str, String),
    Other(String),
}

impl SkillError {
    pub(super) fn other(message: impl Into<String>) -> Self {
        Self::Other(message.into())
    }
    pub(super) fn coded(code: &'static str, message: impl Into<String>) -> Self {
        Self::Coded(code, message.into())
    }
    pub(super) fn is_rate_limited(&self) -> bool {
        matches!(self, Self::RateLimited(_))
    }
}

impl std::fmt::Display for SkillError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::RateLimited(m) | Self::Coded(_, m) | Self::Other(m) => write!(f, "{m}"),
        }
    }
}

impl std::error::Error for SkillError {}

impl From<std::io::Error> for SkillError {
    fn from(error: std::io::Error) -> Self {
        let code = match error.kind() {
            std::io::ErrorKind::NotFound => "not_found",
            std::io::ErrorKind::PermissionDenied => "permission",
            std::io::ErrorKind::AlreadyExists => "conflict",
            _ => "internal",
        };
        Self::coded(code, error.to_string())
    }
}

pub(super) type SkillResult<T> = Result<T, SkillError>;

// ===== Path resolution: SSOT root (injectable) and the engine targets managed by this app =====

pub(super) fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// SSOT root: env `THOCK_SKILLS_HUB_HOME` overrides it (test injection point),
/// default `~/.kitsubi/skills-hub` (this app's own data directory, kept apart from the reference project).
pub(super) fn skills_root() -> PathBuf {
    if let Some(override_dir) = std::env::var_os("THOCK_SKILLS_HUB_HOME") {
        if !override_dir.is_empty() {
            return PathBuf::from(override_dir);
        }
    }
    crate::paths::app_home().join("skills-hub")
}

pub(super) fn registry_path() -> PathBuf {
    skills_root().join("registry.json")
}
pub(super) fn ssot_dir() -> PathBuf {
    skills_root().join("managed")
}
pub(super) fn trash_dir() -> PathBuf {
    skills_root().join(".trash")
}
pub(super) fn tmp_dir() -> PathBuf {
    skills_root().join("tmp")
}
pub(super) fn updates_cache_path() -> PathBuf {
    skills_root().join("updates-cache.json")
}

pub(super) fn is_dir(path: &Path) -> bool {
    fs::metadata(path)
        .map(|meta| meta.is_dir())
        .unwrap_or(false)
}

// ===== Target engines: each CLI's own user-level skills root =====
//
// Register only directories a CLI actually reads: copies written elsewhere are invisible to the engine, which is fake sync. Directory
// resolution shares `engine::engine_home` / `codex_home` with the settings and chat pages, plus each CLI's own
// environment variables (Claude's `CLAUDE_CONFIG_DIR`, Codex's `CODEX_HOME` and the settings page
// override, Grok's `GROK_HOME`...), and targets whose engine home does not exist (CLI not installed)
// are marked unavailable and hidden by the UI, to avoid conjuring a pile of empty directories.

/// pi / omp user skills live in the agent directory (`$PI_CODING_AGENT_DIR` /
/// `$OMP_CODING_AGENT_DIR`, default `~/.pi/agent`, `~/.omp/agent`), not in the config root;
/// omp is a fork of pi and honours both variables.
fn coding_agent_home(env_keys: &[&str], home_dir_name: &str) -> PathBuf {
    for key in env_keys {
        if let Some(dir) = std::env::var_os(key).filter(|value| !value.is_empty()) {
            return PathBuf::from(dir);
        }
    }
    crate::engine::engine_home(None, home_dir_name).join("agent")
}

/// One Antigravity target covers three homes: the app's bundled `agy` engine (CLI),
/// the Antigravity app and Antigravity IDE (the reference implementation's scan scope).
fn antigravity_homes() -> Vec<PathBuf> {
    let mut homes = vec![crate::engine::engine_home(
        Some("ANTIGRAVITY_HOME"),
        ".gemini/antigravity-cli",
    )];
    for home in [".gemini/antigravity", ".gemini/antigravity-ide"] {
        homes.push(crate::engine::engine_home(None, home));
    }
    homes
}

/// Sync targets managed by this app; `agents` is the cross-agent shared skills root (Claude /
/// Codex / Kimi / dsh etc. all read it), keeping the reference implementation's hidden target: not in the UI engine
/// list, but part of scan/classify/sync, so that "remove one engine's copy" stays complete.
pub(super) enum TargetKind {
    Claude,
    Codex,
    Kimi,
    Grok,
    Pi,
    Omp,
    Dsh,
    Agy,
    Gemini,
    Opencode,
    Qoder,
    QoderCn,
    Hermes,
    Agents,
}

pub(super) struct Target {
    pub(super) id: &'static str,
    pub(super) label: &'static str,
    pub(super) visible: bool, // visible=false stays out of targetList
    pub(super) kind: TargetKind,
}

/// User-level skills roots for every integrated CLI; order matches the settings page engine list
/// (ENGINE_IDS in `config.rs`), with Gemini CLI / Hermes appended at the end.
pub(super) static TARGETS: [Target; 14] = [
    Target {
        id: "claude",
        label: "Claude",
        visible: true,
        kind: TargetKind::Claude,
    },
    Target {
        id: "codex",
        label: "Codex",
        visible: true,
        kind: TargetKind::Codex,
    },
    Target {
        id: "kimi",
        label: "Kimi",
        visible: true,
        kind: TargetKind::Kimi,
    },
    Target {
        id: "grok",
        label: "Grok",
        visible: true,
        kind: TargetKind::Grok,
    },
    Target {
        id: "pi",
        label: "PI",
        visible: true,
        kind: TargetKind::Pi,
    },
    Target {
        id: "omp",
        label: "OMP",
        visible: true,
        kind: TargetKind::Omp,
    },
    Target {
        id: "dsh",
        label: "DeepSeek",
        visible: true,
        kind: TargetKind::Dsh,
    },
    Target {
        id: "agy",
        label: "Antigravity",
        visible: true,
        kind: TargetKind::Agy,
    },
    Target {
        id: "gemini",
        label: "Gemini",
        visible: true,
        kind: TargetKind::Gemini,
    },
    Target {
        id: "opencode",
        label: "OpenCode",
        visible: true,
        kind: TargetKind::Opencode,
    },
    Target {
        id: "qoder",
        label: "Qoder",
        visible: true,
        kind: TargetKind::Qoder,
    },
    Target {
        id: "qoder-cn",
        label: "Qoder CN",
        visible: true,
        kind: TargetKind::QoderCn,
    },
    Target {
        id: "hermes",
        label: "Hermes",
        visible: true,
        kind: TargetKind::Hermes,
    },
    Target {
        id: "agents",
        label: "Agents",
        visible: false,
        kind: TargetKind::Agents,
    },
];

pub(super) fn target_by_id(id: &str) -> Option<&'static Target> {
    TARGETS.iter().find(|target| target.id == id)
}

fn skills_dirs_for_id(id: &str) -> Vec<PathBuf> {
    target_by_id(id).map(target_dirs).unwrap_or_default()
}

/// The target's engine home (parent of the skills root); multi-directory targets (Antigravity) return several.
pub(super) fn target_home_dirs(target: &Target) -> Vec<PathBuf> {
    match target.kind {
        TargetKind::Claude => vec![crate::engine::engine_home(Some("CLAUDE_CONFIG_DIR"), ".claude")],
        TargetKind::Codex => vec![crate::engine::codex_home()],
        TargetKind::Kimi => vec![crate::engine::engine_home(Some("KIMI_CODE_HOME"), ".kimi-code")],
        TargetKind::Grok => vec![crate::engine::engine_home(Some("GROK_HOME"), ".grok")],
        TargetKind::Pi => vec![coding_agent_home(&["PI_CODING_AGENT_DIR"], ".pi")],
        TargetKind::Omp => vec![coding_agent_home(
            &["OMP_CODING_AGENT_DIR", "PI_CODING_AGENT_DIR"],
            ".omp",
        )],
        TargetKind::Dsh => vec![crate::engine::engine_home(Some("DSH_HOME"), ".dsh")],
        TargetKind::Agy => antigravity_homes(),
        TargetKind::Gemini => vec![crate::engine::engine_home(Some("GEMINI_DIR"), ".gemini")],
        TargetKind::Opencode => vec![crate::engine::engine_home(Some("XDG_CONFIG_HOME"), ".config")
            .join("opencode")],
        TargetKind::Qoder => vec![crate::engine::engine_home(None, ".qoder")],
        TargetKind::QoderCn => vec![crate::engine::engine_home(None, ".qoder-cn")],
        TargetKind::Hermes => vec![crate::engine::engine_home(Some("HERMES_HOME"), ".hermes")],
        TargetKind::Agents => vec![crate::engine::engine_home(None, ".agents")],
    }
}

/// Target directories are resolved dynamically from env/home at call time (tests can inject via HOME / each CLI's env).
pub(super) fn target_dirs(target: &Target) -> Vec<PathBuf> {
    target_home_dirs(target)
        .into_iter()
        .map(|home| home.join("skills"))
        .collect()
}

/// Equivalent to upstream targetPrimaryDir (multi-directory targets use the first one for UI display).
pub(super) fn target_primary_dir(target: &Target) -> PathBuf {
    target_dirs(target).into_iter().next().unwrap_or_default()
}

/// Whether the engine is installed (home exists): the UI uses it to hide CLIs that are not installed. Existing copies
/// (including orphans whose copy is gone) are unaffected: uninstalling a CLI must not hide the cleanup path too.
fn target_available(target: &Target) -> bool {
    target_dirs(target)
        .iter()
        .any(|dir| is_dir(dir) || dir.parent().is_some_and(is_dir))
}

/// Equivalent to upstream targetList: visible targets only. `available` is a local extension.
pub(super) fn target_list() -> Vec<Value> {
    TARGETS
        .iter()
        .filter(|target| target.visible)
        .map(|t| {
            json!({
                "id": t.id,
                "label": t.label,
                "path": target_primary_dir(t).to_string_lossy(),
                "readonly": false,
                "available": target_available(t),
            })
        })
        .collect()
}

/// Skills roots whose engine home already exists and can be written directly (including the hidden `agents`).
/// `creator_skill` uses it to install the bundled built-in skills into every installed CLI:
/// it does not create directories for engines that are not installed (consistent with `creator_skill`'s existing convention).
pub fn installed_engine_skill_roots() -> Vec<PathBuf> {
    let mut roots: Vec<PathBuf> = Vec::new();
    for target in TARGETS.iter() {
        let homes = target_home_dirs(target);
        for (home, root) in homes.into_iter().zip(target_dirs(target)) {
            if !home.is_dir() || roots.contains(&root) {
                continue;
            }
            roots.push(root);
        }
    }
    roots
}

// ===== Read-only sources: skill directories this app does not manage, only scans and displays =====

/// Kind of read-only source. The UI uses it to tell "built-in / system / plugin-provided" apart and disables every delete entry point.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(super) enum ReadonlyKind {
    /// Bundled built-in skill (installed by creator_skill.rs into each engine's skills root).
    Builtin,
    /// Codex's own `.system` skills.
    System,
    /// Skills shipped with plugins in the Codex plugin cache.
    Plugin,
    /// Downloaded by Claude Code from the claude.ai account: the next sync
    /// would bring a deleted one back.
    Account,
}

impl ReadonlyKind {
    pub(super) fn as_str(self) -> &'static str {
        match self {
            Self::Builtin => "builtin",
            Self::System => "system",
            Self::Plugin => "plugin",
            Self::Account => "account",
        }
    }
}

pub(super) struct ReadonlySource {
    pub(super) kind: ReadonlyKind,
    pub(super) dir: PathBuf,
}

/// Directory name of the built-in skill (= `creator_skill::SKILL_ID`). Even when these directories appear in
/// an engine's managed target root they are treated as "built-in": read-only, no delete/import.
pub(super) fn bundled_skill_names() -> HashSet<String> {
    [crate::creator_skill::SKILL_ID.to_string()]
        .into_iter()
        .collect()
}

/// Read-only source directories that currently exist. The engine's own `.system` (Codex / dsh) and the plugin
/// cache directory do not exist when not installed; the function returns only directories that really exist.
pub(super) fn readonly_sources() -> Vec<ReadonlySource> {
    let mut out: Vec<ReadonlySource> = Vec::new();
    let mut push_system = |dir: PathBuf| {
        if is_dir(&dir) {
            out.push(ReadonlySource {
                kind: ReadonlyKind::System,
                dir,
            });
        }
    };
    let codex_home = crate::engine::codex_home();
    push_system(codex_home.join("skills").join(".system"));
    // dsh's user skills root also has a `.system` subdirectory (shipped with the CLI).
    for dir in skills_dirs_for_id("dsh") {
        push_system(dir.join(".system"));
    }
    for (dir, _) in crate::slash_commands::codex_plugin_skills_dirs(&codex_home) {
        out.push(ReadonlySource {
            kind: ReadonlyKind::Plugin,
            dir,
        });
    }
    out
}

/// Whether the folder is in the part Claude Code reserves for the claude.ai sync.
pub(super) fn is_synced_dir(directory: &str) -> bool {
    directory
        .split('/')
        .next()
        .is_some_and(|first| first.eq_ignore_ascii_case(super::arriving::SYNCED_DIR))
}

/// Source kind of a skill directory (for UI badges and write-operation gating).
pub(super) fn readonly_kind_for_dir(directory: &str) -> Option<ReadonlyKind> {
    let leaf = install_name_from_directory(directory)?;
    if bundled_skill_names().contains(&leaf) {
        // Built-in skill names are globally reserved: any directory with the same name is protected as built-in, so a user
        // who accidentally creates one does not get it wiped by the generic delete logic, nor overwritten by sync.
        return Some(ReadonlyKind::Builtin);
    }
    if is_synced_dir(directory) {
        return Some(ReadonlyKind::Account);
    }
    for source in readonly_sources() {
        if super::scan::find_skill_marker(&source.dir.join(&leaf)).is_some() {
            return Some(source.kind);
        }
    }
    None
}

/// Whether the directory has a "built-in skill name" (regardless of location; used for import/delete prechecks).
pub(super) fn is_bundled_skill_name(directory: &str) -> bool {
    install_name_from_directory(directory)
        .map(|leaf| bundled_skill_names().contains(&leaf))
        .unwrap_or(false)
}
