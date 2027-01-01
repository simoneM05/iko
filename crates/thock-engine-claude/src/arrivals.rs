//! What came in from outside, read where the CLI writes it. The live stream
//! tells of a task that ended but not of everything the model is given, and of
//! a message of another chat only when its answer is over; the transcript has
//! each one in its place, before the answer to it.

use std::io::{Read, Seek, SeekFrom};
use std::path::PathBuf;
use thock_engine_api::arrivals::Arrival;

/// More than this in one step is no conversation: it waits for the reload.
const MAX_STEP_BYTES: u64 = 64 * 1024 * 1024;

pub(crate) struct Arrivals {
    session: Option<String>,
    path: Option<PathBuf>,
    /// How far the transcript was read.
    offset: u64,
}

impl Default for Arrivals {
    /// No turn has begun: nothing is news.
    fn default() -> Self {
        Self { session: None, path: None, offset: u64::MAX }
    }
}

impl Arrivals {
    /// What the transcript has already is history, not news.
    pub(crate) fn begin(session_id: Option<&str>, length: Option<u64>) -> Self {
        Self {
            session: session_id.map(str::to_string),
            path: None,
            // Resumed, but not found: never take the whole chat for news.
            offset: if session_id.is_some() { length.unwrap_or(u64::MAX) } else { 0 },
        }
    }

    /// The CLI named the conversation; a new one has no name before.
    pub(crate) fn session(&mut self, id: &str) {
        if self.session.is_none() {
            self.session = Some(id.to_string());
        }
    }

    /// What was added since the last time, in order. Called when the model is
    /// about to speak: what it was given is written by then.
    pub(crate) fn take(&mut self) -> Vec<Arrival> {
        self.read().unwrap_or_default()
    }

    fn read(&mut self) -> Option<Vec<Arrival>> {
        if self.path.is_none() {
            self.path = crate::claude_reuse::transcript(self.session.as_deref()?).ok();
        }
        let mut file = std::fs::File::open(self.path.as_deref()?).ok()?;
        let length = file.metadata().ok()?.len();
        if length <= self.offset {
            return None;
        }
        if length - self.offset > MAX_STEP_BYTES {
            self.offset = length;
            return None;
        }
        file.seek(SeekFrom::Start(self.offset)).ok()?;
        let mut added = Vec::new();
        file.take(length - self.offset).read_to_end(&mut added).ok()?;
        // A line still being written is read the next time.
        let whole = added.iter().rposition(|byte| *byte == b'\n')? + 1;
        self.offset += whole as u64;
        Some(
            added[..whole]
                .split(|byte| *byte == b'\n')
                .filter(|line| line.windows(ORIGIN.len()).any(|bytes| bytes == ORIGIN))
                .filter_map(|line| serde_json::from_slice::<serde_json::Value>(line).ok())
                // A sub-agent's own: its panel has them.
                .filter(|line| line["isSidechain"] != true)
                .filter_map(|line| Arrival::from_line(&line))
                .map(|mut arrival| {
                    arrival.read_output();
                    arrival
                })
                .collect(),
        )
    }
}

/// Every line that has one says who it comes from.
const ORIGIN: &[u8] = br#""origin":{"#;

#[cfg(test)]
mod tests {
    use crate::claude::ClaudeEngine;
    use crate::{Engine, EngineEvent};
    use serde_json::{json, Value};
    use std::io::Write;

    fn home(test: impl FnOnce(&dyn Fn(&str))) {
        let _lock = thock_core::paths::HOME_ENV_LOCK.lock();
        let dir = std::env::temp_dir().join(format!("kitsubi-claude-arrivals-{}", uuid::Uuid::new_v4()));
        let project = dir.join("projects/-work");
        std::fs::create_dir_all(&project).unwrap();
        let previous = std::env::var_os("CLAUDE_CONFIG_DIR");
        std::env::set_var("CLAUDE_CONFIG_DIR", &dir);
        let path = project.join("s-1.jsonl");
        test(&|text| {
            std::fs::OpenOptions::new().create(true).append(true).open(&path).unwrap().write_all(text.as_bytes()).unwrap();
        });
        match previous {
            Some(value) => std::env::set_var("CLAUDE_CONFIG_DIR", value),
            None => std::env::remove_var("CLAUDE_CONFIG_DIR"),
        }
        std::fs::remove_dir_all(&dir).unwrap();
    }

    fn line(name: &str) -> String {
        json!({ "type": "user", "isMeta": true, "message": { "content": "…" },
            "origin": { "kind": "peer", "name": name, "body": "Ciao" } }).to_string() + "\n"
    }

    /// Names of the chats that wrote, and the text of the model.
    fn feed(engine: &ClaudeEngine, value: Value) -> Vec<String> {
        let mut out = Vec::new();
        engine.parse_line(&value.to_string(), &mut out);
        out.into_iter().filter_map(|event| match event {
            EngineEvent::Arrival(arrival) => arrival.name,
            EngineEvent::Delta(text) => Some(text),
            _ => None,
        }).collect()
    }

    fn opens(parent: Value) -> Value {
        json!({ "type": "stream_event", "parent_tool_use_id": parent, "event": { "type": "message_start", "message": {} } })
    }

    #[test]
    fn each_is_told_once_before_the_answer_to_it() {
        home(|write| {
            write(&line("Old"));
            let engine = ClaudeEngine::new();
            engine.begin_turn(Some("s-1"));
            assert!(feed(&engine, opens(Value::Null)).is_empty(), "what was there is history");
            write(&line("First"));
            write(&json!({ "type": "user", "origin": { "kind": "human" }, "message": { "content": "hi" } }).to_string());
            // A sub-agent speaks: nothing was read by the conversation yet.
            assert!(feed(&engine, opens(json!("call"))).is_empty());
            assert_eq!(feed(&engine, opens(Value::Null)), ["First"]);
            write("\n");
            let second = line("Second");
            let (half, rest) = second.split_at(20);
            write(half);
            assert!(feed(&engine, opens(Value::Null)).is_empty(), "a line half written");
            write(rest);
            write(&line("Third"));
            assert_eq!(feed(&engine, opens(Value::Null)), ["Second", "Third"]);
            assert!(feed(&engine, opens(Value::Null)).is_empty());
        });
    }

    #[test]
    fn a_new_chat_is_known_by_the_name_the_cli_gives_it() {
        home(|write| {
            let engine = ClaudeEngine::new();
            engine.begin_turn(None);
            write(&line("First"));
            assert!(feed(&engine, opens(Value::Null)).is_empty());
            feed(&engine, json!({ "type": "system", "subtype": "init", "session_id": "s-1" }));
            assert_eq!(feed(&engine, opens(Value::Null)), ["First"]);
        });
    }

    #[test]
    fn a_resumed_chat_that_is_not_found_is_never_all_news() {
        home(|write| {
            let engine = ClaudeEngine::new();
            engine.begin_turn(Some("s-1"));
            write(&line("Old"));
            assert!(feed(&engine, opens(Value::Null)).is_empty());
        });
    }
}
