//! 启动方式：每个 MCP 条目可选「随会话启动」（默认）或「按需启动」。
//!
//! 设置存在 thock 自己的 `AppSettings.mcp_launch_modes`，不写进 CLI 的配置；
//! 只影响本应用拉起的那次引擎进程。发送时 [`on_demand_servers`] 按引擎自己
//! 的作用域优先级找出每个名字真正生效的条目，筛出启用中、stdio、标了按需
//! 的那些，交给各引擎适配器用逐次覆盖通道改成经 `--mcp-lazy` 代理启动。

use super::{McpConfigEntry, McpConfigSection, McpError};

pub(crate) use thock_engine_api::on_demand::ON_DEMAND;
pub(crate) const EAGER: &str = "eager";

/// 有逐次覆盖通道的引擎（claude/codebuddy `--mcp-config`、codex `-c`、
/// omp 工作区 `.omp/mcp.json`）。
pub(crate) fn engine_supports(engine: &str) -> bool {
    matches!(engine, "claude" | "codebuddy" | "codex" | "omp")
}

/// 不能按需启动的原因码（UI 按 `mcp.launch.unsupported.<code>` 本地化）。
pub(crate) fn unsupported_reason(entry: &McpConfigEntry) -> Option<&'static str> {
    if !engine_supports(&entry.engine) {
        return Some("engine");
    }
    if !is_stdio(entry.transport.as_deref(), entry.command.is_some()) {
        return Some("transport");
    }
    // omp 的覆盖写在工作区 `.omp/mcp.json`；条目本身就在那份文件里时没法
    // 「同名覆盖 + 回合结束原样恢复」。
    if entry.source == "omp_project" {
        return Some("workspace_file");
    }
    // 同上，omp 唯一的逐次通道是项目里的文件：带 env 的条目得把 env（常含令牌）
    // 原样抄进去并留一整个回合，`git add -A` 会把它一起提交。env 又必须交给
    // OMP 自己解析（变量名 / 命令 / envPolicy），不能挪进代理里原样设置。
    if entry.engine == "omp" && !entry.env_keys.is_empty() {
        return Some("workspace_env");
    }
    // Codex 只在受信任的项目里读 `.codex/config.toml`；`-c` 覆盖写在命令行上，
    // 不受这道检查约束，未受信任时会凭空造出一个本不会运行的 server。
    if entry.source == "codex_project" {
        return Some("project_trust");
    }
    // `-c mcp_servers.<name>.…` 是点路径：名字里的 `.`、引号会把它拆坏。
    if entry.engine == "codex" && !plain_name(&entry.name) {
        return Some("name");
    }
    None
}

fn is_stdio(transport: Option<&str>, has_command: bool) -> bool {
    match transport {
        Some(kind) => matches!(kind, "stdio" | "local"),
        None => has_command,
    }
}

/// 设置键：用户作用域 = 条目 id；项目作用域另加规范化后的工作区前缀，
/// 同名项目条目在不同工作区互不影响。
pub(crate) fn mode_key(entry_id: &str, scope: &str, workspace: Option<&str>) -> Option<String> {
    if scope != "project" {
        return Some(entry_id.to_string());
    }
    let workspace = workspace?;
    let canonical = dunce::canonicalize(workspace)
        .map(|path| path.to_string_lossy().into_owned())
        .unwrap_or_else(|_| workspace.to_string());
    Some(format!("{canonical}|{entry_id}"))
}

/// 清单回填：每个条目带上当前启动方式与不可用原因。
pub(crate) fn annotate(section: &mut McpConfigSection, workspace: Option<&str>) {
    let modes = crate::settings::read_settings()
        .map(|settings| settings.mcp_launch_modes)
        .unwrap_or_default();
    let shadowed = shadowed_ids(&section.entries);
    for entry in &mut section.entries {
        entry.launch_mode_unsupported = blocked_reason(entry, &shadowed).map(str::to_string);
        let on_demand = mode_key(&entry.id, &entry.scope, workspace)
            .and_then(|key| modes.get(&key))
            .is_some_and(|mode| mode == ON_DEMAND);
        entry.launch_mode = if on_demand { ON_DEMAND } else { EAGER }.to_string();
    }
}

/// 不能改成按需启动的原因：条目自身的限制，或被同名条目遮住。
fn blocked_reason(
    entry: &McpConfigEntry,
    shadowed: &std::collections::HashSet<String>,
) -> Option<&'static str> {
    unsupported_reason(entry).or_else(|| shadowed.contains(&entry.id).then_some("shadowed"))
}

/// 写一条启动方式。`eager` 删除键（缺省即随会话启动）。`entries` 是同一次读取
/// 的完整清单，用来判断是否被同名条目遮住（与清单回填同一规则）。
pub(crate) fn write_mode(
    entry: &McpConfigEntry,
    entries: &[McpConfigEntry],
    mode: &str,
    workspace: Option<&str>,
) -> Result<(), McpError> {
    if mode != ON_DEMAND && mode != EAGER {
        return Err(McpError::invalid(format!("unknown launch mode: {mode}")));
    }
    if mode == ON_DEMAND {
        if let Some(code) = blocked_reason(entry, &shadowed_ids(entries)) {
            return Err(McpError::new("unsupported", format!("launch mode unsupported: {code}")));
        }
    }
    let key = mode_key(&entry.id, &entry.scope, workspace)
        .ok_or_else(|| McpError::invalid("project MCP entries need a workspace"))?;
    let _guard = crate::settings::settings_write_lock();
    let mut settings = crate::settings::read_settings().map_err(McpError::internal)?;
    if mode == ON_DEMAND {
        settings.mcp_launch_modes.insert(key, ON_DEMAND.to_string());
    } else {
        settings.mcp_launch_modes.remove(&key);
    }
    crate::settings::persist_settings_committed(&mut settings)
        .map(|_| ())
        .map_err(McpError::internal)
}

/// 被同引擎、同名、优先级更高的条目遮住的条目：引擎只拉起生效的那条，
/// 给它选按需启动不会有任何效果（与 [`on_demand_servers`] 的取胜规则一致）。
fn shadowed_ids(entries: &[McpConfigEntry]) -> std::collections::HashSet<String> {
    let mut best: std::collections::HashMap<(&str, &str), u8> = Default::default();
    for entry in entries {
        let rank = rank(&entry.engine, &entry.source);
        best.entry((entry.engine.as_str(), entry.name.as_str()))
            .and_modify(|current| *current = (*current).min(rank))
            .or_insert(rank);
    }
    entries
        .iter()
        .filter(|entry| {
            best.get(&(entry.engine.as_str(), entry.name.as_str()))
                .is_some_and(|winner| *winner < rank(&entry.engine, &entry.source))
        })
        .map(|entry| entry.id.clone())
        .collect()
}

/// 作用域优先级（数字小的赢）。同名条目只有生效的那条会被引擎拉起。
fn rank(engine: &str, source: &str) -> u8 {
    let scope = source.rsplit('_').next().unwrap_or_default();
    match (engine, scope) {
        // Claude Code：local > project > user（code.claude.com/docs/en/mcp
        // 「Scope hierarchy and precedence」）；CodeBuddy 沿用同一套文件布局。
        ("claude" | "codebuddy", "local") => 0,
        ("claude" | "codebuddy", "project") => 1,
        (_, "project") => 1,
        _ => 2,
    }
}

pub use thock_engine_api::on_demand::OnDemandServer;
use thock_engine_api::on_demand::plain_name;

/// 发送时调用：本引擎在该工作区里标了按需、启用中、stdio 的生效条目。
/// 没有任何按需设置时直接返回空，不读 CLI 配置。
pub(crate) fn on_demand_servers(engine: &str, workspace: &std::path::Path) -> Vec<OnDemandServer> {
    if !engine_supports(engine) {
        return Vec::new();
    }
    let modes = match crate::settings::read_settings() {
        Ok(settings) if !settings.mcp_launch_modes.is_empty() => settings.mcp_launch_modes,
        _ => return Vec::new(),
    };
    let workspace = workspace.to_string_lossy().into_owned();
    let mut section = super::config::read_config_entries(Some(&workspace));
    super::sources::append_entries(&mut section, Some(&workspace));
    let mut winners: std::collections::BTreeMap<String, &McpConfigEntry> = Default::default();
    for entry in section.entries.iter().filter(|entry| entry.engine == engine) {
        let slot = winners.entry(entry.name.clone()).or_insert(entry);
        if rank(engine, &entry.source) < rank(engine, &slot.source) {
            *slot = entry;
        }
    }
    winners
        .into_values()
        .filter(|entry| entry.enabled && unsupported_reason(entry).is_none())
        .filter(|entry| {
            mode_key(&entry.id, &entry.scope, Some(&workspace))
                .and_then(|key| modes.get(&key))
                .is_some_and(|mode| mode == ON_DEMAND)
        })
        .filter_map(|entry| {
            let target = super::probe_target(&entry.id, Some(&workspace)).ok()?;
            // 代理命令在这里就包好：引擎适配器只写覆盖通道，不认识 `--mcp-lazy`。
            let command = target.command.as_deref()?;
            let (command, args) = super::lazy::wrap(command, &target.args).ok()?;
            Some(OnDemandServer {
                name: entry.name.clone(),
                command,
                args,
                env: target.env,
                cwd: target.cwd,
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn project_keys_are_workspace_scoped_and_user_keys_are_not() {
        assert_eq!(mode_key("claude_user:a", "user", Some("/ws")).unwrap(), "claude_user:a");
        let key = mode_key("claude_project:a", "project", Some("/no/such/ws")).unwrap();
        assert_eq!(key, "/no/such/ws|claude_project:a");
        assert!(mode_key("claude_project:a", "project", None).is_none());
    }

    fn entry(engine: &str, source: &str, name: &str) -> McpConfigEntry {
        McpConfigEntry {
            id: format!("{source}:{name}"),
            engine: engine.to_string(),
            name: name.to_string(),
            source: source.to_string(),
            scope: if source.ends_with("_user") { "user" } else { "project" }.to_string(),
            workspace_file: crate::mcp::source_in_workspace(source),
            path: String::new(),
            format: "json".to_string(),
            enabled: true,
            transport: Some("stdio".to_string()),
            command: Some("npx".to_string()),
            args_count: 0,
            url: None,
            env_keys: Vec::new(),
            header_keys: Vec::new(),
            writable: true,
            readonly_reason: None,
            readonly_reason_code: None,
            version: String::new(),
            launch_mode: EAGER.to_string(),
            launch_mode_unsupported: None,
            updatable: true,
            deletable: true,
            crud_reason_code: None,
            entry_version: String::new(),
        }
    }

    #[test]
    fn omp_env_codex_project_and_dotted_codex_names_cannot_go_on_demand() {
        // OMP 的覆盖写进项目里的 .omp/mcp.json：带 env 的条目会把令牌抄进去。
        let mut omp = entry("omp", "omp_user", "gh");
        assert_eq!(unsupported_reason(&omp), None);
        omp.env_keys = vec!["GITHUB_TOKEN".to_string()];
        assert_eq!(unsupported_reason(&omp), Some("workspace_env"));
        // Codex 未受信任的项目不读 .codex/config.toml，`-c` 覆盖会绕过这道检查。
        assert_eq!(unsupported_reason(&entry("codex", "codex_project", "a")), Some("project_trust"));
        assert_eq!(unsupported_reason(&entry("codex", "codex_user", "a-b_1")), None);
        assert_eq!(unsupported_reason(&entry("codex", "codex_user", "a.b")), Some("name"));
        // 其余引擎的名字不受 Codex 点路径限制。
        assert_eq!(unsupported_reason(&entry("claude", "claude_user", "a.b")), None);
    }

    #[test]
    fn entries_hidden_by_a_same_name_higher_precedence_entry_are_shadowed() {
        let entries = vec![
            entry("claude", "claude_user", "fx"),
            entry("claude", "claude_local", "fx"),
            entry("claude", "claude_project", "fx"),
            entry("claude", "claude_user", "solo"),
            entry("omp", "omp_user", "fx"),
            entry("omp", "omp_project", "fx"),
            entry("codex", "codex_user", "fx"),
        ];
        let mut shadowed: Vec<_> = shadowed_ids(&entries).into_iter().collect();
        shadowed.sort();
        assert_eq!(
            shadowed,
            vec!["claude_project:fx", "claude_user:fx", "omp_user:fx"],
            "local wins for Claude, project wins for OMP; other engines are independent"
        );
        // 后端写入与清单回填同一规则：被遮住的条目不能改成按需（改回随会话不受限）。
        let error = write_mode(&entries[0], &entries, ON_DEMAND, None).unwrap_err();
        assert_eq!(error.code, "unsupported");
    }

    #[test]
    fn claude_local_beats_project_beats_user() {
        assert!(rank("claude", "claude_local") < rank("claude", "claude_project"));
        assert!(rank("claude", "claude_project") < rank("claude", "claude_user"));
        assert!(rank("codex", "codex_project") < rank("codex", "codex_user"));
    }
}
