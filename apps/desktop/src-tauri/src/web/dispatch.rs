use serde::Deserialize;
use serde_json::Value;
use tauri::Manager;

use super::web_access_status;

// ==================== Command dispatch ====================

#[derive(Deserialize)]
struct DiagnosticsEnabledArgs {
    enabled: bool,
}

fn parse_args<T: serde::de::DeserializeOwned>(raw: &Value) -> Result<T, String> {
    serde_json::from_value(raw.clone()).map_err(|e| format!("invalid args: {e}"))
}

fn ser<T: serde::Serialize>(r: Result<T, String>) -> Result<Value, String> {
    r.and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
}

/// Memory write failures stay structured: the error crosses the bridge as a JSON
/// string, and the frontend memoryErrorMessage localizes it by code/kind.
fn memory_ser<T: serde::Serialize>(
    r: Result<T, crate::memory::MemoryError>,
) -> Result<Value, String> {
    match r {
        Ok(value) => serde_json::to_value(value).map_err(|e| e.to_string()),
        Err(error) => Err(
            serde_json::to_string(&error).unwrap_or_else(|_| error.message),
        ),
    }
}

#[derive(Deserialize)]
struct TaskAddArgs {
    input: crate::db::tasks::TaskInput,
}
#[derive(Deserialize)]
struct TaskUpdateArgs {
    id: i64,
    input: crate::db::tasks::TaskInput,
}
#[derive(Deserialize)]
struct TaskDoneArgs {
    id: i64,
    done: bool,
}
#[derive(Deserialize)]
struct TaskIdArgs {
    id: i64,
}
#[derive(Deserialize)]
struct TaskRestoreArgs {
    task: crate::db::tasks::Task,
}
#[derive(Deserialize)]
struct UsageSummaryArgs {
    query: crate::db::usage::UsageQuery,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UsageSessionTotalArgs {
    engine: String,
    session_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct EngineIdArgs {
    engine: String,
    id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UpsertProviderArgs {
    engine: String,
    id: String,
    json: Value,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReorderProvidersArgs {
    engine: String,
    ids: Vec<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SetEngineEnabledArgs {
    engine: String,
    enabled: bool,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FetchProviderModelsArgs {
    base_url: String,
    #[serde(default)]
    api_key: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UpdateSettingsArgs {
    settings: crate::settings::AppSettings,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SendMessageArgs {
    run_id: Option<String>,
    engine: String,
    workspace_path: String,
    session_id: Option<String>,
    prompt: String,
    #[serde(default)]
    prompt_contributions: Vec<crate::engine::PromptContribution>,
    /// thock built-in `/compact`: OMP uses the native compact RPC command. The default keeps old clients working.
    #[serde(default)]
    native_compact: Option<bool>,
    image_paths: Option<Vec<String>>,
    model: Option<String>,
    effort: Option<String>,
    permission: Option<String>,
    provider_id: Option<String>,
    /// Memory tool mount (memory/mcp.rs): the default keeps old clients working.
    #[serde(default)]
    memory_bot: Option<String>,
    /// Skills and MCP servers left out of this conversation.
    #[serde(default)]
    context_off: Option<crate::engine::ContextOff>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ContextTargetArgs {
    target: crate::engine::claude_context::ContextTarget,
    request_id: Option<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RequestIdArgs {
    request_id: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SideQuestionArgs {
    target: crate::engine::claude_context::ContextTarget,
    aside: crate::engine::side_question::Aside,
    request_id: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CommitMessageArgs {
    material: String,
    request_id: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SessionIdArgs {
    session_id: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PrewarmOmpArgs {
    workspace_path: String,
    #[serde(default)]
    session_id: Option<String>,
    #[serde(default)]
    model: Option<String>,
    #[serde(default)]
    effort: Option<String>,
    #[serde(default)]
    permission: Option<String>,
    #[serde(default)]
    provider_id: Option<String>,
    #[serde(default)]
    memory_bot: Option<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RunIdsArgs {
    run_ids: Vec<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TaskArgs {
    run_id: String,
    task_id: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SteerSessionArgs {
    engine: String,
    workspace_path: String,
    session_id: String,
    message_id: String,
    prompt: String,
    #[serde(default)]
    image_paths: Vec<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AnswerQuestionArgs {
    session_id: String,
    request_id: String,
    /// Question text → chosen label(s); `None` is the user's skip/dismiss.
    #[serde(default)]
    answers: Option<Value>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct EngineArgs {
    engine: String,
    #[serde(default)]
    force: Option<bool>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OfficialConfigWriteArgs {
    engine: String,
    files: Vec<crate::provider_files::OfficialConfigDraft>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SavePastedImageArgs {
    data_base64: String,
    extension: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PathsArgs {
    paths: Vec<String>,
}
#[derive(Deserialize)]
struct AvatarArgs {
    login: String,
    size: u32,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LoadSessionPageArgs {
    engine: String,
    session_id: String,
    limit: Option<usize>,
    before_seq: Option<i64>,
    force_reload: Option<bool>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LoadSessionImageArgs {
    reference: String,
    full: Option<bool>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct WriteSessionFileArgs {
    engine: String,
    session_id: String,
    content: String,
    expected_version: String,
}
/// Session fork: omitting `at` forks at the tip (end of the last complete turn).
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ForkSessionArgs {
    engine: String,
    session_id: String,
    at: Option<crate::engine::fork::ForkAnchor>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct EngineSessionArgs {
    engine: String,
    session_id: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RecordAcceptedFrameArgs {
    engine: String,
    session_id: String,
    frame: String,
    workspace_path: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RecordAcceptedFramesArgs {
    engine: String,
    session_id: String,
    frames: Vec<String>,
    workspace_path: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ApplyToSessionsArgs {
    action: crate::history::reader::SessionAction,
    sessions: Vec<crate::history::SessionMeta>,
    last: bool,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ArchiveSessionArgs {
    session: crate::history::SessionMeta,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PinSessionArgs {
    engine: String,
    session_id: String,
    pinned: bool,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RenameSessionArgs {
    engine: String,
    session_id: String,
    title: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RememberModelArgs {
    engine: String,
    session_id: String,
    model: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RememberEffortArgs {
    engine: String,
    session_id: String,
    effort: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RememberProviderArgs {
    engine: String,
    session_id: String,
    provider_id: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ListDirArgs {
    path: String,
    /// File tree root: opts into per-entry Git ignore flags.
    git_ignore_root: Option<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PathArgs {
    path: String,
    encoding: Option<String>,
    /// Optional workspace meta passthrough (plugin workspaces.add keeps
    /// transport descriptions alive on the web runtime too).
    meta: Option<serde_json::Value>,
    /// Optional worktree registration (host UI: create/restore worktree sub-workspace).
    kind: Option<String>,
    parent_id: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FileIndexArgs {
    path: String,
    /// Optional: include gitignored entries (chat file-link fallback).
    #[serde(default)]
    include_ignored: Option<bool>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct IdsArgs {
    ids: Vec<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct IdArgs {
    id: String,
}

#[derive(Deserialize)]
struct SetWorkspacePinnedArgs {
    id: String,
    pinned: bool,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BotCreateArgs {
    input: crate::bots::BotCreate,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BotUpdateArgs {
    id: String,
    patch: crate::bots::BotPatch,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MemoryListArgs {
    bot_id: Option<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MemoryAddArgs {
    bot_id: Option<String>,
    target: String,
    content: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MemoryUpdateArgs {
    id: String,
    content: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MemoryClearArgs {
    bot_id: Option<String>,
    target: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MemoryReviewArgs {
    bot_id: String,
    engine: String,
    #[serde(default)]
    provider_id: Option<String>,
    #[serde(default)]
    model: Option<String>,
    transcript: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LocaleArgs {
    locale: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BuiltInAgentIdArgs {
    agent_id: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BuiltInAgentEnabledArgs {
    agent_id: String,
    enabled: bool,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BuiltInAgentDivisionEnabledArgs {
    division_id: String,
    enabled: bool,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PromptsCreateArgs {
    path: String,
    scope: String,
    name: String,
    description: Option<String>,
    argument_hint: Option<String>,
    content: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PromptPathArgs {
    path: String,
    prompt_path: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PromptUpdateArgs {
    path: String,
    prompt_path: String,
    updates: crate::prompts::PromptUpdates,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PromptMoveArgs {
    path: String,
    prompt_path: String,
    scope: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SetWorkspaceGroupArgs {
    id: String,
    group_id: Option<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReadFilePartArgs {
    path: String,
    start: u64,
    length: u64,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct WriteFileArgs {
    path: String,
    content: String,
    encoding: Option<String>,
    bom: Option<bool>,
    line_ending: Option<String>,
    expected_version: Option<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RenameItemArgs {
    from: String,
    to: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PasteItemArgs {
    source: String,
    target_dir: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SearchTextArgs {
    path: String,
    query: String,
    client: String,
    turn: u64,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SearchNamesArgs {
    path: String,
    query: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SearchMessagesArgs {
    query: String,
    limit: Option<u32>,
    offset: Option<u32>,
    near: Option<thock_history::search::SearchNear>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GitDiffArgs {
    path: String,
    file: String,
    staged: bool,
    context: Option<u32>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GitFilesArgs {
    path: String,
    files: Vec<String>,
}
#[derive(Deserialize)]
struct GitTreeArgs {
    levels: Vec<crate::git::GitTreeLevel>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GitLogArgs {
    path: String,
    limit: usize,
    all: bool,
    query: String,
    skip: Option<usize>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GitIdArgs {
    path: String,
    id: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GitCommitFileArgs {
    path: String,
    id: String,
    file: String,
    context: Option<u32>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GitRemoteArgs {
    path: String,
    branch: Option<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GitRebaseArgs {
    path: String,
    onto: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GitRebaseStepsArgs {
    path: String,
    steps: Vec<thock_git::rewrite::RebaseStep>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GitAmendArgs {
    path: String,
    message: Option<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GitResetArgs {
    path: String,
    id: String,
    mode: thock_git::rewrite::ResetMode,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GitRenameBranchArgs {
    path: String,
    name: String,
    next: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GitFileLogArgs {
    path: String,
    file: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GitBranchAtArgs {
    path: String,
    name: String,
    id: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GitStashSaveArgs {
    path: String,
    message: String,
    files: Vec<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GitStashApplyArgs {
    path: String,
    id: String,
    drop: bool,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GitCommitArgs {
    path: String,
    message: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GitCheckoutArgs {
    path: String,
    branch: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GitCreateBranchArgs {
    path: String,
    name: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OpenWorkspaceArgs {
    path: String,
    app: Option<String>,
    #[serde(default)]
    args: Vec<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OpenCustomProgramArgs {
    executable_path: String,
    path: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GetProgramIconArgs {
    executable_path: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TerminalOpenArgs {
    id: String,
    cwd: String,
    cols: u16,
    rows: u16,
    nonce: Option<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TerminalWriteArgs {
    id: String,
    data: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TerminalResizeArgs {
    id: String,
    cols: u16,
    rows: u16,
}

fn for_web(mut settings: crate::settings::AppSettings) -> crate::settings::AppSettings {
    settings.app_sites.clear();
    settings
}

/// A remote settings write keeps everything that decides who can reach the
/// desktop at the desktop's current values. Ordinary preferences still follow the client.
fn keep_desktop_owned_settings(
    mut incoming: crate::settings::AppSettings,
    current: &crate::settings::AppSettings,
) -> crate::settings::AppSettings {
    incoming.web_access_auto_start = current.web_access_auto_start;
    incoming.web_access_port = current.web_access_port;
    incoming.web_access_token = current.web_access_token.clone();
    incoming.web_access_bind_address = current.web_access_bind_address.clone();
    // The app updater is desktop-only (#121): the web client neither shows
    // nor chooses its channel.
    incoming.update_channel = current.update_channel.clone();
    incoming
}

/// Routes a bridge invoke to the same command functions the Tauri handler
/// uses. Sync commands run inline: the heaviest (git diff, config writes) are
/// milliseconds-scale, and the per-invoke tokio task keeps the read loop
/// unblocked. Commands that genuinely need a thread pool already
/// spawn_blocking internally (git_status, read_file, search_text…).
/// A worktree the user looks at in the desktop window is open to that window
/// alone, and the commands below are the ones the window uses.
fn refuse_looked_at(raw: &Value, db: &crate::db::Db) -> Result<(), String> {
    const FOLDERS: [&str; 6] = ["path", "from", "to", "source", "targetDir", "gitIgnoreRoot"];
    for path in FOLDERS.iter().filter_map(|key| raw.get(key)?.as_str()) {
        if crate::files::only_looked_at(path, db) {
            return Err(format!("path is outside the registered workspaces: {path}"));
        }
    }
    Ok(())
}

pub(crate) async fn dispatch(
    app: &tauri::AppHandle,
    cmd: &str,
    raw: Value,
) -> Result<Value, String> {
    refuse_looked_at(&raw, app.state::<std::sync::Arc<crate::db::Db>>().inner())?;
    match cmd {
        // config
        "get_cli_config" => ser(crate::config::get_cli_config()),
        "upsert_provider" => {
            let a: UpsertProviderArgs = parse_args(&raw)?;
            ser(crate::config::upsert_provider(
                app.state(),
                a.engine,
                a.id,
                a.json,
            ))
        }
        "delete_provider" => {
            let a: EngineIdArgs = parse_args(&raw)?;
            ser(crate::config::delete_provider(app.state(), a.engine, a.id))
        }
        "set_current_provider" => {
            let a: EngineIdArgs = parse_args(&raw)?;
            ser(crate::config::set_current_provider(
                app.state(),
                a.engine,
                a.id,
            ))
        }
        "provider_file_paths" => {
            let a: EngineArgs = parse_args(&raw)?;
            ser(Ok::<_, String>(crate::provider_files::provider_file_paths(
                a.engine,
            )))
        }
        "official_config_read" => {
            let a: EngineArgs = parse_args(&raw)?;
            ser(crate::provider_files::official_config_read(a.engine))
        }
        "official_config_write" => {
            let a: OfficialConfigWriteArgs = parse_args(&raw)?;
            ser(crate::provider_files::official_config_write(
                app.state(),
                a.engine,
                a.files,
            ))
        }
        "reorder_providers" => {
            let a: ReorderProvidersArgs = parse_args(&raw)?;
            ser(crate::config::reorder_providers(
                app.state(),
                a.engine,
                a.ids,
            ))
        }
        "set_engine_enabled" => {
            let a: SetEngineEnabledArgs = parse_args(&raw)?;
            ser(crate::config::set_engine_enabled(
                app.state(),
                a.engine,
                a.enabled,
            ))
        }
        "fetch_provider_models" => {
            let a: FetchProviderModelsArgs = parse_args(&raw)?;
            ser(crate::provider_models::fetch_provider_models(a.base_url, a.api_key).await)
        }
        // settings
        // Which sites the user lets the agents in is for this computer only; a
        // whole save from there keeps the stored list.
        "get_app_settings" => ser(crate::settings::get_app_settings().map(for_web)),
        "set_workspace_default_engine" => {
            #[derive(serde::Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                workspace_id: String,
                engine: String,
            }
            let a: Args = parse_args(&raw)?;
            ser(crate::settings::set_workspace_default_engine(app.clone(), a.workspace_id, a.engine))
        }
        "update_app_settings" => {
            let a: UpdateSettingsArgs = parse_args(&raw)?;
            ser(crate::settings::update_app_settings_merged(
                app.clone(),
                a.settings,
                Some(keep_desktop_owned_settings),
            ))
        }
        // engine
        "send_message" => {
            let a: SendMessageArgs = parse_args(&raw)?;
            ser(crate::engine::send_message(
                app.state(),
                a.engine,
                a.workspace_path,
                a.session_id,
                a.prompt,
                a.prompt_contributions,
                a.native_compact,
                a.image_paths,
                a.model,
                a.effort,
                a.permission,
                a.provider_id,
                a.run_id,
                a.memory_bot,
                a.context_off,
            )
            .await)
        }
        "close_idle_process" => {
            let a: SessionIdArgs = parse_args(&raw)?;
            ser(crate::engine::close_idle_process(app.state(), a.session_id).await)
        }
        "prewarm_omp_session" => {
            let a: PrewarmOmpArgs = parse_args(&raw)?;
            ser(crate::engine::prewarm_omp_session(
                app.state(),
                a.workspace_path,
                a.session_id,
                a.model,
                a.effort,
                a.permission,
                a.provider_id,
                a.memory_bot,
            )
            .await)
        }
        "close_omp_session" => {
            let a: SessionIdArgs = parse_args(&raw)?;
            ser(crate::engine::close_omp_session(app.state(), a.session_id).await)
        }
        // Context map. Changing the project or its instruction files stays on
        // the desktop: `context_set_project`, `context_write_instructions`.
        "context_usage" => {
            let a: ContextTargetArgs = parse_args(&raw)?;
            ser(crate::engine::claude_context::context_usage(app.state(), a.target).await)
        }
        "context_messages" => {
            let a: SessionIdArgs = parse_args(&raw)?;
            ser(crate::engine::claude_context::context_messages(a.session_id).await)
        }
        "context_summary" => {
            let a: ContextTargetArgs = parse_args(&raw)?;
            ser(crate::engine::claude_context::context_summary(
                app.state(),
                a.target,
                a.request_id.unwrap_or_default(),
            )
            .await)
        }
        "commit_message" => {
            let a: CommitMessageArgs = parse_args(&raw)?;
            ser(crate::engine::claude_context::commit_message(app.state(), a.material, a.request_id)
                .await)
        }
        "side_question" => {
            let a: SideQuestionArgs = parse_args(&raw)?;
            ser(crate::engine::side_question::side_question(
                app.state(), app.state(), a.target, a.aside, a.request_id,
            )
            .await)
        }
        "context_summary_cancel" => {
            let a: RequestIdArgs = parse_args(&raw)?;
            crate::engine::claude_context::context_summary_cancel(a.request_id);
            ser(Ok(()))
        }
        "context_read_instructions" => {
            let a: PathArgs = parse_args(&raw)?;
            ser(crate::engine::claude_context::context_read_instructions(a.path).await)
        }
        "interrupt_session" => {
            let a: SessionIdArgs = parse_args(&raw)?;
            ser(crate::engine::interrupt_session(app.clone(), app.state(), a.session_id).await)
        }
        // The remote UI runs the same orphan sweep over the runs it observes;
        // without this case every silent run there would stay "running".
        "live_runs" => {
            let a: RunIdsArgs = parse_args(&raw)?;
            ser(crate::engine::live_runs(app.state(), a.run_ids).await)
        }
        // Run-status panel: read-only facts about runs the client already
        // observes (timestamps, tool names, retry reasons), same as desktop.
        "run_activity" => {
            let a: RunIdsArgs = parse_args(&raw)?;
            ser(crate::engine::run_activity(a.run_ids).await)
        }
        // The remote UI renders the same AskUserQuestion card as the desktop
        // (events already reach it); without this case its Submit/Dismiss buttons
        // failed with `unknown command: answer_question`.
        "answer_question" => {
            let a: AnswerQuestionArgs = parse_args(&raw)?;
            ser(
                crate::engine::answer_question(app.state(), a.session_id, a.request_id, a.answers)
                    .await,
            )
        }
        // The panel of sub-agents and background commands, same as desktop.
        "stop_task" => {
            let a: TaskArgs = parse_args(&raw)?;
            ser(crate::engine::stop_task(app.state(), a.run_id, a.task_id).await)
        }
        "task_output" => {
            let a: TaskArgs = parse_args(&raw)?;
            ser(crate::engine::task_output(app.state(), a.run_id, a.task_id).await)
        }
        "steer_session" => {
            let a: SteerSessionArgs = parse_args(&raw)?;
            ser(crate::engine::steer_session(
                app.state(),
                a.engine,
                a.workspace_path,
                a.session_id,
                a.message_id,
                a.prompt,
                a.image_paths,
            )
            .await)
        }
        "list_engines" => ser(crate::engine::list_engines().await),
        "list_engine_models" => {
            let a: EngineArgs = parse_args(&raw)?;
            ser(
                crate::engine::models::list_engine_models(a.engine, a.force)
                    .await,
            )
        }
        // NB: cli_credential_consent_* / cli_credential_sources are
        // intentionally absent — only the desktop user may allow reading
        // local CLI logins (src-tauri/src/usage_limits/consent.rs).
        "save_pasted_image" => {
            let a: SavePastedImageArgs = parse_args(&raw)?;
            ser(crate::engine::images::save_pasted_image(
                a.data_base64,
                a.extension,
            ))
        }
        "import_attachments" => {
            let a: PathsArgs = parse_args(&raw)?;
            ser(crate::engine::images::import_attachments(a.paths))
        }
        // The web bridge has no OS pasteboard to read (and browsers expose no
        // file path to page JavaScript): pasted files stay limited to the
        // flavors the paste event itself carried.
        "clipboard_file_snapshot" => ser(Ok::<crate::clipboard::ClipboardFileSnapshot, String>(
            crate::clipboard::ClipboardFileSnapshot {
                paths: Vec::new(),
                change_count: None,
            },
        )),
        // No generation either: the tree then always pastes its own item.
        "clipboard_change_count" => ser(Ok::<Option<u64>, String>(None)),
        // Same reason: nothing to write. The tab keeps the in-app tree
        // clipboard, so Copy/Paste inside the tree still works.
        "clipboard_set_file_paths" => ser(Ok::<(), String>(())),
        // history
        "list_sessions" => ser(crate::history::reader::list_sessions(app.state()).await),
        "list_archived_sessions" => {
            ser(crate::history::reader::list_archived_sessions(app.state()).await)
        }
        "archive_session" => {
            let a: ArchiveSessionArgs = parse_args(&raw)?;
            ser(crate::history::reader::archive_session(
                app.state(),
                a.session,
            )
            .await)
        }
        "restore_session" => {
            let a: EngineSessionArgs = parse_args(&raw)?;
            ser(crate::history::reader::restore_session(
                app.state(),
                a.engine,
                a.session_id,
            )
            .await)
        }
        "load_session_page" => {
            let a: LoadSessionPageArgs = parse_args(&raw)?;
            ser(crate::history::reader::load_session_page(
                app.state(),
                a.engine,
                a.session_id,
                a.limit,
                a.before_seq,
                a.force_reload,
            )
            .await)
        }
        "load_session_image" => {
            let a: LoadSessionImageArgs = parse_args(&raw)?;
            ser(crate::history::reader::load_session_image(a.reference, a.full).await)
        }
        "read_session_file" => {
            let a: EngineSessionArgs = parse_args(&raw)?;
            ser(crate::history::edit::read_session_file(app.state(), a.engine, a.session_id).await)
        }
        "write_session_file" => {
            let a: WriteSessionFileArgs = parse_args(&raw)?;
            ser(crate::history::edit::write_session_file(app.state(), a.engine, a.session_id, a.content, a.expected_version).await)
        }
        "open_session_file_in_default_editor" => {
            let a: EngineSessionArgs = parse_args(&raw)?;
            ser(crate::history::edit::open_session_file_in_default_editor(app.state(), a.engine, a.session_id).await)
        }
        "delete_session" => {
            let a: EngineSessionArgs = parse_args(&raw)?;
            ser(crate::history::reader::delete_session(app.state(), a.engine, a.session_id).await)
        }
        "apply_to_sessions" => {
            let a: ApplyToSessionsArgs = parse_args(&raw)?;
            ser(crate::history::reader::apply_to_sessions(app.state(), a.action, a.sessions, a.last).await)
        }
        "pin_session" => {
            let a: PinSessionArgs = parse_args(&raw)?;
            ser(crate::history::reader::pin_session(
                app.state(),
                a.engine,
                a.session_id,
                a.pinned,
            )
            .await)
        }
        "rename_session" => {
            let a: RenameSessionArgs = parse_args(&raw)?;
            ser(crate::history::reader::rename_session(
                app.state(),
                a.engine,
                a.session_id,
                a.title,
            )
            .await)
        }
        "fork_session" => {
            let a: ForkSessionArgs = parse_args(&raw)?;
            ser(crate::engine::fork::fork_session(
                app.state(),
                a.engine,
                a.session_id,
                a.at,
            )
            .await)
        }
        "remember_session_model" => {
            let a: RememberModelArgs = parse_args(&raw)?;
            ser(crate::history::reader::remember_session_model(
                app.state(),
                a.engine,
                a.session_id,
                a.model,
            )
            .await)
        }
        "add_workspace" => {
            let a: PathArgs = parse_args(&raw)?;
            ser(crate::history::reader::add_workspace(
                app.state(),
                a.path,
                a.meta,
                a.kind,
                a.parent_id,
            )
            .await)
        }
        "remember_session_effort" => {
            let a: RememberEffortArgs = parse_args(&raw)?;
            ser(crate::history::reader::remember_session_effort(
                app.state(),
                a.engine,
                a.session_id,
                a.effort,
            )
            .await)
        }
        "remember_session_provider" => {
            let a: RememberProviderArgs = parse_args(&raw)?;
            ser(crate::history::reader::remember_session_provider(
                app.state(),
                a.engine,
                a.session_id,
                a.provider_id,
            )
            .await)
        }
        "rescan_sessions" => {
            crate::history::reader::rescan_sessions(app.state());
            Ok(Value::Null)
        }
        "record_accepted_internal_frame" => {
            let a: RecordAcceptedFrameArgs = parse_args(&raw)?;
            ser(crate::history::reader::record_accepted_internal_frame(
                app.state(),
                a.engine,
                a.session_id,
                a.frame,
                a.workspace_path,
            )
            .await)
        }
        "record_accepted_internal_frames" => {
            let a: RecordAcceptedFramesArgs = parse_args(&raw)?;
            ser(crate::history::reader::record_accepted_internal_frames(
                app.state(),
                a.engine,
                a.session_id,
                a.frames,
                a.workspace_path,
            )
            .await)
        }
        "list_workspaces" => ser(crate::history::reader::list_workspaces(app.state()).await),
        "reorder_workspaces" => {
            let a: IdsArgs = parse_args(&raw)?;
            ser(crate::history::reader::reorder_workspaces(
                app.state(),
                a.ids,
            )
            .await)
        }
        "set_workspace_pinned" => {
            let a: SetWorkspacePinnedArgs = parse_args(&raw)?;
            ser(crate::history::reader::set_workspace_pinned(
                app.state(),
                a.id,
                a.pinned,
            )
            .await)
        }
        "remove_workspace" => {
            let a: IdArgs = parse_args(&raw)?;
            ser(crate::history::reader::remove_workspace(app.state(), a.id).await)
        }
        "set_workspace_group" => {
            let a: SetWorkspaceGroupArgs = parse_args(&raw)?;
            ser(crate::history::reader::set_workspace_group(
                app.state(),
                a.id,
                a.group_id,
            )
            .await)
        }
        // files
        "list_dir" => {
            let a: ListDirArgs = parse_args(&raw)?;
            ser(crate::files::list_dir(app.state(), a.path, a.git_ignore_root).await)
        }
        "read_file" => {
            let a: PathArgs = parse_args(&raw)?;
            ser(crate::files::read_file(app.state(), a.path, a.encoding).await)
        }
        "read_file_part" => {
            let a: ReadFilePartArgs = parse_args(&raw)?;
            ser(crate::files::read_file_part(app.state(), a.path, a.start, a.length).await)
        }
        "write_file" => {
            let a: WriteFileArgs = parse_args(&raw)?;
            ser(
                crate::files::write_file(
                    app.state(),
                    a.path,
                    a.content,
                    a.encoding,
                    a.bom,
                    a.line_ending,
                    a.expected_version,
                )
                .await,
            )
        }
        "create_dir" => {
            let a: PathArgs = parse_args(&raw)?;
            ser(crate::files::create_dir(app.state(), a.path).await)
        }
        "create_file" => {
            let a: PathArgs = parse_args(&raw)?;
            ser(crate::files::create_file(app.state(), a.path).await)
        }
        "rename_item" => {
            let a: RenameItemArgs = parse_args(&raw)?;
            ser(crate::files::rename_item(app.state(), a.from, a.to).await)
        }
        "trash_item" => {
            let a: PathArgs = parse_args(&raw)?;
            ser(crate::files::trash_item(app.state(), a.path).await)
        }
        "duplicate_item" => {
            let a: PathArgs = parse_args(&raw)?;
            ser(crate::files::duplicate_item(app.state(), a.path).await)
        }
        "paste_item" => {
            let a: PasteItemArgs = parse_args(&raw)?;
            ser(crate::files::paste_item(
                app.state(),
                a.source,
                a.target_dir,
            )
            .await)
        }
        // The clipboard is the client machine's, not the host's: a LAN
        // browser tab has no file paths to hand over, so paste reports an
        // empty file list and the tree falls back to its own clipboard.
        "paste_clipboard_items" => ser(Ok::<crate::files::PasteClipboardResult, String>(
            crate::files::PasteClipboardResult {
                created: Vec::new(),
                failed: Vec::new(),
            },
        )),
        "search_text" => {
            let a: SearchTextArgs = parse_args(&raw)?;
            ser(crate::search::search_text(app.state(), a.path, a.query, a.client, a.turn).await)
        }
        "search_names" => {
            let a: SearchNamesArgs = parse_args(&raw)?;
            ser(crate::search::search_names(app.state(), a.path, a.query).await)
        }
        "search_messages" => {
            let a: SearchMessagesArgs = parse_args(&raw)?;
            ser(
                crate::history::search::search_messages(app.state(), a.query, a.limit, a.offset, a.near)
                    .await,
            )
        }
        "list_file_index" => {
            let a: FileIndexArgs = parse_args(&raw)?;
            ser(crate::files::list_file_index(app.state(), a.path, a.include_ignored).await)
        }
        "list_slash_commands" => {
            let a: PathArgs = parse_args(&raw)?;
            ser(crate::slash_commands::list_slash_commands(app.state(), a.path).await)
        }
        // bots & prompts (composer `#`/`!` pickers)
        "bot_list" => ser(crate::bots::bot_list().await),
        "bot_create" => {
            let a: BotCreateArgs = parse_args(&raw)?;
            ser(crate::bots::bot_create(a.input).await)
        }
        "bot_update" => {
            let a: BotUpdateArgs = parse_args(&raw)?;
            ser(crate::bots::bot_update(a.id, a.patch).await)
        }
        "bot_delete" => {
            let a: IdArgs = parse_args(&raw)?;
            ser(crate::bots::bot_delete(app.state(), a.id).await)
        }
        "bot_duplicate" => {
            let a: IdArgs = parse_args(&raw)?;
            ser(crate::bots::bot_duplicate(a.id).await)
        }
        // Memory (memory/mcp.rs): write errors stay structured (JSON string over the
        // bridge) so the remote UI can localize "over limit / security scan" the same
        // way as the desktop.
        "memory_list" => {
            let a: MemoryListArgs = parse_args(&raw)?;
            memory_ser(crate::memory::commands::memory_list(app.state(), a.bot_id).await)
        }
        "memory_add" => {
            let a: MemoryAddArgs = parse_args(&raw)?;
            memory_ser(
                crate::memory::commands::memory_add(app.state(), a.bot_id, a.target, a.content)
                    .await,
            )
        }
        "memory_update" => {
            let a: MemoryUpdateArgs = parse_args(&raw)?;
            memory_ser(crate::memory::commands::memory_update(app.state(), a.id, a.content).await)
        }
        "memory_remove" => {
            let a: IdArgs = parse_args(&raw)?;
            memory_ser(crate::memory::commands::memory_remove(app.state(), a.id).await)
        }
        "memory_clear" => {
            let a: MemoryClearArgs = parse_args(&raw)?;
            memory_ser(
                crate::memory::commands::memory_clear(app.state(), a.bot_id, a.target).await,
            )
        }
        "memory_pending_approve" => {
            let a: IdArgs = parse_args(&raw)?;
            memory_ser(crate::memory::commands::memory_pending_approve(app.state(), a.id).await)
        }
        "memory_pending_reject" => {
            let a: IdArgs = parse_args(&raw)?;
            memory_ser(crate::memory::commands::memory_pending_reject(app.state(), a.id).await)
        }
        "memory_review" => {
            let a: MemoryReviewArgs = parse_args(&raw)?;
            let state = app.state();
            let outcome = crate::memory::review::review(
                &state,
                &a.bot_id,
                &a.engine,
                a.provider_id.as_deref(),
                a.model.as_deref(),
                &a.transcript,
            )
            .await;
            serde_json::to_value(outcome).map_err(|e| e.to_string())
        }
        // built-in agent catalog (agency-agents pack)
        "list_built_in_agents" => {
            let a: LocaleArgs = parse_args(&raw)?;
            ser(crate::agent_catalog::list_built_in_agents(a.locale, app.clone()).await)
        }
        "set_built_in_agent_enabled" => {
            let a: BuiltInAgentEnabledArgs = parse_args(&raw)?;
            ser(crate::agent_catalog::set_built_in_agent_enabled(
                a.agent_id,
                a.enabled,
                app.clone(),
            )
            .await)
        }
        "set_built_in_agent_division_enabled" => {
            let a: BuiltInAgentDivisionEnabledArgs = parse_args(&raw)?;
            ser(crate::agent_catalog::set_built_in_agent_division_enabled(
                a.division_id,
                a.enabled,
                app.clone(),
            )
            .await)
        }
        "get_built_in_agent_prompt" => {
            let a: BuiltInAgentIdArgs = parse_args(&raw)?;
            ser(crate::agent_catalog::get_built_in_agent_prompt(a.agent_id, app.clone()).await)
        }
        "resolve_enabled_built_in_agent" => {
            let a: BuiltInAgentIdArgs = parse_args(&raw)?;
            ser(crate::agent_catalog::resolve_enabled_built_in_agent(a.agent_id, app.clone()).await)
        }
        "prompts_list" => {
            let a: PathArgs = parse_args(&raw)?;
            ser(crate::prompts::prompts_list(app.state(), a.path).await)
        }
        "prompts_dirs" => {
            let a: PathArgs = parse_args(&raw)?;
            ser(crate::prompts::prompts_dirs(app.state(), a.path).await)
        }
        "prompts_create" => {
            let a: PromptsCreateArgs = parse_args(&raw)?;
            ser(crate::prompts::prompts_create(
                app.state(),
                a.path,
                a.scope,
                a.name,
                a.description,
                a.argument_hint,
                a.content,
            )
            .await)
        }
        "prompts_update" => {
            let a: PromptUpdateArgs = parse_args(&raw)?;
            ser(crate::prompts::prompts_update(app.state(), a.path, a.prompt_path, a.updates).await)
        }
        "prompts_delete" => {
            let a: PromptPathArgs = parse_args(&raw)?;
            ser(crate::prompts::prompts_delete(app.state(), a.path, a.prompt_path).await)
        }
        "prompts_move" => {
            let a: PromptMoveArgs = parse_args(&raw)?;
            ser(crate::prompts::prompts_move(app.state(), a.path, a.prompt_path, a.scope).await)
        }
        // NB: grant_scope/grant_root/revoke_granted_root are intentionally
        // absent — remote clients must not widen the filesystem boundary.
        // git
        "git_status" => {
            let a: PathArgs = parse_args(&raw)?;
            ser(crate::git::git_status(a.path).await)
        }
        "git_repository_summaries" => {
            let a: PathsArgs = parse_args(&raw)?;
            ser(Ok(crate::git::git_repository_summaries(a.paths).await))
        }
        // NB: gh_login_* is intentionally absent — only the desktop user allows
        // the Tracker to use the gh login.
        "git_github_issues" => {
            #[derive(serde::Deserialize)]
            struct A {
                path: String,
                #[serde(default)]
                pages: Option<u32>,
            }
            let a: A = parse_args(&raw)?;
            ser(thock_git::issues::read::git_github_issues(a.path, a.pages).await)
        }
        "git_github_issue_search" => {
            #[derive(serde::Deserialize)]
            struct A {
                path: String,
                text: String,
            }
            let a: A = parse_args(&raw)?;
            ser(thock_git::issues::read::git_github_issue_search(a.path, a.text).await)
        }
        "git_github_issue" => {
            #[derive(serde::Deserialize)]
            struct A {
                path: String,
                number: u64,
            }
            let a: A = parse_args(&raw)?;
            ser(thock_git::issues::read::git_github_issue(a.path, a.number).await)
        }
        "git_workspace_owners" => {
            let a: PathsArgs = parse_args(&raw)?;
            ser(Ok(crate::git::git_workspace_owners(a.paths).await))
        }
        "git_workspace_avatar" => {
            let a: AvatarArgs = parse_args(&raw)?;
            ser(Ok(thock_git::avatar::git_workspace_avatar(a.login, a.size).await))
        }
        "git_file_colors" => {
            let a: GitFilesArgs = parse_args(&raw)?;
            ser(crate::git::git_file_colors(a.path, a.files).await)
        }
        "git_tree_status" => {
            let a: GitTreeArgs = parse_args(&raw)?;
            ser(crate::git::git_tree_status(a.levels).await)
        }
        "git_diff" => {
            let a: GitDiffArgs = parse_args(&raw)?;
            ser(crate::git::git_diff(a.path, a.file, a.staged, a.context).await)
        }
        "git_diff_images" => {
            let a: GitDiffArgs = parse_args(&raw)?;
            ser(crate::git::git_diff_images(a.path, a.file, a.staged).await)
        }
        "git_stage" => {
            let a: GitFilesArgs = parse_args(&raw)?;
            ser(crate::git::git_stage(a.path, a.files).await)
        }
        "git_unstage" => {
            let a: GitFilesArgs = parse_args(&raw)?;
            ser(crate::git::git_unstage(a.path, a.files).await)
        }
        // Same shared changes panel as the desktop, so the remote client's
        // "Discard changes" must route too (it falls through to unknown otherwise).
        "git_discard" => {
            let a: GitFilesArgs = parse_args(&raw)?;
            ser(crate::git::git_discard(a.path, a.files).await)
        }
        "git_commit" => {
            let a: GitCommitArgs = parse_args(&raw)?;
            ser(crate::git::git_commit(a.path, a.message).await)
        }
        "git_push" => {
            let a: GitRemoteArgs = parse_args(&raw)?;
            ser(crate::git::git_push(a.path, a.branch).await)
        }
        "git_pull" => {
            let a: GitRemoteArgs = parse_args(&raw)?;
            ser(crate::git::git_pull(a.path, a.branch).await)
        }
        "git_fetch" => {
            let a: PathArgs = parse_args(&raw)?;
            ser(crate::git::git_fetch(a.path).await)
        }
        "git_log" => {
            let a: GitLogArgs = parse_args(&raw)?;
            ser(thock_git::history::git_log(a.path, a.limit, a.all, a.query, a.skip).await)
        }
        "git_commit_files" => {
            let a: GitIdArgs = parse_args(&raw)?;
            ser(thock_git::history::git_commit_files(a.path, a.id).await)
        }
        "git_commit_diff" => {
            let a: GitCommitFileArgs = parse_args(&raw)?;
            ser(thock_git::history::git_commit_diff(a.path, a.id, a.file, a.context).await)
        }
        "git_commit_images" => {
            let a: GitCommitFileArgs = parse_args(&raw)?;
            ser(thock_git::history::git_commit_images(a.path, a.id, a.file).await)
        }
        "git_branch_at" => {
            let a: GitBranchAtArgs = parse_args(&raw)?;
            ser(thock_git::history::git_branch_at(a.path, a.name, a.id).await)
        }
        "git_cherry_pick" => {
            let a: GitIdArgs = parse_args(&raw)?;
            ser(thock_git::rewrite::git_cherry_pick(a.path, a.id).await)
        }
        "git_revert" => {
            let a: GitIdArgs = parse_args(&raw)?;
            ser(thock_git::rewrite::git_revert(a.path, a.id).await)
        }
        "git_update_from" => {
            let a: GitCheckoutArgs = parse_args(&raw)?;
            ser(thock_git::rewrite::git_update_from(a.path, a.branch).await)
        }
        "git_rebase" => {
            let a: GitRebaseArgs = parse_args(&raw)?;
            ser(thock_git::rewrite::git_rebase(a.path, a.onto).await)
        }
        "git_rebase_steps" => {
            let a: GitRebaseStepsArgs = parse_args(&raw)?;
            ser(thock_git::rewrite::git_rebase_steps(a.path, a.steps).await)
        }
        "git_amend" => {
            let a: GitAmendArgs = parse_args(&raw)?;
            ser(thock_git::rewrite::git_amend(a.path, a.message).await)
        }
        "git_reword" => {
            let a: GitCommitArgs = parse_args(&raw)?;
            ser(thock_git::rewrite::git_reword(a.path, a.message).await)
        }
        "git_reset" => {
            let a: GitResetArgs = parse_args(&raw)?;
            ser(thock_git::rewrite::git_reset(a.path, a.id, a.mode).await)
        }
        "git_add_branch" => {
            let a: GitBranchAtArgs = parse_args(&raw)?;
            ser(thock_git::refs::git_add_branch(a.path, a.name, a.id).await)
        }
        "git_delete_branch" => {
            let a: GitCreateBranchArgs = parse_args(&raw)?;
            ser(thock_git::refs::git_delete_branch(a.path, a.name).await)
        }
        "git_rename_branch" => {
            let a: GitRenameBranchArgs = parse_args(&raw)?;
            ser(thock_git::refs::git_rename_branch(a.path, a.name, a.next).await)
        }
        "git_delete_remote_branch" => {
            let a: GitCreateBranchArgs = parse_args(&raw)?;
            ser(thock_git::refs::git_delete_remote_branch(a.path, a.name).await)
        }
        "git_force_push" => {
            let a: PathArgs = parse_args(&raw)?;
            ser(thock_git::refs::git_force_push(a.path).await)
        }
        "git_add_tag" => {
            let a: GitBranchAtArgs = parse_args(&raw)?;
            ser(thock_git::refs::git_add_tag(a.path, a.name, a.id).await)
        }
        "git_delete_tag" => {
            let a: GitCreateBranchArgs = parse_args(&raw)?;
            ser(thock_git::refs::git_delete_tag(a.path, a.name).await)
        }
        "git_push_tag" => {
            let a: GitCreateBranchArgs = parse_args(&raw)?;
            ser(thock_git::refs::git_push_tag(a.path, a.name).await)
        }
        "git_file_log" => {
            let a: GitFileLogArgs = parse_args(&raw)?;
            ser(thock_git::refs::git_file_log(a.path, a.file).await)
        }
        "git_reflog" => {
            let a: PathArgs = parse_args(&raw)?;
            ser(thock_git::refs::git_reflog(a.path).await)
        }
        "git_stash_list" => {
            let a: PathArgs = parse_args(&raw)?;
            ser(thock_git::stash::git_stash_list(a.path).await)
        }
        "git_stash_save" => {
            let a: GitStashSaveArgs = parse_args(&raw)?;
            ser(thock_git::stash::git_stash_save(a.path, a.message, a.files).await)
        }
        "git_stash_apply" => {
            let a: GitStashApplyArgs = parse_args(&raw)?;
            ser(thock_git::stash::git_stash_apply(a.path, a.id, a.drop).await)
        }
        "git_stash_drop" => {
            let a: GitIdArgs = parse_args(&raw)?;
            ser(thock_git::stash::git_stash_drop(a.path, a.id).await)
        }
        "git_heads" => {
            let a: PathsArgs = parse_args(&raw)?;
            ser(crate::git::git_heads(a.paths).await)
        }
        "git_branches" => {
            let a: PathArgs = parse_args(&raw)?;
            ser(crate::git::git_branches(a.path).await)
        }
        "git_checkout" => {
            let a: GitCheckoutArgs = parse_args(&raw)?;
            ser(crate::git::git_checkout(a.path, a.branch).await)
        }
        "git_create_branch" => {
            let a: GitCreateBranchArgs = parse_args(&raw)?;
            ser(crate::git::git_create_branch(a.path, a.name).await)
        }
        "git_init" => {
            let a: PathArgs = parse_args(&raw)?;
            ser(crate::git::git_init(app.state(), a.path))
        }
        // open-app
        "open_workspace_in" => {
            let a: OpenWorkspaceArgs = parse_args(&raw)?;
            ser(crate::open_app::open_workspace_in(a.path, a.app, a.args).await)
        }
        "open_custom_program" => {
            let a: OpenCustomProgramArgs = parse_args(&raw)?;
            ser(crate::open_app::open_custom_program(a.executable_path, a.path).await)
        }
        "get_program_icon" => {
            let a: GetProgramIconArgs = parse_args(&raw)?;
            ser(crate::open_app::get_program_icon(a.executable_path).await)
        }
        "reveal_in_file_manager" => {
            let a: PathArgs = parse_args(&raw)?;
            ser(crate::open_app::reveal_in_file_manager(a.path).await)
        }
        // terminal
        "terminal_host_info" => ser(Ok(crate::terminal::terminal_host_info())),
        "terminal_shells" => ser(Ok(crate::terminal::terminal_shells())),
        "terminal_open" => {
            let a: TerminalOpenArgs = parse_args(&raw)?;
            ser(crate::terminal::terminal_open(a.id, a.cwd, a.cols, a.rows, a.nonce, app.state()).await)
        }
        "terminal_input_mode" => {
            let a: IdArgs = parse_args(&raw)?;
            ser(crate::terminal::terminal_input_mode(a.id, app.state()).await)
        }
        "terminal_write" => {
            let a: TerminalWriteArgs = parse_args(&raw)?;
            ser(crate::terminal::terminal_write(a.id, a.data, app.state()).await)
        }
        "terminal_resize" => {
            let a: TerminalResizeArgs = parse_args(&raw)?;
            ser(crate::terminal::terminal_resize(a.id, a.cols, a.rows, app.state()).await)
        }
        "terminal_close" => {
            let a: IdArgs = parse_args(&raw)?;
            ser(crate::terminal::terminal_close(a.id, app.state()).await)
        }
        // usage and cost (read-only)
        "usage_summary" => {
            let a: UsageSummaryArgs = parse_args(&raw)?;
            ser(crate::usage_cost::usage_summary(app.state(), a.query).await)
        }
        "usage_session_total" => {
            let a: UsageSessionTotalArgs = parse_args(&raw)?;
            ser(crate::usage_cost::usage_session_total(app.state(), a.engine, a.session_id).await)
        }
        // tasks and reminders (tasks_claim_due stays desktop-only)
        "tasks_list" => ser(crate::tasks::tasks_list(app.state()).await),
        "tasks_add" => {
            let a: TaskAddArgs = parse_args(&raw)?;
            ser(crate::tasks::tasks_add(app.state(), a.input).await)
        }
        "tasks_update" => {
            let a: TaskUpdateArgs = parse_args(&raw)?;
            ser(crate::tasks::tasks_update(app.state(), a.id, a.input).await)
        }
        "tasks_set_done" => {
            let a: TaskDoneArgs = parse_args(&raw)?;
            ser(crate::tasks::tasks_set_done(app.state(), a.id, a.done).await)
        }
        "tasks_remove" => {
            let a: TaskIdArgs = parse_args(&raw)?;
            ser(crate::tasks::tasks_remove(app.state(), a.id).await)
        }
        "tasks_restore" => {
            let a: TaskRestoreArgs = parse_args(&raw)?;
            ser(crate::tasks::tasks_restore(app.state(), a.task).await)
        }
        // metrics
        "app_metrics" => ser(crate::metrics::app_metrics(app.state())),
        "performance_diagnostics" => ser(crate::metrics::performance_diagnostics(app.state())),
        "performance_diagnostics_enabled" => {
            ser(crate::metrics::performance_diagnostics_enabled(app.state()))
        }
        "performance_diagnostics_set_enabled" => {
            let args: DiagnosticsEnabledArgs = parse_args(&raw)?;
            ser(crate::metrics::performance_diagnostics_set_enabled(
                args.enabled,
                app.state(),
                app.state(),
            ))
        }
        // web access: phones may read status; starting, stopping and the
        // token stay desktop-only (not routed here).
        "web_access_status" => ser(Ok(web_access_status(app.clone()))),
        _ => Err(format!("unknown command: {cmd}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_worktree_looked_at_in_the_window_is_closed_to_the_web() {
        let dir = std::env::temp_dir().join(format!("kitsubi-web-look-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(dir.join("tree")).unwrap();
        let db = crate::db::Db::open_at(&dir.join("test.db")).unwrap();
        crate::files::look_at(&dir.join("tree")).unwrap();
        let inside = dir.join("tree/a.txt").to_string_lossy().into_owned();
        for key in ["path", "from", "to", "source", "targetDir", "gitIgnoreRoot"] {
            assert!(refuse_looked_at(&serde_json::json!({ key: inside }), &db).is_err(), "{key}");
        }
        assert!(refuse_looked_at(&serde_json::json!({ "path": dir.to_string_lossy(), "text": inside }), &db).is_ok());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn the_sites_open_to_the_agents_stay_on_this_computer() {
        let mut settings = crate::settings::AppSettings::default();
        settings.app_sites.insert("https://example.com".into(), crate::settings::SiteAccess::Use);
        assert!(!serde_json::to_string(&for_web(settings)).unwrap().contains("example.com"));
    }

    #[test]
    fn remote_settings_updates_keep_the_desktop_owned_fields() {
        let mut current = crate::settings::AppSettings::default();
        current.web_access_auto_start = Some(false);
        current.web_access_port = Some(8765);
        current.web_access_token = Some("lan-token".into());
        current.web_access_bind_address = Some("192.168.1.20".into());
        current.update_channel = Some("stable".into());

        let mut incoming = crate::settings::AppSettings::default();
        incoming.language = "en".into();
        incoming.web_access_auto_start = Some(true);
        incoming.web_access_port = Some(1);
        incoming.web_access_token = Some("attacker".into());
        incoming.web_access_bind_address = Some("0.0.0.0".into());
        incoming.update_channel = Some("prerelease".into());

        let merged = keep_desktop_owned_settings(incoming, &current);
        assert_eq!(merged.language, "en", "ordinary fields still follow the client");
        assert_eq!(merged.web_access_auto_start, Some(false));
        assert_eq!(merged.web_access_port, Some(8765));
        assert_eq!(merged.web_access_token.as_deref(), Some("lan-token"));
        assert_eq!(merged.web_access_bind_address.as_deref(), Some("192.168.1.20"));
        assert_eq!(merged.update_channel.as_deref(), Some("stable"));
    }
}
