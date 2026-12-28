//! Sub-agents and background commands in Claude Code's stream (2.1.358):
//! `system/task_*` lines tell when one starts, what it is doing and how it
//! ends; a sub-agent's own messages come as `assistant` / `user` lines whose
//! `parent_tool_use_id` is the call that started it.

use super::{tool_path_arg, EngineEvent, TaskKind, TaskPatch, TaskStatus, TaskStep};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;

/// What the later lines of a task are read against. Lives for one turn of the
/// process, follow-up turns included.
#[derive(Default)]
pub(crate) struct TaskState {
    tasks: HashMap<String, Known>,
    /// tool_use id -> task id.
    by_call: HashMap<String, String>,
    /// Housekeeping the CLI asks not to show.
    hidden: HashSet<String>,
}

struct Known {
    kind: TaskKind,
    background: bool,
    ended: bool,
    has_output: bool,
    model: Option<String>,
}

fn text<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    value[key].as_str().map(str::trim).filter(|text| !text.is_empty())
}

fn owned(value: &Value, key: &str) -> Option<String> {
    text(value, key).map(str::to_string)
}

fn kind(task_type: &str) -> TaskKind {
    match task_type {
        "local_agent" | "remote_agent" | "in_process_teammate" => TaskKind::Agent,
        "local_bash" => TaskKind::Shell,
        _ => TaskKind::Other,
    }
}

fn status(value: &Value) -> Option<TaskStatus> {
    match value["status"].as_str()? {
        "running" => Some(TaskStatus::Running),
        "completed" => Some(TaskStatus::Completed),
        "failed" => Some(TaskStatus::Failed),
        "stopped" | "killed" => Some(TaskStatus::Stopped),
        _ => None,
    }
}

/// The CLI names each output file after its task. Anything else did not come
/// from the CLI, whatever the line says.
fn output_file(task_id: &str, path: &str) -> Option<PathBuf> {
    let path = PathBuf::from(path);
    let named = path.file_name()?.to_str()? == format!("{task_id}.output");
    (named && path.is_absolute()).then_some(path)
}

/// The path in the text a background command answers with, for lines without
/// the structured `tool_use_result` (a sub-agent's).
fn output_file_in(task_id: &str, answer: &str) -> Option<PathBuf> {
    let rest = answer.split_once("Output is being written to: ")?.1;
    let name = format!("{task_id}.output");
    let end = rest.find(&name)? + name.len();
    output_file(task_id, &rest[..end])
}

impl TaskState {
    pub(crate) fn system(&mut self, subtype: &str, line: &Value, out: &mut Vec<EngineEvent>) {
        if !matches!(
            subtype,
            "task_started" | "task_progress" | "task_updated" | "task_notification"
        ) {
            return;
        }
        let Some(id) = owned(line, "task_id") else { return };
        if line["skip_transcript"] == true {
            self.hidden.insert(id.clone());
        }
        if self.hidden.contains(&id) {
            return;
        }
        let mut patch = TaskPatch::new(id.as_str());
        let usage = &line["usage"];
        patch.tokens = usage["total_tokens"].as_u64();
        patch.tool_uses = usage["tool_uses"].as_u64();
        patch.duration_ms = usage["duration_ms"].as_u64().or(line["duration_ms"].as_u64());
        match subtype {
            "task_started" => {
                let kind = kind(line["task_type"].as_str().unwrap_or(""));
                let background = line["is_backgrounded"] == true;
                patch.tool_call_id = owned(line, "tool_use_id");
                patch.parent_id = owned(line, "parent_task_id");
                patch.kind = Some(kind);
                patch.label = owned(line, "description");
                patch.agent_type = owned(line, "subagent_type");
                patch.prompt = owned(line, "prompt");
                patch.background = Some(background);
                patch.status = Some(TaskStatus::Running);
                patch.started_at = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .ok()
                    .map(|since| since.as_millis() as i64);
                if let Some(call) = &patch.tool_call_id {
                    self.by_call.insert(call.clone(), id.clone());
                }
                self.tasks.insert(
                    id,
                    Known { kind, background, ended: false, has_output: false, model: None },
                );
            }
            "task_progress" => patch.activity = owned(line, "description"),
            "task_updated" => {
                patch.status = status(&line["patch"]);
                patch.background = line["patch"]["is_backgrounded"].as_bool();
            }
            _ => {
                patch.status = status(line);
                patch.summary = owned(line, "summary");
                let path = text(line, "output_file").and_then(|path| output_file(&patch.id, path));
                self.found_output(&mut patch, path);
            }
        }
        if let Some(known) = self.tasks.get_mut(&patch.id) {
            if let Some(status) = patch.status {
                known.ended = status != TaskStatus::Running;
            }
            if let Some(background) = patch.background {
                known.background = background;
            }
        }
        push(patch, out);
    }

    /// Only for commands: a sub-agent's file is its whole raw transcript.
    fn found_output(&mut self, patch: &mut TaskPatch, path: Option<PathBuf>) {
        let (Some(path), Some(known)) = (path, self.tasks.get_mut(&patch.id)) else { return };
        if known.kind != TaskKind::Agent && !known.has_output {
            known.has_output = true;
            patch.has_output = Some(true);
            patch.output_file = Some(path);
        }
    }

    /// The answers to calls that started a task: where a background command
    /// writes, or the end of one that was waited for.
    pub(crate) fn call_results(&mut self, line: &Value, out: &mut Vec<EngineEvent>) {
        let details = &line["tool_use_result"];
        for block in line["message"]["content"].as_array().into_iter().flatten() {
            if block["type"] != "tool_result" {
                continue;
            }
            let Some(id) = block["tool_use_id"].as_str().and_then(|call| self.by_call.get(call)) else {
                continue;
            };
            let mut patch = TaskPatch::new(id.as_str());
            let Some(known) = self.tasks.get_mut(id) else { continue };
            if !known.background
                && (details["backgroundTaskId"] == patch.id.as_str() || details["isAsync"] == true)
            {
                known.background = true;
                patch.background = Some(true);
            }
            if known.background {
                let path = text(details, "backgroundOutputPath")
                    .and_then(|path| output_file(&patch.id, path))
                    .or_else(|| {
                        output_file_in(&patch.id, &crate::claude::tool_result_block_text(block))
                    });
                self.found_output(&mut patch, path);
            } else if !known.ended {
                known.ended = true;
                patch.status = Some(if block["is_error"] == true {
                    TaskStatus::Failed
                } else {
                    TaskStatus::Completed
                });
            }
            push(patch, out);
        }
    }

    /// One message of the sub-agent started by the call `parent`.
    pub(crate) fn subagent_message(&mut self, parent: &str, line: &Value, updates: bool, out: &mut Vec<EngineEvent>) {
        let blocks = line["message"]["content"].as_array().into_iter().flatten();
        let step = |step| EngineEvent::TaskStep { tool_call_id: parent.to_string(), step };
        match line["type"].as_str() {
            Some("assistant") => {
                self.note_model(parent, line, out);
                let updates = thock_engine_api::claude_updates::for_the_user(updates.then_some("updates"), text(&line["message"], "model"));
                out.extend(blocks.filter_map(|block| match block["type"].as_str()? {
                    "text" => Some(step(TaskStep::Text { text: owned(block, "text")? })),
                    "thinking" if updates => Some(step(TaskStep::Text { text: owned(block, "thinking")? })),
                    "thinking" => Some(step(TaskStep::Thinking { text: owned(block, "thinking")? })),
                    "tool_use" => {
                        let args = super::parse_tool_args_value(&block["input"]);
                        Some(step(TaskStep::Tool {
                            id: owned(block, "id")?,
                            name: owned(block, "name").unwrap_or_else(|| "tool".into()),
                            path: args.as_ref().and_then(tool_path_arg),
                            args,
                        }))
                    }
                    _ => None,
                }));
            }
            Some("user") => {
                // Its texts are the prompt and the CLI's own notes.
                out.extend(blocks.filter(|block| block["type"] == "tool_result").filter_map(|block| {
                    Some(EngineEvent::TaskStepResult {
                        tool_call_id: parent.to_string(),
                        id: owned(block, "tool_use_id")?,
                        output: line.get("toolUseResult").unwrap_or(&block["content"]).clone(),
                        is_error: block["is_error"] == true,
                    })
                }));
                self.call_results(line, out);
            }
            _ => {}
        }
    }

    fn note_model(&mut self, parent: &str, line: &Value, out: &mut Vec<EngineEvent>) {
        // `<synthetic>`: written by the CLI, no model behind it.
        let Some(model) = text(&line["message"], "model").filter(|model| !model.starts_with('<')) else {
            return;
        };
        let id = self.by_call.get(parent).map(String::as_str).or(line["agent_id"].as_str());
        let Some((id, known)) = id.and_then(|id| Some((id, self.tasks.get_mut(id)?))) else {
            return;
        };
        if known.model.as_deref() != Some(model) {
            known.model = Some(model.to_string());
            push(TaskPatch { model: known.model.clone(), ..TaskPatch::new(id) }, out);
        }
    }
}

/// A patch that says nothing is not worth an event.
fn push(patch: TaskPatch, out: &mut Vec<EngineEvent>) {
    if patch != TaskPatch::new(patch.id.as_str()) {
        out.push(EngineEvent::Task(patch));
    }
}

#[cfg(test)]
mod tests {
    use crate::claude::ClaudeEngine;
    use crate::{Engine, EngineEvent, TaskKind, TaskPatch, TaskStatus, TaskStep};
    use serde_json::{json, Value};

    /// Captured from Claude Code 2.1.358, texts forwarded: two background
    /// sub-agents, the second stopped while its command ran.
    const SUBAGENTS: &str = include_str!("testdata/claude_subagents.jsonl");
    /// Same CLI: a background command, and a sub-agent waited for.
    const COMMAND: &str = include_str!("testdata/claude_background_command.jsonl");

    fn feed(engine: &ClaudeEngine, line: &Value) -> Vec<EngineEvent> {
        let mut out = Vec::new();
        engine.parse_line(&line.to_string(), &mut out);
        out
    }

    fn replay(lines: &str) -> Vec<EngineEvent> {
        let engine = ClaudeEngine::new();
        let mut out = Vec::new();
        lines.lines().for_each(|line| engine.parse_line(line, &mut out));
        out
    }

    fn patches<'a>(events: &'a [EngineEvent], id: &str) -> Vec<&'a TaskPatch> {
        events
            .iter()
            .filter_map(|event| match event {
                EngineEvent::Task(patch) if patch.id == id => Some(patch),
                _ => None,
            })
            .collect()
    }

    fn started(id: &str, call: &str, task_type: &str, background: bool) -> Value {
        json!({"type":"system","subtype":"task_started","task_id":id,"tool_use_id":call,
            "description":"d","is_backgrounded":background,"task_type":task_type})
    }

    fn result(call: &str, content: &str, is_error: bool, details: Value) -> Value {
        json!({"type":"user","parent_tool_use_id":null,"tool_use_result":details,"message":{
            "role":"user","content":[{"type":"tool_result","tool_use_id":call,"content":content,"is_error":is_error}]}})
    }

    #[test]
    fn a_subagent_is_followed_from_start_to_end() {
        let events = replay(SUBAGENTS);
        let reader = patches(&events, "a95c0bbd0d35bf644");
        let start = reader[0];
        assert_eq!(start.tool_call_id.as_deref(), Some("toolu_01BjcBQmmfFLKrGEZ3He83US"));
        assert_eq!(start.kind, Some(TaskKind::Agent));
        assert_eq!(start.label.as_deref(), Some("lettore"));
        assert_eq!(start.agent_type.as_deref(), Some("general-purpose"));
        assert_eq!(start.background, Some(true));
        assert_eq!(start.status, Some(TaskStatus::Running));
        assert!(start.prompt.is_some() && start.started_at.is_some() && start.parent_id.is_none());

        let models: Vec<_> = reader.iter().filter_map(|patch| patch.model.as_deref()).collect();
        assert_eq!(models, ["claude-haiku-5-5"], "reported once");
        let progress = reader.iter().find(|patch| patch.activity.is_some()).unwrap();
        assert_eq!(progress.activity.as_deref(), Some("Reading a.txt"));
        assert_eq!((progress.tokens, progress.tool_uses, progress.duration_ms), (Some(15971), Some(1), Some(949)));
        assert!(progress.label.is_none(), "what it does now is not its name");

        let end = reader.last().unwrap();
        assert_eq!(end.status, Some(TaskStatus::Completed));
        assert!(end.summary.as_deref().unwrap().contains("alfa beta"));
        // Its file is the raw transcript: not something to show.
        assert!(reader.iter().all(|patch| patch.has_output.is_none() && patch.output_file.is_none()));

        let stopped = patches(&events, "af56af6ace09e9bec");
        assert_eq!(stopped.last().unwrap().status, Some(TaskStatus::Stopped));
        let command = patches(&events, "b8bd1l3mm");
        assert_eq!(command[0].parent_id.as_deref(), Some("af56af6ace09e9bec"));
        assert_eq!(command[0].kind, Some(TaskKind::Shell));
        assert_eq!(command.last().unwrap().status, Some(TaskStatus::Stopped));
    }

    #[test]
    fn a_subagents_messages_become_steps_of_its_call() {
        let events = replay(SUBAGENTS);
        let steps: Vec<_> = events
            .iter()
            .filter_map(|event| match event {
                EngineEvent::TaskStep { tool_call_id, step } => Some((tool_call_id.as_str(), step.clone())),
                _ => None,
            })
            .collect();
        let (reader, slow) = ("toolu_01BjcBQmmfFLKrGEZ3He83US", "toolu_01N1JFkMRoCznccxiQLNTkyW");
        assert_eq!(steps.len(), 3, "{steps:?}");
        assert!(matches!(&steps[0], (call, TaskStep::Tool { id, name, path, args })
            if *call == reader && id == "toolu_01XdXGU6wQLuheWeDmDPro4N" && name == "Read"
                && path.as_deref() == Some("/work/demo/a.txt") && args.is_some()));
        assert!(matches!(&steps[1], (call, TaskStep::Tool { name, .. }) if *call == slow && name == "Bash"));
        assert!(matches!(&steps[2], (call, TaskStep::Text { text }) if *call == reader && text.contains("alfa beta")));

        let results: Vec<_> = events
            .iter()
            .filter_map(|event| match event {
                EngineEvent::TaskStepResult { tool_call_id, id, output, is_error } => {
                    Some((tool_call_id.as_str(), id.as_str(), output.to_string(), *is_error))
                }
                _ => None,
            })
            .collect();
        assert_eq!(results.len(), 2);
        assert_eq!((results[0].0, results[0].1, results[0].3), (reader, "toolu_01XdXGU6wQLuheWeDmDPro4N", false));
        assert!(results[0].2.contains("alfa beta"));
        assert_eq!((results[1].0, results[1].3), (slow, true));
    }

    #[test]
    fn the_prompt_and_empty_blocks_are_no_steps() {
        let engine = ClaudeEngine::new();
        let line = |kind: &str, content: Value| {
            json!({"type":kind,"parent_tool_use_id":"call","message":{"content":content}})
        };
        for quiet in [
            line("user", json!([{"type":"text","text":"Do this"}])),
            line("user", json!("Do this")),
            line("assistant", json!([{"type":"text","text":" \n"},{"type":"thinking","thinking":"","signature":"x"}])),
        ] {
            assert!(feed(&engine, &quiet).is_empty(), "{quiet}");
        }
        let out = feed(&engine, &line("assistant", json!([{"type":"thinking","thinking":"hmm"}])));
        assert!(matches!(&out[..], [EngineEvent::TaskStep { step: TaskStep::Thinking { text }, .. }] if text == "hmm"));
    }

    /// Regression: a Haiku sub-agent replaced the conversation's model, and
    /// its tool results and refusals landed in the conversation's timeline.
    #[test]
    fn a_subagents_messages_never_touch_the_conversation() {
        let engine = ClaudeEngine::new();
        feed(&engine, &started("a1", "call", "local_agent", true));
        let refusal = "Claude requested permissions to read from /etc/x, but you haven't granted it yet.";
        for line in [
            json!({"type":"assistant","parent_tool_use_id":"call","agent_id":"a1","session_id":"s",
                "message":{"model":"claude-haiku-5-5","effort":"low","content":[
                    {"type":"tool_use","id":"t1","name":"Read","input":{"file_path":"/etc/x"}}]}}),
            json!({"type":"user","parent_tool_use_id":"call","agent_id":"a1","session_id":"s",
                "message":{"content":[{"type":"tool_result","tool_use_id":"t1","content":"ok"}]}}),
            json!({"type":"user","parent_tool_use_id":"call","agent_id":"a1","session_id":"s",
                "message":{"content":[{"type":"tool_result","tool_use_id":"t1","is_error":true,"content":refusal}]}}),
            json!({"type":"stream_event","parent_tool_use_id":"call","event":{"type":"content_block_delta",
                "index":0,"delta":{"type":"text_delta","text":"inner"}}}),
        ] {
            for event in feed(&engine, &line) {
                assert!(
                    matches!(event, EngineEvent::Task(_) | EngineEvent::TaskStep { .. } | EngineEvent::TaskStepResult { .. }),
                    "{event:?}"
                );
            }
        }
        // The conversation's own messages still count.
        let own = json!({"type":"assistant","parent_tool_use_id":null,"message":{"model":"claude-opus-5-6","content":[]}});
        assert!(feed(&engine, &own).iter().any(|event| matches!(event, EngineEvent::Model(model) if model == "claude-opus-5-6")));
    }

    #[test]
    fn a_background_command_names_its_output_once() {
        let events = replay(COMMAND);
        let command = patches(&events, "by7cfgn9m");
        assert_eq!(command[0].kind, Some(TaskKind::Shell));
        let named: Vec<_> = command.iter().filter(|patch| patch.has_output == Some(true)).collect();
        assert_eq!(named.len(), 1);
        assert_eq!(
            named[0].output_file.as_deref(),
            Some(std::path::Path::new("/tmp/claude-1000/-work-demo/session/tasks/by7cfgn9m.output"))
        );
        assert!(named[0].status.is_none(), "known while it runs, not at the end");
        assert_eq!(command.last().unwrap().status, Some(TaskStatus::Completed));
        assert_eq!(command.last().unwrap().duration_ms, Some(12039));
    }

    #[cfg(unix)]
    #[test]
    fn an_output_path_must_be_the_cli_s_own() {
        let answer = |path: &str| {
            let engine = ClaudeEngine::new();
            feed(&engine, &started("b1", "call", "local_bash", true));
            let text = format!("Command running in background with ID: b1. Output is being written to: {path}. You will be notified");
            let line = json!({"type":"user","parent_tool_use_id":"outer","message":{"content":[
                {"type":"tool_result","tool_use_id":"call","content":text}]}});
            feed(&engine, &line).into_iter().find_map(|event| match event {
                EngineEvent::Task(patch) => patch.output_file,
                _ => None,
            })
        };
        // A sub-agent's command: only the text says where.
        assert_eq!(answer("/tmp/a b/b1.output"), Some("/tmp/a b/b1.output".into()));
        assert_eq!(answer("/home/u/.ssh/id_rsa"), None);
        assert_eq!(answer("tasks/b1.output"), None);
        assert_eq!(answer("/tmp/other.output"), None);

        // What a command prints is not the CLI speaking.
        let engine = ClaudeEngine::new();
        feed(&engine, &started("b1", "call", "local_bash", false));
        let line = result("call", "Output is being written to: /x/b1.output", false, Value::Null);
        assert!(feed(&engine, &line).iter().all(|event| !matches!(event, EngineEvent::Task(patch) if patch.output_file.is_some())));
        // Nor does a call that started no task name one.
        let line = result("unknown", "", false, json!({"backgroundTaskId":"b9","backgroundOutputPath":"/x/b9.output"}));
        assert!(!feed(&engine, &line).iter().any(|event| matches!(event, EngineEvent::Task(_))));
    }

    #[test]
    fn the_answer_to_a_waited_call_ends_its_task() {
        for (is_error, status) in [(false, TaskStatus::Completed), (true, TaskStatus::Failed)] {
            let engine = ClaudeEngine::new();
            feed(&engine, &started("b1", "call", "local_bash", false));
            let out = feed(&engine, &result("call", "done", is_error, Value::Null));
            assert_eq!(patches(&out, "b1").last().unwrap().status, Some(status));
        }
        // Moved to the background while it ran: it goes on.
        let engine = ClaudeEngine::new();
        feed(&engine, &started("b1", "call", "local_bash", false));
        let out = feed(&engine, &result("call", "", false, json!({"backgroundTaskId":"b1"})));
        let patch = patches(&out, "b1")[0];
        assert_eq!((patch.background, patch.status), (Some(true), None));
        // One that was stopped stays so.
        let engine = ClaudeEngine::new();
        feed(&engine, &started("b1", "call", "local_agent", false));
        feed(&engine, &json!({"type":"system","subtype":"task_updated","task_id":"b1","patch":{"status":"killed"}}));
        assert!(patches(&feed(&engine, &result("call", "x", true, Value::Null)), "b1").is_empty());
    }

    #[test]
    fn housekeeping_and_empty_updates_are_silent() {
        let engine = ClaudeEngine::new();
        let mut hidden = started("h", "call", "local_agent", true);
        hidden["skip_transcript"] = json!(true);
        assert!(!feed(&engine, &hidden).iter().any(|event| matches!(event, EngineEvent::Task(_))));
        for line in [
            json!({"type":"system","subtype":"task_updated","task_id":"h","patch":{"status":"completed"}}),
            json!({"type":"system","subtype":"task_updated","task_id":"x","patch":{"status":"something new"}}),
        ] {
            assert!(feed(&engine, &line).is_empty(), "{line}");
        }
    }

    #[test]
    fn the_payload_has_the_names_the_ui_reads() {
        let patch = TaskPatch {
            tool_call_id: Some("c".into()),
            kind: Some(TaskKind::Shell),
            status: Some(TaskStatus::Stopped),
            has_output: Some(true),
            output_file: Some("/secret/b1.output".into()),
            ..TaskPatch::new("b1")
        };
        assert_eq!(
            serde_json::to_value(&patch).unwrap(),
            json!({"id":"b1","toolCallId":"c","type":"shell","status":"stopped","hasOutput":true})
        );
        let step = TaskStep::Tool { id: "t".into(), name: "Read".into(), path: None, args: None };
        assert_eq!(serde_json::to_value(&step).unwrap(), json!({"type":"tool","id":"t","name":"Read"}));
    }

    #[test]
    fn the_stop_line_is_a_control_request() {
        let line: Value = serde_json::from_str(&crate::claude::stop_task_line("a\"1")).unwrap();
        assert_eq!(line["type"], "control_request");
        assert_eq!(line["request"], json!({"subtype":"stop_task","task_id":"a\"1"}));
        assert!(!line["request_id"].as_str().unwrap().is_empty());
    }
}
