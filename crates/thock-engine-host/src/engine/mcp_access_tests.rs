//! MCP access levels on real launches: which rules reach which kind of turn,
//! and that a kept process never outlives a change.

use super::*;
use serde_json::json;

struct Home {
    dir: PathBuf,
    previous: Vec<(&'static str, Option<std::ffi::OsString>)>,
    _lock: parking_lot::MutexGuard<'static, ()>,
}

const HOME_KEYS: [&str; 3] = ["HOME", "USERPROFILE", "CLAUDE_CONFIG_DIR"];

impl Home {
    /// One user server `a` with a tool that reads and one that does not say.
    fn new() -> Self {
        let lock = crate::paths::HOME_ENV_LOCK.lock();
        let dir = std::env::temp_dir().join(format!("kitsubi-mcp-access-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(dir.join("ws")).unwrap();
        let dir = dunce_canonical(&dir);
        let previous = HOME_KEYS.map(|key| (key, std::env::var_os(key))).to_vec();
        for key in HOME_KEYS {
            std::env::set_var(key, &dir);
        }
        crate::paths::ensure_dirs().unwrap();
        std::fs::write(
            dir.join(".claude.json"),
            json!({ "mcpServers": { "a": { "command": "srv" } } }).to_string(),
        )
        .unwrap();
        let home = Self { dir, previous, _lock: lock };
        crate::mcp::access::learn_from_session(
            &home.workspace(),
            &[thock_mcp::session_tools::ServerTools {
                name: "a".into(),
                status: "connected".into(),
                scope: Some("user".into()),
                tools: Some(vec![
                    thock_mcp::McpToolDetail::new("look", None, Some(true)),
                    thock_mcp::McpToolDetail::new("change", None, None),
                ]),
            }],
        );
        home
    }

    fn workspace(&self) -> String {
        self.dir.join("ws").to_string_lossy().into_owned()
    }

    fn level(&self, level: Option<&str>) {
        let mut settings = crate::settings::read_settings().unwrap();
        settings.mcp_access_levels.clear();
        if let Some(level) = level {
            settings.mcp_access_levels.insert("claude_user:a".into(), level.into());
        }
        crate::settings::persist_settings(&mut settings).unwrap();
    }

    fn launch(&self, permission: Option<&str>, allowed: Option<&[&str]>, no_tools: bool) -> Launch {
        self.launch_with("claude", permission, allowed, no_tools)
    }

    fn launch_with(&self, engine: &str, permission: Option<&str>, allowed: Option<&[&str]>, no_tools: bool) -> Launch {
        let db = crate::db::Db::open_at(&self.dir.join("test.db")).unwrap();
        prepare_launch(
            &db,
            engine,
            &self.workspace(),
            None,
            "hi".into(),
            Vec::new(),
            None,
            None,
            None,
            None,
            permission.map(str::to_string),
            Vec::new(),
            None,
            None,
            allowed.map(|tools| tools.iter().map(|tool| tool.to_string()).collect()),
            no_tools,
            ContextOff::default(),
        )
        .unwrap()
    }
}

impl Drop for Home {
    fn drop(&mut self) {
        for (key, value) in &self.previous {
            match value {
                Some(value) => std::env::set_var(key, value),
                None => std::env::remove_var(key),
            }
        }
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

fn dunce_canonical(path: &Path) -> PathBuf {
    std::fs::canonicalize(path).unwrap()
}

fn args(launch: &Launch) -> Vec<String> {
    let args = launch.built.command.as_std().get_args();
    args.map(|arg| arg.to_string_lossy().into_owned()).collect()
}

/// The `permissions` of the launch; the rest of its arguments must be `plain`.
fn rules_over(launch: &Launch, plain: &[String]) -> Value {
    let mut args = args(launch);
    let at = args.iter().position(|arg| arg == "--settings").expect("an overlay");
    let file = args.drain(at..at + 2).nth(1).unwrap();
    assert_eq!(args, plain, "nothing else changes");
    let settings: Value = serde_json::from_slice(&std::fs::read(file).unwrap()).unwrap();
    assert_eq!(settings.as_object().unwrap().len(), 1);
    settings["permissions"].clone()
}

#[test]
fn rules_reach_every_turn_that_has_tools_in_every_mode() {
    let home = Home::new();
    type Turn = (Option<&'static str>, Option<&'static [&'static str]>, bool);
    let chat = ["auto", "manual", "acceptEdits", "plan", "dontAsk", "bypass"].map(|mode| (Some(mode), None, false));
    let constrained: Turn = (None, Some(&["Read", "mcp__a__change"]), false);
    let tool_less: Turn = (None, None, true);
    let plain = |home: &Home, (mode, allowed, none): Turn| {
        let launch = home.launch(mode, allowed, none);
        assert!(launch.built.cleanup_files.is_empty());
        args(&launch)
    };
    let changing = json!(["mcp__a__change"]);
    for turn in chat.into_iter().chain([constrained]) {
        home.level(None);
        let before = plain(&home, turn);
        assert!(!before.iter().any(|arg| arg == "--settings"), "no level: as before");
        let launch = |level: &str| {
            home.level(Some(level));
            home.launch(turn.0, turn.1, turn.2)
        };
        assert_eq!(rules_over(&launch("read"), &before), json!({ "deny": changing }));
        assert_eq!(rules_over(&launch("ask"), &before), json!({ "ask": changing }));
        let free = launch("free");
        if turn.1.is_some() {
            assert_eq!(args(&free), before, "an allowlist is not widened");
        } else {
            assert_eq!(rules_over(&free, &before), json!({ "allow": ["mcp__a"] }));
        }
    }
    home.level(None);
    let before = plain(&home, tool_less);
    for level in ["read", "ask", "free"] {
        home.level(Some(level));
        assert_eq!(plain(&home, tool_less), before, "no server is connected at all");
    }
}

#[test]
fn a_kept_process_is_not_used_again_after_a_change() {
    let home = Home::new();
    let db = crate::db::Db::open_at(&home.dir.join("test.db")).unwrap();
    let workspace = PathBuf::from(home.workspace());
    // Both ways a live process takes another message: the parked one compares
    // its launch, the one waiting for a background task its context.
    let marks = || {
        let mut launch = home.launch(None, None, false);
        launch.built.command.current_dir(&workspace);
        let signature = launch
            .engine_impl
            .launch_signature(&launch.req, &launch.built.command, &launch.built.cleanup_files)
            .unwrap();
        (signature, claude_context(&db, &workspace).unwrap())
    };
    let mut seen: Vec<([u8; 32], [u8; 32])> = Vec::new();
    for level in [None, Some("read"), Some("ask"), Some("free")] {
        home.level(level);
        let mark = marks();
        assert_eq!(mark, marks(), "the same level keeps the process");
        assert!(seen.iter().all(|old| old.0 != mark.0 && old.1 != mark.1), "{level:?}");
        seen.push(mark);
    }
    home.level(None);
    assert_eq!(marks(), seen[0]);
}

#[test]
fn a_chat_gets_the_tools_for_the_window_and_a_restricted_turn_does_not() {
    let home = Home::new();
    let choose = |on| {
        let mut settings = crate::settings::read_settings().unwrap();
        settings.app_control = on;
        crate::settings::persist_settings(&mut settings).unwrap();
    };
    // Nothing until the user says yes.
    for off in [None, Some(false)] {
        choose(off);
        let chat = args(&home.launch(Some("manual"), None, false));
        assert!(!chat.iter().any(|arg| arg.contains("kitsubi-app")), "{off:?}: {chat:?}");
    }
    choose(Some(true));
    let chat = args(&home.launch(Some("manual"), None, false));
    let at = chat.iter().position(|arg| arg == "--mcp-config").expect("the server is mounted");
    let config: Value = serde_json::from_str(&chat[at + 1]).unwrap();
    assert_eq!(config["mcpServers"]["kitsubi-app"]["args"], json!(["--app-mcp", "--workspace", home.workspace()]));
    let approved: Vec<_> = chat.iter().filter(|arg| arg.starts_with("mcp__kitsubi-app")).collect();
    assert_eq!(approved, ["mcp__kitsubi-app__status", "mcp__kitsubi-app__open_file", "mcp__kitsubi-app__show_panel"]);

    let allowed: &[&str] = &["Read"];
    for (allowed, no_tools) in [(Some(allowed), false), (None, true)] {
        let turn = args(&home.launch(None, allowed, no_tools));
        assert!(!turn.iter().any(|arg| arg.contains("kitsubi-app")), "{turn:?}");
    }
}

/// The launch says it for all of them; how pi and agy pass it on is checked
/// here too, the others in their own crates and below.
#[test]
fn every_engine_is_told_about_the_tools_for_the_window() {
    let home = Home::new();
    let choose = |on| {
        let mut settings = crate::settings::read_settings().unwrap();
        settings.app_control = Some(on);
        crate::settings::persist_settings(&mut settings).unwrap();
    };
    let engines = [
        "claude", "codebuddy", "codex", "pi", "omp", "opencode", "dsh", "grok", "kimi", "minimax", "qoder", "qoder-cn", "agy", "local",
    ];
    for engine in engines {
        let permission = matches!(engine, "grok" | "qoder" | "qoder-cn").then_some("bypass");
        choose(false);
        assert!(home.launch_with(engine, permission, None, false).req.app_server.is_none(), "{engine}");
        choose(true);
        let launch = home.launch_with(engine, permission, None, false);
        let server = launch.req.app_server.as_ref().unwrap_or_else(|| panic!("{engine} gets no server"));
        assert_eq!(server.args, ["--app-mcp", "--workspace", &home.workspace()], "{engine}");
    }
    // pi: through an extension of ours, never in a restricted turn.
    let pi = home.launch_with("pi", None, None, false);
    let carries = |launch: &Launch| args(launch).iter().any(|arg| arg.ends_with("kitsubi-app-tools.ts"));
    assert!(carries(&pi), "{:?}", args(&pi));
    let config = pi.built.command.as_std().get_envs().find(|(key, _)| *key == "THOCK_APP_MCP").and_then(|(_, value)| value).unwrap();
    let config: Value = serde_json::from_str(&config.to_string_lossy()).unwrap();
    assert_eq!((config["name"].as_str(), config["exposure"].as_str()), (Some("kitsubi-app"), Some("direct")));
    assert!(!carries(&home.launch_with("pi", None, Some(&["read"]), false)));
    // agy: in a folder of ours, never in the project.
    let agy = args(&home.launch_with("agy", None, None, false));
    let folders: Vec<_> = agy.iter().zip(agy.iter().skip(1)).filter(|(flag, _)| *flag == "--add-dir").map(|(_, dir)| dir.clone()).collect();
    assert_eq!(folders.first(), Some(&home.workspace()), "the project stays the first");
    let config = std::fs::read_to_string(Path::new(folders.last().unwrap()).join(".agents/mcp_config.json")).unwrap();
    let config: Value = serde_json::from_str(&config).unwrap();
    assert_eq!(config["mcpServers"]["kitsubi-app"]["args"], json!(["--app-mcp", "--workspace", home.workspace()]));
    assert!(!Path::new(&home.workspace()).join(".agents").exists());
}

/// The session of each ACP engine is opened with the server, new and resumed.
#[cfg(unix)]
#[test]
fn acp_sessions_carry_the_server_for_the_window() {
    use std::os::unix::fs::PermissionsExt;
    struct Quiet;
    impl event_sink::Emit for Quiet {
        fn emit_json(&self, _name: &str, _raw_json: &str) {}
    }
    let home = Home::new();
    let (bin, log) = (home.dir.join("agent"), home.dir.join("log"));
    // Answers every request with a session and writes down what it was asked.
    let script = format!(
        r#"#!/bin/sh
while IFS= read -r line; do
  printf '%s\n' "$line" >> '{}'
  id=$(printf '%s' "$line" | sed -n 's/.*"id":\([0-9]*\).*/\1/p')
  case "$line" in
    *'"session/prompt"'*) printf '{{"jsonrpc":"2.0","id":%s,"error":{{"code":1,"message":"end"}}}}\n' "$id" ;;
    *) printf '{{"jsonrpc":"2.0","id":%s,"result":{{"sessionId":"s-1"}}}}\n' "$id" ;;
  esac
done
"#,
        log.display()
    );
    std::fs::write(&bin, script).unwrap();
    std::fs::set_permissions(&bin, std::fs::Permissions::from_mode(0o755)).unwrap();
    let mut settings = crate::settings::read_settings().unwrap();
    settings.app_control = Some(true);
    crate::settings::persist_settings(&mut settings).unwrap();
    let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    for engine in ["grok", "kimi", "minimax", "qoder"] {
        for session in [None, Some("s-1")] {
            let _ = std::fs::remove_file(&log);
            let permission = matches!(engine, "grok" | "qoder").then_some("bypass");
            let mut launch = home.launch_with(engine, permission, None, false);
            launch.req.session_id = session.map(str::to_string);
            launch.built.command = tokio::process::Command::new(&bin);
            let core = TurnCore {
                sink: event_sink::EventSink::new(Arc::new(Quiet)),
                registry: Arc::new(ProcessRegistry::default()),
                engine_id: engine.to_string(),
                run_id: "run".to_string(),
                plans: None,
                followup: None,
            };
            let killed = Arc::new(std::sync::atomic::AtomicBool::new(false));
            runtime.block_on(async {
                match engine {
                    "qoder" => qoder_session::run_acp_turn(core, launch.req, bin.to_string_lossy().into_owned(), killed, 4_000_000_001).await,
                    "minimax" => minimax_acp::run_acp_turn(core, launch.req, launch.built, killed, 4_000_000_001).await,
                    "kimi" => grok_acp::run_acp_turn(core, launch.req, launch.built, killed, 4_000_000_001, &kimi_acp::DIALECT).await,
                    _ => grok_acp::run_acp_turn(core, launch.req, launch.built, killed, 4_000_000_001, &thock_acp::dialect::NativeDialect).await,
                }
            });
            let sent = std::fs::read_to_string(&log).unwrap_or_default();
            let opened: Vec<Value> = sent
                .lines()
                .filter_map(|line| serde_json::from_str::<Value>(line).ok())
                .filter(|frame| frame["params"].get("mcpServers").is_some())
                .collect();
            assert!(!opened.is_empty(), "{engine} {session:?}: {sent}");
            for frame in opened {
                let server = &frame["params"]["mcpServers"][0];
                assert_eq!(server["name"], "kitsubi-app", "{engine} {session:?}: {frame}");
                assert_eq!(server["args"], json!(["--app-mcp", "--workspace", home.workspace()]));
                assert_eq!(server["env"], json!([]), "ACP wants the list");
            }
        }
    }
}
