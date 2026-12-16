//! Follows the transcript of the hidden session.
//!
//! The CLI records there the structured result of each tool call, so the link
//! is the tool's own answer: text in the page cannot fake it, which it could
//! on the screen. The same record shows every call the model makes before the
//! CLI asks to run it, so a call outside the task is never approved.

use std::io::{BufRead, BufReader, Seek, SeekFrom};
use std::path::{Path, PathBuf};

use serde_json::Value;

use super::screen::{artifact_url, same_artifact};
use super::source::Staged;
use super::PublishError;

/// Inputs a plain publish may carry. `files`, `root`, `edits`, `force`,
/// `capabilities`… change what is published or overwrite someone's version.
const PUBLISH_KEYS: [&str; 8] =
    ["action", "file_path", "url", "icon", "favicon", "title", "description", "label"];

#[derive(Debug, PartialEq)]
pub struct ToolPublished {
    pub url: String,
    pub title: Option<String>,
    pub updated: bool,
}

#[derive(Debug, PartialEq)]
pub enum Step {
    Reading,
    Publishing,
    Published(ToolPublished),
    /// Terminal: nothing more to wait for.
    Failed(PublishError),
}

pub struct Transcript<'a> {
    staged: &'a Staged,
    existing_url: Option<&'a str>,
    offered: Option<bool>,
    publish_calls: Vec<String>,
    /// Checked calls the CLI is holding until someone approves them.
    awaiting: Vec<String>,
    last_error: Option<String>,
    last_text: String,
}

impl<'a> Transcript<'a> {
    pub fn new(staged: &'a Staged, existing_url: Option<&'a str>) -> Self {
        Self {
            staged,
            existing_url,
            offered: None,
            publish_calls: Vec::new(),
            awaiting: Vec::new(),
            last_error: None,
            last_text: String::new(),
        }
    }

    pub fn line(&mut self, line: &str) -> Vec<Step> {
        let Ok(record) = serde_json::from_str::<Value>(line) else {
            return Vec::new();
        };
        let kind = record.get("type").and_then(Value::as_str).unwrap_or("");
        match kind {
            "api-request-shape" => {
                if let Some(tools) = record.pointer("/shape/tools").and_then(Value::as_array) {
                    self.offered =
                        Some(tools.iter().any(|tool| tool["name"].as_str() == Some("Artifact")));
                }
                Vec::new()
            }
            "assistant" => self.blocks(&record).filter_map(|block| self.assistant(block)).collect(),
            "user" => {
                let result = record.get("toolUseResult").cloned().unwrap_or(Value::Null);
                self.blocks(&record).filter_map(|block| self.tool_result(block, &result)).collect()
            }
            "system" if record["subtype"].as_str() == Some("turn_duration") => {
                vec![Step::Failed(self.verdict())]
            }
            _ => Vec::new(),
        }
    }

    fn blocks(&self, record: &Value) -> std::vec::IntoIter<Value> {
        let content = record.pointer("/message/content").and_then(Value::as_array);
        content.cloned().unwrap_or_default().into_iter()
    }

    fn assistant(&mut self, block: Value) -> Option<Step> {
        match block["type"].as_str()? {
            "text" => {
                self.last_text = block["text"].as_str().unwrap_or("").to_string();
                None
            }
            "tool_use" => match block["name"].as_str()? {
                // Confined to the staging folder by `--restricted`.
                "Read" => Some(Step::Reading),
                "Artifact" => {
                    let input = &block["input"];
                    if !self.is_expected(input) {
                        return Some(Step::Failed(PublishError::UnexpectedAction));
                    }
                    let id = block["id"].as_str()?.to_string();
                    self.awaiting.push(id.clone());
                    if !is_publish(input) {
                        return None;
                    }
                    self.publish_calls.push(id);
                    Some(Step::Publishing)
                }
                _ => Some(Step::Failed(PublishError::UnexpectedAction)),
            },
            _ => None,
        }
    }

    /// Publishing the staged file to the expected place, or reading the page
    /// about to be replaced (the tool demands it). Nothing else.
    fn is_expected(&self, input: &Value) -> bool {
        let url_matches = match (input["url"].as_str(), self.existing_url) {
            (Some(url), Some(existing)) => same_artifact(url, existing),
            (None, None) => true,
            _ => false,
        };
        match input["action"].as_str() {
            None | Some("publish") => {
                let keys_ok = input.as_object().is_some_and(|map| {
                    map.keys().all(|key| PUBLISH_KEYS.contains(&key.as_str()))
                });
                let file_ok = input["file_path"].as_str().is_some_and(|p| self.staged.is_file(p));
                keys_ok && file_ok && url_matches
            }
            Some("read") => self.existing_url.is_some() && url_matches,
            _ => false,
        }
    }

    fn tool_result(&mut self, block: Value, result: &Value) -> Option<Step> {
        if block["type"].as_str() != Some("tool_result") {
            return None;
        }
        let id = block["tool_use_id"].as_str()?;
        self.awaiting.retain(|call| call != id);
        if block["is_error"].as_bool() == Some(true) {
            self.last_error = Some(block_text(&block["content"]));
            return None;
        }
        if !self.publish_calls.iter().any(|call| call == id) {
            return None;
        }
        let Some(url) = result["url"].as_str().and_then(artifact_url) else {
            return Some(Step::Failed(PublishError::UrlNotFound));
        };
        if self.existing_url.is_some_and(|existing| !same_artifact(existing, &url)) {
            return Some(Step::Failed(PublishError::UnexpectedAction));
        }
        Some(Step::Published(ToolPublished {
            url,
            title: result["title"].as_str().map(str::to_string),
            updated: result["updated"].as_bool().unwrap_or(self.existing_url.is_some()),
        }))
    }

    /// Takes one checked call to approve. A call outside the task never gets
    /// here: it already ended the run, before being executed.
    pub fn take_approval(&mut self) -> bool {
        if self.awaiting.is_empty() {
            return false;
        }
        self.awaiting.remove(0);
        true
    }

    pub fn approval_pending(&self) -> bool {
        !self.awaiting.is_empty()
    }

    /// Why the turn ended without a page.
    pub fn verdict(&self) -> PublishError {
        if self.offered == Some(false) {
            return PublishError::ArtifactsDisabled;
        }
        match &self.last_error {
            Some(error) => classify(error),
            None => PublishError::Declined(shorten(&self.last_text)),
        }
    }
}

fn is_publish(input: &Value) -> bool {
    matches!(input["action"].as_str(), None | Some("publish"))
}

fn block_text(content: &Value) -> String {
    match content {
        Value::String(text) => text.clone(),
        Value::Array(parts) => {
            parts.iter().filter_map(|part| part["text"].as_str()).collect::<Vec<_>>().join("\n")
        }
        _ => String::new(),
    }
}

fn classify(error: &str) -> PublishError {
    let lower = error.to_lowercase();
    let has = |needles: &[&str]| needles.iter().any(|needle| lower.contains(needle));
    if has(&["claude.ai login", "/login"]) {
        PublishError::NotLoggedIn
    } else if has(&["no such tool available", "turned off", "not enabled", "disabled"]) {
        PublishError::ArtifactsDisabled
    } else if has(&["too large", "exceeds", "mib or smaller"]) {
        PublishError::FileTooLarge
    } else if has(&["permission", "denied", "doesn't want to proceed"]) {
        PublishError::PermissionDenied
    } else {
        PublishError::Failed(shorten(error))
    }
}

pub fn shorten(text: &str) -> String {
    let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
    match text.char_indices().nth(300) {
        Some((cut, _)) => format!("{}…", &text[..cut]),
        None => text,
    }
}

/// Incremental reader: only whole lines, only what is new.
pub struct Follower {
    projects: PathBuf,
    session: String,
    path: Option<PathBuf>,
    offset: u64,
}

impl Follower {
    pub fn new(projects: PathBuf, session: String) -> Self {
        Self { projects, session, path: None, offset: 0 }
    }

    pub fn found(&self) -> bool {
        self.path.is_some()
    }

    /// The CLI names the folder after the working directory with its own
    /// rules, so look for our unique session id instead of guessing them.
    fn locate(&mut self) -> Option<PathBuf> {
        if self.path.is_none() {
            let name = format!("{}.jsonl", self.session);
            self.path = std::fs::read_dir(&self.projects)
                .ok()?
                .flatten()
                .map(|entry| entry.path().join(&name))
                .find(|path| path.is_file());
        }
        self.path.clone()
    }

    pub fn new_lines(&mut self) -> Vec<String> {
        let Some(path) = self.locate() else {
            return Vec::new();
        };
        self.read_from(&path).unwrap_or_default()
    }

    fn read_from(&mut self, path: &Path) -> std::io::Result<Vec<String>> {
        let mut file = std::fs::File::open(path)?;
        file.seek(SeekFrom::Start(self.offset))?;
        let mut reader = BufReader::new(file);
        let mut lines = Vec::new();
        loop {
            let mut raw = Vec::new();
            let count = reader.read_until(b'\n', &mut raw)?;
            if count == 0 || raw.last() != Some(&b'\n') {
                return Ok(lines);
            }
            self.offset += count as u64;
            lines.push(String::from_utf8_lossy(&raw).into_owned());
        }
    }

    /// The session was ours alone and its transcript holds the page: leave
    /// neither the copy nor an entry in the user's conversation list.
    pub fn remove(&mut self) {
        if let Some(path) = self.locate() {
            let _ = std::fs::remove_file(&path);
            let _ = std::fs::remove_dir_all(path.with_extension(""));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::source::Source;
    use super::super::test_util::Scratch;
    use super::*;
    use serde_json::json;

    const URL: &str = "https://claude.ai/code/artifact/05f2520e-059b-4eef-9098-b9ffe8cf94d3";
    const OTHER: &str = "https://claude.ai/code/artifact/11111111-059b-4eef-9098-b9ffe8cf94d3";

    fn staged(root: &Scratch) -> Staged {
        let source = Source { staged_name: "p.html".into(), bytes: b"<p>".to_vec() };
        Staged::create(&root.0.join("stage"), &source).unwrap()
    }
    fn call(input: Value) -> String {
        json!({"type":"assistant","message":{"content":[
            {"type":"tool_use","id":"t1","name":"Artifact","input":input}]}})
        .to_string()
    }
    fn result(value: Value) -> String {
        json!({"type":"user","toolUseResult":value,"message":{"content":[
            {"type":"tool_result","tool_use_id":"t1","content":"ok"}]}})
        .to_string()
    }
    fn failure(text: &str) -> String {
        json!({"type":"user","message":{"content":[
            {"type":"tool_result","tool_use_id":"t1","is_error":true,"content":text}]}})
        .to_string()
    }
    const END: &str = r#"{"type":"system","subtype":"turn_duration"}"#;

    #[test]
    fn takes_the_link_from_the_tool_result() {
        let root = Scratch::new();
        let staged = staged(&root);
        let mut t = Transcript::new(&staged, None);
        assert_eq!(t.line(&call(json!({"file_path":"p.html","icon":"page"}))), [Step::Publishing]);
        let steps = t.line(&result(json!({"url":URL,"title":"T","updated":false})));
        let expected = ToolPublished { url: URL.into(), title: Some("T".into()), updated: false };
        assert_eq!(steps, [Step::Published(expected)]);
    }

    #[test]
    fn a_result_without_a_valid_link_is_reported() {
        let root = Scratch::new();
        let staged = staged(&root);
        let mut t = Transcript::new(&staged, None);
        t.line(&call(json!({"file_path":"p.html"})));
        for value in [json!({}), json!({"url":"https://evil.example/artifact/AbC_123-xyz"})] {
            assert_eq!(t.line(&result(value)), [Step::Failed(PublishError::UrlNotFound)]);
        }
    }

    #[test]
    fn stops_calls_outside_the_task() {
        let root = Scratch::new();
        let staged = staged(&root);
        let stop = [Step::Failed(PublishError::UnexpectedAction)];
        for input in [
            json!({"file_path":"/etc/hostname"}),
            json!({"file_path":"p.html","url":OTHER}),
            json!({"file_path":"p.html","files":{"k":"/home/u/.ssh/id_rsa"}}),
            json!({"file_path":"p.html","force":true}),
            json!({"file_path":"p.html","capabilities":{"db":{}}}),
            json!({"action":"list"}),
            json!({"action":"read","url":URL}),
        ] {
            let mut t = Transcript::new(&staged, None);
            assert_eq!(t.line(&call(input.clone())), stop, "{input}");
            assert!(!t.take_approval(), "{input}");
        }
        for input in [
            // Would create a second page instead of updating the first.
            json!({"file_path":"p.html"}),
            json!({"file_path":"p.html","url":OTHER}),
            json!({"action":"read","url":OTHER}),
        ] {
            let mut t = Transcript::new(&staged, Some(URL));
            assert_eq!(t.line(&call(input.clone())), stop, "{input}");
        }
        let bash = json!({"type":"assistant","message":{"content":[
            {"type":"tool_use","id":"b","name":"Bash","input":{}}]}});
        assert_eq!(Transcript::new(&staged, None).line(&bash.to_string()), stop);
    }

    #[test]
    fn an_update_reads_first_and_must_keep_the_link() {
        let root = Scratch::new();
        let staged = staged(&root);
        let mut t = Transcript::new(&staged, Some(URL));
        assert!(!t.take_approval());
        assert_eq!(t.line(&call(json!({"action":"read","url":URL}))), []);
        // One checked call, one approval.
        assert!(t.take_approval() && !t.take_approval());
        let update = call(json!({"action":"publish","file_path":"p.html","url":URL}));
        assert_eq!(t.line(&update), [Step::Publishing]);
        let moved = t.line(&result(json!({"url":OTHER})));
        assert_eq!(moved, [Step::Failed(PublishError::UnexpectedAction)]);
        let kept = t.line(&result(json!({"url":URL,"updated":true})));
        assert!(matches!(&kept[..], [Step::Published(p)] if p.updated && p.url == URL));
    }

    #[test]
    fn tells_apart_the_ways_a_turn_ends_without_a_page() {
        let root = Scratch::new();
        let staged = staged(&root);
        let end = |lines: &[String]| {
            let mut t = Transcript::new(&staged, None);
            for line in lines {
                t.line(line);
            }
            match t.line(END).pop() {
                Some(Step::Failed(error)) => error,
                other => panic!("{other:?}"),
            }
        };
        let no_tool = json!({"type":"api-request-shape","shape":{"tools":[{"name":"Read"}]}});
        assert_eq!(end(&[no_tool.to_string()]), PublishError::ArtifactsDisabled);
        assert_eq!(end(&[failure("Artifacts need a claude.ai login")]), PublishError::NotLoggedIn);
        assert_eq!(end(&[failure("rendered page is too large")]), PublishError::FileTooLarge);
        assert_eq!(end(&[failure("Permission denied")]), PublishError::PermissionDenied);
        assert_eq!(end(&[failure("boom")]), PublishError::Failed("boom".into()));
        let text = json!({"type":"assistant","message":{"content":[{"type":"text","text":"No."}]}});
        assert_eq!(end(&[text.to_string()]), PublishError::Declined("No.".into()));
        assert_eq!(Transcript::new(&staged, None).line("not json"), []);
    }

    #[test]
    fn follows_whole_lines_and_removes_only_its_own_session() {
        use std::io::Write;
        let root = Scratch::new();
        let project = root.0.join("-some-project");
        std::fs::create_dir_all(project.join("abc")).unwrap();
        std::fs::write(project.join("other.jsonl"), "x\n").unwrap();
        let mut follower = Follower::new(root.0.clone(), "abc".into());
        assert!(follower.new_lines().is_empty() && !follower.found());
        let mut file = std::fs::File::create(project.join("abc.jsonl")).unwrap();
        file.write_all(b"one\ntw").unwrap();
        assert_eq!(follower.new_lines(), ["one\n"]);
        file.write_all(b"o\n").unwrap();
        assert_eq!(follower.new_lines(), ["two\n"]);
        assert!(follower.new_lines().is_empty());
        follower.remove();
        assert!(!project.join("abc.jsonl").exists() && !project.join("abc").exists());
        assert!(project.join("other.jsonl").exists());
    }
}
