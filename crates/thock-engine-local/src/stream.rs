//! The answer of `/v1/chat/completions`, sent in pieces (server-sent events).

use serde_json::Value;

#[derive(Debug, Clone, Default, PartialEq)]
pub struct ToolCall {
    pub id: String,
    pub name: String,
    /// JSON text, as the model wrote it.
    pub arguments: String,
}

#[derive(Debug, PartialEq)]
pub enum Piece {
    Text(String),
    Thinking(String),
}

#[derive(Debug, Default)]
pub struct Answer {
    /// Bytes of a line not finished yet. Text is decoded only by whole lines,
    /// so a character split between two network reads is never broken.
    pending: Vec<u8>,
    pub text: String,
    pub thinking: String,
    calls: Vec<ToolCall>,
    pub finish: Option<String>,
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub error: Option<String>,
}

impl Answer {
    /// Take what arrived from the network; what is new to show goes to `out`.
    pub fn feed(&mut self, bytes: &[u8], out: &mut Vec<Piece>) {
        self.pending.extend_from_slice(bytes);
        while let Some(end) = self.pending.iter().position(|b| *b == b'\n') {
            let line: Vec<u8> = self.pending.drain(..=end).collect();
            self.line(&String::from_utf8_lossy(&line), out);
        }
    }

    /// The connection ended: a last line may have no newline.
    pub fn finish(&mut self, out: &mut Vec<Piece>) {
        let line = std::mem::take(&mut self.pending);
        self.line(&String::from_utf8_lossy(&line), out);
    }

    fn line(&mut self, line: &str, out: &mut Vec<Piece>) {
        let Some(data) = line.trim().strip_prefix("data:") else {
            return;
        };
        let Ok(value) = serde_json::from_str::<Value>(data.trim()) else {
            return; // `[DONE]`
        };
        if let Some(error) = error_text(&value) {
            self.error = Some(error);
        }
        if let Some(usage) = value.get("usage").filter(|u| u.is_object()) {
            let count = |key: &str| usage.get(key).and_then(Value::as_u64).unwrap_or(0);
            self.input_tokens = count("prompt_tokens");
            self.output_tokens = count("completion_tokens");
        }
        let Some(choice) = value.pointer("/choices/0") else {
            return;
        };
        if let Some(reason) = choice.get("finish_reason").and_then(Value::as_str) {
            self.finish = Some(reason.to_string());
        }
        let Some(delta) = choice.get("delta") else {
            return;
        };
        let text = |key: &str| {
            delta
                .get(key)
                .and_then(Value::as_str)
                .filter(|text| !text.is_empty())
        };
        if let Some(thinking) = text("reasoning_content") {
            self.thinking.push_str(thinking);
            out.push(Piece::Thinking(thinking.to_string()));
        }
        if let Some(content) = text("content") {
            self.text.push_str(content);
            out.push(Piece::Text(content.to_string()));
        }
        for part in delta
            .get("tool_calls")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            self.call_part(part);
        }
    }

    fn call_part(&mut self, part: &Value) {
        let index = part.get("index").and_then(Value::as_u64).unwrap_or(0) as usize;
        // More than anyone needs, and a bound on what a broken stream can ask.
        if index >= 64 {
            return;
        }
        if self.calls.len() <= index {
            self.calls.resize_with(index + 1, ToolCall::default);
        }
        let call = &mut self.calls[index];
        if let Some(id) = part.get("id").and_then(Value::as_str) {
            call.id = id.to_string();
        }
        if let Some(name) = part.pointer("/function/name").and_then(Value::as_str) {
            call.name.push_str(name);
        }
        if let Some(arguments) = part.pointer("/function/arguments").and_then(Value::as_str) {
            call.arguments.push_str(arguments);
        }
    }

    /// The calls asked for, each with an id of its own.
    pub fn take_calls(&mut self) -> Vec<ToolCall> {
        let mut calls = std::mem::take(&mut self.calls);
        calls.retain(|call| !call.name.is_empty());
        for call in &mut calls {
            if call.id.is_empty() {
                call.id = uuid::Uuid::new_v4().simple().to_string();
            }
        }
        calls
    }
}

/// The message of an `{"error": {"message": …}}` body.
pub fn error_text(value: &Value) -> Option<String> {
    let error = value.get("error").filter(|e| !e.is_null())?;
    Some(
        error
            .get("message")
            .and_then(Value::as_str)
            .or_else(|| error.as_str())
            .map_or_else(|| error.to_string(), str::to_string),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn event(value: Value) -> String {
        format!("data: {value}\n\n")
    }

    fn sample() -> Vec<u8> {
        let delta = |delta: Value| event(json!({ "choices": [{ "delta": delta }] }));
        let mut all = String::new();
        all += &delta(json!({ "reasoning_content": "vediamo…" }));
        all += &delta(json!({ "content": "Città 日本語 " }));
        all += &delta(json!({ "content": "👩‍👩‍👧 è\nfine" }));
        all += &delta(json!({ "tool_calls": [{ "index": 0, "id": "a", "function": { "name": "read_file", "arguments": "{\"pa" } }] }));
        all += &delta(json!({ "tool_calls": [{ "index": 1, "id": "b", "function": { "name": "list_files", "arguments": "{}" } }] }));
        all += &delta(json!({ "tool_calls": [{ "index": 0, "function": { "arguments": "th\":\"è.md\"}" } }] }));
        all += &event(json!({ "choices": [{ "delta": {}, "finish_reason": "tool_calls" }] }));
        all += &event(json!({ "choices": [], "usage": { "prompt_tokens": 12, "completion_tokens": 7 } }));
        all += "data: [DONE]\n\n";
        all.into_bytes()
    }

    /// However the network cuts the bytes, the answer is the same.
    #[test]
    fn any_cut_of_the_stream_gives_the_same_answer() {
        let bytes = sample();
        for size in 1..=bytes.len() {
            let mut answer = Answer::default();
            let mut out = Vec::new();
            for chunk in bytes.chunks(size) {
                answer.feed(chunk, &mut out);
            }
            answer.finish(&mut out);
            assert_eq!(answer.text, "Città 日本語 👩‍👩‍👧 è\nfine", "chunks of {size}");
            assert_eq!(answer.thinking, "vediamo…");
            let shown: String = out
                .iter()
                .filter_map(|piece| match piece {
                    Piece::Text(text) => Some(text.as_str()),
                    Piece::Thinking(_) => None,
                })
                .collect();
            assert_eq!(shown, answer.text, "what is shown is what is kept");
            assert_eq!((answer.input_tokens, answer.output_tokens), (12, 7));
            assert_eq!(answer.finish.as_deref(), Some("tool_calls"));
            let calls = answer.take_calls();
            assert_eq!(calls.len(), 2);
            assert_eq!(calls[0].arguments, "{\"path\":\"è.md\"}");
            assert_eq!(calls[1].name, "list_files");
        }
    }

    #[test]
    fn an_error_in_the_stream_is_kept() {
        let mut answer = Answer::default();
        answer.feed(b"data: {\"error\":{\"message\":\"too long\"}}\n", &mut Vec::new());
        assert_eq!(answer.error.as_deref(), Some("too long"));
    }
}
