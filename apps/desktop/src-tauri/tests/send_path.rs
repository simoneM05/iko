//! End-to-end send-path test: fake `claude` CLI on PATH emitting stream-json
//! NDJSON, real send_message command, real EventSink, events captured via
//! listen_global. Verifies the whole chain the UI depends on.

use thock_lib::config::ConfigStore;
use thock_lib::db::Db;
use thock_lib::engine::{self, ProcessRegistry};
use thock_lib::event_sink::{EventSink, ENGINE_EVENT_NAME};
use thock_lib::engine::EngineHostState;
use serde_json::Value;
use std::sync::{Arc, Mutex};
use tauri::{Listener, Manager};
/// Tests mutate process-global HOME/PATH; serialize them. Holding the std
/// guard across awaits is intentional here (test serialization, no deadlock:
/// each test awaits only its own child processes).
static ENV_LOCK: Mutex<()> = Mutex::new(());

fn temp_home(tag: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("thock-send-test-{}-{}", tag, std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn write_fake_claude(dir: &std::path::Path) {
    let script = r#"#!/bin/sh
read -r line
echo '{"type":"system","subtype":"init","session_id":"fake-session-123","model":"relay-reported-id"}'
echo '{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"Hello "}}}'
echo '{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"from fake"}}}'
echo '{"type":"result","subtype":"success","session_id":"fake-session-123","usage":{"input_tokens":10,"output_tokens":5}}'
"#;
    let path = dir.join("claude");
    std::fs::write(&path, script).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
    }
}

fn build_app(
    home: &std::path::Path,
) -> (tauri::App<tauri::test::MockRuntime>, Arc<Mutex<Vec<Value>>>) {
    std::env::set_var("HOME", home);
    let app = tauri::test::mock_builder()
        .build(tauri::test::mock_context(tauri::test::noop_assets()))
        .unwrap();
    let state = EngineHostState {
        db: Arc::new(Db::open_at(&home.join("app.db")).unwrap()),
        sink: EventSink::new(Arc::new(app.handle().clone())),
        processes: Arc::new(ProcessRegistry::default()),
        dsh_host: Arc::new(thock_lib::dsh_host::DshHostState::default()),
        opencode_server: std::sync::Arc::new(
            thock_lib::engine::opencode_server::OpencodeServerState::default(),
        ),
        omp_daemon: std::sync::Arc::new(
            thock_lib::engine::omp_daemon::OmpDaemonState::default(),
        ),
        local_server: Default::default(),
    };
    app.manage(Arc::clone(&state.db));
    app.manage(state);
    app.manage(ConfigStore::default());

    let events: Arc<Mutex<Vec<Value>>> = Arc::new(Mutex::new(Vec::new()));
    let captured = Arc::clone(&events);
    let handle = app.handle().clone();
    handle.listen_any(ENGINE_EVENT_NAME, move |event: tauri::Event| {
        if let Ok(batch) = serde_json::from_str::<Vec<Value>>(event.payload()) {
            captured.lock().unwrap().extend(batch);
        }
    });
    (app, events)
}

#[tokio::test]
#[allow(clippy::await_holding_lock)]
async fn send_message_streams_events_end_to_end() {
    let _env_guard = ENV_LOCK.lock().unwrap();
    let home = temp_home("stream");
    let bin_dir = home.join("bin");
    std::fs::create_dir_all(&bin_dir).unwrap();
    write_fake_claude(&bin_dir);
    std::env::set_var("PATH", format!("{}:/usr/bin:/bin", bin_dir.display()));

    let workspace = home.join("ws");
    std::fs::create_dir_all(&workspace).unwrap();

    let (app, events) = build_app(&home);
    let state = app.state::<EngineHostState>();

    let result = engine::send_message(
        state,
        "claude".to_string(),
        workspace.to_string_lossy().to_string(),
        None,
        "hi".to_string(),
        Vec::new(),
        None,
        None,
        Some("claude-sonnet-4-6".into()),
        None,
        None,
        None,
        None,
        None,
        None,
    )
    .await
    .expect("send_message must succeed");
    assert!(!result.run_id.is_empty());

    // Wait for the done event (events are batched at 32ms).
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
    loop {
        let kinds: Vec<String> = events
            .lock()
            .unwrap()
            .iter()
            .filter_map(|e| e.get("kind").and_then(Value::as_str).map(str::to_string))
            .collect();
        if kinds.iter().any(|k| k == "done") {
            break;
        }
        assert!(
            std::time::Instant::now() < deadline,
            "no done event within 5s"
        );
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }

    // A separate handle cannot see the running host's pending writes.
    let disk = Db::open_at(&home.join("app.db")).unwrap();
    let saved = eventually(|| disk.session_model("claude", "fake-session-123").unwrap()).await;
    assert_eq!(saved.as_deref(), Some("claude-sonnet-4-6"));

    let collected = events.lock().unwrap();
    let kinds: Vec<&str> = collected
        .iter()
        .filter_map(|e| e.get("kind").and_then(Value::as_str))
        .collect();
    assert!(
        kinds.contains(&"session"),
        "session event missing: {kinds:?}"
    );
    assert!(kinds.contains(&"delta"), "delta events missing: {kinds:?}");

    let session_event = collected
        .iter()
        .find(|e| e.get("kind").and_then(Value::as_str) == Some("session"))
        .unwrap();
    assert_eq!(
        session_event.get("data").and_then(Value::as_str),
        Some("fake-session-123")
    );
    let delta_text: String = collected
        .iter()
        .filter(|e| e.get("kind").and_then(Value::as_str) == Some("delta"))
        .filter_map(|e| e.get("data").and_then(Value::as_str).map(str::to_string))
        .collect();
    assert_eq!(delta_text, "Hello from fake");

    let done = collected
        .iter()
        .find(|e| e.get("kind").and_then(Value::as_str) == Some("done"))
        .unwrap();
    assert_eq!(
        done.get("sessionId").and_then(Value::as_str),
        Some("fake-session-123")
    );

    // Process registry drained after exit.
    assert!(app
        .state::<EngineHostState>()
        .processes
        .0
        .lock()
        .unwrap()
        .is_empty());
}

#[cfg(unix)]
#[tokio::test]
#[allow(clippy::await_holding_lock)]
async fn codebuddy_reuses_idle_process_and_restarts_after_close_or_timeout() {
    use std::os::unix::fs::PermissionsExt;
    use std::time::Duration;

    let _env_guard = ENV_LOCK.lock().unwrap();
    let home = temp_home("codebuddy-reuse");
    let bin_dir = home.join("bin");
    std::fs::create_dir_all(&bin_dir).unwrap();
    let cli = bin_dir.join("codebuddy");
    std::fs::write(&cli, r#"#!/bin/sh
printf '%s\n' "$$" >> launches
echo '{"type":"system","subtype":"init","session_id":"buddy-session"}'
while IFS= read -r line; do
    case "$line" in
        *'"type":"user"'*)
            case "$line" in
                *buddy-diagnostics*) echo old-stdout; echo old-stderr >&2 ;;
                *buddy-error*) echo current-stdout; exit 3 ;;
            esac
            printf '{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"%s"}}}\n' "$$"
            case "$line" in *buddy-broken*) exec 0<&- ;; esac
            echo '{"type":"result","subtype":"success","session_id":"buddy-session"}'
            case "$line" in *buddy-broken*) sleep 60 ;; esac
            ;;
    esac
done
"#).unwrap();
    std::fs::set_permissions(&cli, std::fs::Permissions::from_mode(0o755)).unwrap();
    std::env::set_var("PATH", format!("{}:/usr/bin:/bin", bin_dir.display()));
    let (app, events) = build_app(&home);
    let launches = home.join("launches");
    std::fs::write(&launches, "").unwrap();

    let send = |run: &'static str, session: Option<&'static str>, model: &'static str| {
        let app = &app;
        let events = &events;
        let home = &home;
        async move {
            let result = engine::send_message(
                app.state(), "codebuddy".into(), home.to_string_lossy().into_owned(),
                session.map(str::to_owned), run.into(), Vec::new(), None, None,
                Some(model.into()), None, None, None, Some(run.into()), None,
                None,
            ).await.unwrap();
            assert_eq!(result.run_id, run);
            tokio::time::timeout(Duration::from_secs(5), async {
                loop {
                    if events.lock().unwrap().iter().any(|event| {
                        event["runId"] == run
                            && event["kind"] == if run == "buddy-error" { "error" } else { "done" }
                    }) {
                        break;
                    }
                    tokio::time::sleep(Duration::from_millis(10)).await;
                }
            }).await.expect("turn did not complete");
            assert!(app.state::<EngineHostState>().processes.0.lock().unwrap().is_empty());
        }
    };
    let launch_count = || std::fs::read_to_string(&launches).unwrap().lines().count();
    send("buddy-1", None, "model-a").await;
    send("buddy-2", Some("buddy-session"), "model-a").await;
    assert_eq!(launch_count(), 1);
    send("buddy-3", Some("buddy-session"), "model-b").await;
    assert_eq!(launch_count(), 2);

    // Native project MCP changes must invalidate the live process as well.
    std::fs::write(home.join(".mcp.json"), r#"{"mcpServers":{}}"#).unwrap();
    send("buddy-config", Some("buddy-session"), "model-b").await;
    assert_eq!(launch_count(), 3);

    let config = home.join(".mcp.json");
    let modified = std::fs::metadata(&config).unwrap().modified().unwrap();
    std::fs::write(&config, r#"{"mcpServers":[]}"#).unwrap();
    std::fs::File::open(&config).unwrap()
        .set_times(std::fs::FileTimes::new().set_modified(modified)).unwrap();
    send("buddy-same-size-config", Some("buddy-session"), "model-b").await;
    assert_eq!(launch_count(), 4);

    engine::close_idle_process(app.state(), "buddy-session".into()).await.unwrap();
    send("buddy-4", Some("buddy-session"), "model-b").await;
    assert_eq!(launch_count(), 5);

    tokio::time::pause();
    tokio::time::advance(Duration::from_secs(600)).await;
    tokio::task::yield_now().await;
    tokio::time::resume();
    send("buddy-5", Some("buddy-session"), "model-b").await;
    assert_eq!(launch_count(), 6);
    send("buddy-broken", Some("buddy-session"), "model-b").await;
    assert_eq!(launch_count(), 6);
    send("buddy-after-broken", Some("buddy-session"), "model-b").await;
    assert_eq!(launch_count(), 7);
    send("buddy-diagnostics", Some("buddy-session"), "model-b").await;
    engine::close_idle_process(app.state(), "buddy-session".into()).await.unwrap();
    send("buddy-after-idle-exit", Some("buddy-session"), "model-b").await;
    assert!(!events.lock().unwrap().iter().any(|event| {
        event["runId"] == "buddy-diagnostics" && event["kind"] == "warn"
    }));
    send("buddy-diagnostics-again", Some("buddy-session"), "model-b").await;
    send("buddy-error", Some("buddy-session"), "model-b").await;
    let captured = events.lock().unwrap();
    let error = captured.iter().find(|event| {
        event["runId"] == "buddy-error" && event["kind"] == "error"
    }).unwrap()["data"].as_str().unwrap();
    assert!(error.contains("current-stdout"), "{error}");
    assert!(!error.contains("old-stdout") && !error.contains("old-stderr"), "{error}");
}

/// Fake `claude` that takes many turns. It logs its pid per launch and
/// `<pid> <prompt>` per prompt, and keeps a transcript like the real CLI.
#[cfg(unix)]
struct ClaudeReuse {
    home: std::path::PathBuf,
    app: tauri::App<tauri::test::MockRuntime>,
    events: Arc<Mutex<Vec<Value>>>,
}

#[cfg(unix)]
impl ClaudeReuse {
    fn new(tag: &str) -> Self {
        use std::os::unix::fs::PermissionsExt;
        let home = temp_home(tag);
        let bin_dir = home.join("bin");
        std::fs::create_dir_all(&bin_dir).unwrap();
        std::fs::create_dir_all(home.join(".claude/projects/p")).unwrap();
        std::fs::create_dir_all(home.join(".kitsubi")).unwrap();
        let cli = bin_dir.join("claude");
        std::fs::write(&cli, r#"#!/bin/sh
sid=session-$$
mode=default
while [ $# -gt 0 ]; do
    case "$1" in --resume) sid=$2 ;; --permission-mode) mode=$2 ;; --chrome) echo "$$" >> "$HOME/browser" ;; esac
    shift
done
echo "$$ ${ENABLE_CLAUDEAI_MCP_SERVERS-unset}" >> "$HOME/launches"
while IFS= read -r line; do
    case "$line" in *'"type":"user"'*) ;; *) continue ;; esac
    text=${line##*'"text":"'}; text=${text%%'"'*}
    echo "$$ $text" >> "$HOME/prompts"
    echo '{"type":"system","subtype":"init","session_id":"'$sid'","permissionMode":"'$mode'"}'
    case "$text" in
        ask*)
            echo '{"type":"control_request","request_id":"'$text'","request":{"subtype":"can_use_tool","tool_name":"Bash","input":{"command":"pwd"}}}'
            read -r answer ;;
        hang*) sleep 60 ;;
        leaves-plan*) mode=default; echo '{"type":"system","subtype":"status","permissionMode":"default"}' ;;
    esac
    echo "{\"turn\":\"$text\"}" >> "$HOME/.claude/projects/p/$sid.jsonl"
    echo '{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"'$text'"}}}'
    case "$text" in deaf*) exec 0<&- ;; esac
    echo '{"type":"result","subtype":"success","session_id":"'$sid'"}'
    case "$text" in
        deaf*) sleep 60 ;;
        dies*) exit 1 ;;
        wakes*) echo '{"type":"system","subtype":"init","session_id":"'$sid'","permissionMode":"'$mode'"}' ;;
    esac
done
"#).unwrap();
        std::fs::set_permissions(&cli, std::fs::Permissions::from_mode(0o755)).unwrap();
        std::env::set_var("PATH", format!("{}:/usr/bin:/bin", bin_dir.display()));
        for log in ["launches", "prompts", "browser"] {
            std::fs::write(home.join(log), "").unwrap();
        }
        let (app, events) = build_app(&home);
        Self { home, app, events }
    }

    async fn start(&self, run: &str, session: Option<&str>, permission: &str) {
        let result = engine::send_message(
            self.app.state(), "claude".into(), self.home.to_string_lossy().into_owned(),
            session.map(str::to_owned), run.into(), Vec::new(), None, None,
            None, None, Some(permission.into()), None, Some(run.into()), None,
            None,
        ).await.unwrap();
        assert_eq!(result.run_id, run);
    }

    async fn event(&self, run: &str, kind: &str) -> Value {
        for _ in 0..500 {
            let found = self.events.lock().unwrap().iter()
                .find(|event| event["runId"] == run && event["kind"] == kind).cloned();
            if let Some(event) = found {
                return event;
            }
            tokio::time::sleep(std::time::Duration::from_millis(10)).await;
        }
        panic!("no {kind} for {run}: {:?}", self.events.lock().unwrap());
    }

    /// One whole turn; returns its session id.
    async fn turn_as(&self, run: &str, session: Option<&str>, permission: &str) -> String {
        self.start(run, session, permission).await;
        self.event(run, "done").await["sessionId"].as_str().unwrap().to_string()
    }
    async fn turn(&self, run: &str, session: Option<&str>) -> String {
        self.turn_as(run, session, "auto").await
    }

    fn lines(&self, log: &str) -> Vec<String> {
        std::fs::read_to_string(self.home.join(log)).unwrap().lines().map(str::to_owned).collect()
    }
    fn launches(&self) -> usize {
        self.lines("launches").len()
    }
    /// Every prompt reached a CLI exactly once, and in order.
    fn assert_delivered_once(&self, runs: &[&str]) {
        let texts: Vec<String> = self.lines("prompts").iter()
            .map(|line| line.split_once(' ').unwrap().1.to_string()).collect();
        assert_eq!(texts, runs);
    }
    async fn assert_gone(&self, launch: usize) {
        let pid: i32 = self.lines("launches")[launch].split(' ').next().unwrap().parse().unwrap();
        for _ in 0..500 {
            // SAFETY: signal 0 only checks that the test's own child exists.
            if unsafe { libc::kill(pid, 0) } != 0 {
                return;
            }
            tokio::time::sleep(std::time::Duration::from_millis(10)).await;
        }
        panic!("process {pid} is still alive");
    }
}

#[cfg(unix)]
impl Drop for ClaudeReuse {
    fn drop(&mut self) {
        self.app.state::<EngineHostState>().processes.kill_all();
        let _ = std::fs::remove_dir_all(&self.home);
    }
}

#[cfg(unix)]
#[tokio::test]
#[allow(clippy::await_holding_lock)]
async fn claude_keeps_its_process_until_something_about_the_launch_changes() {
    let _env_guard = ENV_LOCK.lock().unwrap();
    let t = ClaudeReuse::new("claude-reuse");
    let session = t.turn("one", None).await;
    let s = Some(session.as_str());
    assert_eq!(t.turn("two", s).await, session);
    // A tool approval in a reused process reaches it, under the new run id.
    t.start("ask-3", s, "auto").await;
    t.event("ask-3", "question").await;
    engine::answer_question(t.app.state(), "ask-3".into(), "ask-3".into(),
        Some(serde_json::json!({ "decision": "allow" }))).await.unwrap();
    t.event("ask-3", "done").await;
    assert_eq!(t.launches(), 1);

    // Narrower or wider rights: always a new process, and the old one dies.
    t.turn_as("plan", s, "plan").await;
    assert_eq!(t.launches(), 2);
    t.assert_gone(0).await;
    // The process left plan mode by itself: not a plan process any more.
    t.turn_as("leaves-plan", s, "plan").await;
    assert_eq!(t.launches(), 2);
    t.turn_as("plan-again", s, "plan").await;
    assert_eq!(t.launches(), 3);
    t.assert_gone(1).await;

    // Someone else continued the session on disk.
    let transcript = t.home.join(format!(".claude/projects/p/{session}.jsonl"));
    let mut text = std::fs::read_to_string(&transcript).unwrap();
    text.push_str("{\"turn\":\"from a terminal\"}\n");
    std::fs::write(&transcript, text).unwrap();
    t.turn_as("after-terminal", s, "plan").await;
    assert_eq!(t.launches(), 4);

    // The connectors switch travels as a variable of the child only.
    assert!(t.lines("launches").iter().all(|line| line.ends_with(" unset")));
    let mut settings = thock_lib::settings::read_settings().unwrap_or_default();
    settings.claude_ai_connectors = false;
    thock_lib::settings::persist_settings(&mut settings).unwrap();
    t.turn_as("no-connectors", s, "plan").await;
    assert_eq!(t.launches(), 5);
    assert!(t.lines("launches")[4].ends_with(" false"));

    // So does the browser: off until chosen, then a new process that has it.
    assert_eq!(t.lines("browser").len(), 0);
    settings.claude_browser = true;
    settings.app_control = Some(true);
    settings.app_read_pages = Some(true);
    settings.app_use_pages = Some(true);
    settings.app_sites.insert("https://example.com".into(), thock_lib::settings::SiteAccess::Use);
    // A save of the whole settings, like the web client's, cannot turn it on.
    thock_lib::settings::update_app_settings(t.app.handle().clone(), settings.clone()).unwrap();
    assert!(!thock_lib::settings::read_settings().unwrap().claude_browser);
    assert_eq!(thock_lib::settings::read_settings().unwrap().app_control, None);
    assert_eq!(thock_lib::settings::read_settings().unwrap().app_read_pages, None);
    assert_eq!(thock_lib::settings::read_settings().unwrap().app_use_pages, None);
    assert!(thock_lib::settings::read_settings().unwrap().app_sites.is_empty());
    settings.app_control = None;
    settings.app_read_pages = None;
    settings.app_use_pages = None;
    settings.app_sites.clear();
    thock_lib::settings::persist_settings(&mut settings).unwrap();
    t.turn_as("browser", s, "plan").await;
    assert_eq!(t.launches(), 6);
    assert_eq!(t.lines("browser").len(), 1);

    t.assert_delivered_once(&["one", "two", "ask-3", "plan", "leaves-plan", "plan-again",
        "after-terminal", "no-connectors", "browser"]);
}

#[cfg(unix)]
#[tokio::test]
#[allow(clippy::await_holding_lock)]
async fn claude_falls_back_to_resume_when_the_process_cannot_answer() {
    let _env_guard = ENV_LOCK.lock().unwrap();
    let t = ClaudeReuse::new("claude-fallback");
    let session = t.turn("one", None).await;
    let s = Some(session.as_str());

    // Stop in the middle of a reused turn.
    t.start("hang", s, "auto").await;
    while t.lines("prompts").len() < 2 {
        tokio::time::sleep(std::time::Duration::from_millis(10)).await;
    }
    assert_eq!(t.launches(), 1);
    assert!(engine::interrupt_run(t.app.state(), "hang".into()).await.unwrap());
    t.event("hang", "done").await;
    t.assert_gone(0).await;
    t.turn("after-stop", s).await;
    assert_eq!(t.launches(), 2);

    // It exits while parked; then one that no longer reads its stdin.
    t.turn("dies", s).await;
    t.assert_gone(1).await;
    t.turn("after-death", s).await;
    assert_eq!(t.launches(), 3);
    t.turn("deaf", s).await;
    t.turn("after-deaf", s).await;
    assert_eq!(t.launches(), 4);
    t.assert_gone(2).await;

    // Tab closed while the turn runs: it finishes, then its process goes.
    t.start("ask-tab", s, "auto").await;
    t.event("ask-tab", "question").await;
    engine::close_idle_process(t.app.state(), session.clone()).await.unwrap();
    engine::answer_question(t.app.state(), "ask-tab".into(), "ask-tab".into(), None).await.unwrap();
    t.event("ask-tab", "done").await;
    t.assert_gone(3).await;

    // It starts a turn nobody asked for.
    t.turn("wakes", s).await;
    t.assert_gone(4).await;

    // Tab closed, ten minutes idle, app closed.
    t.turn("tab", s).await;
    engine::close_idle_process(t.app.state(), session.clone()).await.unwrap();
    t.assert_gone(5).await;
    t.turn("idle", s).await;
    tokio::time::pause();
    tokio::time::advance(std::time::Duration::from_secs(600)).await;
    tokio::task::yield_now().await;
    tokio::time::resume();
    t.assert_gone(6).await;
    t.turn("last", s).await;
    t.app.state::<EngineHostState>().processes.kill_all();
    t.assert_gone(7).await;

    t.assert_delivered_once(&["one", "hang", "after-stop", "dies", "after-death", "deaf",
        "after-deaf", "ask-tab", "wakes", "tab", "idle", "last"]);
}

/// Stop at any moment of a send ends that message for good: one `done`, no
/// process left, and it never runs later in a fallback process.
#[cfg(unix)]
#[tokio::test(flavor = "multi_thread")]
#[allow(clippy::await_holding_lock)]
async fn stop_at_any_moment_of_the_handoff_ends_the_message() {
    let _env_guard = ENV_LOCK.lock().unwrap();
    let t = ClaudeReuse::new("claude-stop-race");
    let session = t.turn("one", None).await;
    for step in 0..24u64 {
        let warm = format!("warm-{step}");
        t.turn(&warm, Some(&session)).await;
        let run = format!("hang-{step}");
        let send = t.start(&run, Some(&session), "auto");
        let stop = async {
            tokio::time::sleep(std::time::Duration::from_micros(step * 700)).await;
            while !engine::interrupt_run(t.app.state(), run.clone()).await.unwrap() {
                tokio::task::yield_now().await;
            }
        };
        tokio::join!(send, stop);
        t.event(&run, "done").await;
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        let state = t.app.state::<EngineHostState>();
        assert!(state.processes.0.lock().unwrap().is_empty(), "{run} still registered");
        let seen = t.lines("prompts").iter().filter(|line| line.ends_with(&format!(" {run}"))).count();
        assert!(seen <= 1, "{run} delivered {seen} times");
        let dones = t.events.lock().unwrap().iter()
            .filter(|e| e["runId"] == run.as_str() && e["kind"] == "done").count();
        assert_eq!(dones, 1, "{run}");
    }
    for launch in 0..t.launches() {
        t.assert_gone(launch).await;
    }
}

#[cfg(unix)]
#[tokio::test]
#[allow(clippy::await_holding_lock)]
async fn a_full_pool_ends_the_claude_process_idle_the_longest() {
    let _env_guard = ENV_LOCK.lock().unwrap();
    let t = ClaudeReuse::new("claude-pool");
    let mut sessions = Vec::new();
    for run in ["a", "b", "c", "d"] {
        sessions.push(t.turn(run, None).await);
    }
    t.assert_gone(0).await;
    t.turn("d2", Some(&sessions[3])).await;
    t.turn("b2", Some(&sessions[1])).await;
    assert_eq!(t.launches(), 4);
    t.turn("a2", Some(&sessions[0])).await;
    assert_eq!(t.launches(), 5);
    t.assert_delivered_once(&["a", "b", "c", "d", "d2", "b2", "a2"]);
}

/// The queue drains on `done`. On a turn that does not park its CLI (memory
/// tool, plugin sinks, unreadable config), the old process
/// is still exiting then: the next send must start, not be refused.
#[cfg(unix)]
#[tokio::test]
#[allow(clippy::await_holding_lock)]
async fn codebuddy_send_right_after_done_starts_while_old_cli_exits() {
    use std::os::unix::fs::PermissionsExt;
    use std::time::Duration;

    let _env_guard = ENV_LOCK.lock().unwrap();
    let home = temp_home("codebuddy-queue-after-done");
    let bin_dir = home.join("bin");
    std::fs::create_dir_all(&bin_dir).unwrap();
    let cli = bin_dir.join("codebuddy");
    std::fs::write(&cli, r#"#!/bin/sh
echo '{"type":"system","subtype":"init","session_id":"queue-session"}'
while IFS= read -r line; do
    case "$line" in
        *'"type":"user"'*) echo '{"type":"result","subtype":"success","session_id":"queue-session"}' ;;
    esac
done
sleep 0.3
"#).unwrap();
    std::fs::set_permissions(&cli, std::fs::Permissions::from_mode(0o755)).unwrap();
    std::env::set_var("PATH", format!("{}:/usr/bin:/bin", bin_dir.display()));
    // An oversized project MCP file disables reuse for this launch.
    std::fs::File::create(home.join(".mcp.json")).unwrap().set_len(5 * 1024 * 1024).unwrap();
    let (app, events) = build_app(&home);
    let send = |run: &'static str, session: Option<&'static str>| {
        let app = &app;
        let home = &home;
        async move {
            engine::send_message(
                app.state(), "codebuddy".into(), home.to_string_lossy().into_owned(),
                session.map(str::to_owned), run.into(), Vec::new(), None, None,
                None, None, None, None, Some(run.into()), None,
                None,
            ).await.map(|result| result.run_id)
        }
    };

    send("queue-1", None).await.unwrap();
    tokio::time::timeout(Duration::from_secs(5), async {
        while !events.lock().unwrap().iter().any(|e| e["runId"] == "queue-1" && e["kind"] == "done") {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    }).await.expect("turn did not complete");
    assert_eq!(send("queue-2", Some("queue-session")).await, Ok("queue-2".to_string()));
}

#[tokio::test]
#[allow(clippy::await_holding_lock)]
async fn interrupt_kills_running_child() {
    let _env_guard = ENV_LOCK.lock().unwrap();
    let home = temp_home("interrupt");
    let bin_dir = home.join("bin");
    std::fs::create_dir_all(&bin_dir).unwrap();
    // Fake engine that emits a session id then hangs forever.
    let script = r#"#!/bin/sh
read -r line
echo '{"type":"system","subtype":"init","session_id":"fake-hang-1"}'
sleep 60
"#;
    let path = bin_dir.join("claude");
    std::fs::write(&path, script).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
    }
    std::env::set_var("PATH", format!("{}:/usr/bin:/bin", bin_dir.display()));

    let workspace = home.join("ws");
    std::fs::create_dir_all(&workspace).unwrap();

    let (app, events) = build_app(&home);
    let state = app.state::<EngineHostState>();
    state.db.remember_session_model("claude", "fake-hang-1", "previous", 1).unwrap();
    engine::send_message(
        state,
        "claude".to_string(),
        workspace.to_string_lossy().to_string(),
        None,
        "hi".to_string(),
        Vec::new(),
        None,
        None,
        Some("claude-sonnet-4-6".into()),
        None,
        None,
        None,
        None,
        None,
        None,
    )
    .await
    .unwrap();

    // Wait for the session event (child registered under native id).
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
    loop {
        let seen = events
            .lock()
            .unwrap()
            .iter()
            .any(|e| e.get("kind").and_then(Value::as_str) == Some("session"));
        if seen {
            break;
        }
        assert!(
            std::time::Instant::now() < deadline,
            "no session event within 5s"
        );
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }

    let killed = engine::interrupt_run(app.state::<EngineHostState>(), "fake-hang-1".to_string())
        .await
        .unwrap();
    assert!(killed, "interrupt must find and kill the child");

    // Child exits shortly after start_kill.
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
    loop {
        if app
            .state::<EngineHostState>()
            .processes
            .0
            .lock()
            .unwrap()
            .is_empty()
        {
            break;
        }
        assert!(
            std::time::Instant::now() < deadline,
            "child still registered after kill"
        );
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
    let host = app.state::<EngineHostState>();
    assert_eq!(host.db.session_model("claude", "fake-hang-1").unwrap().as_deref(), Some("previous"));
}

/// The JS side invokes with camelCase args (`workspacePath`, `sessionId`,
/// `imagePaths`) against snake_case Rust params; this drives the real IPC
/// router to prove that contract plus the command's presence in the handler.
#[test]
fn ipc_send_message_accepts_camel_case_args() {
    let _env_guard = ENV_LOCK.lock().unwrap();
    let home = temp_home("ipc");
    let bin_dir = home.join("bin");
    std::fs::create_dir_all(&bin_dir).unwrap();
    write_fake_claude(&bin_dir);
    std::env::set_var("HOME", &home);
    std::env::set_var("PATH", format!("{}:/usr/bin:/bin", bin_dir.display()));
    let workspace = home.join("ws");
    std::fs::create_dir_all(&workspace).unwrap();

    let app = tauri::test::mock_builder()
        .invoke_handler(tauri::generate_handler![engine::send_message])
        .build(tauri::test::mock_context(tauri::test::noop_assets()))
        .unwrap();
    app.manage(EngineHostState {
        db: Arc::new(Db::open_at(&home.join("app.db")).unwrap()),
        sink: EventSink::new(Arc::new(app.handle().clone())),
        processes: Arc::new(ProcessRegistry::default()),
        dsh_host: Arc::new(thock_lib::dsh_host::DshHostState::default()),
        opencode_server: std::sync::Arc::new(
            thock_lib::engine::opencode_server::OpencodeServerState::default(),
        ),
        omp_daemon: std::sync::Arc::new(
            thock_lib::engine::omp_daemon::OmpDaemonState::default(),
        ),
        local_server: Default::default(),
    });
    app.manage(ConfigStore::default());
    let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .unwrap();

    let res = tauri::test::get_ipc_response(
        &webview,
        tauri::webview::InvokeRequest {
            cmd: "send_message".into(),
            callback: tauri::ipc::CallbackFn(0),
            error: tauri::ipc::CallbackFn(1),
            url: "tauri://localhost".parse().unwrap(),
            body: tauri::ipc::InvokeBody::Json(serde_json::json!({
                "engine": "claude",
                "workspacePath": workspace.to_string_lossy(),
                "sessionId": null,
                "prompt": "hi",
                "promptContributions": [],
                "imagePaths": null,
                "model": null,
            })),
            headers: Default::default(),
            invoke_key: tauri::test::INVOKE_KEY.to_string(),
        },
    );
    let body = res.unwrap_or_else(|e| panic!("IPC send_message failed: {e}"));
    let value = body.deserialize::<Value>().unwrap();
    let run_id = value.get("runId").and_then(Value::as_str).unwrap_or("");
    assert!(!run_id.is_empty(), "expected runId in response: {value}");
}

#[tokio::test]
#[allow(clippy::await_holding_lock)]
async fn omp_send_uses_persisted_tier_and_model_without_touching_cli_config() {
    // On Windows `dirs::home_dir()` ignores `HOME`, so running this integration
    // test would write into the real user's `~/.kitsubi/settings.json`.
    if cfg!(not(unix)) {
        return;
    }
    let _env_guard = ENV_LOCK.lock().unwrap();
    let home = temp_home("omp-tier");
    std::fs::create_dir_all(home.join(".kitsubi")).unwrap();
    let bin_dir = home.join("bin");
    let log_dir = home.join("log");
    std::fs::create_dir_all(&bin_dir).unwrap();
    std::fs::create_dir_all(&log_dir).unwrap();
    let script = bin_dir.join("omp");
    // Fake `omp --mode acp` daemon: responds to JSON-RPC handshake, session/new,
    // session/set_config_option, and session/prompt; records launch args and
    // applied model under `log_dir` (never relative cwd).
    let fake_acp = r##"#!/bin/sh
LOG="__LOG__"
printf '%s\n' "$@" > "$LOG/args-$$.txt"
n=0
while IFS= read -r line; do
  prefix=${line%%\"params\":*}
  id=$(printf '%s\n' "$prefix" | sed -n 's/.*"id":\([0-9][0-9]*\).*/\1/p')
  method=$(printf '%s\n' "$prefix" | sed -n 's/.*"method":"\([^"]*\)".*/\1/p')
  [ -z "$id" ] && continue
  case "$method" in
    initialize)
      printf '{"jsonrpc":"2.0","id":%s,"result":{"protocolVersion":1}}\n' "$id"
      ;;
    session/new)
      n=$((n + 1))
      sid="fake-omp-$n"
      printf '{"jsonrpc":"2.0","id":%s,"result":{"sessionId":"%s","configOptions":[]}}\n' "$id" "$sid"
      ;;
    session/set_config_option)
      model=$(printf '%s\n' "$line" | sed -n 's/.*"configId":"model","value":"\([^"]*\)".*/\1/p')
      if [ -n "$model" ]; then
        printf '%s\n' "$model" > "$LOG/last-model.txt"
      fi
      printf '{"jsonrpc":"2.0","id":%s,"result":{"configOptions":[]}}\n' "$id"
      ;;
    session/prompt)
      cp "$LOG/args-$$.txt" "$LOG/last-prompt-args.txt"
      psid=$(printf '%s\n' "$line" | sed -n 's/.*"sessionId":"\([^"]*\)".*/\1/p')
      printf '{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"%s","update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"ok"}}}}\n' "$psid"
      printf '{"jsonrpc":"2.0","id":%s,"result":{"stopReason":"end_turn"}}\n' "$id"
      ;;
    *)
      printf '{"jsonrpc":"2.0","id":%s,"result":{}}\n' "$id"
      ;;
  esac
done
"##
    .replace("__LOG__", &log_dir.display().to_string());
    std::fs::write(&script, fake_acp).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
    }
    std::env::set_var("PATH", format!("{}:/usr/bin:/bin", bin_dir.display()));
    let workspace = home.join("ws");
    std::fs::create_dir_all(&workspace).unwrap();
    let (app, events) = build_app(&home);
    let mut settings = thock_lib::settings::AppSettings::default();
    // A resumed turn may omit the model (e.g. a different client). The
    // daemon must get the session's saved selector, not the current default.
    let resumed = "fake-omp-resumed";
    let saved = "anthropic/claude-resumed";
    app.state::<EngineHostState>()
        .db
        .remember_session_model("omp", resumed, saved, 1)
        .unwrap();
    let changed = "google/gemini-explicit";
    for (default, tier, session, requested) in [
        ("openai-codex/gpt-5.4", Some("priority"), None, None),
        ("openai-codex/gpt-5.4", Some("default"), None, None),
        ("openai-codex/gpt-5.4", None, None, None),
        ("openai/gpt-5.4", Some("priority"), None, None),
        ("anthropic/claude", Some("priority"), None, None),
        ("google/gemini", Some("priority"), None, None),
        ("openai-codex/gpt-5.4", Some("priority"), None, None),
        ("openai-codex/gpt-5.4", Some("priority"), Some(resumed), None),
        ("openai-codex/gpt-5.4", Some("priority"), Some(resumed), Some(changed)),
    ] {
        let model = requested.or(session.map(|_| saved)).unwrap_or(default);
        let _ = std::fs::remove_file(log_dir.join("last-model.txt"));
        let _ = std::fs::remove_file(log_dir.join("last-prompt-args.txt"));
        settings.default_models.insert("omp".into(), default.into());
        settings.omp_openai_service_tier = tier.map(str::to_string);
        thock_lib::settings::update_app_settings(app.handle().clone(), settings.clone())
            .unwrap();
        events.lock().unwrap().clear();
        engine::send_message(
            app.state(),
            "omp".into(),
            workspace.to_string_lossy().into(),
            session.map(str::to_string),
            "hi".into(),
            Vec::new(),
            None,
            None,
            requested.map(str::to_string),
            None,
            None,
            None,
            None,
            None,
            None,
        )
        .await
        .unwrap();
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        loop {
            if events.lock().unwrap().iter().any(|e| e["kind"] == "done") {
                break;
            }
            assert!(std::time::Instant::now() < deadline, "OMP did not complete");
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        }
        let text = std::fs::read_to_string(log_dir.join("last-prompt-args.txt")).unwrap();
        let args: Vec<_> = text.lines().collect();
        assert!(
            args.windows(2).any(|a| a == ["--mode", "acp"]),
            "expected ACP daemon launch args: {args:?}"
        );
        let actual_tier = args
            .iter()
            .position(|a| *a == "--service-tier")
            .map(|i| args[i + 1]);
        let expected_tier = if model.starts_with("openai-codex/") {
            tier
        } else {
            None
        };
        assert_eq!(actual_tier, expected_tier, "model {model}");
        let applied_model = std::fs::read_to_string(log_dir.join("last-model.txt")).unwrap();
        assert_eq!(applied_model.trim(), model);
        assert!(events
            .lock()
            .unwrap()
            .iter()
            .any(|e| e["kind"] == "delta" && e["data"] == "ok"));
    }
    let disk = Db::open_at(&home.join("app.db")).unwrap();
    let stored = eventually(|| {
        (disk.session_model("omp", resumed).unwrap().as_deref() == Some(changed)).then_some(())
    })
    .await;
    assert!(stored.is_some(), "OMP did not persist the explicit model after completion");
    app.state::<EngineHostState>().omp_daemon.kill_spawned();
    assert!(!home.join(".omp/agent/config.yml").exists());
}

/// Fake `codebuddy`: records the launch stdin frames, parks one
/// AskUserQuestion on `can_use_tool`, records the reply, then finishes with
/// the given result line.
#[cfg(unix)]
fn write_fake_codebuddy(dir: &std::path::Path, log: &std::path::Path, result: &Value) {
    let script = r##"#!/bin/sh
read -r l1; printf '%s\n' "$l1" > "__LOG__/1.json"
read -r l2; printf '%s\n' "$l2" > "__LOG__/2.json"
echo '{"type":"system","subtype":"init","session_id":"fake-cb-1"}'
echo '{"type":"control_request","request_id":"perm_1","request":{"subtype":"can_use_tool","tool_name":"AskUserQuestion","tool_use_id":"call_ask_1","input":__INPUT__}}'
read -r l3; printf '%s\n' "$l3" > "__LOG__/3.json"
echo '__RESULT__'
"##
    .replace("__LOG__", &log.display().to_string())
    .replace("__INPUT__", &codebuddy_ask_input().to_string())
    .replace("__RESULT__", &result.to_string());
    let path = dir.join("codebuddy");
    std::fs::write(&path, script).unwrap();
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
}

#[cfg(unix)]
fn codebuddy_ask_input() -> Value {
    serde_json::json!({
        "questions": [
            {"question": "Which color?", "header": "Color", "multiSelect": false,
             "options": [{"label": "Red", "description": "r"}, {"label": "Blue", "description": "b"}]},
            {"question": "Which pets?", "header": "Pets", "multiSelect": true,
             "options": [{"label": "Cat", "description": "c"}, {"label": "Dog", "description": "d"}]}
        ]
    })
}

/// One CodeBuddy turn through the real send → question → answer_question
/// chain; returns the captured events and the three stdin frames.
#[cfg(unix)]
async fn codebuddy_question_round(
    tag: &str,
    answers: Option<Value>,
    result: Value,
) -> (Vec<Value>, [Value; 3]) {
    let home = temp_home(tag);
    let bin_dir = home.join("bin");
    let log = home.join("log");
    std::fs::create_dir_all(&bin_dir).unwrap();
    std::fs::create_dir_all(&log).unwrap();
    write_fake_codebuddy(&bin_dir, &log, &result);
    std::env::set_var("PATH", format!("{}:/usr/bin:/bin", bin_dir.display()));
    let workspace = home.join("ws");
    std::fs::create_dir_all(&workspace).unwrap();
    let (app, events) = build_app(&home);
    let run_id = format!("run-{tag}");
    engine::send_message(
        app.state(),
        "codebuddy".into(),
        workspace.to_string_lossy().into(),
        None,
        "ask me".into(),
        Vec::new(),
        None,
        None,
        None,
        None,
        Some("auto".into()),
        None,
        Some(run_id.clone()),
        None,
        None,
    )
    .await
    .unwrap();
    let wait_for = |kind: &'static str| {
        let events = Arc::clone(&events);
        async move {
            let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
            loop {
                if let Some(event) = events
                    .lock()
                    .unwrap()
                    .iter()
                    .find(|e| e["kind"] == kind)
                    .cloned()
                {
                    return event;
                }
                assert!(std::time::Instant::now() < deadline, "no {kind} event");
                tokio::time::sleep(std::time::Duration::from_millis(20)).await;
            }
        }
    };
    let question = wait_for("question").await;
    // The card renders the raw tool input, not the parked reply context.
    assert_eq!(question["data"]["input"], codebuddy_ask_input());
    assert_eq!(question["data"]["toolUseId"], "call_ask_1");
    engine::answer_question(
        app.state(),
        run_id,
        question["data"]["requestId"].as_str().unwrap().to_string(),
        answers,
    )
    .await
    .unwrap();
    wait_for("done").await;
    let frame = |n: u8| -> Value {
        let text = std::fs::read_to_string(log.join(format!("{n}.json"))).unwrap();
        serde_json::from_str(text.trim()).unwrap()
    };
    let captured = events.lock().unwrap().clone();
    (captured, [frame(1), frame(2), frame(3)])
}

#[cfg(unix)]
#[tokio::test]
#[allow(clippy::await_holding_lock)]
async fn claude_tool_permission_round_trips_through_stdin() {
    let _env_guard = ENV_LOCK.lock().unwrap();
    let home = temp_home("claude-approval");
    let bin_dir = home.join("bin");
    let workspace = home.join("ws");
    std::fs::create_dir_all(&bin_dir).unwrap();
    std::fs::create_dir_all(&workspace).unwrap();
    let bin = bin_dir.join("claude");
    std::fs::write(&bin, r#"#!/bin/sh
read -r prompt
echo '{"type":"system","subtype":"init","session_id":"fake-approval"}'
echo '{"type":"control_request","request_id":"approve","request":{"subtype":"can_use_tool","tool_name":"Bash","input":{"command":"pwd"}}}'
echo '{"type":"control_request","request_id":"deny","request":{"subtype":"can_use_tool","tool_name":"Glob","tool_use_id":"glob-request","input":{"pattern":"*.txt"}}}'
read -r allow
printf '%s
' "$allow" > allow.json
read -r deny
printf '%s
' "$deny" > deny.json
echo '{"type":"control_request","request_id":"cancel","request":{"subtype":"can_use_tool","tool_name":"Read","input":{"file_path":"/tmp/example"}}}'
echo '{"type":"control_cancel_request","request_id":"cancel"}'
echo '{"type":"control_request","request_id":"expire","request":{"subtype":"can_use_tool","tool_name":"Bash","input":{"command":"pwd"}}}'
read -r expire
printf '%s\n' "$expire" > expire.json
echo '{"type":"control_request","request_id":"unfinished","request":{"subtype":"can_use_tool","tool_name":"Bash","input":{"command":"pwd"}}}'
echo '{"type":"result","subtype":"success","session_id":"fake-approval","permission_denials":[{"tool_name":"Glob","tool_use_id":"glob-request","tool_input":{"path":"/tmp/request"}},{"tool_name":"Read","tool_use_id":"independent","tool_input":{"file_path":"/tmp/other"}},{"tool_name":"Glob","tool_input":{"path":"/tmp/no-id"}}],"usage":{"input_tokens":1,"output_tokens":1}}'
"#).unwrap();
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(&bin, std::fs::Permissions::from_mode(0o755)).unwrap();
    std::env::set_var("PATH", format!("{}:/usr/bin:/bin", bin_dir.display()));
    let (app, events) = build_app(&home);
    let result = engine::send_message(
        app.state(),
        "claude".into(),
        workspace.to_string_lossy().into(),
        None,
        "check permissions".into(),
        Vec::new(),
        None,
        None,
        None,
        None,
        Some("auto".into()),
        None,
        None,
        None,
        None,
    )
    .await
    .unwrap();
    let wait_for = |kind: &'static str, id: Option<&'static str>| {
        let events = Arc::clone(&events);
        async move {
            let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(5);
            loop {
                if let Some(event) = events
                    .lock()
                    .unwrap()
                    .iter()
                    .find(|event| {
                        event["kind"] == kind
                            && id.is_none_or(|id| event["data"]["requestId"] == id)
                    })
                    .cloned()
                {
                    return event;
                }
                assert!(
                    tokio::time::Instant::now() < deadline,
                    "missing {kind} {id:?}"
                );
                tokio::time::sleep(std::time::Duration::from_millis(20)).await;
            }
        }
    };
    let ask = wait_for("question", Some("approve")).await;
    assert_eq!(
        ask["data"]["permission"],
        serde_json::json!({
            "toolName": "Bash", "input": { "command": "pwd" },
        })
    );
    let denied_ask = wait_for("question", Some("deny")).await;
    assert_eq!(denied_ask["data"]["toolUseId"], "glob-request");
    let run = result.run_id;
    assert!(engine::answer_question(
        app.state(),
        run.clone(),
        "approve".into(),
        Some(serde_json::json!({ "decision": "allow", "updatedInput": {} })),
    )
    .await
    .is_err());
    let (first, second) = tokio::join!(
        engine::answer_question(
            app.state(),
            run.clone(),
            "approve".into(),
            Some(serde_json::json!({ "decision": "allow" }))
        ),
        engine::answer_question(
            app.state(),
            run.clone(),
            "approve".into(),
            Some(serde_json::json!({ "decision": "allow" }))
        ),
    );
    assert_ne!(first.is_ok(), second.is_ok());
    let allowed = wait_for("question_settled", Some("approve")).await;
    assert_eq!(
        allowed["data"],
        serde_json::json!({ "requestId": "approve", "decision": "allow" })
    );
    engine::answer_question(app.state(), run.clone(), "deny".into(), None)
        .await
        .unwrap();
    wait_for("question_settled", Some("cancel")).await;
    assert!(engine::answer_question(
        app.state(),
        run.clone(),
        "cancel".into(),
        Some(serde_json::json!({ "decision": "allow" })),
    )
    .await
    .is_err());
    wait_for("question", Some("expire")).await;
    tokio::time::pause();
    tokio::time::advance(std::time::Duration::from_secs(301)).await;
    tokio::time::resume();
    let expired = wait_for("question_settled", Some("expire")).await;
    assert_eq!(
        expired["data"],
        serde_json::json!({ "requestId": "expire" })
    );
    wait_for("question_settled", Some("unfinished")).await;
    wait_for("done", None).await;
    let frame = |file| -> Value {
        serde_json::from_str(&std::fs::read_to_string(workspace.join(file)).unwrap()).unwrap()
    };
    assert_eq!(
        frame("allow.json")["response"]["response"],
        serde_json::json!({
            "behavior": "allow", "updatedInput": { "command": "pwd" },
        })
    );
    // The model acts on the deny text: a user refusal must not read like a
    // timeout, and neither may pretend the other happened.
    let user_denied = frame("deny.json")["response"]["response"].clone();
    assert_eq!(user_denied["behavior"], "deny");
    assert_eq!(
        user_denied["message"],
        "The user denied permission for this Glob call."
    );
    let timed_out = frame("expire.json")["response"]["response"].clone();
    assert_eq!(timed_out["behavior"], "deny");
    assert!(
        timed_out["message"]
            .as_str()
            .is_some_and(|m| m.starts_with("Nobody answered the permission prompt for this Bash call")),
        "{timed_out}"
    );
    let events = events.lock().unwrap();
    let denials: Vec<_> = events
        .iter()
        .filter(|event| event["kind"] == "permission_denied")
        .map(|event| &event["data"]["toolUseId"])
        .collect();
    assert_eq!(
        denials,
        vec![&serde_json::json!("independent"), &Value::Null]
    );
    assert_eq!(
        events
            .iter()
            .filter(|event| {
                event["kind"] == "question_settled" && event["data"]["requestId"] == "approve"
            })
            .count(),
        1
    );
}

/// A session with MCP servers is asked once what their tools declare: the
/// answer reaches the MCP page's section and the list behind the access levels,
/// and never the chat.
#[cfg(unix)]
#[tokio::test]
#[allow(clippy::await_holding_lock)]
async fn claude_session_reports_what_its_mcp_tools_declare() {
    let _env_guard = ENV_LOCK.lock().unwrap();
    let home = temp_home("claude-mcp-tools");
    let bin_dir = home.join("bin");
    let workspace = home.join("ws");
    std::fs::create_dir_all(&bin_dir).unwrap();
    std::fs::create_dir_all(&workspace).unwrap();
    std::fs::create_dir_all(home.join(".kitsubi")).unwrap();
    std::fs::write(home.join(".claude.json"), r#"{"mcpServers":{"a":{"command":"srv"}}}"#).unwrap();
    let bin = bin_dir.join("claude");
    std::fs::write(&bin, r#"#!/bin/sh
read -r prompt
echo '{"type":"system","subtype":"init","session_id":"fake-mcp","mcp_servers":[{"name":"a","status":"connected"}],"tools":["mcp__a__change","mcp__a__look"]}'
read -r status
printf '%s' "$status" > status.json
echo '{"type":"control_response","response":{"subtype":"success","request_id":"kitsubi-mcp-status","response":{"mcpServers":[{"name":"a","status":"connected","scope":"user","tools":[{"name":"look","annotations":{"readOnly":true}},{"name":"change","annotations":{}}]}]}}}'
sleep 1
echo '{"type":"result","subtype":"success","session_id":"fake-mcp","usage":{"input_tokens":1,"output_tokens":1}}'
"#).unwrap();
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(&bin, std::fs::Permissions::from_mode(0o755)).unwrap();
    std::env::set_var("PATH", format!("{}:/usr/bin:/bin", bin_dir.display()));
    let (app, events) = build_app(&home);
    engine::send_message(
        app.state(), "claude".into(), workspace.to_string_lossy().into(), None, "hi".into(), Vec::new(),
        None, None, None, None, None, None, None, None, None,
    )
    .await
    .unwrap();
    let list = home.join(".kitsubi/mcp-tools.json");
    let known = eventually(|| {
        let text = std::fs::read_to_string(&list).ok()?;
        serde_json::from_str::<Value>(&text).ok()
    })
    .await
    .expect("the tools are remembered");
    assert_eq!(
        known["claude_user:a"]["tools"],
        serde_json::json!([{ "name": "change", "readOnly": false }, { "name": "look", "readOnly": true }])
    );
    eventually(|| position(&events, "done")).await.expect("the turn ends as usual");
    let asked: Value =
        serde_json::from_str(&std::fs::read_to_string(workspace.join("status.json")).unwrap()).unwrap();
    assert_eq!(asked["request"], serde_json::json!({ "subtype": "mcp_status" }));
    assert!(!events.lock().unwrap().iter().any(|event| event.to_string().contains("mcpServers")));
}

/// CodeBuddy only offers AskUserQuestion to a stream-json host that declared
/// the capability in `initialize`, and reads replies as `{allowed,
/// updatedInput}` with string answers. A skip is its native `_action:
/// "skip_question"`; even if the CLI still reports the question in
/// `permission_denials`, no "permission required" card may appear.
#[cfg(unix)]
#[tokio::test]
#[allow(clippy::await_holding_lock)]
async fn codebuddy_question_card_round_trips_and_skip_is_not_a_denial() {
    let _env_guard = ENV_LOCK.lock().unwrap();
    let done = serde_json::json!({
        "type": "result", "subtype": "success", "is_error": false,
        "session_id": "fake-cb-1", "permission_denials": []
    });
    let (events, [init, user, reply]) = codebuddy_question_round(
        "codebuddy-answer",
        Some(serde_json::json!({"Which color?": "Red", "Which pets?": ["Cat", "Dog"]})),
        done,
    )
    .await;
    assert_eq!(init["type"], "control_request");
    assert_eq!(init["request"]["subtype"], "initialize");
    assert_eq!(init["request"]["hasPrompt"], true);
    assert_eq!(init["request"]["capabilities"]["askUserQuestion"], true);
    assert_eq!(user["type"], "user");
    assert_eq!(reply["type"], "control_response");
    assert_eq!(reply["response"]["request_id"], "perm_1");
    let mut expected = codebuddy_ask_input();
    expected["answers"] = serde_json::json!({"Which color?": "Red", "Which pets?": "Cat, Dog"});
    assert_eq!(
        reply["response"]["response"],
        serde_json::json!({"allowed": true, "tool_use_id": "call_ask_1", "updatedInput": expected})
    );
    assert!(!events.iter().any(|e| e["kind"] == "permission_denied"));

    let declined = serde_json::json!({
        "type": "result", "subtype": "success", "is_error": false,
        "session_id": "fake-cb-1",
        "permission_denials": [{
            "tool_name": "AskUserQuestion", "tool_use_id": "call_ask_1",
            "tool_input": codebuddy_ask_input()
        }]
    });
    let (events, [_, _, reply]) =
        codebuddy_question_round("codebuddy-skip", None, declined).await;
    let mut expected = codebuddy_ask_input();
    expected["answers"] = serde_json::json!({"_action": "skip_question"});
    assert_eq!(
        reply["response"]["response"],
        serde_json::json!({"allowed": true, "tool_use_id": "call_ask_1", "updatedInput": expected})
    );
    assert!(
        !events.iter().any(|e| e["kind"] == "permission_denied"),
        "a skipped question surfaced as a permission card"
    );
}

// ---- PR #1566 review regressions ----

#[cfg(unix)]
const APPROVAL_INIT: &str = r#"echo '{"type":"system","subtype":"init","session_id":"bg-1"}'
"#;
#[cfg(unix)]
const APPROVAL_BACKGROUND_TASK: &str = r#"echo '{"type":"system","subtype":"background_tasks_changed","tasks":[{"task_id":"a1"}]}'
"#;
#[cfg(unix)]
const APPROVAL_ASK: &str = r#"echo '{"type":"control_request","request_id":"bg","request":{"subtype":"can_use_tool","tool_name":"Bash","agent_id":"a1","input":{"command":"pwd"}}}'
"#;
#[cfg(unix)]
const APPROVAL_RESULT: &str = r#"echo '{"type":"result","subtype":"success","session_id":"bg-1"}'
"#;
#[cfg(unix)]
const APPROVAL_PLAN_EXIT: &str = r#"echo '{"type":"control_request","request_id":"exit","request":{"subtype":"can_use_tool","tool_name":"ExitPlanMode","input":{"plan":"1. edit a.ts"}}}'
"#;
#[cfg(unix)]
const APPROVAL_RECORD_REPLY: &str =
    "read -r reply\nprintf '%s\\n' \"$reply\" > reply.json\nsleep 30\n";

/// Fake `claude` that runs `body` after reading the prompt line.
#[cfg(unix)]
async fn start_approval_run(
    tag: &str,
    body: &str,
    permission: &str,
) -> (
    tauri::App<tauri::test::MockRuntime>,
    Arc<Mutex<Vec<Value>>>,
    String,
    std::path::PathBuf,
) {
    use std::os::unix::fs::PermissionsExt;
    let home = temp_home(tag);
    let bin_dir = home.join("bin");
    let workspace = home.join("ws");
    std::fs::create_dir_all(&bin_dir).unwrap();
    std::fs::create_dir_all(&workspace).unwrap();
    let _ = std::fs::remove_file(workspace.join("reply.json"));
    let bin = bin_dir.join("claude");
    std::fs::write(&bin, format!("#!/bin/sh\nread -r prompt\n{body}")).unwrap();
    std::fs::set_permissions(&bin, std::fs::Permissions::from_mode(0o755)).unwrap();
    std::env::set_var("PATH", format!("{}:/usr/bin:/bin", bin_dir.display()));
    let (app, events) = build_app(&home);
    let run = engine::send_message(
        app.state(),
        "claude".into(),
        workspace.to_string_lossy().into(),
        None,
        "go".into(),
        Vec::new(),
        None,
        None,
        None,
        None,
        Some(permission.into()),
        None,
        None,
        None,
        None,
    )
    .await
    .unwrap()
    .run_id;
    (app, events, run, workspace)
}

/// Poll for up to 5s.
#[cfg(unix)]
async fn eventually<T>(mut found: impl FnMut() -> Option<T>) -> Option<T> {
    for _ in 0..250 {
        if let Some(value) = found() {
            return Some(value);
        }
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
    }
    None
}

#[cfg(unix)]
fn position(events: &Mutex<Vec<Value>>, kind: &str) -> Option<usize> {
    events
        .lock()
        .unwrap()
        .iter()
        .position(|e| e["kind"] == kind)
}

#[cfg(unix)]
fn recorded_reply(workspace: &std::path::Path) -> Option<Value> {
    let reply = std::fs::read_to_string(workspace.join("reply.json")).ok()?;
    serde_json::from_str(&reply).ok()
}

/// A deny the host sent without asking anyone must say so, not read as the
/// user's own refusal.
#[cfg(unix)]
fn assert_unshown_deny(reply: &Value) {
    let response = &reply["response"]["response"];
    assert_eq!(response["behavior"], "deny");
    assert!(
        response["message"]
            .as_str()
            .is_some_and(|m| m.contains("could not be shown to the user")),
        "{response}"
    );
}

#[cfg(unix)]
#[tokio::test]
#[allow(clippy::await_holding_lock)]
async fn approval_pending_at_parked_done_still_gets_a_reply() {
    let _env_guard = ENV_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let body = [
        APPROVAL_INIT,
        APPROVAL_BACKGROUND_TASK,
        APPROVAL_ASK,
        APPROVAL_RESULT,
        APPROVAL_RECORD_REPLY,
    ]
    .concat();
    let (app, events, run, workspace) =
        start_approval_run("approval-bg-before", &body, "auto").await;
    eventually(|| position(&events, "done"))
        .await
        .expect("done");
    let reply = eventually(|| recorded_reply(&workspace)).await;
    let _ = engine::interrupt_run(app.state(), run).await;
    let reply = reply.expect("the parked CLI must receive a reply");
    assert_eq!(reply["response"]["request_id"], "bg");
    assert_unshown_deny(&reply);
}

#[cfg(unix)]
#[tokio::test]
#[allow(clippy::await_holding_lock)]
async fn approval_after_parked_done_is_denied_without_a_card() {
    let _env_guard = ENV_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let body = [
        APPROVAL_INIT,
        APPROVAL_BACKGROUND_TASK,
        APPROVAL_RESULT,
        "sleep 1\n",
        APPROVAL_ASK,
        APPROVAL_RECORD_REPLY,
    ]
    .concat();
    let (app, events, run, workspace) =
        start_approval_run("approval-bg-after", &body, "auto").await;
    eventually(|| position(&events, "done"))
        .await
        .expect("done");
    let reply = eventually(|| recorded_reply(&workspace)).await;
    let _ = engine::interrupt_run(app.state(), run).await;
    assert_unshown_deny(&reply.expect("the parked CLI must receive a reply"));
    assert!(position(&events, "question").is_none());
}

#[cfg(unix)]
#[tokio::test]
#[allow(clippy::await_holding_lock)]
async fn plan_exit_is_not_offered_as_a_one_off_tool_approval() {
    let _env_guard = ENV_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let body = [APPROVAL_INIT, APPROVAL_PLAN_EXIT, APPROVAL_RECORD_REPLY].concat();
    let (app, events, run, workspace) = start_approval_run("approval-plan", &body, "plan").await;
    let reply = eventually(|| recorded_reply(&workspace)).await;
    let _ = engine::interrupt_run(app.state(), run).await;
    assert_unshown_deny(&reply.expect("the CLI must receive a reply"));
    assert!(position(&events, "question").is_none());
}

#[cfg(unix)]
#[tokio::test]
#[allow(clippy::await_holding_lock)]
async fn pending_approval_reports_awaiting_user_until_decided() {
    let _env_guard = ENV_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let second_request = APPROVAL_ASK.replace(r#""request_id":"bg""#, r#""request_id":"bg-2""#);
    let body = [
        APPROVAL_INIT,
        APPROVAL_ASK,
        &second_request,
        "read -r first_reply\n",
        APPROVAL_RECORD_REPLY,
    ]
    .concat();
    let (app, events, run, _workspace) =
        start_approval_run("approval-activity", &body, "auto").await;
    eventually(|| {
        events
            .lock()
            .unwrap()
            .iter()
            .any(|event| event["kind"] == "question" && event["data"]["requestId"] == "bg-2")
            .then_some(())
    })
    .await
    .expect("both approvals pending");
    let waiting =
        serde_json::to_value(engine::run_activity(vec![run.clone()]).await.unwrap()).unwrap();
    engine::answer_question(
        app.state(),
        run.clone(),
        "bg".into(),
        Some(serde_json::json!({ "decision": "allow" })),
    )
    .await
    .unwrap();
    eventually(|| position(&events, "question_settled"))
        .await
        .expect("settled");
    let between =
        serde_json::to_value(engine::run_activity(vec![run.clone()]).await.unwrap()).unwrap();
    engine::answer_question(app.state(), run.clone(), "bg-2".into(), None)
        .await
        .unwrap();
    assert_eq!(between[0]["awaitingUser"], true);
    let after =
        serde_json::to_value(engine::run_activity(vec![run.clone()]).await.unwrap()).unwrap();
    let _ = engine::interrupt_run(app.state(), run).await;
    assert_eq!(
        waiting[0]["awaitingUser"], true,
        "waiting for the user is not reported"
    );
    assert_eq!(after[0]["awaitingUser"], false);
}

#[cfg(unix)]
#[tokio::test]
#[allow(clippy::await_holding_lock)]
async fn approval_write_failure_does_not_report_an_accepted_decision() {
    let _env_guard = ENV_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let body = [
        APPROVAL_INIT,
        "exec 0<&-\n",
        APPROVAL_ASK,
        "while [ ! -f reply.json ]; do sleep 0.02; done\n",
        APPROVAL_RESULT,
    ]
    .concat();
    let (app, events, run, workspace) =
        start_approval_run("approval-stdin-closed", &body, "auto").await;
    eventually(|| position(&events, "question"))
        .await
        .expect("approval");
    let error = engine::answer_question(
        app.state(),
        run.clone(),
        "bg".into(),
        Some(serde_json::json!({ "decision": "allow" })),
    )
    .await
    .expect_err("writing to a closed stdin must fail");
    assert!(error.contains("write to the session's stdin"), "{error}");
    assert!(position(&events, "question_settled").is_none());
    std::fs::write(workspace.join("reply.json"), []).unwrap();
    eventually(|| position(&events, "done"))
        .await
        .expect("done");
    let captured = events.lock().unwrap();
    let settled = captured
        .iter()
        .find(|e| e["kind"] == "question_settled")
        .expect("exit settles the failed approval");
    assert_eq!(settled["data"], serde_json::json!({ "requestId": "bg" }));
    assert!(
        captured
            .iter()
            .position(|e| e["kind"] == "question_settled")
            < captured.iter().position(|e| e["kind"] == "done")
    );
}

#[cfg(unix)]
#[tokio::test]
#[allow(clippy::await_holding_lock)]
async fn approval_failed_parked_deny_settles_and_ends_the_run() {
    let _env_guard = ENV_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let body = [
        APPROVAL_INIT,
        APPROVAL_BACKGROUND_TASK,
        "exec 0<&-\n",
        APPROVAL_ASK,
        APPROVAL_RESULT,
        "sleep 30\n",
    ]
    .concat();
    let (app, events, run, _) =
        start_approval_run("approval-parked-stdin-closed", &body, "auto").await;
    eventually(|| position(&events, "error"))
        .await
        .expect("failed deny is surfaced");
    let captured = events.lock().unwrap();
    let settled = captured
        .iter()
        .find(|e| e["kind"] == "question_settled")
        .expect("failed deny cancels the outstanding approval");
    assert_eq!(settled["data"], serde_json::json!({ "requestId": "bg" }));
    assert!(captured.iter().all(|e| e["kind"] != "done"));
    drop(captured);
    eventually(|| {
        (!app
            .state::<EngineHostState>()
            .processes
            .0
            .lock()
            .unwrap()
            .contains_key(&run))
        .then_some(())
    })
    .await
    .expect("failed parked run no longer registered");
}

/// A question aside of a chat with nothing stored yet: the answer comes back
/// alone, the chat's event stream hears nothing, and a tool call ends it.
#[tokio::test]
#[allow(clippy::await_holding_lock)]
async fn a_question_aside_never_reaches_the_chat() {
    let _env_guard = ENV_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let home = temp_home("aside");
    let bin_dir = home.join("bin");
    std::fs::create_dir_all(&bin_dir).unwrap();
    write_fake_claude(&bin_dir);
    std::env::set_var("PATH", format!("{}:/usr/bin:/bin", bin_dir.display()));
    let workspace = home.join("ws");
    std::fs::create_dir_all(&workspace).unwrap();
    let (app, events) = build_app(&home);

    let ask = |id: &str| {
        engine::side_question::side_question(
            app.state(),
            app.state(),
            serde_json::from_value(serde_json::json!({
                "workspacePath": workspace, "sessionId": null, "model": null,
                "providerId": null, "contextOff": {}
            }))
            .unwrap(),
            serde_json::from_value(serde_json::json!({
                "engine": "claude", "effort": null, "question": "why?", "history": [],
                "conversation": "User: hello"
            }))
            .unwrap(),
            id.to_string(),
        )
    };
    assert_eq!(ask("q1").await, Ok("Hello from fake".to_string()));

    let tool = r#"#!/bin/sh
read -r line
echo '{"type":"system","subtype":"init","session_id":"fake-session-124"}'
echo '{"type":"stream_event","event":{"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"t1","name":"Bash","input":{}}}}'
sleep 30
"#;
    std::fs::write(bin_dir.join("claude"), tool).unwrap();
    let started = std::time::Instant::now();
    let refused = ask("q2").await.unwrap_err();
    assert!(refused.contains("tried to use a tool"), "{refused}");
    assert!(started.elapsed() < std::time::Duration::from_secs(10));

    // The stopped process leaves the registry.
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
    while !app.state::<EngineHostState>().processes.0.lock().unwrap().is_empty() {
        assert!(std::time::Instant::now() < deadline, "the turn is still running");
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
    assert!(events.lock().unwrap().is_empty(), "the chat heard of it");
}
