//! The conversation on disk: `~/.kitsubi/local-sessions/<id>.jsonl`.
//!
//! The first line names the folder the chat belongs to; every other line is one
//! message, in the shape thock-history already reads for MiniMax. Lines are
//! only appended, so a crash loses at most the one being written.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::{json, Value};

use crate::stream::ToolCall;

pub const DIR: &str = "local-sessions";

pub struct Session {
    pub id: String,
    /// None: this turn leaves no trace (a turn without tools, asked by the app).
    path: Option<PathBuf>,
    /// File list at the start of the chat. Kept as it was: a different text at
    /// the top would make the model read the whole conversation again.
    pub overview: String,
    /// Messages in the shape of the file.
    messages: Vec<Value>,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

/// The id becomes a file name: only what `new` makes.
fn valid_id(id: &str) -> bool {
    uuid::Uuid::parse_str(id).is_ok_and(|parsed| parsed.hyphenated().to_string() == id)
}

impl Session {
    pub fn unsaved() -> Self {
        Self {
            id: uuid::Uuid::new_v4().to_string(),
            path: None,
            overview: String::new(),
            messages: Vec::new(),
        }
    }

    /// Go on with a chat; `None` when it is not there any more.
    pub fn resume(id: &str) -> Option<Self> {
        if !valid_id(id) {
            return None;
        }
        let path = thock_core::paths::app_home().join(DIR).join(format!("{id}.jsonl"));
        let content = std::fs::read(&path).ok()?;
        let mut overview = String::new();
        let mut messages = Vec::new();
        for line in String::from_utf8_lossy(&content).lines() {
            // A line cut by a crash is skipped, the others still count.
            let Ok(value) = serde_json::from_str::<Value>(line) else { continue };
            if value["type"] == "session" {
                overview = value["overview"].as_str().unwrap_or_default().to_string();
            } else if value["message"].is_object() {
                messages.push(value["message"].clone());
            }
        }
        // The next line must not continue a broken one.
        if !content.is_empty() && !content.ends_with(b"\n") {
            append(&path, "\n").ok()?;
        }
        Some(Self { id: id.to_string(), path: Some(path), overview, messages })
    }

    pub fn create(workspace: &Path, overview: String) -> Result<Self, String> {
        let dir = thock_core::paths::app_home().join(DIR);
        std::fs::create_dir_all(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
        let id = uuid::Uuid::new_v4().to_string();
        let path = dir.join(format!("{id}.jsonl"));
        let header = json!({
            "type": "session",
            "id": id,
            "cwd": workspace.to_string_lossy(),
            "timestamp": now_ms(),
            "overview": overview,
        });
        append(&path, &format!("{header}\n")).map_err(|e| format!("{}: {e}", path.display()))?;
        Ok(Self { id, path: Some(path), overview, messages: Vec::new() })
    }

    fn push(&mut self, mut message: Value) -> Result<(), String> {
        message["timestamp"] = json!(now_ms());
        if let Some(path) = &self.path {
            let line = json!({ "message": message });
            append(path, &format!("{line}\n")).map_err(|e| format!("The chat could not be saved: {e}"))?;
        }
        self.messages.push(message);
        Ok(())
    }

    pub fn user(&mut self, text: &str) -> Result<(), String> {
        self.push(json!({ "role": "user", "content": [{ "type": "text", "text": text }] }))
    }

    pub fn assistant(
        &mut self,
        model: &str,
        thinking: &str,
        text: &str,
        calls: &[(ToolCall, Value)],
        tokens: (u64, u64),
    ) -> Result<(), String> {
        let mut content = Vec::new();
        if !thinking.trim().is_empty() {
            content.push(json!({ "type": "thinking", "thinking": thinking }));
        }
        if !text.is_empty() {
            content.push(json!({ "type": "text", "text": text }));
        }
        for (call, arguments) in calls {
            content.push(json!({ "type": "toolCall", "id": call.id, "name": call.name, "arguments": arguments }));
        }
        if content.is_empty() {
            return Ok(());
        }
        let mut message = json!({ "role": "assistant", "content": content, "model": model });
        if tokens.0 > 0 {
            message["usage"] = json!({ "input": tokens.0, "output": tokens.1, "totalTokens": tokens.0 + tokens.1 });
        }
        self.push(message)
    }

    pub fn tool_result(&mut self, call: &ToolCall, result: &Result<String, String>) -> Result<(), String> {
        let (text, failed) = match result {
            Ok(text) => (text, false),
            Err(text) => (text, true),
        };
        self.push(json!({
            "role": "toolResult",
            "toolCallId": call.id,
            "toolName": call.name,
            "isError": failed,
            "content": [{ "type": "text", "text": text }],
        }))
    }

    /// The conversation as the server wants it, at most `max_chars` long. What
    /// does not fit is left out from the oldest: whole questions first, then
    /// the files read for the current one. The flag says something was.
    pub fn for_model(&self, system: Option<&str>, max_chars: usize) -> (Vec<Value>, bool) {
        let mut messages = self.converted();
        let mut cut = false;
        let size = |messages: &[Value]| messages.iter().map(|m| m.to_string().chars().count()).sum::<usize>();
        let room = max_chars.saturating_sub(system.map_or(0, |s| s.chars().count()));
        while size(&messages) > room {
            let next = messages.iter().skip(1).position(|m| m["role"] == "user");
            let Some(next) = next else { break };
            messages.drain(..=next);
            cut = true;
        }
        let results: Vec<usize> = (0..messages.len()).filter(|i| messages[*i]["role"] == "tool").collect();
        // The last result is what the model is about to look at.
        for index in results.iter().rev().skip(1).rev() {
            if size(&messages) <= room {
                break;
            }
            messages[*index]["content"] = json!("[left out: no more room]");
            cut = true;
        }
        if let Some(system) = system {
            messages.insert(0, json!({ "role": "system", "content": system }));
        }
        (messages, cut)
    }

    fn converted(&self) -> Vec<Value> {
        let mut out: Vec<Value> = Vec::new();
        let mut open: Vec<String> = Vec::new();
        // A stopped turn may leave a call without its result, and the server
        // refuses such a conversation.
        let settle = |out: &mut Vec<Value>, open: &mut Vec<String>| {
            for id in open.drain(..) {
                out.push(json!({ "role": "tool", "tool_call_id": id, "content": "interrupted" }));
            }
        };
        for message in &self.messages {
            let parts = message["content"].as_array().map(Vec::as_slice).unwrap_or_default();
            let text: String = parts.iter().filter_map(|part| part["text"].as_str()).collect();
            match message["role"].as_str() {
                Some("user") => {
                    settle(&mut out, &mut open);
                    out.push(json!({ "role": "user", "content": text }));
                }
                Some("assistant") => {
                    settle(&mut out, &mut open);
                    let calls: Vec<Value> = parts
                        .iter()
                        .filter(|part| part["type"] == "toolCall")
                        .map(|part| {
                            open.extend(part["id"].as_str().map(str::to_string));
                            json!({
                                "id": part["id"],
                                "type": "function",
                                "function": { "name": part["name"], "arguments": part["arguments"].to_string() },
                            })
                        })
                        .collect();
                    if text.is_empty() && calls.is_empty() {
                        continue;
                    }
                    let mut message = json!({ "role": "assistant", "content": text });
                    if !calls.is_empty() {
                        message["tool_calls"] = json!(calls);
                    }
                    out.push(message);
                }
                Some("toolResult") => {
                    let id = message["toolCallId"].as_str().unwrap_or_default();
                    let Some(at) = open.iter().position(|open| open == id) else { continue };
                    open.remove(at);
                    out.push(json!({ "role": "tool", "tool_call_id": id, "content": text }));
                }
                _ => {}
            }
        }
        settle(&mut out, &mut open);
        out
    }
}

fn append(path: &Path, text: &str) -> std::io::Result<()> {
    let mut options = std::fs::OpenOptions::new();
    options.create(true).append(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        // A chat is nobody else's business.
        options.mode(0o600);
    }
    options.open(path)?.write_all(text.as_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn call(id: &str) -> (ToolCall, Value) {
        (
            ToolCall { id: id.into(), name: "read_file".into(), arguments: String::new() },
            json!({ "path": "a" }),
        )
    }

    fn roles(messages: &[Value]) -> Vec<&str> {
        messages.iter().filter_map(|m| m["role"].as_str()).collect()
    }

    #[test]
    fn an_id_from_outside_never_becomes_a_path() {
        for id in ["../../etc/passwd", "", "a", "{67e55044-10b1-426f-9247-bb680e5fe0c8}", "67E55044-10B1-426F-9247-BB680E5FE0C8"] {
            assert!(!valid_id(id), "{id}");
        }
        assert!(valid_id("67e55044-10b1-426f-9247-bb680e5fe0c8"));
    }

    #[test]
    fn every_call_has_exactly_one_result_even_after_a_stop() {
        let mut session = Session::unsaved();
        session.user("uno").unwrap();
        session.assistant("m", "", "", &[call("a"), call("b")], (0, 0)).unwrap();
        session.tool_result(&call("a").0, &Ok("ok".into())).unwrap();
        // Stopped here.
        session.user("due").unwrap();
        let (messages, cut) = session.for_model(Some("sys"), 100_000);
        assert!(!cut);
        assert_eq!(roles(&messages), ["system", "user", "assistant", "tool", "tool", "user"]);
        assert_eq!(messages[4]["content"], "interrupted");
    }

    #[test]
    fn a_long_chat_loses_old_questions_first_and_keeps_the_last_result() {
        let mut session = Session::unsaved();
        for n in 0..10 {
            session.user(&format!("domanda {n} {}", "x".repeat(300))).unwrap();
            session.assistant("m", "", "risposta", &[], (0, 0)).unwrap();
        }
        session.user("ultima").unwrap();
        for id in ["a", "b", "c"] {
            session.assistant("m", "", "", &[call(id)], (0, 0)).unwrap();
            session.tool_result(&call(id).0, &Ok(id.repeat(400))).unwrap();
        }
        let (messages, cut) = session.for_model(None, 1_300);
        assert!(cut);
        assert_eq!(messages[0]["content"], "ultima");
        assert_eq!(messages.last().unwrap()["content"], "c".repeat(400));
        assert_eq!(messages[2]["content"], "[left out: no more room]");
        assert_eq!(roles(&messages), ["user", "assistant", "tool", "assistant", "tool", "assistant", "tool"]);
        assert!(!session.for_model(None, 1_000_000).1);
    }
}
