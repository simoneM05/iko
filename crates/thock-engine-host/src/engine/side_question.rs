//! `/btw`: a question about a conversation that does not become part of it.
//!
//! Claude Code answers the `side_question` control request with what the
//! conversation already holds, without tools, and stores nothing. The other
//! engines have no such request, and neither has a chat with nothing stored
//! yet: there a turn of its own reads the conversation (`aside_turn.rs`).
//!
//! Claude is asked on the pipe of the process the conversation already has: the
//! reply being written goes on, and the model finds the conversation in its
//! cache. Without one, a short-lived `claude` resumes the stored session
//! without writing to it. `side_question` is not in the CLI's documentation:
//! one that does not know it answers with an error, told apart here.

use super::aside_turn;
use super::claude_context::{cancellable, open, ContextTarget};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;
use thock_engine_api::registry::{ChildEntry, ProcessRegistry};
use tokio::io::AsyncWriteExt;
use tokio::sync::oneshot;

const BUDGET: Duration = Duration::from_secs(120);
const ID_PREFIX: &str = "kitsubi-btw-";
/// This CLI does not know the request.
const UNSUPPORTED: &str = "unsupported";

/// An earlier question of the same panel: no engine remembers it.
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Exchange {
    pub question: String,
    pub response: String,
}

type Answer = Result<String, String>;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Aside {
    pub engine: String,
    pub effort: Option<String>,
    pub question: String,
    pub history: Vec<Exchange>,
    /// What was said so far, in words, for whoever cannot read the
    /// conversation itself.
    pub conversation: String,
}

/// Questions written to a live process, by request id, with the pid that owes
/// the answer: its run id changes when it takes another turn.
static WAITING: LazyLock<Mutex<HashMap<String, (u32, oneshot::Sender<Answer>)>>> =
    LazyLock::new(Default::default);

fn waiting() -> std::sync::MutexGuard<'static, HashMap<String, (u32, oneshot::Sender<Answer>)>> {
    WAITING.lock().unwrap_or_else(|e| e.into_inner())
}

/// Forgets the question however the wait ends.
struct Pending(String);

impl Drop for Pending {
    fn drop(&mut self) {
        waiting().remove(&self.0);
    }
}

fn request(question: &str, history: &[Exchange]) -> Value {
    let mut request = json!({ "subtype": "side_question", "question": question });
    if !history.is_empty() {
        request["history"] = json!(history);
    }
    request
}

/// The CLI wraps the text once more: `response.response`.
fn text_of(answer: &Value) -> Answer {
    match answer["response"].as_str().map(str::trim) {
        Some(text) if !text.is_empty() => Ok(text.to_string()),
        _ => Err("the model gave no answer".into()),
    }
}

fn refusal(error: &str) -> String {
    if error.contains("Unsupported control request") {
        return UNSUPPORTED.into();
    }
    error.to_string()
}

/// Sees every output line of a Claude process, also between two turns.
pub(super) fn follow(line: &str) {
    // Cheap test first: this sees every line of the stream.
    if !line.contains(ID_PREFIX) {
        return;
    }
    let Ok(value) = serde_json::from_str::<Value>(line) else { return };
    if value["type"] != "control_response" {
        return;
    }
    let response = &value["response"];
    let Some((_, sender)) = response["request_id"].as_str().and_then(|id| waiting().remove(id)) else {
        return;
    };
    let _ = sender.send(if response["subtype"] == "error" {
        Err(refusal(response["error"].as_str().unwrap_or("refused by the CLI")))
    } else {
        text_of(&response["response"])
    });
}

/// The process is gone: whoever still waits for it is told at once.
pub(super) fn process_ended(pid: u32) {
    waiting().retain(|_, (owner, _)| *owner != pid);
}

/// The process of this conversation: at work, or parked for its next message.
fn live_process(registry: &ProcessRegistry, session_id: &str) -> Option<ChildEntry> {
    registry.get(session_id).or_else(|| {
        let idle = registry.4.lock().unwrap_or_else(|e| e.into_inner());
        idle.get(session_id).filter(|parked| parked.resume.is_some()).map(|parked| parked.entry.clone())
    })
}

/// `None`: there is no process to ask, or it ended without an answer.
async fn ask_live(
    registry: &ProcessRegistry,
    session_id: &str,
    question: &str,
    history: &[Exchange],
) -> Option<Answer> {
    let entry = live_process(registry, session_id)?;
    let stdin = entry.stdin?;
    let id = format!("{ID_PREFIX}{}", uuid::Uuid::new_v4());
    let (sender, answer) = oneshot::channel();
    waiting().insert(id.clone(), (entry.pid, sender));
    let _pending = Pending(id.clone());
    let line = json!({ "type": "control_request", "request_id": id, "request": request(question, history) });
    {
        let mut guard = stdin.lock().await;
        let pipe = guard.as_mut()?;
        pipe.write_all(format!("{line}\n").as_bytes()).await.ok()?;
        pipe.flush().await.ok()?;
    }
    answer.await.ok()
}

async fn ask_stored(
    db: Arc<crate::db::Db>,
    target: ContextTarget,
    question: &str,
    history: &[Exchange],
) -> Answer {
    let (mut session, _) = open(db, target, String::new(), true).await?;
    let answer = session.ask(request(question, history)).await.map_err(|error| refusal(&error));
    tauri::async_runtime::spawn(session.finish());
    text_of(&answer?)
}

/// Only when the user asks. `context_summary_cancel` with the same id stops
/// the wait. Errors: `cancelled`, `the model took too long`,
/// `aside_turn::USED_A_TOOL`, or the reason in words.
#[tauri::command]
pub async fn side_question(
    db: tauri::State<'_, Arc<crate::db::Db>>,
    state: tauri::State<'_, crate::EngineHostState>,
    target: ContextTarget,
    aside: Aside,
    request_id: String,
) -> Result<String, String> {
    if aside.question.trim().is_empty() {
        return Err("no question".into());
    }
    let db = Arc::clone(&db);
    let answer = async {
        let stored = target.session_id.clone().filter(|id| !id.trim().is_empty());
        if let Some(session_id) = stored.filter(|_| aside.engine == "claude") {
            let answer = match ask_live(&state.processes, &session_id, &aside.question, &aside.history).await {
                Some(answer) => answer,
                None => ask_stored(db, target.clone(), &aside.question, &aside.history).await,
            };
            if answer != Err(UNSUPPORTED.to_string()) {
                return answer;
            }
        }
        aside_turn::ask(&state, &target, &aside).await
    };
    cancellable(request_id, BUDGET, answer).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn answer(id: &str, response: Value) -> String {
        json!({ "type": "control_response", "response": { "subtype": "success", "request_id": id, "response": response } })
            .to_string()
    }

    fn wait_for(id: &str, pid: u32) -> oneshot::Receiver<Answer> {
        let (sender, receiver) = oneshot::channel();
        waiting().insert(id.into(), (pid, sender));
        receiver
    }

    #[test]
    fn earlier_questions_ride_along_only_when_there_are_some() {
        assert_eq!(request("why?", &[]), json!({ "subtype": "side_question", "question": "why?" }));
        let before = [Exchange { question: "a".into(), response: "b".into() }];
        assert_eq!(request("why?", &before)["history"], json!([{ "question": "a", "response": "b" }]));
    }

    #[tokio::test]
    async fn an_answer_reaches_its_own_question_only() {
        let first = wait_for("kitsubi-btw-t1", 71);
        let mut second = wait_for("kitsubi-btw-t2", 71);
        // What the CLI prints before, and somebody else's answer.
        follow(r#"{"type":"system","subtype":"control_request_progress","request_id":"kitsubi-btw-t1","status":"started"}"#);
        follow(&answer("kitsubi-mcp-status", json!({ "response": "no" })));
        follow(&answer("kitsubi-btw-t1", json!({ "response": " ZEBRA ", "synthetic": false })));
        assert_eq!(first.await.unwrap(), Ok("ZEBRA".into()));
        assert!(second.try_recv().is_err());
        waiting().remove("kitsubi-btw-t2");
    }

    #[tokio::test]
    async fn an_old_cli_an_error_and_an_empty_answer_are_told_apart() {
        let refused = |id: &str, error: &str| {
            json!({ "type": "control_response", "response": { "subtype": "error", "request_id": id, "error": error } }).to_string()
        };
        let old = wait_for("kitsubi-btw-t3", 72);
        follow(&refused("kitsubi-btw-t3", "Unsupported control request subtype: side_question"));
        assert_eq!(old.await.unwrap(), Err("unsupported".into()));
        let limit = wait_for("kitsubi-btw-t4", 72);
        follow(&refused("kitsubi-btw-t4", "usage limit reached"));
        assert_eq!(limit.await.unwrap(), Err("usage limit reached".into()));
        let empty = wait_for("kitsubi-btw-t5", 72);
        follow(&answer("kitsubi-btw-t5", json!({ "response": null })));
        assert!(empty.await.unwrap().is_err());
    }

    #[tokio::test]
    async fn a_process_that_ends_lets_go_of_its_questions() {
        let gone = wait_for("kitsubi-btw-t6", 73);
        let mut other = wait_for("kitsubi-btw-t7", 74);
        process_ended(73);
        assert!(gone.await.is_err());
        assert!(matches!(other.try_recv(), Err(oneshot::error::TryRecvError::Empty)));
        drop(Pending("kitsubi-btw-t7".into()));
        assert!(!waiting().contains_key("kitsubi-btw-t7"));
    }

    #[tokio::test]
    async fn without_a_process_nothing_is_asked_live() {
        assert!(ask_live(&ProcessRegistry::default(), "s-none", "why?", &[]).await.is_none());
    }

    /// Against the installed CLI and account, one short answer of Haiku:
    /// `THOCK_LIVE_SESSION=… THOCK_LIVE_WS=… cargo test -p thock-engine-host live_side_question -- --ignored --nocapture`.
    #[ignore]
    #[tokio::test]
    async fn live_side_question() {
        let id = std::env::var("THOCK_LIVE_SESSION").unwrap();
        let stored = thock_engine_claude::claude_reuse::transcript(&id).unwrap();
        let before = std::fs::read(&stored).unwrap();
        let dir = std::env::temp_dir().join(format!("kitsubi-btw-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let db = Arc::new(crate::db::Db::open_at(&dir.join("live.db")).unwrap());
        let target = ContextTarget {
            workspace_path: std::env::var("THOCK_LIVE_WS").unwrap(),
            session_id: Some(id),
            model: Some("haiku".into()),
            provider_id: None,
            context_off: Default::default(),
        };
        let history = [Exchange { question: "What is 17+4?".into(), response: "21".into() }];
        let told = ask_stored(db, target, "What did I ask just before, and what was said first in the chat?", &history)
            .await
            .unwrap();
        eprintln!("{told}");
        std::fs::remove_dir_all(dir).unwrap();
        assert_eq!(std::fs::read(&stored).unwrap(), before, "the conversation is left as it was");
    }
}
