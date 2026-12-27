//! Live ask-path tests: drive the real `send_message` → question card →
//! `answer_question` chain of the app against the locally installed `grok` /
//! `codex` CLIs (both must be signed in), plus the image, resume and
//! interrupt paths their new native transports changed. The ask case uses the
//! prompt — "Use the ask tool to ask me exactly three questions, all in a single ask call"
//! — answers every card with the first option, and asserts the turn settles
//! with `done` (not `error`) and the model reports the answers it received.
//!
//! Not part of the default suite (needs an authenticated CLI, network and
//! minutes of wall time):
//! `cargo test --test ask_live -- --ignored --nocapture --test-threads=1`
#![cfg(unix)]

use thock_lib::config::ConfigStore;
use thock_lib::db::Db;
use thock_lib::engine::{self, ProcessRegistry};
use thock_lib::event_sink::{EventSink, ENGINE_EVENT_NAME};
use thock_lib::engine::EngineHostState;
use parking_lot::Mutex;
use serde_json::{json, Value};
use std::sync::Arc;
use tauri::{Listener, Manager};

/// The user's repro prompt: exactly three questions in a single ask call.
const PROMPT: &str = "Use the ask tool to ask me questions: exactly three questions, all in a single ask call. \
After I answer, reply with a single line: tell me which answers I chose";

/// Ask must arrive within this window; a real model turn takes seconds, but a
/// cold CLI start plus network stalls deserve room.
const ASK_DEADLINE: u64 = 240_000;
/// Stop has to settle the turn quickly — this is the user's Stop button.
const INTERRUPT_DEADLINE: u64 = 120_000;

/// A 1×1 pixel PNG, solid `#0000FF`: the image case needs a real file for the
/// transport to encode, and a colour with only one honest answer.
const BLUE_PNG: &[u8] = &[
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
    0xde, 0x00, 0x00, 0x00, 0x0c, 0x49, 0x44, 0x41, 0x54, 0x78, 0xda, 0x63, 0x60, 0x60, 0xf8, 0x0f,
    0x00, 0x01, 0x03, 0x01, 0x00, 0x36, 0x74, 0x11, 0x40, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e,
    0x44, 0xae, 0x42, 0x60, 0x82,
];

fn temp_dir(tag: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("thock-ask-live-{}-{}", tag, std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

/// HOME is left alone on purpose: the CLIs must find their real credentials.
fn build_app(
    home: &std::path::Path,
) -> (tauri::App<tauri::test::MockRuntime>, Arc<Mutex<Vec<Value>>>) {
    let app = tauri::test::mock_builder()
        .build(tauri::test::mock_context(tauri::test::noop_assets()))
        .unwrap();
    let state = EngineHostState {
        db: Arc::new(Db::open_at(&home.join("app.db")).unwrap()),
        sink: EventSink::new(Arc::new(app.handle().clone())),
        processes: Arc::new(ProcessRegistry::default()),
        dsh_host: Arc::new(thock_lib::dsh_host::DshHostState::default()),
        opencode_server: Arc::new(
            thock_lib::engine::opencode_server::OpencodeServerState::default(),
        ),
        omp_daemon: Arc::new(
            thock_lib::engine::omp_daemon::OmpDaemonState::default(),
        ),
        local_server: Default::default(),
    };
    app.manage(state);
    app.manage(ConfigStore::default());

    let events: Arc<Mutex<Vec<Value>>> = Arc::new(Mutex::new(Vec::new()));
    let captured = Arc::clone(&events);
    let handle = app.handle().clone();
    handle.listen_any(ENGINE_EVENT_NAME, move |event: tauri::Event| {
        if let Ok(batch) = serde_json::from_str::<Vec<Value>>(event.payload()) {
            captured.lock().extend(batch);
        }
    });
    (app, events)
}

fn snapshot(events: &Arc<Mutex<Vec<Value>>>) -> Vec<Value> {
    events.lock().clone()
}

fn kinds(events: &[Value]) -> Vec<String> {
    events
        .iter()
        .filter_map(|e| e.get("kind").and_then(Value::as_str).map(str::to_string))
        .collect()
}

fn count_kind(events: &[Value], kind: &str) -> usize {
    kinds(events).iter().filter(|k| *k == kind).count()
}

fn first_kind(events: &[Value], kind: &str) -> Option<Value> {
    events
        .iter()
        .find(|e| e.get("kind").and_then(Value::as_str) == Some(kind))
        .cloned()
}

fn text_of(events: &[Value]) -> String {
    events
        .iter()
        .filter(|e| e.get("kind").and_then(Value::as_str) == Some("delta"))
        .filter_map(|e| e.get("data").and_then(Value::as_str))
        .collect()
}

fn assert_no_error(engine_id: &str, stage: &str, events: &[Value]) {
    if let Some(error) = first_kind(events, "error") {
        panic!("{engine_id}: turn failed {stage}: {error}");
    }
}

async fn wait_for<F>(
    events: &Arc<Mutex<Vec<Value>>>,
    what: &str,
    predicate: F,
    deadline_ms: u64,
) -> Vec<Value>
where
    F: Fn(&[Value]) -> bool,
{
    let deadline = std::time::Instant::now() + std::time::Duration::from_millis(deadline_ms);
    loop {
        let seen = snapshot(events);
        if predicate(&seen) {
            return seen;
        }
        assert!(
            std::time::Instant::now() < deadline,
            "no {what} within {deadline_ms}ms; kinds={:?}",
            kinds(&seen)
        );
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    }
}

/// One send through the real command surface.
async fn send(
    app: &tauri::App<tauri::test::MockRuntime>,
    engine_id: &str,
    workspace: &std::path::Path,
    session_id: Option<String>,
    run_id: &str,
    prompt: &str,
) {
    engine::send_message(
        app.state::<EngineHostState>(),
        engine_id.to_string(),
        workspace.to_string_lossy().to_string(),
        session_id,
        prompt.to_string(),
        Vec::new(),
        None,
        None,
        None,
        (engine_id == "kimi").then(|| "medium".to_string()),
        Some(
            if engine_id == "kimi" {
                "auto"
            } else {
                "bypass"
            }
            .to_string(),
        ),
        None,
        Some(run_id.to_string()),
        None,
        None,
    )
    .await
    .unwrap_or_else(|error| panic!("{engine_id}: send_message failed: {error}"));
}

async fn wait_done(
    engine_id: &str,
    events: &Arc<Mutex<Vec<Value>>>,
    wanted: usize,
    what: &str,
) -> Vec<Value> {
    let seen = wait_for(
        events,
        what,
        |seen| count_kind(seen, "done") >= wanted || count_kind(seen, "error") > 0,
        ASK_DEADLINE,
    )
    .await;
    assert_no_error(engine_id, what, &seen);
    seen
}

fn assert_drained(engine_id: &str, app: &tauri::App<tauri::test::MockRuntime>, stage: &str) {
    assert!(
        app.state::<EngineHostState>()
            .processes
            .0
            .lock()
            .unwrap()
            .is_empty(),
        "{engine_id}: the run is still registered after {stage}"
    );
}

/// An option label without any trailing parenthesised annotation: the part a
/// model is expected to echo when it reports what the user picked.
fn label_stem(label: &str) -> &str {
    label.split(" (").next().unwrap_or(label).trim()
}

/// Three questions in one ask, answered through the card's own command.
async fn live_ask(engine_id: &str) {
    let home = temp_dir(&format!("ask-{engine_id}"));
    let workspace = home.join("ws");
    std::fs::create_dir_all(&workspace).unwrap();
    let (app, events) = build_app(&home);
    let run_id = format!("run-ask-{engine_id}");

    send(&app, engine_id, &workspace, None, &run_id, PROMPT).await;

    let seen = wait_for(
        &events,
        "question event",
        |seen| count_kind(seen, "question") > 0 || count_kind(seen, "error") > 0,
        ASK_DEADLINE,
    )
    .await;
    assert_no_error(engine_id, "before asking", &seen);
    let question = first_kind(&seen, "question").expect("question event");
    let cards = question["data"]["input"]["questions"]
        .as_array()
        .unwrap_or_else(|| panic!("{engine_id}: question payload has no questions: {question}"))
        .clone();
    assert_eq!(
        cards.len(),
        3,
        "{engine_id}: expected 3 questions, got {cards:?}"
    );

    let mut answers = serde_json::Map::new();
    let mut labels = Vec::new();
    for card in &cards {
        let header = card["header"]
            .as_str()
            .unwrap_or_else(|| panic!("{engine_id}: card has no header: {card}"));
        assert!(!header.is_empty(), "{engine_id}: empty card header");
        let options = card["options"]
            .as_array()
            .unwrap_or_else(|| panic!("{engine_id}: card has no options: {card}"));
        assert!(
            options.len() >= 2,
            "{engine_id}: card offers fewer than two options: {card}"
        );
        let label = options[0]["label"]
            .as_str()
            .unwrap_or_else(|| panic!("{engine_id}: option has no label: {card}"))
            .to_string();
        labels.push(label.clone());
        answers.insert(
            card["question"]
                .as_str()
                .unwrap_or_else(|| panic!("{engine_id}: card has no question text: {card}"))
                .to_string(),
            if card["multiSelect"] == true {
                json!([label])
            } else {
                json!(label)
            },
        );
    }
    println!(
        "[{engine_id}] answered: {}",
        serde_json::to_string(&answers).unwrap()
    );

    engine::answer_question(
        app.state::<EngineHostState>(),
        run_id.clone(),
        question["data"]["requestId"]
            .as_str()
            .unwrap_or_else(|| panic!("{engine_id}: question event has no requestId: {question}"))
            .to_string(),
        Some(Value::Object(answers)),
    )
    .await
    .unwrap_or_else(|error| panic!("{engine_id}: answer_question failed: {error}"));

    let seen = wait_done(engine_id, &events, 1, "done after the answer").await;
    let reply = text_of(&seen);
    println!("[{engine_id}] reply: {reply}");
    // The model reports the answers in its own words, so compare the label's
    // own text (codex's model drops the `(Recommended)` suffix its card adds).
    let missing: Vec<&str> = labels
        .iter()
        .map(|label| label_stem(label))
        .filter(|stem| !reply.contains(stem))
        .collect();
    assert!(
        missing.is_empty(),
        "{engine_id}: the reply never mentions the chosen answers {missing:?}: {reply}"
    );
    assert_drained(engine_id, &app, "done");
}

/// A second send with the session id the first turn reported must keep the
/// conversation: both engines resume through their native transport now.
async fn live_resume(engine_id: &str) {
    let home = temp_dir(&format!("resume-{engine_id}"));
    let workspace = home.join("ws");
    std::fs::create_dir_all(&workspace).unwrap();
    let (app, events) = build_app(&home);

    send(
        &app,
        engine_id,
        &workspace,
        None,
        &format!("run-resume1-{engine_id}"),
        "Remember this number: 7531. Reply with a single word: OK",
    )
    .await;
    let seen = wait_done(engine_id, &events, 1, "done of the first turn").await;
    let session_id = first_kind(&seen, "done")
        .and_then(|done| done["sessionId"].as_str().map(str::to_string))
        .filter(|id| !id.is_empty())
        .unwrap_or_else(|| {
            panic!(
                "{engine_id}: done carried no session id: {:?}",
                kinds(&seen)
            )
        });
    assert_drained(engine_id, &app, "the first turn");
    println!("[{engine_id}] session: {session_id}");

    send(
        &app,
        engine_id,
        &workspace,
        Some(session_id),
        &format!("run-resume2-{engine_id}"),
        "What number did I just ask you to remember? Reply with only that number, no explanation.",
    )
    .await;
    let seen = wait_done(engine_id, &events, 2, "done of the resumed turn").await;
    let reply = text_of(&seen);
    println!("[{engine_id}] resumed reply: {reply}");
    assert!(
        reply.contains("7531"),
        "{engine_id}: the resumed turn lost the conversation: {reply}"
    );
    assert_drained(engine_id, &app, "the resumed turn");
}

/// Stop: a streaming turn settles without an error and leaves nothing behind.
async fn live_interrupt(engine_id: &str) {
    let home = temp_dir(&format!("interrupt-{engine_id}"));
    let workspace = home.join("ws");
    std::fs::create_dir_all(&workspace).unwrap();
    let (app, events) = build_app(&home);
    let run_id = format!("run-interrupt-{engine_id}");

    send(
        &app,
        engine_id,
        &workspace,
        None,
        &run_id,
        "Count from 1 to 300, one number per line, without skipping or merging any.",
    )
    .await;
    wait_for(
        &events,
        "the first delta",
        |seen| count_kind(seen, "delta") > 0 || count_kind(seen, "error") > 0,
        INTERRUPT_DEADLINE,
    )
    .await;

    let killed = engine::interrupt_run(app.state::<EngineHostState>(), run_id.clone())
        .await
        .unwrap_or_else(|error| panic!("{engine_id}: interrupt_run failed: {error}"));
    assert!(killed, "{engine_id}: the run was already gone before Stop");

    let seen = wait_for(
        &events,
        "settle after Stop",
        |seen| count_kind(seen, "done") > 0 || count_kind(seen, "error") > 0,
        INTERRUPT_DEADLINE,
    )
    .await;
    assert_no_error(engine_id, "after Stop", &seen);
    assert_drained(engine_id, &app, "Stop");
}

/// One send carrying image attachments — the local transports encode the bytes
/// themselves now (grok as ACP image blocks, codex as `localImage`).
async fn send_with_images(
    app: &tauri::App<tauri::test::MockRuntime>,
    engine_id: &str,
    workspace: &std::path::Path,
    run_id: &str,
    prompt: &str,
    images: Vec<String>,
) {
    engine::send_message(
        app.state::<EngineHostState>(),
        engine_id.to_string(),
        workspace.to_string_lossy().to_string(),
        None,
        prompt.to_string(),
        Vec::new(),
        None,
        Some(images),
        None,
        None,
        Some("bypass".to_string()),
        None,
        Some(run_id.to_string()),
        None,
        None,
    )
    .await
    .unwrap_or_else(|error| panic!("{engine_id}: send_message failed: {error}"));
}

/// An attached image must still reach the model: the local launch moved from a
/// staged prompt file (`grok --prompt-file`) and `codex -i` to the drivers, so
/// the blue pixel is the cheapest proof the bytes survive the swap.
async fn live_image(engine_id: &str) {
    let home = temp_dir(&format!("image-{engine_id}"));
    let workspace = home.join("ws");
    std::fs::create_dir_all(&workspace).unwrap();
    let png = workspace.join("probe-blue.png");
    if engine_id == "kimi" {
        image::RgbImage::from_pixel(64, 64, image::Rgb([0u8, 0, 255]))
            .save(&png)
            .unwrap();
    } else {
        std::fs::write(&png, BLUE_PNG).unwrap();
    }
    let (app, events) = build_app(&home);

    send_with_images(
        &app,
        engine_id,
        &workspace,
        &format!("run-image-{engine_id}"),
        "What color is this image? Reply with only the color name, no explanation.",
        vec![png.to_string_lossy().to_string()],
    )
    .await;

    let seen = wait_done(engine_id, &events, 1, "done of the image turn").await;
    let reply = text_of(&seen);
    println!("[{engine_id}] image reply: {reply}");
    assert!(
        reply.to_lowercase().contains("blue"),
        "{engine_id}: the model never saw the blue image: {reply}"
    );
    assert_drained(engine_id, &app, "the image turn");
}

#[tokio::test]
#[ignore = "needs an authenticated grok CLI, network and minutes"]
async fn grok_asks_and_accepts_the_answer() {
    live_ask("grok").await;
}

#[tokio::test]
#[ignore = "needs an authenticated codex CLI, network and minutes"]
async fn codex_asks_and_accepts_the_answer() {
    live_ask("codex").await;
}

#[tokio::test]
#[ignore = "needs an authenticated kimi CLI, network and minutes"]
async fn kimi_asks_and_accepts_the_answer() {
    live_ask("kimi").await;
}

#[tokio::test]
#[ignore = "needs an authenticated kimi CLI with K3-256k and network"]
async fn kimi_explicit_k3_256k_medium_official_channel() {
    let home = temp_dir("kimi-explicit-model");
    let workspace = home.join("ws");
    std::fs::create_dir_all(&workspace).unwrap();
    let (app, events) = build_app(&home);
    engine::send_message(
        app.state::<EngineHostState>(),
        "kimi".into(),
        workspace.to_string_lossy().into(),
        None,
        PROMPT.into(),
        Vec::new(),
        None,
        None,
        Some("kimi-code/k3-256k".into()),
        Some("medium".into()),
        Some("auto".into()),
        Some("__local_settings_json__".into()),
        Some("run-kimi-explicit-model".into()),
        None,
        None,
    )
    .await
    .unwrap();
    let seen = wait_for(
        &events,
        "explicit model question",
        |seen| count_kind(seen, "question") > 0 || count_kind(seen, "error") > 0,
        ASK_DEADLINE,
    )
    .await;
    assert_no_error("kimi", "explicit model question", &seen);
    let question = first_kind(&seen, "question").unwrap();
    let cards = question["data"]["input"]["questions"].as_array().unwrap();
    assert_eq!(cards.len(), 3);
    let answers: serde_json::Map<String, Value> = cards
        .iter()
        .map(|card| {
            let label = card["options"][0]["label"].clone();
            (
                card["question"].as_str().unwrap().into(),
                if card["multiSelect"] == true {
                    json!([label])
                } else {
                    label
                },
            )
        })
        .collect();
    engine::answer_question(
        app.state::<EngineHostState>(),
        "run-kimi-explicit-model".into(),
        question["data"]["requestId"].as_str().unwrap().into(),
        Some(json!(answers)),
    )
    .await
    .unwrap();
    let seen = wait_done("kimi", &events, 1, "explicit UI model and channel").await;
    let reply = text_of(&seen);
    for card in cards {
        assert!(
            reply.contains(label_stem(card["options"][0]["label"].as_str().unwrap())),
            "{reply}"
        );
    }
    assert_drained("kimi", &app, "explicit model");
}

#[tokio::test]
#[ignore = "needs an authenticated kimi CLI and network"]
async fn kimi_stale_granted_roots_do_not_block_new_session() {
    let home = temp_dir("kimi-stale-grants");
    let workspace = home.join("ws");
    let valid = home.join("valid-grant");
    let missing = home.join("deleted-grant");
    let file = home.join("not-a-directory");
    std::fs::create_dir_all(&workspace).unwrap();
    std::fs::create_dir_all(&valid).unwrap();
    std::fs::write(&file, "file").unwrap();
    let (app, events) = build_app(&home);
    let roots: Vec<String> = [&missing, &file, &valid]
        .iter()
        .map(|path| path.to_string_lossy().into_owned())
        .collect();
    for root in &roots {
        app.state::<EngineHostState>().db.add_granted_root(root).unwrap();
    }
    send(
        &app,
        "kimi",
        &workspace,
        None,
        "run-kimi-stale-grants",
        "Reply only with hello, without calling any tools",
    )
    .await;
    let seen = wait_done("kimi", &events, 1, "new session with stale grants").await;
    assert!(!text_of(&seen).trim().is_empty());
    let persisted = app.state::<EngineHostState>().db.granted_roots().unwrap();
    assert_eq!(persisted.len(), roots.len());
    assert!(roots.iter().all(|root| persisted.contains(root)));
    assert_drained("kimi", &app, "stale grants");
}

#[tokio::test]
#[ignore = "needs a locally configured kimi CLI"]
async fn kimi_invalid_model_exposes_the_setup_error() {
    let home = temp_dir("kimi-invalid-model");
    let workspace = home.join("ws");
    std::fs::create_dir_all(&workspace).unwrap();
    let (app, events) = build_app(&home);
    engine::send_message(
        app.state::<EngineHostState>(),
        "kimi".into(),
        workspace.to_string_lossy().into(),
        None,
        "do not run".into(),
        Vec::new(),
        None,
        None,
        Some("thock-nonexistent-model".into()),
        None,
        Some("auto".into()),
        Some("__local_settings_json__".into()),
        Some("run-kimi-invalid-model".into()),
        None,
        None,
    )
    .await
    .unwrap();
    let seen = wait_for(
        &events,
        "invalid model error",
        |seen| count_kind(seen, "error") > 0,
        ASK_DEADLINE,
    )
    .await;
    let error = first_kind(&seen, "error").unwrap();
    let message = error["data"].as_str().unwrap();
    assert!(message.contains("session/set_config_option"), "{message}");
    assert!(message.contains("thock-nonexistent-model"), "{message}");
    assert_drained("kimi", &app, "invalid model");
}

#[tokio::test]
#[ignore = "needs an authenticated kimi CLI, network and minutes"]
async fn kimi_resumes_a_conversation() {
    live_resume("kimi").await;
}

#[tokio::test]
#[ignore = "needs an authenticated kimi CLI, network and minutes"]
async fn kimi_sends_an_image() {
    live_image("kimi").await;
}

#[tokio::test]
#[ignore = "needs an authenticated kimi CLI, network and minutes"]
async fn kimi_stop_settles_a_pending_question() {
    let engine_id = "kimi";
    let home = temp_dir("pending-question-interrupt-kimi");
    let workspace = home.join("ws");
    std::fs::create_dir_all(&workspace).unwrap();
    let (app, events) = build_app(&home);
    let run_id = "run-pending-question-interrupt-kimi";

    send(&app, engine_id, &workspace, None, run_id, PROMPT).await;
    let seen = wait_for(
        &events,
        "pending question before Stop",
        |seen| count_kind(seen, "question") > 0 || count_kind(seen, "error") > 0,
        ASK_DEADLINE,
    )
    .await;
    assert_no_error(engine_id, "before Stop on a pending question", &seen);
    assert_eq!(count_kind(&seen, "done"), 0);

    let killed = engine::interrupt_run(app.state::<EngineHostState>(), run_id.to_string())
        .await
        .unwrap_or_else(|error| panic!("{engine_id}: interrupt_run failed: {error}"));
    assert!(killed, "{engine_id}: pending question run was already gone");

    let seen = wait_for(
        &events,
        "settle after Stop on a pending question",
        |seen| count_kind(seen, "done") > 0 || count_kind(seen, "error") > 0,
        INTERRUPT_DEADLINE,
    )
    .await;
    assert_no_error(engine_id, "after Stop on a pending question", &seen);
    assert_eq!(count_kind(&seen, "done"), 1);
    assert_drained(engine_id, &app, "Stop on a pending question");
}

#[tokio::test]
#[ignore = "needs an authenticated kimi CLI, network and minutes"]
async fn kimi_dismisses_a_pending_question() {
    let engine_id = "kimi";
    let home = temp_dir("pending-question-dismiss-kimi");
    let workspace = home.join("ws");
    std::fs::create_dir_all(&workspace).unwrap();
    let (app, events) = build_app(&home);
    let run_id = "run-pending-question-dismiss-kimi";

    send(&app, engine_id, &workspace, None, run_id, PROMPT).await;
    let seen = wait_for(
        &events,
        "pending question before dismissal",
        |seen| count_kind(seen, "question") > 0 || count_kind(seen, "error") > 0,
        ASK_DEADLINE,
    )
    .await;
    assert_no_error(engine_id, "before dismissing a pending question", &seen);
    assert_eq!(count_kind(&seen, "done"), 0);
    let question = first_kind(&seen, "question").expect("question event");

    engine::answer_question(
        app.state::<EngineHostState>(),
        run_id.to_string(),
        question["data"]["requestId"]
            .as_str()
            .unwrap_or_else(|| panic!("{engine_id}: question event has no requestId: {question}"))
            .to_string(),
        None,
    )
    .await
    .unwrap_or_else(|error| panic!("{engine_id}: dismissing question failed: {error}"));

    let seen = wait_done(engine_id, &events, 1, "done after dismissal").await;
    assert_eq!(count_kind(&seen, "done"), 1);
    assert_drained(engine_id, &app, "dismissal of a pending question");
}

#[tokio::test]
#[ignore = "needs an authenticated grok CLI, network and minutes"]
async fn grok_resumes_a_conversation() {
    live_resume("grok").await;
}

#[tokio::test]
#[ignore = "needs an authenticated codex CLI, network and minutes"]
async fn codex_resumes_a_conversation() {
    live_resume("codex").await;
}

#[tokio::test]
#[ignore = "needs an authenticated grok CLI, network and minutes"]
async fn grok_stop_settles_the_turn() {
    live_interrupt("grok").await;
}

#[tokio::test]
#[ignore = "needs an authenticated codex CLI, network and minutes"]
async fn codex_stop_settles_the_turn() {
    live_interrupt("codex").await;
}

#[tokio::test]
#[ignore = "needs an authenticated grok CLI, network and minutes"]
async fn grok_sends_an_image() {
    live_image("grok").await;
}

#[tokio::test]
#[ignore = "needs an authenticated codex CLI, network and minutes"]
async fn codex_sends_an_image() {
    live_image("codex").await;
}

/// A message handed over while a command runs: the turn is not stopped, the
/// model reads it before it finishes, and the turn still ends exactly once.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs an authenticated claude CLI and network"]
async fn claude_reads_a_message_sent_while_it_works() {
    let home = temp_dir("claude-steer");
    let (app, events) = build_app(&home);
    engine::send_message(
        app.state::<EngineHostState>(),
        "claude".into(),
        home.to_string_lossy().into_owned(),
        None,
        "Run exactly this shell command in the foreground: sleep 12 && echo finished > proof.txt . \
         Then reply with one short line."
            .into(),
        Vec::new(),
        None,
        None,
        Some("haiku".into()),
        None,
        Some("bypass".into()),
        None,
        Some("steer".into()),
        None,
        None,
    )
    .await
    .unwrap();
    let seen = wait_for(&events, "tool call", |seen| {
        seen.iter().any(|e| e["data"]["role"] == "tool")
    }, ASK_DEADLINE).await;
    let session = seen
        .iter()
        .rev()
        .find_map(|e| e["sessionId"].as_str())
        .expect("session id")
        .to_string();
    let id = "6f1f6a2e-0a43-4c0e-9d5e-2f7f0c1b7a11";
    engine::steer_session(
        app.state(),
        "claude".into(),
        home.to_string_lossy().into_owned(),
        session,
        id.into(),
        "Also include the word PAPAYA in your reply.".into(),
        Vec::new(),
    )
    .await
    .unwrap();
    let done = wait_done("claude", &events, 1, "the only end").await;
    // Room for a second end that must not come.
    tokio::time::sleep(std::time::Duration::from_secs(5)).await;
    let all = snapshot(&events);
    println!("kinds: {:?}\ntext: {}", kinds(&all), text_of(&all));
    let steered = done.iter().position(|e| e["kind"] == "steered").expect("message read");
    let end = done.iter().position(|e| e["kind"] == "done").unwrap();
    assert!(steered < end);
    assert_eq!(done[steered]["data"]["id"], id);
    assert_eq!(count_kind(&all, "steered"), 1);
    assert_eq!(count_kind(&all, "done"), 1);
    assert!(text_of(&all).contains("PAPAYA"), "{}", text_of(&all));
    assert_eq!(std::fs::read_to_string(home.join("proof.txt")).unwrap().trim(), "finished");
    app.state::<EngineHostState>().processes.kill_all();
    let _ = std::fs::remove_dir_all(&home);
}

/// Stopping one sub-agent: it reports as an agent of this chat, ends as
/// "stopped", and the turn goes on to its own end.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs an authenticated claude CLI and network"]
async fn claude_goes_on_after_one_agent_is_stopped() {
    let home = temp_dir("claude-agent-stop");
    let (app, events) = build_app(&home);
    engine::send_message(
        app.state::<EngineHostState>(),
        "claude".into(),
        home.to_string_lossy().into_owned(),
        None,
        "Start one general-purpose sub-agent whose whole task is to run the shell command \
         `sleep 100` in the foreground and then say hello. Whatever happens to it, do not start \
         another: reply with the single word FINISHED."
            .into(),
        Vec::new(),
        None,
        None,
        Some("haiku".into()),
        None,
        Some("bypass".into()),
        None,
        Some("agent-stop".into()),
        None,
        None,
    )
    .await
    .unwrap();
    // Its first command is running.
    let seen = wait_for(&events, "agent step", |seen| {
        seen.iter().any(|e| e["kind"] == "task_step" && e["data"]["step"]["type"] == "tool")
    }, ASK_DEADLINE).await;
    let agent = seen
        .iter()
        .find(|e| e["kind"] == "task" && e["data"]["type"] == "agent")
        .expect("agent reported");
    let id = agent["data"]["id"].as_str().unwrap().to_string();
    engine::stop_task(app.state(), "agent-stop".into(), id.clone()).await.unwrap();
    let stopped = |seen: &[Value]| {
        seen.iter().any(|e| e["kind"] == "task" && e["data"]["id"] == id.as_str() && e["data"]["status"] == "stopped")
    };
    wait_for(&events, "agent stopped", |seen| stopped(seen), ASK_DEADLINE).await;
    let done = wait_done("claude", &events, 1, "the turn's own end").await;
    println!("kinds: {:?}\ntext: {}", kinds(&done), text_of(&done));
    assert!(text_of(&done).contains("FINISHED"), "{}", text_of(&done));
    assert!(engine::stop_task(app.state(), "agent-stop".into(), id.clone()).await.is_err());
    app.state::<EngineHostState>().processes.kill_all();
    let _ = std::fs::remove_dir_all(&home);
}
