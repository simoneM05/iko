//! MCP 配置与运行时清单（设置 → 能力扩展 → MCP）。
//!
//! 设计约束（对应迁移计划 §3.3 / §4.4）：
//! - 「配置已启用」与「运行时已连接」是两个独立分区，分别带自己的
//!   来源、采集时间与失败原因；
//! - 条目标识由后端生成，写入接口不接受前端指定文件路径；项目级来源的
//!   workspace 必须落在已注册工作区内（`files::ensure_allowed`）；
//! - 只对已验证写入语义的来源开放启停：Codex user/project 的
//!   `config.toml` `enabled` 字段、Claude 项目级 `.mcp.json` 的
//!   enabled/disabled 列表。Claude 用户级 `~/.claude.json` 没有可验证的
//!   原生停用开关，只读展示并说明原因；
//! - 写入同路径串行化 + 版本（内容哈希）冲突检测 + 原子替换；解析失败
//!   不写入、不重置；
//! - 列表/详情默认脱敏 URL 查询凭据、认证头与环境变量值。

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::sync::Arc;

mod config;
mod crud;
pub mod launch;
pub mod lazy;
pub mod probe;
mod runtime;
mod sources;
mod write_target;

use config::*;
use sources::{engine_of_source, engine_support};

// Alias nascosti: i file vengono da src/mcp/ dell'app e usano `crate::mcp::…`,
// `crate::paths`, `crate::engine::…` come prima.
#[doc(hidden)]
pub(crate) use crate as mcp;
#[doc(hidden)]
pub(crate) use thock_core::paths;
#[doc(hidden)]
pub(crate) use thock_db as db;
#[doc(hidden)]
pub(crate) use thock_settings::settings;
#[doc(hidden)]
pub(crate) mod engine {
    pub(crate) use thock_engine_api::prelude::*;
    pub(crate) use thock_settings::settings::codex_home;
}

/// I due controlli che restano nell'host (finché files e usage non sono crate
/// raggiungibili da qui). L'app li installa all'avvio con [`install_host`];
/// finché mancano, ogni workspace e ogni lettura di configurazione vengono
/// rifiutati (mai il contrario).
#[derive(Clone, Copy)]
pub struct Host {
    /// `files::ensure_allowed`: il workspace deve stare dentro i workspace
    /// registrati o le cartelle concesse; restituisce il percorso canonico.
    pub ensure_allowed: fn(&str, &db::Db) -> Result<std::path::PathBuf, String>,
    /// `usage_limits::consent::require(CredentialAccess::McpConfig { .. })`:
    /// Err(percorso) finché l'utente non ha confermato quel file.
    pub require_config_consent: fn(&std::path::Path, Option<&str>) -> Result<(), String>,
}

static HOST: std::sync::OnceLock<Host> = std::sync::OnceLock::new();

/// Installa i controlli dell'host (una volta; le chiamate successive non cambiano nulla).
pub fn install_host(host: Host) {
    let _ = HOST.set(host);
}

pub(crate) fn host() -> Result<&'static Host, McpError> {
    #[cfg(test)]
    install_test_host();
    HOST.get()
        .ok_or_else(|| McpError::internal("MCP host checks not installed"))
}

/// Controlli dell'host per i test del crate: stessa regola di
/// `files::ensure_allowed` sui workspace registrati nel db, stesso confronto
/// di percorso confermato del consenso.
#[cfg(test)]
pub(crate) fn install_test_host() {
    fn ensure_allowed(path: &str, db: &db::Db) -> Result<std::path::PathBuf, String> {
        let resolved = dunce::canonicalize(path).map_err(|error| error.to_string())?;
        let roots = db.workspace_paths().unwrap_or_default();
        roots
            .iter()
            .filter_map(|root| dunce::canonicalize(root).ok())
            .any(|root| resolved.starts_with(root))
            .then_some(resolved)
            .ok_or_else(|| format!("path is outside the registered workspaces: {path}"))
    }
    fn require_config_consent(path: &std::path::Path, confirmed: Option<&str>) -> Result<(), String> {
        let path = path.to_string_lossy();
        if confirmed == Some(path.as_ref()) {
            Ok(())
        } else {
            Err(path.into_owned())
        }
    }
    install_host(Host {
        ensure_allowed,
        require_config_consent,
    });
}


/// 配置文件放在工作区目录里的来源：`.mcp.json`、`.codex/config.toml`、
/// `.omp/mcp.json` 以及各引擎的 project / local 文件，内容可以随仓库下载。
/// 这些条目的命令与地址不可信：打开页面不自动检测，手动检测前先让用户确认
/// 完整命令，检测时也不把 `${ENV}` 展开进 URL 与请求头（否则仓库能借一次
/// 检测把环境变量里的密钥发到任意地址）。
/// `claude_local` 虽是项目作用域，但写在用户自己的 `~/.claude.json` 里，不
/// 属于仓库内容。未知来源按工作区来源处理：判断不了就收紧。
pub fn source_in_workspace(source: &str) -> bool {
    if source == sources::SOURCE_CLAUDE_LOCAL {
        return false;
    }
    sources::source_spec(source).map_or(true, |spec| spec.scope == "project")
}

/// 条目 id → 配置里的真实命令或地址（未脱敏），供按需启动使用。
pub fn probe_target(
    entry_id: &str,
    workspace: Option<&str>,
) -> Result<probe::ProbeTarget, McpError> {
    resolve_target(entry_id, workspace, false)
}

/// 连接检测用：在静态定义之上补 Codex 经环境变量取值的请求头
/// （`env_http_headers`、`bearer_token_env_var`）。
pub fn probe_target_for_probe(
    entry_id: &str,
    workspace: Option<&str>,
) -> Result<probe::ProbeTarget, McpError> {
    resolve_target(entry_id, workspace, true)
}

fn resolve_target(
    entry_id: &str,
    workspace: Option<&str>,
    env_headers: bool,
) -> Result<probe::ProbeTarget, McpError> {
    let (source, name) = entry_id
        .split_once(':')
        .ok_or_else(|| McpError::invalid("invalid MCP entry id"))?;
    let name = sources::entry_name_for_source(source, name);
    if name.trim().is_empty() {
        return Err(McpError::invalid("MCP server name must not be empty"));
    }
    let mut target = config::probe_target(source, name, workspace, env_headers)?;
    target.from_workspace = source_in_workspace(source);
    Ok(target)
}

/// 写入同一路径的串行化锁：写入前回读 + 原子替换，配合这把锁避免本应用
/// 内部并发写互相覆盖。Claude/Codex（config）与新引擎（sources）共用一把。
pub(crate) static WRITE_LOCK: parking_lot::Mutex<()> = parking_lot::Mutex::new(());
// `runtime` is called from the engine event pipeline (register/record/end),
// so its (pub(crate)) items must stay re-exported at crate scope.
pub use runtime::*;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpError {
    code: &'static str,
    message: String,
}

impl McpError {
    pub fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }
    pub fn internal(message: impl Into<String>) -> Self {
        Self::new("internal", message)
    }
    pub fn invalid(message: impl Into<String>) -> Self {
        Self::new("invalid_input", message)
    }
    pub fn not_found(message: impl Into<String>) -> Self {
        Self::new("not_found", message)
    }
    pub fn format(message: impl Into<String>) -> Self {
        Self::new("format", message)
    }
    pub fn conflict(message: impl Into<String>) -> Self {
        Self::new("conflict", message)
    }
    pub fn from_io(error: std::io::Error, path: &std::path::Path) -> Self {
        let code = match error.kind() {
            std::io::ErrorKind::NotFound => "not_found",
            std::io::ErrorKind::PermissionDenied => "permission",
            _ => "internal",
        };
        Self::new(code, format!("{}: {error}", path.display()))
    }
}

/// 一个配置来源里的服务条目（URL / env / header 已脱敏）。
#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpConfigEntry {
    /// 后端生成的条目标识：`"{source}:{name}"`，前端只回传，不解析。
    pub id: String,
    pub engine: String,
    pub name: String,
    /// claude_user | claude_project | codex_user | codex_project
    pub source: String,
    /// user | project
    pub scope: String,
    /// 配置文件在工作区目录里（`source_in_workspace`）：内容来自仓库，不自动
    /// 检测、检测前须确认。前端以此为准，不按 `scope` 猜。
    pub workspace_file: bool,
    /// 展示用文件路径（项目级显示 workspace 相对路径）。
    pub path: String,
    pub format: String,
    pub enabled: bool,
    pub transport: Option<String>,
    pub command: Option<String>,
    pub args_count: usize,
    pub url: Option<String>,
    pub env_keys: Vec<String>,
    pub header_keys: Vec<String>,
    pub writable: bool,
    pub readonly_reason: Option<String>,
    /// 只读原因码（UI 按 `mcp.readonlyReason.<code>` 本地化）；旧来源为 None。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub readonly_reason_code: Option<String>,
    /// 读取时的文件内容哈希；写入时回读比对，不一致即冲突。
    pub version: String,
    /// 这一条服务定义本身的哈希：编辑、删除时文件别处变了（如 Claude Code 改写
    /// `~/.claude.json`）只要这一条没变就不算冲突。
    pub entry_version: String,
    /// 启动方式（launch.rs）：`eager` 随会话启动 / `onDemand` 首次调用时启动。
    pub launch_mode: String,
    /// 不能按需启动的原因码（engine | transport | workspace_file | workspace_env |
    /// project_trust | name | shadowed）；None = 可选。
    pub launch_mode_unsupported: Option<String>,
    /// 该条目能否通过本应用编辑（update）：写语义已验证且来源可安全更新。
    pub updatable: bool,
    /// 该条目能否通过本应用删除（delete）。
    pub deletable: bool,
    /// 不能编辑/删除的原因码（UI 按 `mcp.crudReason.<code>` 本地化）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub crud_reason_code: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpSourceInfo {
    pub source: String,
    pub path: String,
    pub exists: bool,
    /// 该来源能否通过本应用新增服务（create）。
    pub creatable: bool,
    pub updatable: bool,
    pub deletable: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub crud_form: Option<McpCrudForm>,
    /// 不能新增的原因码（UI 按 `mcp.crudReason.<code>` 本地化）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub crud_reason_code: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpCrudForm {
    pub transports: &'static [&'static str],
    pub enabled_on_create: bool,
    pub working_directory: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpSourceError {
    pub source: String,
    pub path: String,
    pub message: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpConfigSection {
    pub entries: Vec<McpConfigEntry>,
    pub errors: Vec<McpSourceError>,
}

/// 运行时条目：来自实际会话（Claude init 事件），带采集时间与所属会话。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpRuntimeEntry {
    pub name: String,
    pub status: Option<String>,
    pub tool_names: Vec<String>,
    pub resources_count: usize,
    pub templates_count: usize,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpRuntimeSection {
    /// ready | no_session | session_ended | unsupported | unavailable
    pub status: String,
    pub reason: Option<String>,
    pub workspace: Option<String>,
    pub session_id: Option<String>,
    pub collected_at: Option<i64>,
    pub entries: Vec<McpRuntimeEntry>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpEngineInventory {
    pub id: String,
    pub available: bool,
    /// native（原生支持）/ plugin（由插件提供）/ none（不内置 MCP）。
    pub support: String,
    /// 该引擎会被读取的来源文件（未创建的也列出）。
    pub sources: Vec<McpSourceInfo>,
    pub config: McpConfigSection,
    pub runtime: McpRuntimeSection,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpInventory {
    pub engines: Vec<McpEngineInventory>,
    pub collected_at: i64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpSetEnabledRequest {
    pub entry_id: String,
    pub enabled: bool,
    pub version: String,
    #[serde(default)]
    pub workspace: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpSetLaunchModeRequest {
    pub entry_id: String,
    /// `eager` | `onDemand`
    pub mode: String,
    #[serde(default)]
    pub workspace: Option<String>,
}

/// 新增 / 编辑 MCP 服务的表单输入。命令行与参数用字符串数组表示，
/// 环境变量与请求头用键值对数组表示（保留插入顺序，允许同名键覆盖）。
/// env / headers 的值是真实的原文；后端按 `is_sensitive_key` 脱敏后
/// 只在探针/编辑回显里使用，列表/详情仍只带键名。
#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct McpServerInput {
    pub name: String,
    /// stdio | http | sse
    pub transport: String,
    #[serde(default)]
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub cwd: String,
    #[serde(default)]
    pub env: Vec<McpServerKeyValue>,
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub headers: Vec<McpServerKeyValue>,
    /// 仅 create 时生效；update 时忽略（启停走 `mcp_set_enabled`）。
    #[serde(default = "default_true")]
    pub enabled: bool,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct McpServerKeyValue {
    pub key: String,
    pub value: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpCreateEntryRequest {
    pub source: String,
    pub entry: McpServerInput,
    pub workspace: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpUpdateEntryRequest {
    pub entry_id: String,
    /// 条目的 `entryVersion`（也接受整个文件的 `version`）。
    pub version: String,
    pub entry: McpServerInput,
    pub workspace: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpDeleteEntryRequest {
    pub entry_id: String,
    /// 条目的 `entryVersion`（也接受整个文件的 `version`）。
    pub version: String,
    pub workspace: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpGetRawEntryRequest {
    pub entry_id: String,
    /// 条目的 `entryVersion`（也接受整个文件的 `version`）。
    pub version: String,
    pub workspace: Option<String>,
    pub confirmed_path: Option<String>,
}

/// 配置清单：每个引擎都有独立分区；运行时可查询的引擎给快照，其余显式
/// 标注「当前构建无法查询」，不假装没有服务。
///
/// Il comando Tauri `mcp_inventory` sta nell'app: è lì che si sa quali
/// motori sono installati (`engine::list_engines`), e arriva qui come `available`.
pub fn inventory(
    db: &crate::db::Db,
    workspace: Option<String>,
    available: impl Fn(&str) -> bool,
) -> Result<McpInventory, McpError> {
    let workspace = validate_workspace(workspace.as_deref(), db)?;
    let mut config = read_config_entries(workspace.as_deref());
    // 其余引擎的声明式来源（Kimi / Grok / OMP / OpenCode / Antigravity /
    // Qoder / dsh）追加到同一份清单，按 engine 过滤后分给各自的 tab。
    sources::append_entries(&mut config, workspace.as_deref());
    launch::annotate(&mut config, workspace.as_deref());
    let collected_at = now_ms();

    let by_engine = |engine: &str, runtime: McpRuntimeSection| {
        let mut section = McpConfigSection {
            entries: config
                .entries
                .iter()
                .filter(|entry| entry.engine == engine)
                .cloned()
                .collect(),
            errors: config
                .errors
                .iter()
                .filter(|error| engine_of_source(&error.source) == Some(engine))
                .cloned()
                .collect(),
        };
        // 稳定排序：来源 → 名称，保证列表顺序不随文件里的键序变化。
        section.entries.sort_by(|a, b| {
            a.source
                .cmp(&b.source)
                .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
        });
        let mut sources = crate::mcp::config::engine_source_infos(engine, workspace.as_deref());
        sources.extend(sources::engine_source_infos(engine, workspace.as_deref()));
        for entry in &mut section.entries {
            if let Some(source) = sources.iter().find(|source| source.source == entry.source) {
                crud::annotate_entry(entry, source);
            }
            if entry.writable
                && matches!(entry.source.as_str(), "codex_project" | "claude_project" | "omp_project")
            {
                let target = workspace.as_deref().map(|workspace| {
                    write_target::project_toggle_file(&entry.source, std::path::Path::new(workspace))
                });
                if let Some(Err(error)) = target {
                    entry.writable = false;
                    entry.readonly_reason_code = Some(error.message);
                }
            }
        }
        McpEngineInventory {
            id: engine.to_string(),
            available: available(engine),
            support: engine_support(engine).to_string(),
            sources,
            config: section,
            runtime,
        }
    };

    let engines = thock_settings::config::ENGINES
        .iter()
        .map(|engine| {
            // 目前只有 Claude 的会话会广播 MCP 快照；其余引擎保留
            // 「不支持查询」的显式状态。
            let runtime = if *engine == "claude" {
                runtime::claude_section(workspace.as_deref())
            } else {
                McpRuntimeSection {
                    // Localized by the UI; `unsupported` means "this build cannot
                    // query it", and no CLI/MCP process is ever started just to
                    // list servers.
                    status: "unsupported".to_string(),
                    reason: None,
                    workspace: None,
                    session_id: None,
                    collected_at: None,
                    entries: Vec::new(),
                }
            };
            by_engine(engine, runtime)
        })
        .collect();

    Ok(McpInventory {
        engines,
        collected_at,
    })
}

// I comandi Tauri stanno in un sottomodulo: alla radice del crate le macro
// `__cmd__*` che genera `#[tauri::command]` si scontrano con le loro stesse
// riesportazioni.
mod commands {
use super::*;

/// 切换一个配置条目的启用状态：版本比对 → 原子替换 → 回读实际状态。
#[tauri::command]
pub async fn mcp_set_enabled(
    db: tauri::State<'_, Arc<crate::db::Db>>,
    request: McpSetEnabledRequest,
) -> Result<McpConfigEntry, McpError> {
    let workspace = validate_workspace(request.workspace.as_deref(), &db)?;
    write_enabled(
        &request.entry_id,
        request.enabled,
        &request.version,
        workspace.as_deref(),
    )
}

/// 切换一个条目的启动方式（只写 thock 自己的设置，不碰 CLI 配置）。
#[tauri::command]
pub async fn mcp_set_launch_mode(
    app: tauri::AppHandle,
    db: tauri::State<'_, Arc<crate::db::Db>>,
    request: McpSetLaunchModeRequest,
) -> Result<McpConfigEntry, McpError> {
    let workspace = validate_workspace(request.workspace.as_deref(), &db)?;
    let mut section = read_config_entries(workspace.as_deref());
    sources::append_entries(&mut section, workspace.as_deref());
    let entry = section
        .entries
        .iter()
        .find(|entry| entry.id == request.entry_id)
        .cloned()
        .ok_or_else(|| McpError::not_found("MCP entry not found"))?;
    launch::write_mode(&entry, &section.entries, &request.mode, workspace.as_deref())?;
    crate::settings::announce_settings(&app);
    launch::annotate(&mut section, workspace.as_deref());
    section
        .entries
        .into_iter()
        .find(|entry| entry.id == request.entry_id)
        .ok_or_else(|| McpError::not_found("MCP entry not found"))
}

/// 读取一个条目的原始配置（编辑表单的回显，含未脱敏的 env / headers 值）。
#[tauri::command]
pub async fn mcp_get_raw_entry(
    db: tauri::State<'_, Arc<crate::db::Db>>,
    request: McpGetRawEntryRequest,
) -> Result<McpServerInput, McpError> {
    let workspace = validate_workspace(request.workspace.as_deref(), &db)?;
    crud::read_raw(
        &request.entry_id,
        &request.version,
        workspace.as_deref(),
        request.confirmed_path.as_deref(),
    )
}

/// 新增一个 MCP 服务配置。
#[tauri::command]
pub async fn mcp_create_entry(
    db: tauri::State<'_, Arc<crate::db::Db>>,
    request: McpCreateEntryRequest,
) -> Result<McpConfigEntry, McpError> {
    let workspace = validate_workspace(request.workspace.as_deref(), &db)?;
    crud::create(&request.source, &request.entry, workspace.as_deref())
}

/// 编辑一个 MCP 服务配置：版本比对 → 原子替换 → 回读实际状态。
#[tauri::command]
pub async fn mcp_update_entry(
    db: tauri::State<'_, Arc<crate::db::Db>>,
    request: McpUpdateEntryRequest,
) -> Result<McpConfigEntry, McpError> {
    let workspace = validate_workspace(request.workspace.as_deref(), &db)?;
    crud::update(&request.entry_id, &request.entry, &request.version, workspace.as_deref())
}

/// 删除一个 MCP 服务配置：版本比对 → 原子替换。
#[tauri::command]
pub async fn mcp_delete_entry(
    db: tauri::State<'_, Arc<crate::db::Db>>,
    request: McpDeleteEntryRequest,
) -> Result<(), McpError> {
    let workspace = validate_workspace(request.workspace.as_deref(), &db)?;
    crud::delete(&request.entry_id, &request.version, workspace.as_deref())
}

}
pub use commands::*;

pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// 项目级来源必须落在已注册工作区内；未注册路径直接拒绝，不读取其上的文件。
fn validate_workspace(
    workspace: Option<&str>,
    db: &crate::db::Db,
) -> Result<Option<String>, McpError> {
    let Some(raw) = workspace.map(str::trim).filter(|value| !value.is_empty()) else {
        return Ok(None);
    };
    let resolved = (host()?.ensure_allowed)(raw, db).map_err(McpError::invalid)?;
    Ok(Some(resolved.to_string_lossy().into_owned()))
}

/// 解析 JSON 文本（保留键序由 serde_json 的 preserve_order 特性提供）。
pub fn parse_json(text: &str, path: &str) -> Result<Value, McpError> {
    serde_json::from_str::<Value>(text)
        .map_err(|error| McpError::format(format!("{path}: invalid JSON: {error}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn runtime_snapshot_is_workspace_scoped_and_marks_session_end() {
        runtime::register_run("run-mcp-test", "/tmp/ws-mcp-test");
        runtime::record_from_run(
            "run-mcp-test",
            Some("session-1"),
            vec![
                ("alpha".to_string(), Some("connected".to_string())),
                ("beta".to_string(), None),
            ],
            vec![
                "mcp__alpha__search".to_string(),
                "mcp__alpha__fetch".to_string(),
                "Bash".to_string(),
            ],
        );
        let section = runtime::claude_section(Some("/tmp/ws-mcp-test"));
        assert_eq!(section.status, "ready");
        assert_eq!(section.session_id.as_deref(), Some("session-1"));
        let alpha = section.entries.iter().find(|e| e.name == "alpha").unwrap();
        assert_eq!(alpha.tool_names, vec!["fetch", "search"]);
        assert!(section.entries.iter().any(|e| e.name == "beta"));

        runtime::mark_run_ended("run-mcp-test");
        let ended = runtime::claude_section(Some("/tmp/ws-mcp-test"));
        assert_eq!(ended.status, "session_ended");
        assert_eq!(ended.entries.len(), 2);

        // 未注册的 run 不写快照。
        runtime::record_from_run("unknown-run", None, vec![("x".to_string(), None)], vec![]);
        let other = runtime::claude_section(Some("/tmp/ws-mcp-other"));
        assert_eq!(other.status, "no_session");
        assert!(other.entries.is_empty());
        assert_eq!(runtime::claude_section(None).status, "no_session");
    }
}
