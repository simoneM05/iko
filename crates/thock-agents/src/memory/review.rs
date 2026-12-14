//! Background review (the "review in background after the session" switch):
//! at session end (or every N turns) run one lightweight model call through
//! the engine's configured API provider, read the conversation, get back
//! whatever is worth keeping long term as fixed-shape JSON, then run each item
//! through the same write gate as the memory tool (scan / capacity / approval).
//!
//! HTTP through the provider only: with no custom provider (official login,
//! local config) it skips explicitly and says why, never quietly switching to
//! another way of calling the model. Provider fields are resolved by reusing
//! the provider_files env mapping; the model defaults to the current
//! session's, and a cheaper model configured in the provider is not
//! overridden here.
//!
//! The review itself is not persisted: results either go into memory or are
//! left in the pending queue for the user. Running reviews are deduplicated
//! with an in-process set; only one runs per Bot at a time.

use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::sync::Mutex;
use std::time::Duration;

use super::pending::{gated, WriteOp, WriteOutcome};
use super::{ledger, render, MemoryError, Target};
use crate::db::Db;

/// Cap on the conversation excerpt sent to the model (keeps the most recent
/// part: later context is more relevant).
const MAX_TRANSCRIPT_CHARS: usize = 12_000;
/// Max ops executed per review (the model sometimes splits one thing into
/// several writes).
const MAX_OPS: usize = 8;
/// Generation cap for the review reply; a curation task should not write essays.
const MAX_REPLY_TOKENS: u32 = 2_048;

/// Review result. `status` is a coarse status for the UI:
/// - `applied`: at least one entry was written;
/// - `staged`: at least one was turned into a pending write (switch on);
/// - `empty`: nothing worth keeping was found;
/// - `skipped`: did not run (switch off / no usable provider / a review is
///   already running for this Bot);
/// - `failed`: ran but failed (HTTP, parsing, provider returned an error).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewOutcome {
    pub status: String,
    pub applied: usize,
    pub staged: usize,
    pub failed: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
    pub at: i64,
}

impl ReviewOutcome {
    fn new(status: &str, message: Option<String>) -> Self {
        Self {
            status: status.to_string(),
            applied: 0,
            staged: 0,
            failed: 0,
            message,
            at: now_ms(),
        }
    }

    fn skipped(reason: &str) -> Self {
        Self::new("skipped", Some(reason.to_string()))
    }

    fn failed(message: impl Into<String>) -> Self {
        Self::new("failed", Some(message.into()))
    }
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// One curation op returned by the model (already structurally validated).
#[derive(Debug, Clone, PartialEq)]
pub enum MemoryOp {
    Add {
        target: Target,
        content: String,
    },
    Replace {
        target: Target,
        content: String,
        old_text: String,
    },
    Remove {
        target: Target,
        old_text: String,
    },
}

/// Parse result: executable ops + number of skipped bad items (invalid JSON
/// from the model fails the whole run; a single malformed item is just
/// skipped, so one bad item does not bring down the whole review).
#[derive(Debug, Default)]
pub struct ParsedOps {
    pub ops: Vec<MemoryOp>,
    pub invalid: usize,
}

fn target_of(value: Option<&Value>) -> Option<Target> {
    match value.and_then(Value::as_str).map(str::trim) {
        Some("memory") => Some(Target::Memory),
        Some("user") => Some(Target::User),
        _ => None,
    }
}

fn text_of(value: Option<&Value>) -> Option<String> {
    value
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|text| !text.is_empty())
        .map(str::to_string)
}

/// Read a slice of the model reply as JSON: tolerates ```json fences and
/// explanatory text around it, taking only the object between the first `{`
/// and the last `}`.
fn json_slice(reply: &str) -> Option<&str> {
    let start = reply.find('{')?;
    let end = reply.rfind('}')?;
    (end > start).then(|| &reply[start..=end])
}

/// Validate `memory_ops`: items with an unknown action/target, add/replace
/// without content, or replace/remove without old_text are counted as invalid
/// and skipped; items beyond [`MAX_OPS`] are counted too.
pub fn parse_ops(reply: &str) -> Result<ParsedOps, String> {
    let slice = json_slice(reply).ok_or_else(|| "reply contained no JSON object".to_string())?;
    let value: Value = serde_json::from_str(slice).map_err(|e| format!("invalid JSON: {e}"))?;
    let raw_ops = match value.get("memory_ops") {
        None | Some(Value::Null) => Vec::new(),
        Some(Value::Array(items)) => items.clone(),
        Some(_) => return Err("memory_ops is not an array".to_string()),
    };
    let mut parsed = ParsedOps::default();
    for item in raw_ops {
        let action = item.get("action").and_then(Value::as_str).map(str::trim);
        let target = target_of(item.get("target"));
        let content = text_of(item.get("content"));
        let old_text = text_of(item.get("old_text"));
        let op = match (action, target) {
            (Some("add"), Some(target)) => content.map(|content| MemoryOp::Add { target, content }),
            (Some("replace"), Some(target)) => match (content, old_text) {
                (Some(content), Some(old_text)) => Some(MemoryOp::Replace {
                    target,
                    content,
                    old_text,
                }),
                _ => None,
            },
            (Some("remove"), Some(target)) => {
                old_text.map(|old_text| MemoryOp::Remove { target, old_text })
            }
            _ => None,
        };
        match op {
            Some(op) if parsed.ops.len() < MAX_OPS => parsed.ops.push(op),
            _ => parsed.invalid += 1,
        }
    }
    Ok(parsed)
}

/// Review prompt (a narrowed version of plan §8.5: learning suggestions are
/// left for a later phase, here we only want memory ops).
pub fn review_prompt(
    memory: &str,
    user: &str,
    memory_usage: (usize, usize),
    user_usage: (usize, usize),
    transcript: &str,
) -> String {
    let (memory_used, memory_limit) = memory_usage;
    let (user_used, user_limit) = user_usage;
    let memory = if memory.trim().is_empty() {
        "(empty)"
    } else {
        memory
    };
    let user = if user.trim().is_empty() {
        "(empty)"
    } else {
        user
    };
    format!(
        "You are a memory curator. Read the conversation excerpt below and decide whether it contains information worth keeping long term.\n\n\
         Current bot notes (MEMORY, {memory_used}/{memory_limit} chars):\n{memory}\n\n\
         Current user profile (USER, {user_used}/{user_limit} chars):\n{user}\n\n\
         Conversation excerpt:\n{transcript}\n\n\
         Criteria:\n\
         - Only keep information that future conversations will need: user preferences, corrections, lessons learned from mistakes, environment facts, important results\n\
         - Less is more: if nothing is worth keeping, return an empty array\n\
         - Prefer replace to merge into an existing entry; do not add near-duplicate entries\n\
         - User preferences and habits go to target=user; project and environment facts, corrections and lessons go to target=memory\n\
         - Never store keys, passwords, tokens or sensitive personal information\n\
         - Do not store trivia, public knowledge, large blocks of code or logs, or temporary details that only matter to this session\n\
         - Write entries in the same language as the conversation\n\n\
         Output a single JSON object only, with no explanation and no Markdown code fence:\n\
         {{\"memory_ops\":[{{\"action\":\"add|replace|remove\",\"target\":\"memory|user\",\
         \"content\":\"the full new entry (for replace, the whole new content)\",\
         \"old_text\":\"for replace/remove, a substring that uniquely identifies the old entry\",\"reason\":\"one-sentence reason\"}}]}}"
    )
}

/// Keep only the most recent part of the excerpt: the review looks at the
/// session that just ended, and later content is more relevant.
pub fn clip_transcript(transcript: &str) -> String {
    let count = transcript.chars().count();
    if count <= MAX_TRANSCRIPT_CHARS {
        return transcript.to_string();
    }
    let mut clipped: String = transcript
        .chars()
        .skip(count - MAX_TRANSCRIPT_CHARS)
        .collect();
    clipped.insert_str(0, "…(earlier messages omitted)\n");
    clipped
}

/// Execute the curation ops one by one through the same write gate as the
/// memory tool. A single failure does not stop the rest: count it, continue,
/// and report the first failure reason. Returns (applied, staged, failed, first error).
pub fn apply_ops(
    db: &Db,
    bot_id: &str,
    ops: &[MemoryOp],
) -> Result<(usize, usize, usize, Option<String>), MemoryError> {
    let mut applied = 0;
    let mut staged = 0;
    let mut failed = 0;
    let mut first_error: Option<String> = None;
    // A USER write belongs to no Bot, but the approval switch is taken from
    // the Bot issuing the write; read once per review, shared by all ops.
    let bot = Some(bot_id);
    let approval = crate::bots::memory_write_approval(bot_id);
    for op in ops {
        let write = match op {
            MemoryOp::Add { target, content } => {
                (*target, WriteOp::Add { content: content.as_str() })
            }
            MemoryOp::Replace {
                target,
                content,
                old_text,
            } => (
                *target,
                WriteOp::Replace {
                    old_text: old_text.as_str(),
                    content: content.as_str(),
                },
            ),
            MemoryOp::Remove { target, old_text } => (
                *target,
                WriteOp::Remove {
                    old_text: old_text.as_str(),
                },
            ),
        };
        let outcome = gated(db, write.0, bot, approval, write.1, "review");
        match outcome {
            Ok(WriteOutcome::Applied { .. }) => applied += 1,
            Ok(WriteOutcome::Staged { .. }) => staged += 1,
            Err(error) => {
                failed += 1;
                first_error.get_or_insert(error.message);
            }
        }
    }
    Ok((applied, staged, failed, first_error))
}

/// Only one review per Bot at a time (the frontend has an in-flight guard; the
/// backend adds another layer: two racing triggers should not pay for two
/// model calls).
static IN_FLIGHT: Mutex<Option<HashSet<String>>> = Mutex::new(None);

struct InFlight(String);

impl InFlight {
    fn begin(bot_id: &str) -> Option<Self> {
        let mut guard = IN_FLIGHT.lock().unwrap_or_else(|e| e.into_inner());
        let set = guard.get_or_insert_with(HashSet::new);
        if set.contains(bot_id) {
            return None;
        }
        set.insert(bot_id.to_string());
        Some(Self(bot_id.to_string()))
    }
}

impl Drop for InFlight {
    fn drop(&mut self) {
        // Clear even when poisoned (into_inner): otherwise one panic would
        // leave this Bot busy forever.
        let mut guard = IN_FLIGHT.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(set) = guard.as_mut() {
            set.remove(&self.0);
        }
    }
}

/// All fields needed for one provider call (already resolved from the
/// provider JSON / env mapping).
#[derive(Debug, Clone, PartialEq)]
pub struct Wire {
    /// `anthropic` | `openai` | `openai-responses`
    pub kind: &'static str,
    pub base_url: String,
    pub api_key: String,
    pub model: String,
}

fn non_empty(value: Option<&str>) -> Option<String> {
    value
        .map(str::trim)
        .filter(|text| !text.is_empty())
        .map(str::to_string)
}

/// Resolve call parameters from the provider config. `model` is the current
/// session's model (preferred), with the provider's configured model as
/// fallback; if neither is available the call cannot be made and the reason
/// is reported to the UI.
pub fn resolve_wire(
    engine: &str,
    provider: &Value,
    session_model: Option<&str>,
) -> Result<Wire, String> {
    let env = crate::provider_files::channel_env(engine, provider)
        .map_err(|e| format!("channel env: {e}"))?;
    let from_env = |key: &str| non_empty(env.get(key).map(String::as_str));
    let from_json = |key: &str| non_empty(provider.get(key).and_then(Value::as_str));
    let pick = |keys: &[&str]| keys.iter().find_map(|key| from_env(key).or_else(|| from_json(key)));

    // codex providers put wire_api in configToml; responses uses /responses,
    // everything else (the relay preset default) uses chat/completions.
    let responses = engine == "codex"
        && provider
            .get("configToml")
            .and_then(Value::as_str)
            .is_some_and(|toml| toml.replace(' ', "").contains("wire_api=\"responses\""));

    let kind = if engine == "claude" {
        "anthropic"
    } else if responses {
        "openai-responses"
    } else {
        "openai"
    };
    let base_url = pick(&[
        "ANTHROPIC_BASE_URL",
        "OPENAI_BASE_URL",
        "KIMI_BASE_URL",
        "XAI_API_BASE_URL",
        "baseUrl",
    ])
    .ok_or_else(|| "channel has no base URL".to_string())?;
    let api_key = pick(&[
        "ANTHROPIC_AUTH_TOKEN",
        "ANTHROPIC_API_KEY",
        "OPENAI_API_KEY",
        "KIMI_API_KEY",
        "XAI_API_KEY",
        "apiKey",
    ])
    .ok_or_else(|| "channel has no API key".to_string())?;
    // The session model of a Claude provider is often an alias
    // (opus/sonnet/...); sending it over HTTP as-is makes the provider treat it
    // as an unknown model, so reuse the spawn resolution (slot mapping + strip
    // `[1m]` - that is a CLI beta convention, not a model id).
    // "default" is the UI's "provider default", not a model id.
    let session_model = non_empty(session_model).filter(|model| model != "default");
    let model = if engine == "claude" {
        crate::engine::resolve_claude_channel_model(
            session_model.as_deref(),
            provider,
            &env,
        )
        .or_else(|| from_env("ANTHROPIC_DEFAULT_SONNET_MODEL"))
        .or_else(|| from_env("ANTHROPIC_DEFAULT_HAIKU_MODEL"))
        .or_else(|| from_json("model"))
    } else {
        session_model
            .or_else(|| from_json("model"))
            .or_else(|| from_env("ANTHROPIC_MODEL"))
            .or_else(|| from_env("KIMI_MODEL_NAME"))
    }
    .map(|model| model.strip_suffix("[1m]").unwrap_or(&model).to_string())
    .ok_or_else(|| "channel has no model".to_string())?;
    Ok(Wire {
        kind,
        base_url,
        api_key,
        model,
    })
}

/// Candidate POST URLs: the provider base may be an origin, include `/v1`, or
/// use a vendor-specific prefix. When the base already has a version segment,
/// `/v1` is not appended (`.../v1/v1/chat/completions` would only waste a
/// request); without one, both forms are tried.
fn request_urls(wire: &Wire) -> Vec<String> {
    let base = wire.base_url.trim().trim_end_matches('/').to_string();
    let versioned = base
        .rsplit('/')
        .next()
        .is_some_and(|segment| {
            segment.len() > 1
                && segment.starts_with('v')
                && segment[1..].chars().all(|c| c.is_ascii_digit())
        });
    fn push_unique(urls: &mut Vec<String>, url: String) {
        if !urls.contains(&url) {
            urls.push(url);
        }
    }
    let suffix = match wire.kind {
        "anthropic" => "/messages",
        "openai-responses" => "/responses",
        _ => "/chat/completions",
    };
    let mut urls: Vec<String> = Vec::new();
    if versioned {
        push_unique(&mut urls, format!("{base}{suffix}"));
    } else if wire.kind == "anthropic" {
        // The Anthropic routing convention is /v1/messages; try it first for
        // a base without a version segment.
        push_unique(&mut urls, format!("{base}/v1{suffix}"));
        push_unique(&mut urls, format!("{base}{suffix}"));
    } else {
        push_unique(&mut urls, format!("{base}{suffix}"));
        push_unique(&mut urls, format!("{base}/v1{suffix}"));
    }
    urls
}

fn request_body(wire: &Wire, prompt: &str) -> Value {
    match wire.kind {
        "anthropic" => json!({
            "model": wire.model,
            "max_tokens": MAX_REPLY_TOKENS,
            "temperature": 0,
            "messages": [{ "role": "user", "content": prompt }],
        }),
        "openai-responses" => json!({
            "model": wire.model,
            "max_output_tokens": MAX_REPLY_TOKENS,
            "input": prompt,
        }),
        _ => json!({
            "model": wire.model,
            "max_tokens": MAX_REPLY_TOKENS,
            "temperature": 0,
            "stream": false,
            "messages": [{ "role": "user", "content": prompt }],
        }),
    }
}

/// Extract the model's text reply from the response body. Anthropic uses
/// `content[].text`, OpenAI chat uses `choices[0].message.content` (some
/// providers return an array), Responses uses
/// `output[].content[].text`.
fn reply_text(wire: &Wire, body: &Value) -> Option<String> {
    match wire.kind {
        "anthropic" => {
            let mut out = String::new();
            for block in body.get("content")?.as_array()? {
                if block.get("type").and_then(Value::as_str) == Some("text") {
                    if let Some(text) = block.get("text").and_then(Value::as_str) {
                        out.push_str(text);
                    }
                }
            }
            (!out.trim().is_empty()).then_some(out)
        }
        "openai-responses" => {
            let mut out = String::new();
            for item in body.get("output")?.as_array()? {
                let Some(content) = item.get("content").and_then(Value::as_array) else {
                    continue;
                };
                for block in content {
                    if let Some(text) = block.get("text").and_then(Value::as_str) {
                        out.push_str(text);
                    }
                }
            }
            (!out.trim().is_empty()).then_some(out)
        }
        _ => match body.pointer("/choices/0/message/content") {
            Some(Value::String(text)) => (!text.trim().is_empty()).then(|| text.clone()),
            Some(Value::Array(blocks)) => {
                let mut out = String::new();
                for block in blocks {
                    if let Some(text) = block.get("text").and_then(Value::as_str) {
                        out.push_str(text);
                    }
                }
                (!out.trim().is_empty()).then_some(out)
            }
            _ => None,
        },
    }
}

/// On error, take the start of the body returned by the provider so the UI
/// can explain why it failed (401, model not found...).
fn error_excerpt(status: u16, body: &str) -> String {
    let excerpt: String = body.trim().chars().take(300).collect();
    if excerpt.is_empty() {
        format!("HTTP {status}")
    } else {
        format!("HTTP {status}: {excerpt}")
    }
}

async fn call_channel(wire: &Wire, prompt: &str) -> Result<String, String> {
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(60))
        .build()
        .map_err(|e| format!("build http client: {e}"))?;
    let mut last_error: Option<String> = None;
    for url in request_urls(wire) {
        let mut request = client.post(&url).json(&request_body(wire, prompt));
        if wire.kind == "anthropic" {
            request = request
                .header("x-api-key", wire.api_key.as_str())
                .header("anthropic-version", "2023-06-01")
                .header("authorization", format!("Bearer {}", wire.api_key));
        } else {
            request = request.header("authorization", format!("Bearer {}", wire.api_key));
        }
        let response = match request.send().await {
            Ok(response) => response,
            Err(e) => {
                last_error = Some(format!("{url}: {e}"));
                continue;
            }
        };
        let status = response.status();
        let body = response.text().await.unwrap_or_default();
        if !status.is_success() {
            last_error = Some(format!("{url}: {}", error_excerpt(status.as_u16(), &body)));
            continue;
        }
        let Ok(value) = serde_json::from_str::<Value>(&body) else {
            last_error = Some(format!("{url}: reply was not JSON"));
            continue;
        };
        match reply_text(wire, &value) {
            Some(text) => return Ok(text),
            None => last_error = Some(format!("{url}: reply carried no text")),
        }
    }
    Err(last_error.unwrap_or_else(|| "no candidate endpoint succeeded".to_string()))
}

/// Run one review. `engine`/`provider_id` pick the provider, `model` is the
/// current session's model (provider default when None). The whole process
/// does not block the conversation: the caller just awaits this future (the
/// Tauri command waits on it in its own async task).
pub async fn review(
    db: &Db,
    bot_id: &str,
    engine: &str,
    provider_id: Option<&str>,
    model: Option<&str>,
    transcript: &str,
) -> ReviewOutcome {
    if !crate::bots::memory_review_enabled(bot_id) {
        return ReviewOutcome::skipped("disabled");
    }
    let Some(_guard) = InFlight::begin(bot_id) else {
        return ReviewOutcome::skipped("busy");
    };
    let provider = match crate::config::resolve_provider(engine, provider_id) {
        Ok(Some(provider)) => provider,
        Ok(None) => return ReviewOutcome::skipped("no_channel"),
        Err(error) => return ReviewOutcome::failed(error),
    };
    let wire = match resolve_wire(engine, &provider, model) {
        Ok(wire) => wire,
        Err(error) => return ReviewOutcome::skipped(&format!("channel_incomplete: {error}")),
    };
    // Build the prompt from the ledger snapshot first, then hand it to the provider.
    let (memory, user) = match (ledger(db, Target::Memory, bot_id), ledger(db, Target::User, "")) {
        (Ok(memory), Ok(user)) => (memory, user),
        (Err(error), _) | (_, Err(error)) => return ReviewOutcome::failed(error.message),
    };
    let prompt = review_prompt(
        &render(&memory.entries),
        &render(&user.entries),
        (memory.used, memory.limit),
        (user.used, user.limit),
        &clip_transcript(transcript),
    );
    let reply = match call_channel(&wire, &prompt).await {
        Ok(reply) => reply,
        Err(error) => return ReviewOutcome::failed(error),
    };
    // The user may have turned review off or deleted this Bot during the
    // model call: re-check before writing back, so a deleted Bot is not left
    // with entries nobody can see.
    if !crate::bots::memory_review_enabled(bot_id) {
        return ReviewOutcome::skipped("disabled");
    }
    let parsed = match parse_ops(&reply) {
        Ok(parsed) => parsed,
        Err(error) => return ReviewOutcome::failed(format!("review reply: {error}")),
    };
    if parsed.ops.is_empty() {
        return ReviewOutcome::new(
            "empty",
            (parsed.invalid > 0).then(|| format!("{} invalid ops ignored", parsed.invalid)),
        );
    }
    let (applied, staged, failed, first_error) = match apply_ops(db, bot_id, &parsed.ops) {
        Ok(counts) => counts,
        Err(error) => return ReviewOutcome::failed(error.message),
    };
    let status = if applied > 0 {
        "applied"
    } else if staged > 0 {
        "staged"
    } else {
        "failed"
    };
    let mut outcome = ReviewOutcome::new(status, first_error);
    outcome.applied = applied;
    outcome.staged = staged;
    outcome.failed = failed + parsed.invalid;
    outcome
}

#[cfg(test)]
mod tests;
