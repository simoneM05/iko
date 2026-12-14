//! Skills hub 后端：从参考项目 desktop-cc-gui 的 Rust 移植 `skills_hub/` 迁移而来
//! （MIT，Copyright (c) 2026 Thomas Ricouard / zhukunpenglinyutong（朱昆鹏）），
//! 上游可溯源到 TokenTracker 的 `skills-manager.js` / `skill-usage.js`（MIT）。
//!
//! 与参考实现的差异（均为适配本仓库）：
//! 1. SSOT 根目录为本应用数据目录下的 `skills-hub/`（`paths::app_home()`），
//!    可用 env `THOCK_SKILLS_HUB_HOME` 覆盖（测试注入点）。参考实现用
//!    `~/.ccgui/skills`，与本应用的可写存储隔离，不共享注册表。
//! 2. 目标引擎首期仅 Claude Code / Codex；引擎目录解析走 `engine::engine_home`
//!    与 `engine::codex_home`，尊重 `CLAUDE_CONFIG_DIR` / `CODEX_HOME` 与设置页
//!    的 Codex 目录覆盖。只出现在 CLI 目录、不属于本应用托管的目标是只读来源
//!    （Codex `.system`、插件缓存、随包分发的内置 skill）。
//! 3. 删除/卸载入口对只读来源（内置、系统、插件）一律拒绝，保护
//!    `creator_skill.rs` 安装的随包 skill。

use serde_json::Value;

// ===== 仓库树里定位 skill 目录（安装与更新共用） =====

/// upstream 的 `/(^|\/)SKILL\.md$/i` 判定（大小写不敏感）。
pub(super) fn is_skill_md_path(path: &str) -> bool {
    let bytes = path.as_bytes();
    if bytes.len() == "skill.md".len() {
        return bytes.eq_ignore_ascii_case(b"skill.md");
    }
    bytes.len() >= "/skill.md".len()
        && bytes[bytes.len() - "/skill.md".len()..].eq_ignore_ascii_case(b"/skill.md")
}

/// 对应 upstream 的 `docPath.replace(/(^|\/)(?:SKILL|skill)\.md$/i, "")`。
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

// ===== skills.sh 详情：仓库里找 SKILL.md 并读回正文 =====

/// skills.sh 的 skill id 归一化：小写、`:` → `-`（网站上的
/// `react:components` 在仓库里是 `react-components`）。
pub(super) fn normalize_skill_id(value: &str) -> String {
    value.trim().to_lowercase().replace(':', "-")
}

/// 目录名与 skill id 的对齐分：3 = 完全相同；2 = 一方是另一方去掉仓库前缀后的
/// 名字（`vercel-react-best-practices` ↔ `react-best-practices`）；0 = 不对齐。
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

/// 在仓库 tree 里按目录名给 skills.sh 的 skill id 找 `SKILL.md` 所在目录
/// （返回不带 `/SKILL.md` 的目录路径；根目录 SKILL.md 返回空串——skills.sh
/// 只在 id 等于仓库名时才会指到它）。
///
/// 对齐规则只认「同名 / 去掉仓库前缀 / `:` 换 `-`」三种，命中多个取最浅的，
/// 认不出来返回 None：宁可报 not_found 让人去 GitHub 看，也不拿另一个技能的
/// 正文冒充。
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

/// 同一目录下的所有 blob（安装按目录下载文件时用同一份判定）。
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

/// 目录里有没有 `SKILL.md`（大写优先，其次 `skill.md`）。
pub(super) fn dir_has_skill_md(tree: &[Value], dir: &str) -> bool {
    skill_dir_files(tree, dir).iter().any(|entry| {
        entry
            .get("path")
            .and_then(Value::as_str)
            .map(is_skill_md_path)
            .unwrap_or(false)
    })
}

/// 给定目录没有 SKILL.md 时，按 skills.sh 的 id 规则在 tree 里再解析一次
/// （`vercel-react-best-practices` → `skills/react-best-practices`）。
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

