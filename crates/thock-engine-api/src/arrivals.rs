//! What reaches a conversation from outside while the model works: a message
//! of another chat, the end of a sub-agent or of a background command. Claude
//! Code writes each one in its transcript as something said to the model, but
//! nobody typed it. History and the live turn read it here, from the same
//! line, so a reopened chat shows what was on screen.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

/// Role of the row in a conversation. `arrivals.ts` has the same string.
pub const ARRIVAL_ROLE: &str = "__arrival__";

/// How much of a command's output says how it went.
const OUTPUT_BYTES: u64 = 4 * 1024;
const OUTPUT_LINES: usize = 20;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ArrivalKind {
    /// Another chat wrote.
    Chat,
    /// A sub-agent ended.
    Agent,
    /// A sub-agent wrote before its end.
    AgentMessage,
    /// A background command ended.
    Command,
    /// Something being watched changed, or is no longer watched.
    Monitor,
    Other,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ArrivalStatus {
    Completed,
    Failed,
    Stopped,
}

/// A sub-agent that hands its work back is announced twice, in either order:
/// its report comes without its name, its end without its report.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ArrivalHalf {
    Report,
    End,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Arrival {
    pub kind: ArrivalKind,
    /// The task it tells about.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    /// Name of the chat, or what the task was started for.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<ArrivalStatus>,
    /// Exit code of a command.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub code: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub half: Option<ArrivalHalf>,
    /// The whole message: a report, what a command printed last.
    #[serde(skip)]
    pub text: String,
    #[serde(skip)]
    pub ts: Option<String>,
    /// Where a command wrote.
    #[serde(skip)]
    pub output: Option<PathBuf>,
}

impl Arrival {
    fn new(kind: ArrivalKind, text: String) -> Self {
        Self { kind, id: None, name: None, status: None, code: None, half: None, text, ts: None, output: None }
    }

    /// Reads a transcript line; None for everything a person or the model said.
    pub fn from_line(line: &Value) -> Option<Self> {
        let (carrier, content) = match line["type"].as_str()? {
            "user" => (line, &line["message"]["content"]),
            "attachment" if line["attachment"]["type"] == "queued_command" => {
                (&line["attachment"], &line["attachment"]["prompt"])
            }
            _ => return None,
        };
        let origin = &carrier["origin"];
        let mut arrival = match origin["kind"].as_str() {
            Some("peer") => from_peer(origin)?,
            Some("task-notification") => from_notification(&said(content))?,
            // Older versions did not say where a line came from.
            None if line["type"] == "user" => from_notification(&said(content))?,
            _ => return None,
        };
        arrival.ts = line["timestamp"].as_str().map(str::to_string);
        Some(arrival)
    }

    /// Whether the two are the halves of one end.
    pub fn completes(&self, other: &Self) -> bool {
        self.id.is_some() && self.id == other.id && self.half.is_some() && other.half.is_some() && self.half != other.half
    }

    /// Takes from the other half what this one lacks.
    pub fn complete(&mut self, other: Self) {
        self.name = self.name.take().or(other.name);
        self.status = other.status.filter(|_| other.half == Some(ArrivalHalf::End)).or(self.status);
        if self.text.is_empty() {
            self.text = other.text;
        }
        self.half = None;
    }

    /// The last lines a command printed: they say more than its exit code.
    /// The file goes away with the CLI's temporary folder.
    pub fn read_output(&mut self) {
        if !self.text.is_empty() {
            return;
        }
        if let Some(tail) = self.output.as_deref().and_then(tail_of) {
            self.text = tail;
        }
    }
}

fn said(content: &Value) -> String {
    match content {
        Value::String(text) => text.clone(),
        Value::Array(blocks) => blocks.iter().filter_map(|block| block["text"].as_str()).collect(),
        _ => String::new(),
    }
}

fn from_peer(origin: &Value) -> Option<Arrival> {
    let text = |key: &str| origin[key].as_str().map(str::trim).filter(|text| !text.is_empty());
    let agent = text("senderTaskId").map(str::to_string);
    if origin["handback"] == true {
        return Some(Arrival {
            id: agent,
            status: Some(ArrivalStatus::Completed),
            half: Some(ArrivalHalf::Report),
            ..Arrival::new(ArrivalKind::Agent, text("handbackReportText").or(text("body"))?.to_string())
        });
    }
    let body = without_notes(text("body")?).to_string();
    // For a sub-agent `name` is its type, not what it was started for.
    Some(match agent {
        Some(id) => Arrival { id: Some(id), ..Arrival::new(ArrivalKind::AgentMessage, body) },
        None => Arrival { name: text("name").map(str::to_string), ..Arrival::new(ArrivalKind::Chat, body) },
    })
}

/// A note of the CLI to the model, put before what was written.
fn without_notes(body: &str) -> &str {
    const NOTE: &str = "<artifact-content-authored-by-others/>";
    match body.strip_prefix(NOTE).map(str::trim_start) {
        Some(rest) => rest.split_once('\n').map_or(rest, |(_, said)| said.trim_start()),
        None => body,
    }
}

fn from_notification(text: &str) -> Option<Arrival> {
    let body = text.trim().strip_prefix("<task-notification>")?.strip_suffix("</task-notification>")?;
    let field = |tag: &str| {
        let start = body.find(&format!("<{tag}>"))? + tag.len() + 2;
        let close = format!("</{tag}>");
        // A report can quote a tag: its own end is the last one.
        let end = start + if tag == "result" { body[start..].rfind(&close) } else { body[start..].find(&close) }?;
        Some(unescape(body[start..end].trim())).filter(|value| !value.is_empty())
    };
    let summary = field("summary")?;
    let status = match field("status").as_deref() {
        Some("completed") => Some(ArrivalStatus::Completed),
        Some("failed") => Some(ArrivalStatus::Failed),
        Some("stopped" | "killed") => Some(ArrivalStatus::Stopped),
        _ => None,
    };
    const STARTS: [(&str, ArrivalKind); 6] = [
        ("Agent", ArrivalKind::Agent),
        ("Background agent", ArrivalKind::Agent),
        ("Background command", ArrivalKind::Command),
        ("Background shell command", ArrivalKind::Command),
        ("Monitor event", ArrivalKind::Monitor),
        ("Monitor", ArrivalKind::Monitor),
    ];
    let known = STARTS.iter().find_map(|(start, kind)| {
        let rest = summary.strip_prefix(start)?;
        matches!(rest.as_bytes().first(), Some(b' ' | b':')).then_some((*kind, rest.trim_start_matches(':').trim_start()))
    });
    let Some((kind, rest)) = known else {
        let text = [Some(summary), field("event")].into_iter().flatten().collect::<Vec<_>>().join("\n");
        return Some(Arrival { id: field("task-id"), status, ..Arrival::new(ArrivalKind::Other, text) });
    };
    // The name can hold quotes of its own, what follows it has none.
    let (name, ending) = match rest.strip_prefix('"').and_then(|rest| rest.rsplit_once('"')) {
        Some((name, ending)) => (Some(name.to_string()), ending),
        None => (None, rest),
    };
    let mut arrival = Arrival { id: field("task-id"), name, status, ..Arrival::new(kind, String::new()) };
    match kind {
        ArrivalKind::Agent => match field("result") {
            Some(result) if result.starts_with("This agent's report was delivered to you as a message") => {
                arrival.half = Some(ArrivalHalf::End);
            }
            Some(result) => arrival.text = result,
            // "failed: API error"
            None => {
                arrival.text = ending.split_once(": ").map(|(_, why)| why.trim().to_string()).unwrap_or_default();
            }
        },
        ArrivalKind::Command => {
            arrival.code = ending
                .split_once("exit code ")
                .and_then(|(_, code)| code.trim_end_matches(')').trim().parse().ok());
            arrival.output = field("output-file").map(PathBuf::from).filter(|path| {
                // Anything else did not come from the CLI, whatever the line says.
                let id = arrival.id.as_deref().unwrap_or_default();
                !id.is_empty() && path.is_absolute()
                    && path.file_name().and_then(|name| name.to_str()) == Some(format!("{id}.output").as_str())
            });
        }
        _ => arrival.text = field("event").unwrap_or_default(),
    }
    Some(arrival)
}

fn unescape(text: &str) -> String {
    if !text.contains('&') {
        return text.to_string();
    }
    text.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&#39;", "'").replace("&amp;", "&")
}

fn tail_of(path: &Path) -> Option<String> {
    let mut file = std::fs::File::open(path).ok()?;
    let length = file.metadata().ok().filter(|data| data.is_file())?.len();
    file.seek(SeekFrom::Start(length.saturating_sub(OUTPUT_BYTES))).ok()?;
    let mut bytes = Vec::new();
    file.take(OUTPUT_BYTES).read_to_end(&mut bytes).ok()?;
    let text = plain(&String::from_utf8_lossy(&bytes));
    let mut lines: Vec<&str> = text.lines().map(str::trim_end).collect();
    if length > OUTPUT_BYTES && lines.len() > 1 {
        // The file was opened in the middle of this one.
        lines.remove(0);
    }
    let blank = |lines: &mut Vec<&str>| while lines.last().is_some_and(|line| line.is_empty()) { lines.pop(); };
    blank(&mut lines);
    // The CLI's own last word: the row has the exit code already.
    if lines.last().is_some_and(|line| line.starts_with("[exited with code ") && line.ends_with(']')) {
        lines.pop();
        blank(&mut lines);
    }
    let lines = &lines[lines.len().saturating_sub(OUTPUT_LINES)..];
    Some(lines.join("\n").trim_matches('\n').to_string()).filter(|tail| !tail.trim().is_empty())
}

/// Without the colours and the cursor moves of a terminal.
fn plain(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '\u{1b}' => match chars.next() {
                Some('[') => while chars.next().is_some_and(|c| !('@'..='~').contains(&c)) {},
                Some(']') => while chars.next().is_some_and(|c| c != '\u{7}' && c != '\u{1b}') {},
                _ => {}
            },
            // A progress line written over itself: the last one counts.
            '\r' if chars.peek() != Some(&'\n') => {
                let line = out.rfind('\n').map_or(0, |at| at + 1);
                out.truncate(line);
            }
            '\n' | '\t' => out.push(c),
            c if c.is_control() => {}
            c => out.push(c),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn notification(inner: &str) -> Value {
        json!({ "type": "user", "timestamp": "2026-12-27T16:34:00.000Z",
            "origin": { "kind": "task-notification" },
            "message": { "role": "user", "content": format!("<task-notification>\n{inner}\n</task-notification>") } })
    }

    fn read(inner: &str) -> Arrival {
        Arrival::from_line(&notification(inner)).unwrap()
    }

    #[test]
    fn an_agent_that_ended_has_its_name_and_its_report() {
        let end = read("<task-id>a1</task-id>\n<status>completed</status>\n<summary>Agent \"Test \"dei\" resi\" finished</summary>\n<note>For the model.</note>\n<result>12 tests, </result> quoted\nall &lt;pass&gt;</result>\n<usage><tool_uses>0</tool_uses></usage>");
        assert_eq!((end.kind, end.status, end.half), (ArrivalKind::Agent, Some(ArrivalStatus::Completed), None));
        assert_eq!(end.name.as_deref(), Some("Test \"dei\" resi"));
        assert_eq!(end.text, "12 tests, </result> quoted\nall <pass>");
        assert_eq!(end.ts.as_deref(), Some("2026-12-27T16:34:00.000Z"));
    }

    #[test]
    fn a_command_says_how_it_ended_and_what_it_printed_last() {
        let dir = std::env::temp_dir().join(format!("kitsubi-arrivals-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("b1.output");
        std::fs::write(&path, format!("{}\u{1b}[31mbuilding 1%\rbuilding 9%\u{1b}[0m\r\nmissing resi.ts\n\n[exited with code 3]\n", "x\n".repeat(5000))).unwrap();
        let inner = |file: &str| format!("<task-id>b1</task-id>\n<output-file>{file}</output-file>\n<status>failed</status>\n<summary>Background command \"pnpm build &amp;&amp; echo \"ok\"\" failed with exit code 3</summary>");
        let mut end = read(&inner(path.to_str().unwrap()));
        assert_eq!((end.kind, end.status, end.code), (ArrivalKind::Command, Some(ArrivalStatus::Failed), Some(3)));
        assert_eq!(end.name.as_deref(), Some("pnpm build && echo \"ok\""));
        end.read_output();
        assert!(end.text.ends_with("x\nbuilding 9%\nmissing resi.ts"), "{:?}", end.text);
        assert!(end.text.lines().count() <= OUTPUT_LINES);
        // It printed nothing: the line the CLI adds is not its output.
        std::fs::write(&path, "\n[exited with code 3]\n").unwrap();
        let mut silent = read(&inner(path.to_str().unwrap()));
        silent.read_output();
        assert_eq!((silent.text.as_str(), silent.code), ("", Some(3)));
        std::fs::remove_dir_all(&dir).unwrap();
        // The file is gone, or is not the one of this task.
        for file in [path.to_str().unwrap(), "/etc/passwd", "b1.output"] {
            let mut end = read(&inner(file));
            end.read_output();
            assert_eq!(end.text, "");
        }
        assert_eq!(read("<task-id>b2</task-id>\n<status>completed</status>\n<summary>Background command \"x\" completed (exit code 0)</summary>").code, Some(0));
    }

    #[test]
    fn a_message_of_another_chat_has_the_name_of_that_chat() {
        let origin = json!({ "kind": "peer", "from": "uds:/x.sock", "name": "Listino prezzi", "body": "Fai un controllo alla volta.\nPoi continua." });
        let lines = [
            json!({ "type": "user", "isMeta": true, "origin": origin, "message": { "content": "Another Claude session sent a message: …" } }),
            json!({ "type": "attachment", "attachment": { "type": "queued_command", "commandMode": "prompt", "isMeta": true, "origin": origin, "prompt": "…" } }),
        ];
        for line in lines {
            let message = Arrival::from_line(&line).unwrap();
            assert_eq!((message.kind, message.name.as_deref()), (ArrivalKind::Chat, Some("Listino prezzi")));
            assert_eq!(message.text, "Fai un controllo alla volta.\nPoi continua.");
        }
    }

    #[test]
    fn the_two_halves_of_an_end_make_one_in_either_order() {
        let report = || Arrival::from_line(&json!({ "type": "user", "isMeta": true, "message": { "content": "…" },
            "origin": { "kind": "peer", "handback": true, "senderTaskId": "a1", "name": "general-purpose", "body": "[Subagent hand-back] …", "handbackReportText": "All good." } })).unwrap();
        let end = || read("<task-id>a1</task-id>\n<status>completed</status>\n<summary>Agent \"Review\" finished</summary>\n<result>This agent's report was delivered to you as a message from \"a1\" (its SubagentHandback call). Read it there.</result>");
        for (mut first, second) in [(report(), end()), (end(), report())] {
            assert!(first.completes(&second));
            first.complete(second);
            assert_eq!((first.name.as_deref(), first.text.as_str(), first.half), (Some("Review"), "All good.", None));
            // An agent that is resumed ends again: that is another row.
            assert!(!first.completes(&end()) && !first.completes(&report()));
        }
        assert!(!end().completes(&end()));
    }

    #[test]
    fn what_is_watched_and_what_the_cli_says_by_itself() {
        let event = read("<task-id>m1</task-id>\n<summary>Monitor event: \"release jobs\"</summary>\n<event>macos: skipped\nlinux: success</event>");
        assert_eq!((event.kind, event.name.as_deref(), event.text.as_str()), (ArrivalKind::Monitor, Some("release jobs"), "macos: skipped\nlinux: success"));
        let lost = read("<task-id>b1</task-id>\n<status>stopped</status>\n<summary>Background shell command didn't finish before the previous session ended</summary>");
        assert_eq!((lost.kind, lost.name, lost.status), (ArrivalKind::Command, None, Some(ArrivalStatus::Stopped)));
        let other = read("<summary>Stopped watching Artifact: \"Logo\"</summary>\n<event>It was deleted.</event>");
        assert_eq!((other.kind, other.text.as_str()), (ArrivalKind::Other, "Stopped watching Artifact: \"Logo\"\nIt was deleted."));
    }

    #[test]
    fn what_a_person_or_the_model_said_is_no_arrival() {
        let text = "<task-notification><summary>Agent \"x\" finished</summary></task-notification>";
        for line in [
            json!({ "type": "user", "origin": { "kind": "human" }, "message": { "content": text } }),
            json!({ "type": "user", "message": { "content": format!("What is {text}?") } }),
            json!({ "type": "assistant", "message": { "content": text } }),
            json!({ "type": "queue-operation", "content": text }),
            json!({ "type": "attachment", "attachment": { "type": "queued_command", "origin": { "kind": "human" }, "prompt": text } }),
        ] {
            assert_eq!(Arrival::from_line(&line), None, "{line}");
        }
    }
}
