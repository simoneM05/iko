//! `/compact` against a scripted `opencode serve`, on both API generations.
use std::sync::Mutex as StdMutex;

use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

use super::*;
use crate::engine::ProcessRegistry;
use crate::event_sink::{Emit, EventSink};

type Requests = Arc<StdMutex<Vec<(String, String)>>>;

async fn read_request(socket: &mut TcpStream) -> (String, String) {
    let mut head = Vec::new();
    let mut byte = [0u8; 1];
    while !head.ends_with(b"\r\n\r\n") {
        if socket.read(&mut byte).await.unwrap_or(0) == 0 {
            break;
        }
        head.push(byte[0]);
    }
    let head = String::from_utf8_lossy(&head).to_string();
    let length = head
        .lines()
        .filter_map(|line| line.split_once(':'))
        .find(|(name, _)| name.eq_ignore_ascii_case("content-length"))
        .and_then(|(_, value)| value.trim().parse().ok())
        .unwrap_or(0);
    let mut body = vec![0u8; length];
    let _ = socket.read_exact(&mut body).await;
    let line = head.lines().next().unwrap_or("");
    let path = line.split(' ').take(2).collect::<Vec<_>>().join(" ");
    let path = path.split('?').next().unwrap_or("").to_string();
    (path, String::from_utf8_lossy(&body).to_string())
}

async fn respond(socket: &mut TcpStream, status: &str, body: &str) {
    let _ = socket
        .write_all(
            format!(
                "HTTP/1.1 {status}\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                body.len()
            )
            .as_bytes(),
        )
        .await;
}

/// Frames sent when the compaction is asked for, then the status and body of
/// its answer. `hold` never answers, like a summary still being written.
struct Script {
    frames: Vec<Value>,
    status: &'static str,
    body: &'static str,
    hold: bool,
}

async fn serve(script: Script) -> (ServerHandle, Requests, tokio::task::JoinHandle<()>, u16) {
    let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let requests: Requests = Arc::default();
    let seen = Arc::clone(&requests);
    let task = tokio::spawn(async move {
        let mut stream = None;
        let mut held = Vec::new();
        let mut tools = "{}";
        loop {
            let (mut socket, _) = listener.accept().await.unwrap();
            let (path, body) = read_request(&mut socket).await;
            seen.lock().unwrap().push((path.clone(), body));
            if path == "GET /event" || path == "GET /api/event" {
                let _ = socket
                    .write_all(b"HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ntransfer-encoding: chunked\r\n\r\n")
                    .await;
                stream = Some(socket);
            } else if path.ends_with("/summarize") || path.ends_with("/compact") {
                let sse: &mut TcpStream = stream.as_mut().expect("stream is live before the request");
                for frame in &script.frames {
                    let data = format!("data: {frame}\n\n");
                    let _ = sse
                        .write_all(format!("{:x}\r\n{data}\r\n", data.len()).as_bytes())
                        .await;
                }
                if script.hold {
                    held.push(socket);
                } else {
                    respond(&mut socket, script.status, script.body).await;
                }
            } else if path.ends_with(" /mcp") {
                if path.starts_with("POST") {
                    tools = r#"{"kitsubi-app":{"status":"connected"}}"#;
                }
                respond(&mut socket, "200 OK", tools).await;
            } else if path == "DELETE /as-if-restarted" {
                tools = "{}";
                respond(&mut socket, "200 OK", "{}").await;
            } else if path == "GET /global/health" {
                respond(&mut socket, "200 OK", r#"{"healthy":true,"version":"mock"}"#).await;
            } else if path.ends_with("/message") {
                respond(
                    &mut socket,
                    "200 OK",
                    r#"[{"info":{"role":"assistant","providerID":"old","modelID":"first"}},{"info":{"role":"assistant","providerID":"acme","modelID":"last"}},{"info":{"role":"user"}}]"#,
                )
                .await;
            } else {
                respond(&mut socket, "200 OK", "{}").await;
            }
        }
    });
    let handle = ServerHandle::from_json(&json!({
        "origin": format!("http://127.0.0.1:{port}"),
        "auth": null,
        "api": "v1",
    }))
    .unwrap();
    (handle, requests, task, port)
}

fn request(session_id: Option<&str>, model: Option<&str>) -> SendRequest {
    SendRequest {
        session_id: session_id.map(str::to_string),
        workspace: std::env::temp_dir(),
        prompt: "/compact".to_string(),
        prompt_contributions: Vec::new(),
        native_compact: true,
        images: Vec::new(),
        model: model.map(str::to_string),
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

/// The compaction alone, on a server of the given generation.
async fn run(
    api: ApiFlavor,
    script: Script,
    model: Option<&str>,
    killed: bool,
) -> (Result<(), String>, Vec<(String, String)>) {
    let (mut handle, requests, task, _) = serve(script).await;
    handle.api = api;
    let (mut events, ready) = spawn_event_stream(&handle, "/tmp", "ses_1".to_string());
    assert_eq!(ready.await, Ok(true));
    let stopped = AtomicBool::new(false);
    let asked = request(Some("ses_1"), model);
    let turn = compact(&asked, &handle, "/tmp", "ses_1", &mut events, &stopped, COMPACT_TIMEOUT);
    // The stop comes once the server has the request, as when someone presses it.
    let stop = async {
        if killed {
            while !requests.lock().unwrap().iter().any(|(path, _)| path.ends_with("/summarize")) {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
            stopped.store(true, Ordering::SeqCst);
        }
    };
    let (result, ()) = tokio::time::timeout(Duration::from_secs(10), async { tokio::join!(turn, stop) })
        .await
    .expect("a compaction must settle");
    task.abort();
    let requests = requests.lock().unwrap().clone();
    (result, requests)
}

fn v1(kind: &str, extra: Value) -> Value {
    let mut properties = extra;
    properties["sessionID"] = json!("ses_1");
    json!({ "type": kind, "properties": properties })
}

fn v2(kind: &str, extra: Value) -> Value {
    let mut data = extra;
    data["sessionID"] = json!("ses_1");
    json!({ "type": kind, "data": data })
}

fn script(frames: Vec<Value>) -> Script {
    Script { frames, status: "200 OK", body: "true", hold: false }
}

fn body_of(requests: &[(String, String)], path: &str) -> Value {
    let (_, body) = requests
        .iter()
        .find(|(seen, _)| seen == path)
        .unwrap_or_else(|| panic!("no {path} in {requests:?}"));
    serde_json::from_str(body).unwrap()
}

#[tokio::test]
async fn v1_summarizes_with_the_model_of_the_conversation() {
    let idle = || vec![v1("session.status", json!({ "status": { "type": "idle" } }))];
    let (result, seen) = run(ApiFlavor::V1, script(idle()), Some("acme/big/one"), false).await;
    assert_eq!(result, Ok(()));
    assert_eq!(
        body_of(&seen, "POST /session/ses_1/summarize"),
        json!({ "providerID": "acme", "modelID": "big/one" })
    );
    // No model picked: the one that answered last.
    let (result, seen) = run(ApiFlavor::V1, script(idle()), None, false).await;
    assert_eq!(result, Ok(()));
    assert_eq!(
        body_of(&seen, "POST /session/ses_1/summarize"),
        json!({ "providerID": "acme", "modelID": "last" })
    );
}

#[tokio::test]
async fn v1_failures_are_errors() {
    let refused = Script { frames: vec![], status: "400 Bad Request", body: "no", hold: false };
    let (result, _) = run(ApiFlavor::V1, refused, Some("a/b"), false).await;
    assert!(result.unwrap_err().contains("400"));
    // The route answers true even when the model turned the summary down.
    let failed = script(vec![v1(
        "session.error",
        json!({ "error": { "name": "APIError", "data": { "message": "quota" } } }),
    )]);
    let (result, _) = run(ApiFlavor::V1, failed, Some("a/b"), false).await;
    assert_eq!(result, Err("quota".to_string()));
}

#[tokio::test]
async fn v2_waits_for_the_stream_to_say_how_it_ended() {
    let (result, seen) = run(
        ApiFlavor::V2,
        script(vec![
            v2("session.compaction.started", json!({ "reason": "manual" })),
            v2("session.compaction.delta", json!({ "text": "sum" })),
            v2("session.compaction.ended", json!({ "reason": "manual", "text": "sum" })),
        ]),
        None,
        false,
    )
    .await;
    assert_eq!(result, Ok(()));
    assert_eq!(body_of(&seen, "POST /api/session/ses_1/compact"), json!({}));
    let failed = script(vec![v2("session.compaction.failed", json!({ "error": { "message": "too big" } }))]);
    let (result, _) = run(ApiFlavor::V2, failed, None, false).await;
    assert_eq!(result, Err("too big".to_string()));
    let quiet = script(vec![v2("session.idle", json!({}))]);
    let (result, _) = run(ApiFlavor::V2, quiet, None, false).await;
    assert!(result.unwrap_err().contains("without summing"));
}

#[tokio::test]
async fn a_stop_interrupts_the_summary() {
    let held = Script { frames: vec![], status: "", body: "", hold: true };
    let (result, seen) = run(ApiFlavor::V1, held, Some("a/b"), true).await;
    assert_eq!(result, Ok(()));
    assert!(seen.iter().any(|(path, _)| path == "POST /session/ses_1/abort"), "{seen:?}");
}

/// Nobody answers: the wait ends, and the server is told to stop as well.
#[tokio::test]
async fn a_summary_that_never_ends_is_interrupted() {
    for (api, stop) in [
        (ApiFlavor::V1, "POST /session/ses_1/abort"),
        (ApiFlavor::V2, "POST /api/session/ses_1/interrupt"),
    ] {
        // v2 answers at once and then says nothing more.
        let hold = api == ApiFlavor::V1;
        let (mut handle, requests, task, _) = serve(Script { hold, ..script(vec![]) }).await;
        handle.api = api;
        let (mut events, ready) = spawn_event_stream(&handle, "/tmp", "ses_1".to_string());
        assert_eq!(ready.await, Ok(true));
        let result = compact(
            &request(Some("ses_1"), Some("a/b")),
            &handle,
            "/tmp",
            "ses_1",
            &mut events,
            &AtomicBool::new(false),
            Duration::from_millis(300),
        )
        .await;
        task.abort();
        assert!(result.unwrap_err().contains("did not sum"));
        let seen = requests.lock().unwrap().clone();
        assert!(seen.iter().any(|(path, _)| path == stop), "{seen:?}");
    }
}

/// The idle of the turn before says nothing about this compaction.
#[tokio::test]
async fn frames_from_before_the_request_do_not_end_it() {
    let (mut handle, _, task, _) = serve(script(vec![])).await;
    handle.api = ApiFlavor::V2;
    let (_stream, ready) = spawn_event_stream(&handle, "/tmp", "ses_1".to_string());
    assert_eq!(ready.await, Ok(true));
    let (frames, mut events) = mpsc::channel(4);
    frames.send(v2("session.idle", json!({}))).await.unwrap();
    let asked = request(Some("ses_1"), None);
    let stopped = AtomicBool::new(false);
    let turn = compact(&asked, &handle, "/tmp", "ses_1", &mut events, &stopped, COMPACT_TIMEOUT);
    let end = async {
        tokio::time::sleep(Duration::from_millis(200)).await;
        frames.send(v2("session.compaction.ended", json!({}))).await.unwrap();
    };
    let (result, ()) = tokio::join!(turn, end);
    task.abort();
    assert_eq!(result, Ok(()));
}

struct Collected(StdMutex<Vec<String>>);
impl Emit for Collected {
    fn emit_json(&self, _name: &str, raw_json: &str) {
        self.0.lock().unwrap().push(raw_json.to_string());
    }
}

/// The whole turn: the summary's text and token count stay out of the chat.
#[tokio::test]
async fn nothing_of_the_summary_reaches_the_conversation() {
    let (_, seen, task, port) = serve(script(vec![
        v1("message.part.delta", json!({ "messageID": "m", "partID": "p", "delta": "SUMMARY" })),
        v1("message.updated", json!({ "info": { "role": "assistant", "tokens": { "input": 180000 } } })),
        v1("session.status", json!({ "status": { "type": "idle" } })),
    ]))
    .await;
    let run = |session: Option<&str>| {
        let emitter = Arc::new(Collected(StdMutex::default()));
        let core = TurnCore {
            sink: EventSink::new(emitter.clone()),
            registry: Arc::new(ProcessRegistry::default()),
            engine_id: "opencode".to_string(),
            run_id: "oc-compact".to_string(),
            plans: None,
            followup: None,
        };
        let turn = run_server_turn_with_probe_port(
            core,
            request(session, Some("acme/big")),
            "opencode".to_string(),
            Arc::new(OpencodeServerState::default()),
            Arc::new(AtomicBool::new(false)),
            4_000_000_301,
            port,
        );
        async move {
            turn.await;
            let out = emitter.0.lock().unwrap().join("\n");
            out
        }
    };
    let out = run(Some("ses_1")).await;
    assert!(out.contains(r#""done""#), "{out}");
    assert!(!out.contains("SUMMARY") && !out.contains("180000"), "{out}");
    let before = seen.lock().unwrap().len();
    let out = run(None).await;
    assert!(out.contains("nothing to sum up"), "{out}");
    assert_eq!(seen.lock().unwrap().len(), before, "an empty chat asks the server nothing");
    task.abort();
}

/// The tools for Kitsubi's window: added to the running server, once per folder.
#[tokio::test]
async fn the_app_tools_are_added_once_for_each_folder() {
    let (server, requests, task, _) = serve(Script { frames: Vec::new(), status: "200 OK", body: "true", hold: false }).await;
    let mut v2 = server.clone();
    v2.api = opencode_server::ApiFlavor::V2;
    let app = thock_engine_api::app_mcp::server(std::path::Path::new("/w")).unwrap();
    for directory in ["/w", "/w", "/other"] {
        opencode_server::mount_app(&server, directory, &app).await.unwrap();
    }
    opencode_server::mount_app(&v2, "/v2", &app).await.unwrap();
    // The user's own server started again on the same port: they went with it.
    server.delete("/as-if-restarted", "/w").await.unwrap();
    opencode_server::mount_app(&server, "/w", &app).await.unwrap();
    task.abort();
    let requests = requests.lock().unwrap().clone();
    let requests: Vec<_> = requests.into_iter().filter(|(path, _)| path.starts_with('P')).collect();
    let paths: Vec<_> = requests.iter().map(|(path, _)| path.as_str()).collect();
    assert_eq!(paths, ["POST /mcp", "POST /mcp", "PUT /api/experimental/mcp/kitsubi-app", "POST /mcp"]);
    let body: Value = serde_json::from_str(&requests[0].1).unwrap();
    assert_eq!(body["name"], "kitsubi-app");
    assert_eq!(body["config"]["command"].as_array().unwrap()[1..], ["--app-mcp", "--workspace", "/w"]);
    let body: Value = serde_json::from_str(&requests[2].1).unwrap();
    assert_eq!(body["type"], "local");
}
