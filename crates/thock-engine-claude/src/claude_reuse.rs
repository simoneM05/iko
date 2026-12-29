//! When a Claude Code process may take another turn of its session: what its
//! launch depends on, whether the stored session is still the one it has in
//! memory, and whether it left its launch state.

use serde_json::Value;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use thock_engine_api::request::SendRequest;

/// Tools that make the process start turns on its own later.
const SELF_WAKING_TOOLS: [&str; 2] = ["CronCreate", "ScheduleWakeup"];
/// End of the transcript compared besides its length.
const TAIL_BYTES: u64 = 64 * 1024;
/// Most a turn may have written for its lines to be checked.
const MAX_TURN_BYTES: u64 = 64 * 1024 * 1024;
/// Entries looked at under agents, commands and skills.
const MAX_DEFINITIONS: usize = 4000;

fn config_home() -> PathBuf {
    super::engine_home(Some("CLAUDE_CONFIG_DIR"), ".claude")
}

pub(crate) fn launch_signature(
    req: &SendRequest,
    command: &tokio::process::Command,
    files: &[PathBuf],
) -> Option<[u8; 32]> {
    // Restricted turns and memory bots never share a process with a plain chat.
    if req.no_tools || req.allowed_tools.is_some() || req.memory_bot.is_some() {
        return None;
    }
    let workspace = command.as_std().get_current_dir()?;
    let (configs, extra) = cli_files(workspace)?;
    crate::launch_signature::compute(command, files, "--resume", &configs, &extra)
}

/// Signature of what the CLI reads by itself at startup in `workspace`, plus
/// `extra` launch facts of the caller.
pub fn context_signature(workspace: &Path, extra: &[Vec<u8>]) -> Option<[u8; 32]> {
    let mut command = tokio::process::Command::new("claude");
    command.current_dir(workspace);
    let (configs, mut all) = cli_files(workspace)?;
    all.extend_from_slice(extra);
    crate::launch_signature::compute(&command, &[], "--resume", &configs, &all)
}

/// The workspace and every folder above it, also through links: the CLI reads
/// project files there too.
fn project_dirs(workspace: &Path) -> std::collections::BTreeSet<PathBuf> {
    let real = workspace.canonicalize().ok();
    let mut dirs: std::collections::BTreeSet<_> =
        workspace.ancestors().map(Path::to_path_buf).collect();
    dirs.extend(real.iter().flat_map(|dir| dir.ancestors()).map(Path::to_path_buf));
    dirs
}

/// Config files to compare by content, and everything else as bytes.
fn cli_files(workspace: &Path) -> Option<(Vec<PathBuf>, Vec<Vec<u8>>)> {
    let home = config_home();
    let managed = managed_dir();
    let mut configs = vec![
        home.join("settings.json"),
        home.join("remote-settings.json"),
        home.join("plugins/installed_plugins.json"),
        managed.join("managed-settings.json"),
        managed.join("managed-mcp.json"),
    ];
    if let Ok(entries) = std::fs::read_dir(managed.join("managed-settings.d")) {
        let mut files: Vec<_> = entries.flatten().map(|entry| entry.path()).collect();
        files.sort();
        configs.extend(files.into_iter().filter(|path| path.is_file()));
    }
    let mut definitions = Vec::new();
    let mut budget = MAX_DEFINITIONS;
    let mut add_definitions = |root: &Path| {
        ["agents", "commands", "skills"]
            .iter()
            .all(|name| list_definitions(&root.join(name), 3, &mut budget, &mut definitions))
    };
    if !add_definitions(&home) {
        return None;
    }
    for dir in project_dirs(workspace) {
        configs.push(dir.join(".mcp.json"));
        configs.push(dir.join(".claude/settings.json"));
        configs.push(dir.join(".claude/settings.local.json"));
        if !add_definitions(&dir.join(".claude")) {
            return None;
        }
    }
    Some((configs, vec![user_config(workspace)?, definitions]))
}

/// Agents, commands and skills can grant tools: path, size and time of each
/// definition. False when there are too many to look at on every message.
fn list_definitions(dir: &Path, depth: u8, budget: &mut usize, out: &mut Vec<u8>) -> bool {
    let Ok(entries) = std::fs::read_dir(dir) else { return true };
    let mut paths: Vec<_> = entries.flatten().map(|entry| entry.path()).collect();
    paths.sort();
    for path in paths {
        if *budget == 0 {
            return false;
        }
        *budget -= 1;
        let Ok(meta) = std::fs::metadata(&path) else { continue };
        if meta.is_dir() {
            if depth > 1 && !list_definitions(&path, depth - 1, budget, out) {
                return false;
            }
        } else if path.extension().is_some_and(|ext| ext == "md") {
            out.extend(path.as_os_str().as_encoded_bytes());
            out.extend(meta.len().to_le_bytes());
            out.extend(format!("{:?}", meta.modified().ok()).bytes());
        }
    }
    true
}

fn managed_dir() -> PathBuf {
    #[cfg(target_os = "macos")]
    let dir = "/Library/Application Support/ClaudeCode";
    #[cfg(windows)]
    let dir = r"C:\Program Files\ClaudeCode";
    #[cfg(not(any(target_os = "macos", windows)))]
    let dir = "/etc/claude-code";
    PathBuf::from(dir)
}

/// The part of `.claude.json` a launch depends on. The CLI rewrites the rest
/// of the file (counters, caches) all the time.
fn user_config(workspace: &Path) -> Option<Vec<u8>> {
    let path = match std::env::var_os("CLAUDE_CONFIG_DIR").filter(|dir| !dir.is_empty()) {
        Some(dir) => PathBuf::from(dir).join(".claude.json"),
        None => thock_core::paths::home_dir().join(".claude.json"),
    };
    let text = match std::fs::read(&path) {
        Ok(text) => text,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Some(Vec::new()),
        Err(_) => return None,
    };
    let root: Value = serde_json::from_slice(&text).ok()?;
    // Ids only: another account has other connectors.
    let account = &root["oauthAccount"];
    let mut kept = vec![
        root["mcpServers"].clone(),
        account["accountUuid"].clone(),
        account["organizationUuid"].clone(),
    ];
    for dir in project_dirs(workspace) {
        let Some(project) = dir.to_str().and_then(|dir| root["projects"].get(dir)) else {
            continue;
        };
        for key in [
            "mcpServers",
            "disabledMcpServers",
            "enabledMcpjsonServers",
            "disabledMcpjsonServers",
            "allowedTools",
            "hasTrustDialogAccepted",
        ] {
            kept.push(project[key].clone());
        }
    }
    serde_json::to_vec(&kept).ok()
}

/// Length and end of the session's transcript. The process writes nothing
/// there between turns, so any change comes from somebody else.
pub(crate) fn history_mark(session_id: &str) -> Result<[u8; 32], String> {
    use sha2::{Digest, Sha256};
    let path = transcript(session_id)?;
    let read = || -> std::io::Result<[u8; 32]> {
        let mut file = std::fs::File::open(&path)?;
        let length = file.metadata()?.len();
        file.seek(SeekFrom::Start(length.saturating_sub(TAIL_BYTES)))?;
        let mut tail = Vec::new();
        file.take(TAIL_BYTES).read_to_end(&mut tail)?;
        let mut digest = Sha256::new();
        digest.update(path.as_os_str().as_encoded_bytes());
        digest.update(length.to_le_bytes());
        digest.update(&tail);
        Ok(digest.finalize().into())
    };
    read().map_err(|e| format!("{}: {e}", path.display()))
}

pub(crate) fn transcript_length(session_id: &str) -> Option<u64> {
    Some(std::fs::metadata(transcript(session_id).ok()?).ok()?.len())
}

/// Whether a terminal wrote to the session since `start`, while our turn ran.
/// Every line names the program behind it; text inside a message cannot match,
/// its quotes are escaped. Unreadable counts as yes.
pub(crate) fn terminal_wrote_since(session_id: &str, start: u64) -> bool {
    let read = || -> Option<Vec<u8>> {
        let mut file = std::fs::File::open(transcript(session_id).ok()?).ok()?;
        let length = file.metadata().ok()?.len();
        if length < start || length - start > MAX_TURN_BYTES {
            return None;
        }
        file.seek(SeekFrom::Start(start)).ok()?;
        let mut added = Vec::new();
        file.read_to_end(&mut added).ok()?;
        Some(added)
    };
    const TERMINAL: &[u8] = br#""entrypoint":"cli""#;
    read().is_none_or(|added| added.windows(TERMINAL.len()).any(|bytes| bytes == TERMINAL))
}

pub fn transcript(session_id: &str) -> Result<PathBuf, String> {
    if session_id.is_empty()
        || !session_id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return Err("unexpected session id".into());
    }
    let name = format!("{session_id}.jsonl");
    let projects = config_home().join("projects");
    let mut found = std::fs::read_dir(&projects)
        .map_err(|e| format!("{}: {e}", projects.display()))?
        .flatten()
        .map(|dir| dir.path().join(&name))
        .filter(|path| path.is_file());
    let path = found.next().ok_or("session transcript not found")?;
    if found.next().is_some() {
        return Err("several transcripts for one session".into());
    }
    Ok(path)
}

/// What the process did that its launch signature cannot show.
#[derive(Default)]
pub(crate) struct LaunchState {
    mode: Option<String>,
    left: bool,
}

impl LaunchState {
    pub(crate) fn observe(&mut self, line: &Value) {
        match line["type"].as_str() {
            // `init` reports the launch mode, later lines every switch (an
            // approved plan leaves plan mode, for one).
            Some("system") => {
                if let Some(mode) = line["permissionMode"].as_str() {
                    match &self.mode {
                        Some(launched) if launched != mode => self.left = true,
                        Some(_) => {}
                        None => self.mode = Some(mode.to_string()),
                    }
                }
            }
            Some("assistant") => {
                let blocks = line["message"]["content"].as_array();
                self.left |= blocks.into_iter().flatten().any(|block| {
                    block["type"] == "tool_use"
                        && block["name"].as_str().is_some_and(|name| SELF_WAKING_TOOLS.contains(&name))
                });
            }
            _ => {}
        }
    }

    pub(crate) fn intact(&self) -> bool {
        !self.left
    }
}

/// Between turns the CLI only prints notices; anything else is a turn it
/// started by itself.
pub(crate) fn line_starts_work(line: &Value) -> bool {
    match line["type"].as_str() {
        Some("system") => match line["subtype"].as_str() {
            // A finished background task is followed by a turn about it.
            Some("init" | "task_notification") => true,
            Some("background_tasks_changed") => {
                line["tasks"].as_array().is_some_and(|tasks| !tasks.is_empty())
            }
            _ => false,
        },
        // The last word on a message sent mid-turn comes after its turn.
        Some("command_lifecycle") => line["state"] == "started",
        // `control_response`: a late answer to a request of the host.
        Some("rate_limit_event" | "control_response") | None => false,
        Some(_) => true,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    struct Home {
        dir: PathBuf,
        previous: Option<std::ffi::OsString>,
        _lock: parking_lot::MutexGuard<'static, ()>,
    }
    impl Home {
        fn new() -> Self {
            let lock = thock_core::paths::HOME_ENV_LOCK.lock();
            let dir = std::env::temp_dir().join(format!("thock-claude-reuse-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir_all(dir.join("config/projects/p")).unwrap();
            std::fs::create_dir_all(dir.join("ws/.claude")).unwrap();
            let previous = std::env::var_os("CLAUDE_CONFIG_DIR");
            std::env::set_var("CLAUDE_CONFIG_DIR", dir.join("config"));
            Self { dir, previous, _lock: lock }
        }
        fn write(&self, path: &str, text: &str) {
            std::fs::write(self.dir.join(path), text).unwrap();
        }
        fn request(&self) -> SendRequest {
            SendRequest {
                session_id: None,
                workspace: self.dir.join("ws"),
                prompt: "hi".into(),
                prompt_contributions: Vec::new(),
                native_compact: false,
                images: Vec::new(),
                model: None,
                effort: None,
                service_tier: None,
                permission: None,
                additional_dirs: Vec::new(),
                context_off: Default::default(),
                provider_id: None,
                memory_bot: None,
                allowed_tools: None,
                no_tools: false,
                app_server: None,
            }
        }
        fn signature(&self, change: impl FnOnce(&mut SendRequest)) -> Option<[u8; 32]> {
            use thock_engine_api::engine::Engine;
            let mut req = self.request();
            change(&mut req);
            let engine = crate::claude::ClaudeEngine::new();
            let mut built = engine.build_command(&req, "claude").unwrap();
            built.command.current_dir(&req.workspace);
            engine.launch_signature(&req, &built.command, &built.cleanup_files)
        }
    }
    impl Drop for Home {
        fn drop(&mut self) {
            match &self.previous {
                Some(value) => std::env::set_var("CLAUDE_CONFIG_DIR", value),
                None => std::env::remove_var("CLAUDE_CONFIG_DIR"),
            }
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    #[test]
    fn signature_ignores_the_turn_and_follows_every_launch_setting() {
        let home = Home::new();
        let base = home.signature(|_| {}).unwrap();
        assert_eq!(home.signature(|r| r.prompt = "other".into()), Some(base));
        assert_eq!(home.signature(|r| r.session_id = Some("s".into())), Some(base));

        let mut seen = std::collections::HashSet::from([base]);
        let mut differs = |signature: Option<[u8; 32]>| assert!(seen.insert(signature.unwrap()));
        differs(home.signature(|r| r.model = Some("opus".into())));
        differs(home.signature(|r| r.effort = Some("high".into())));
        for mode in ["manual", "acceptEdits", "plan", "dontAsk", "bypass"] {
            differs(home.signature(|r| r.permission = Some(mode.into())));
        }
        differs(home.signature(|r| r.additional_dirs = vec!["/granted".into()]));
        home.write("config/settings.json", r#"{"permissions":{"allow":["Bash"]}}"#);
        differs(home.signature(|_| {}));
        home.write("ws/.claude/settings.local.json", "{}");
        differs(home.signature(|_| {}));
        home.write("ws/.mcp.json", r#"{"mcpServers":{}}"#);
        differs(home.signature(|_| {}));
        let project = home.dir.join("ws");
        let user = |extra: Value| json!({ "numStartups": extra, "projects": {
            project.to_str().unwrap(): { "disabledMcpServers": ["x"] } } }).to_string();
        home.write("config/.claude.json", &user(json!(1)));
        let before = home.signature(|_| {});
        differs(before);
        home.write("config/.claude.json", &user(json!(2)));
        assert_eq!(home.signature(|_| {}), before, "counters are not launch settings");
        home.write("config/.claude.json", r#"{"oauthAccount":{"accountUuid":"other"}}"#);
        differs(home.signature(|_| {}));
        std::fs::create_dir_all(home.dir.join("ws/.claude/agents")).unwrap();
        home.write("ws/.claude/agents/a.md", "tools: Bash");
        differs(home.signature(|_| {}));
        home.write("ws/.claude/agents/a.md", "tools: Read, Grep");
        differs(home.signature(|_| {}));
        home.write("config/.claude.json", "{broken");
        assert_eq!(home.signature(|_| {}), None);
    }

    #[test]
    fn restricted_and_memory_turns_never_share_a_process() {
        let home = Home::new();
        assert!(home.signature(|r| r.no_tools = true).is_none());
        assert!(home.signature(|r| r.allowed_tools = Some(vec!["Read".into()])).is_none());
        let req = SendRequest { memory_bot: Some("bot".into()), ..home.request() };
        let mut command = tokio::process::Command::new("claude");
        command.current_dir(&req.workspace);
        assert!(launch_signature(&home.request(), &command, &[]).is_some());
        assert!(launch_signature(&req, &command, &[]).is_none());
    }

    #[test]
    fn history_mark_moves_when_the_transcript_does() {
        let home = Home::new();
        assert!(history_mark("s-1").is_err(), "an unknown session cannot be checked");
        assert!(history_mark("../s-1").is_err());
        home.write("config/projects/p/s-1.jsonl", "{\"a\":1}\n");
        let mark = history_mark("s-1").unwrap();
        assert_eq!(history_mark("s-1").unwrap(), mark);
        home.write("config/projects/p/s-1.jsonl", "{\"a\":2}\n");
        assert_ne!(history_mark("s-1").unwrap(), mark, "rewritten in place");
        home.write("config/projects/p/s-1.jsonl", "{\"a\":1}\n{\"b\":1}\n");
        assert_ne!(history_mark("s-1").unwrap(), mark, "continued elsewhere");
    }

    #[cfg(unix)]
    #[test]
    fn project_files_count_also_through_a_link() {
        let home = Home::new();
        std::fs::create_dir_all(home.dir.join("real/repo/sub")).unwrap();
        let link = home.dir.join("ws/link");
        std::os::unix::fs::symlink(home.dir.join("real/repo/sub"), &link).unwrap();
        let before = context_signature(&link, &[]).unwrap();
        home.write("real/repo/.mcp.json", "{}");
        assert_ne!(context_signature(&link, &[]).unwrap(), before);
        assert_ne!(context_signature(&link, &[b"x".to_vec()]), context_signature(&link, &[]));
    }

    #[test]
    fn notices_a_terminal_writing_during_the_turn() {
        let home = Home::new();
        let old = "{\"entrypoint\":\"cli\"}\n";
        let quoted = r#"{"entrypoint":"sdk-cli","text":"\"entrypoint\":\"cli\""}"#;
        home.write("config/projects/p/s-1.jsonl", &format!("{old}{quoted}\n"));
        assert_eq!(transcript_length("s-1"), Some((old.len() + quoted.len() + 1) as u64));
        assert!(!terminal_wrote_since("s-1", old.len() as u64), "earlier history may come from there");
        assert!(terminal_wrote_since("s-1", 0));
        assert!(terminal_wrote_since("s-1", 10_000), "a shorter file was rewritten");
        assert!(terminal_wrote_since("unknown", 0));
    }

    #[test]
    fn leaving_the_launch_mode_or_scheduling_work_ends_reuse() {
        let init = |mode: &str| json!({"type":"system","subtype":"init","permissionMode":mode});
        let mut state = LaunchState::default();
        state.observe(&init("plan"));
        state.observe(&init("plan"));
        assert!(state.intact());
        state.observe(&json!({"type":"system","subtype":"status","permissionMode":"default"}));
        state.observe(&init("plan"));
        assert!(!state.intact(), "a process that left plan mode has wider rights");

        let mut state = LaunchState::default();
        let call = |name: &str| json!({"type":"assistant","message":{"content":[{"type":"tool_use","name":name}]}});
        state.observe(&call("Read"));
        assert!(state.intact());
        state.observe(&call("CronCreate"));
        assert!(!state.intact());
    }

    #[test]
    fn only_notices_are_expected_between_turns() {
        for quiet in [
            json!({"type":"system","subtype":"commands_changed"}),
            json!({"type":"rate_limit_event"}),
            json!({"type":"command_lifecycle","state":"completed"}),
            json!({"type":"control_response","response":{}}),
            json!({"type":"system","subtype":"background_tasks_changed","tasks":[]}),
        ] {
            assert!(!line_starts_work(&quiet), "{quiet}");
        }
        for work in [
            json!({"type":"system","subtype":"init"}),
            json!({"type":"stream_event"}),
            json!({"type":"command_lifecycle","state":"started"}),
            json!({"type":"control_request"}),
            json!({"type":"system","subtype":"background_tasks_changed","tasks":[{}]}),
        ] {
            assert!(line_starts_work(&work), "{work}");
        }
    }
}
