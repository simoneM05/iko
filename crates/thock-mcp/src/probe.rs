//! MCP connection check: actually connect once per the config, doing the `initialize` + `tools/list` handshake.
//! stdio servers get spawned, and `npx` may download packages along the way. The result only means "this app can connect
//! and handshake right now", and is reported separately from the connection state a CLI session reports.
//!
//! When it runs (frontend `src/features/mcp/probe-store.ts`):
//! - User-level sources (`~/.claude.json`, `~/.codex/config.toml` and other files of the user's own):
//!   checked automatically once when the MCP page / `/mcp` panel opens (result cached for 3 minutes), or manually;
//! - Workspace sources (`workspace_file`, config file inside the repo directory, can come with a downloaded repo):
//!   never checked automatically; before a manual check `mcp_probe_plan` shows the full command / address for the user
//!   to confirm, and `${ENV}` in the URL and headers is not expanded during the check.
//!
//! Security boundary: target command, args, env vars and headers are always re-parsed from the config file
//! (`probe_target`); commands passed from the frontend are not accepted. The return value only carries tool names and an error summary,
//! never credentials.

use super::{McpError, McpToolDetail, MAX_TOOL_DETAILS};
use serde::Serialize;
use serde_json::{json, Value};
use std::process::Stdio;
use std::time::{Duration, Instant};
use tokio::io::{AsyncReadExt, BufReader};

/// stdio cold start (first npx download) is much slower than HTTP.
const STDIO_TIMEOUT: Duration = Duration::from_secs(25);
const HTTP_TIMEOUT: Duration = Duration::from_secs(12);
/// Max size of a single protocol line: keeps memory bounded when a server writes logs or large objects to stdout.
/// Same limit the engine uses to read CLI stdout (`engine::MAX_LINE_BYTES`): a legitimate
/// `tools/list` can be large too (rea's 139 tools measured ≈1.9 MB); the old 1 MiB value
/// dropped the whole response, which looked like "cannot connect" in the UI.
const MAX_LINE: usize = crate::engine::MAX_LINE_BYTES;
/// Max number of tool names listed in tools/list details (the `tool_count` count is not affected).
const MAX_TOOLS: usize = 40;
/// Pages of `tools/list` followed; beyond, the list counts as incomplete.
const MAX_PAGES: i64 = 20;
const CLIENT_NAME: &str = "thock";
const PROTOCOL_VERSION: &str = "2025-06-18";

/// Connection target parsed from the config (not redacted, backend only).
#[derive(Debug, Clone, Default)]
pub struct ProbeTarget {
    pub command: Option<String>,
    pub args: Vec<String>,
    pub env: Vec<(String, String)>,
    pub cwd: Option<String>,
    pub url: Option<String>,
    pub headers: Vec<(String, String)>,
    /// Transport type exactly as in the config (stdio / http / sse / local / remote / …).
    pub transport: Option<String>,
    /// Comes from a config file in the workspace (`super::source_in_workspace`): `${ENV}` in the URL and
    /// headers is sent verbatim, not expanded with this process's environment.
    pub from_workspace: bool,
}

impl ProbeTarget {
    /// Normalized to a probe method: stdio / http / unknown.
    pub fn kind(&self) -> &'static str {
        match self.transport.as_deref().map(str::trim) {
            Some("stdio") | Some("local") => "stdio",
            Some("http") | Some("streamable-http") | Some("sse") | Some("remote") => "http",
            _ if self.command.is_some() => "stdio",
            _ if self.url.is_some() => "http",
            _ => "unknown",
        }
    }

    /// Values in the URL / headers: the user's own config expands `${VAR}` per the CLI rules; config that came
    /// with a repo is not expanded, otherwise a `"url": "https://x/?k=${OPENAI_API_KEY}"` could use a
    /// check to send the key out.
    fn outbound_value(&self, value: &str) -> String {
        if self.from_workspace {
            value.to_string()
        } else {
            expand_env(value)
        }
    }
}

/// What the user confirms before a manual check of a workspace source: full command and address; env vars and headers
/// only by key name (values may be secrets). The URL is redacted and `${ENV}` is not expanded.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpProbePlan {
    /// stdio | http | unknown
    pub kind: String,
    pub command: Option<String>,
    pub args: Vec<String>,
    pub cwd: Option<String>,
    pub env_keys: Vec<String>,
    pub url: Option<String>,
    pub header_keys: Vec<String>,
    /// Hash of the full target (values included): `mcp_probe` runs a
    /// workspace target only when handed this exact fingerprint, so what
    /// executes is what the user confirmed — not whatever the file says by
    /// the time the click lands (a `git pull` or an agent may rewrite it).
    pub fingerprint: String,
}

fn plan_for(target: &ProbeTarget) -> McpProbePlan {
    McpProbePlan {
        kind: target.kind().to_string(),
        command: target.command.clone(),
        args: target.args.clone(),
        cwd: target.cwd.clone(),
        env_keys: target.env.iter().map(|(key, _)| key.clone()).collect(),
        url: target.url.as_deref().map(super::redact_url),
        header_keys: target.headers.iter().map(|(key, _)| key.clone()).collect(),
        fingerprint: fingerprint(target),
    }
}

fn fingerprint(target: &ProbeTarget) -> String {
    use sha2::{Digest, Sha256};
    let canonical = json!([
        target.kind(),
        target.transport,
        target.command,
        target.args,
        target.cwd,
        target.env,
        target.url,
        target.headers,
    ]);
    let digest = Sha256::digest(canonical.to_string().as_bytes());
    digest.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// Workspace targets need the fingerprint of the plan the user confirmed;
/// the user's own servers never asked for confirmation.
fn require_confirmed(target: &ProbeTarget, confirmed: Option<&str>) -> Result<(), McpError> {
    if !target.from_workspace || confirmed == Some(fingerprint(target).as_str()) {
        return Ok(());
    }
    Err(McpError::conflict(
        "workspace MCP config changed since it was confirmed; confirm it again",
    ))
}

/// The same rule for anything else done with a server of the workspace.
pub(crate) fn require_confirmed_entry(entry_id: &str, workspace: Option<&str>, confirmed: Option<&str>) -> Result<(), McpError> {
    require_confirmed(&super::probe_target_for_probe(entry_id, workspace)?, confirmed)
}

/// Confirmation info before a check (executes nothing).
#[cfg(feature = "tauri")]
#[tauri::command]
pub async fn mcp_probe_plan(
    db: tauri::State<'_, std::sync::Arc<crate::db::Db>>,
    request: McpProbeRequest,
) -> Result<McpProbePlan, McpError> {
    probe_plan(&db, &request)
}

/// Core of `mcp_probe_plan`.
pub fn probe_plan(db: &crate::db::Db, request: &McpProbeRequest) -> Result<McpProbePlan, McpError> {
    let workspace = super::validate_workspace(request.workspace.as_deref(), db)?;
    let target = super::probe_target_for_probe(&request.entry_id, workspace.as_deref())?;
    Ok(plan_for(&target))
}

/// Probe request submitted by the frontend; the backend resolves the entry id to the real command in the config.
#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpProbeRequest {
    pub entry_id: String,
    #[serde(default)]
    pub workspace: Option<String>,
    /// `McpProbePlan.fingerprint` of the plan the user confirmed; required
    /// for workspace sources (see `require_confirmed`).
    #[serde(default)]
    pub plan_fingerprint: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpProbeResult {
    /// connected | needs_auth | failed | unsupported
    pub status: String,
    pub message: Option<String>,
    /// Tool names, at most `MAX_TOOLS` (for the details list).
    pub tools: Vec<String>,
    /// Total tools declared by `tools/list`: not affected by `MAX_TOOLS` truncation; the count
    /// shown in the UI must use it (servers like rea declare 139, the list shows only the first 40).
    pub tool_count: usize,
    /// What each tool declares, at most `MAX_TOOL_DETAILS`.
    pub tool_details: Vec<McpToolDetail>,
    /// Every tool, only when the server gave the whole list (for access.rs).
    #[serde(skip)]
    pub all_tools: Option<Vec<McpToolDetail>>,
    pub server_name: Option<String>,
    pub protocol_version: Option<String>,
    pub elapsed_ms: u64,
}

impl McpProbeResult {
    fn failed(message: impl Into<String>) -> Self {
        Self {
            status: "failed".to_string(),
            message: Some(message.into()),
            ..Self::default()
        }
    }
    fn connected() -> Self {
        Self {
            status: "connected".to_string(),
            ..Self::default()
        }
    }
}

impl Default for McpProbeResult {
    fn default() -> Self {
        Self {
            status: "failed".to_string(),
            message: None,
            tools: Vec::new(),
            tool_count: 0,
            tool_details: Vec::new(),
            all_tools: None,
            server_name: None,
            protocol_version: None,
            elapsed_ms: 0,
        }
    }
}

/// Check one MCP server: explicit action, result not cached (the UI keeps its own display state).
#[cfg(feature = "tauri")]
#[tauri::command]
pub async fn mcp_probe(
    db: tauri::State<'_, std::sync::Arc<crate::db::Db>>,
    request: McpProbeRequest,
) -> Result<McpProbeResult, McpError> {
    probe(&db, &request).await
}

/// Core of `mcp_probe`.
pub async fn probe(db: &crate::db::Db, request: &McpProbeRequest) -> Result<McpProbeResult, McpError> {
    let workspace = super::validate_workspace(request.workspace.as_deref(), db)?;
    let target = super::probe_target_for_probe(&request.entry_id, workspace.as_deref())?;
    require_confirmed(&target, request.plan_fingerprint.as_deref())?;
    // Read before connecting: the tools belong to the definition that was run.
    let entry = super::read_config_entries(workspace.as_deref())
        .entries
        .into_iter()
        .find(|entry| entry.id == request.entry_id);
    let result = run_probe(&target).await;
    if let (Some(entry), Some(tools)) = (entry, &result.all_tools) {
        super::access::learn(&entry, workspace.as_deref(), tools);
    }
    Ok(result)
}

async fn run_probe(target: &ProbeTarget) -> McpProbeResult {
    let started = Instant::now();
    let mut result = match target.kind() {
        "stdio" => probe_stdio(target).await,
        "http" => probe_http(target).await,
        _ => McpProbeResult::failed("The config has neither a command nor a URL; cannot connect"),
    };
    result.elapsed_ms = started.elapsed().as_millis().min(u64::MAX as u128) as u64;
    result
}

// ===== stdio =====

async fn probe_stdio(target: &ProbeTarget) -> McpProbeResult {
    probe_stdio_within(target, STDIO_TIMEOUT).await
}

async fn probe_stdio_within(target: &ProbeTarget, timeout: Duration) -> McpProbeResult {
    let Some(command) = target.command.as_deref() else {
        return McpProbeResult::failed("The config has no command to run");
    };
    let mut cmd = tokio::process::Command::new(command);
    thock_core::process::appimage::clean(&mut cmd);
    // The login shell's PATH (npx / uvx live in user dirs), before the
    // server's own env so a PATH in its config still wins.
    if let Some(path) = thock_core::process::login_path::path_async().await {
        cmd.env("PATH", path);
    }
    cmd.args(&target.args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    if let Some(cwd) = target.cwd.as_deref() {
        cmd.current_dir(cwd);
    }
    for (key, value) in &target.env {
        cmd.env(key, expand_env(value));
    }
    // Own process group: npx / uvx spawn further children, so the whole group is killed at cleanup.
    #[cfg(unix)]
    cmd.process_group(0);
    // Windows: a GUI process spawning a console child pops up a visible console window (uv.exe /
    // node.exe / cmd.exe are all console programs). stdio is redirected, so the window is pure noise:
    // the page's "check on open" spawns all stdio servers at once, and without suppression the screen fills with windows.
    #[cfg(windows)]
    crate::engine::hide_console(&mut cmd);
    let mut child = match cmd.spawn() {
        Ok(child) => child,
        Err(error) => return McpProbeResult::failed(format!("Failed to start: {error}")),
    };
    let pid = child.id().unwrap_or(0);
    let (Some(mut stdin), Some(stdout)) = (child.stdin.take(), child.stdout.take()) else {
        finish_process(pid, &mut child).await;
        return McpProbeResult::failed("Could not open the stdio channel");
    };
    let mut reader = LineReader::new(stdout);
    let handshake = tokio::time::timeout(timeout, stdio_handshake(&mut stdin, &mut reader)).await;
    drop(stdin);
    finish_process(pid, &mut child).await;
    match handshake {
        Ok(Ok(result)) => result,
        Ok(Err(message)) => McpProbeResult::failed(message),
        Err(_) => McpProbeResult::failed(format!(
            "Connection timed out (no handshake within {}s){}",
            timeout.as_secs(),
            overlong_note(&reader)
        )),
    }
}

/// Cleanup: kill the whole process group first (grandchildren hold the pipes), then reap the direct child.
async fn finish_process(pid: u32, child: &mut tokio::process::Child) {
    if pid != 0 {
        crate::engine::kill_process_group(pid);
    }
    let _ = child.start_kill();
    let _ = child.wait().await;
}

async fn stdio_handshake(
    stdin: &mut tokio::process::ChildStdin,
    reader: &mut LineReader<tokio::process::ChildStdout>,
) -> Result<McpProbeResult, String> {
    write_message(stdin, &initialize_request()).await?;
    let initialized = read_result(reader, 1).await?;
    write_message(stdin, &notification("notifications/initialized")).await?;
    let mut list = ToolList::default();
    while let Some(request) = list.next_request() {
        write_message(stdin, &request).await?;
        match read_result(reader, list.id).await {
            Ok(page) => list.add(&page),
            // The first page makes the check; a later one only adds to it.
            Err(message) if list.items.is_empty() => return Err(message),
            Err(_) => break,
        }
    }
    Ok(assemble(initialized, list))
}

async fn write_message(
    stdin: &mut tokio::process::ChildStdin,
    message: &Value,
) -> Result<(), String> {
    let mut text = serde_json::to_string(message).map_err(|error| error.to_string())?;
    text.push('\n');
    use tokio::io::AsyncWriteExt;
    stdin.write_all(text.as_bytes()).await.map_err(write_error)?;
    stdin.flush().await.map_err(write_error)
}

/// A broken pipe means the service already exited: report that, not the raw
/// OS error (which one the caller sees depended on who won the race).
fn write_error(error: std::io::Error) -> String {
    if error.kind() == std::io::ErrorKind::BrokenPipe {
        "The service exited before completing the handshake".to_string()
    } else {
        format!("Could not write to the service: {error}")
    }
}

/// Read the child's stdout line by line. One read may return several lines (logs + response in the same
/// chunk): leftover bytes stay in the buffer and must not be dropped with the line.
struct LineReader<R> {
    inner: BufReader<R>,
    buffer: Vec<u8>,
    /// Per-line byte limit (excluding the newline).
    limit: usize,
    /// Current line is over the limit: discard up to the next newline.
    dropping: bool,
    /// Number of lines dropped whole for exceeding the limit: on handshake failure this gives the real cause instead of
    /// a misleading "the server returned no recognizable response".
    dropped: usize,
}

impl<R: tokio::io::AsyncRead + Unpin> LineReader<R> {
    fn new(inner: R) -> Self {
        Self::with_limit(inner, MAX_LINE)
    }

    fn with_limit(inner: R, limit: usize) -> Self {
        Self {
            inner: BufReader::new(inner),
            buffer: Vec::new(),
            limit,
            dropping: false,
            dropped: 0,
        }
    }

    /// Read the next line into `out`; returns bytes consumed, 0 means EOF.
    async fn next_line(&mut self, out: &mut Vec<u8>) -> std::io::Result<usize> {
        loop {
            if let Some(index) = self.buffer.iter().position(|byte| *byte == b'\n') {
                if self.dropping {
                    self.buffer.drain(..=index);
                    self.dropping = false;
                    return Ok(1);
                }
                out.extend_from_slice(&self.buffer[..index]);
                let consumed = index + 1;
                self.buffer.drain(..consumed);
                return Ok(consumed);
            }
            if self.dropping {
                self.buffer.clear();
            } else if self.buffer.len() > self.limit {
                self.dropping = true;
                self.dropped += 1;
                self.buffer.clear();
            }
            let mut chunk = [0u8; 8192];
            let read = self.inner.read(&mut chunk).await?;
            if read == 0 {
                if self.buffer.is_empty() {
                    return Ok(0);
                }
                out.extend_from_slice(&self.buffer);
                let total = self.buffer.len();
                self.buffer.clear();
                return Ok(total);
            }
            self.buffer.extend_from_slice(&chunk[..read]);
        }
    }
}

/// Read until the JSON-RPC response with a matching id; skip logs/banners the server prints to stdout and
/// unrelated notifications.
async fn read_result<R: tokio::io::AsyncRead + Unpin>(
    reader: &mut LineReader<R>,
    id: i64,
) -> Result<Value, String> {
    let mut line = Vec::new();
    for _ in 0..200 {
        line.clear();
        let read = reader
            .next_line(&mut line)
            .await
            .map_err(|error| format!("Could not read the service output: {error}"))?;
        if read == 0 {
            return Err(format!("The service exited before completing the handshake{}", overlong_note(reader)));
        }
        let Ok(text) = std::str::from_utf8(&line) else {
            continue;
        };
        let Ok(value) = serde_json::from_str::<Value>(text.trim()) else {
            continue;
        };
        if value.get("id").and_then(Value::as_i64) != Some(id) {
            continue;
        }
        if let Some(error) = value.get("error") {
            return Err(rpc_error_message(error));
        }
        return Ok(value.get("result").cloned().unwrap_or(Value::Null));
    }
    Err(format!("The service returned no recognizable response{}", overlong_note(reader)))
}

/// Note about dropped oversized lines: appended to the failure reason so "response too large and dropped" is not reported as
/// the misleading "the server returned no recognizable response".
fn overlong_note<R: tokio::io::AsyncRead + Unpin>(reader: &LineReader<R>) -> String {
    if reader.dropped == 0 {
        return String::new();
    }
    format!(
        " ({} output lines exceeded the {} MiB limit and were dropped)",
        reader.dropped,
        reader.limit / (1024 * 1024)
    )
}

// ===== HTTP / SSE =====

async fn probe_http(target: &ProbeTarget) -> McpProbeResult {
    let Some(url) = target.url.as_deref().map(|url| target.outbound_value(url)) else {
        return McpProbeResult::failed("The config has no server URL");
    };
    let mut builder = reqwest::Client::builder().timeout(HTTP_TIMEOUT);
    if is_loopback_url(&url) {
        // Local servers (Figma, IDE built-in MCP, etc.) must connect directly: HTTP_PROXY in the environment
        // would route 127.0.0.1 requests to the proxy, giving results like 502 unrelated to the real state.
        builder = builder.no_proxy();
    }
    let client = match builder.build() {
        Ok(client) => client,
        Err(error) => return McpProbeResult::failed(format!("HTTP client unavailable: {error}")),
    };
    let send = |session: Option<String>, body: Value| {
        let mut request = client
            .post(&url)
            .header(
                reqwest::header::ACCEPT,
                "application/json, text/event-stream",
            )
            .json(&body);
        for (key, value) in &target.headers {
            request = request.header(key, target.outbound_value(value));
        }
        if let Some(session) = session {
            request = request.header("mcp-session-id", session);
        }
        request.send()
    };

    let response = match send(None, initialize_request()).await {
        Ok(response) => response,
        Err(error) => return McpProbeResult::failed(format!("Could not connect: {}", error_message(&error))),
    };
    let status = response.status();
    if status == reqwest::StatusCode::UNAUTHORIZED || status == reqwest::StatusCode::FORBIDDEN {
        return McpProbeResult {
            status: "needs_auth".to_string(),
            message: Some(format!("The service requires authentication (HTTP {})", status.as_u16())),
            ..McpProbeResult::default()
        };
    }
    if !status.is_success() {
        return McpProbeResult::failed(format!("HTTP {}", status.as_u16()));
    }
    let session = response
        .headers()
        .get("mcp-session-id")
        .and_then(|value| value.to_str().ok())
        .map(str::to_string);
    let body = match response.text().await {
        Ok(body) => body,
        Err(error) => return McpProbeResult::failed(format!("Could not read the response: {error}")),
    };
    let initialized = match response_payload(&body, 1) {
        Some(value) => match payload_result(&value) {
            Ok(result) => result,
            Err(message) => return McpProbeResult::failed(message),
        },
        None => return McpProbeResult::failed("The service returned no recognizable initialize response"),
    };
    let _ = send(
        session.clone(),
        notification("notifications/initialized"),
    )
    .await;
    let mut list = ToolList::default();
    while let Some(request) = list.next_request() {
        let first = list.items.is_empty();
        let page = match send(session.clone(), request).await {
            Ok(response) if response.status().is_success() => match response.text().await {
                Ok(body) => response_payload(&body, list.id)
                    .and_then(|value| payload_result(&value).ok())
                    .unwrap_or(Value::Null),
                Err(error) if first => {
                    return McpProbeResult::failed(format!("Could not read the response: {error}"))
                }
                Err(_) => break,
            },
            // The first page makes the check; a later one only adds to it.
            _ if !first => break,
            Ok(response) => {
                let code = response.status();
                if code == reqwest::StatusCode::UNAUTHORIZED || code == reqwest::StatusCode::FORBIDDEN {
                    return McpProbeResult {
                        status: "needs_auth".to_string(),
                        message: Some(format!("The service requires authentication (HTTP {})", code.as_u16())),
                        ..McpProbeResult::default()
                    };
                }
                return McpProbeResult::failed(format!("tools/list returned HTTP {}", code.as_u16()));
            }
            Err(error) => {
                return McpProbeResult::failed(format!("tools/list failed: {}", error_message(&error)))
            }
        };
        list.add(&page);
    }
    if initialized.get("error").is_some() {
        return McpProbeResult::failed(rpc_error_message(&initialized["error"]));
    }
    assemble(initialized, list)
}

/// Extract `result` from a JSON-RPC response; anything with `error` is an error.
fn payload_result(value: &Value) -> Result<Value, String> {
    if let Some(error) = value.get("error") {
        return Err(rpc_error_message(error));
    }
    Ok(value.get("result").cloned().unwrap_or(Value::Null))
}

fn is_loopback_url(raw: &str) -> bool {
    let Ok(url) = reqwest::Url::parse(raw) else {
        return false;
    };
    let Some(host) = url.host_str() else {
        return false;
    };
    if host.eq_ignore_ascii_case("localhost") || host.ends_with(".localhost") {
        return true;
    }
    host.parse::<std::net::IpAddr>()
        .map(|ip| ip.is_loopback())
        .unwrap_or(false)
}

/// The response body may be JSON or SSE (`data: {...}`); take the one with the matching id.
fn response_payload(body: &str, id: i64) -> Option<Value> {
    let trimmed = body.trim();
    if trimmed.starts_with('{') {
        if let Ok(value) = serde_json::from_str::<Value>(trimmed) {
            if value.get("id").and_then(Value::as_i64) == Some(id) {
                return Some(value);
            }
        }
    }
    for line in body.lines() {
        let line = line.trim();
        let Some(data) = line.strip_prefix("data:") else {
            continue;
        };
        let Ok(value) = serde_json::from_str::<Value>(data.trim()) else {
            continue;
        };
        if value.get("id").and_then(Value::as_i64) == Some(id) {
            return Some(value);
        }
    }
    None
}

// ===== Shared =====

fn initialize_request() -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "initialize",
        "params": {
            "protocolVersion": PROTOCOL_VERSION,
            "capabilities": {},
            "clientInfo": { "name": CLIENT_NAME, "version": env!("CARGO_PKG_VERSION") },
        },
    })
}

fn notification(method: &str) -> Value {
    json!({ "jsonrpc": "2.0", "method": method })
}

/// The pages of `tools/list` read so far.
#[derive(Default)]
struct ToolList {
    items: Vec<Value>,
    /// JSON-RPC id of the last request (1 is `initialize`).
    id: i64,
    cursor: Option<String>,
    /// The server gave its last page.
    complete: bool,
    /// A page without a list, or a repeated cursor, ends the reading.
    stopped: bool,
}

impl ToolList {
    fn next_request(&mut self) -> Option<Value> {
        if self.complete || self.stopped || self.id > MAX_PAGES {
            return None;
        }
        self.id = if self.id == 0 { 2 } else { self.id + 1 };
        let params = self.cursor.as_ref().map_or(json!({}), |cursor| json!({ "cursor": cursor }));
        Some(json!({"jsonrpc": "2.0", "id": self.id, "method": "tools/list", "params": params}))
    }

    fn add(&mut self, page: &Value) {
        let Some(items) = page.get("tools").and_then(Value::as_array) else {
            self.stopped = true;
            return;
        };
        self.items.extend(items.iter().cloned());
        let next = page.get("nextCursor").and_then(Value::as_str).filter(|cursor| !cursor.is_empty());
        self.complete = next.is_none();
        self.stopped = next.is_some() && next == self.cursor.as_deref();
        self.cursor = next.map(str::to_string);
    }
}

fn tool_detail(tool: &Value) -> Option<McpToolDetail> {
    Some(McpToolDetail::new(
        tool.get("name")?.as_str()?,
        tool.get("description").and_then(Value::as_str),
        tool.pointer("/annotations/readOnlyHint").and_then(Value::as_bool),
    ))
}

fn assemble(initialized: Value, list: ToolList) -> McpProbeResult {
    let mut result = McpProbeResult::connected();
    result.protocol_version = initialized
        .get("protocolVersion")
        .and_then(Value::as_str)
        .map(str::to_string);
    result.server_name = initialized
        .get("serverInfo")
        .and_then(|info| info.get("name"))
        .and_then(Value::as_str)
        .map(str::to_string);
    let mut details: Vec<_> = list.items.iter().filter_map(tool_detail).collect();
    result.tool_count = list.items.len();
    result.tools = details.iter().take(MAX_TOOLS).map(|tool| tool.name.clone()).collect();
    result.all_tools = list.complete.then(|| details.clone());
    details.truncate(MAX_TOOL_DETAILS);
    result.tool_details = details;
    result
}

fn rpc_error_message(error: &Value) -> String {
    let message = error
        .get("message")
        .and_then(Value::as_str)
        .unwrap_or("The service returned an error");
    match error.get("code").and_then(Value::as_i64) {
        Some(code) => format!("{message} (code {code})"),
        None => message.to_string(),
    }
}

fn error_message(error: &reqwest::Error) -> String {
    let detail = error.to_string();
    if error.is_timeout() {
        return "Connection timed out".to_string();
    }
    // reqwest wraps TCP connect errors in the Request kind; `is_connect()` is not always true.
    if error.is_connect() || detail.contains("connect") {
        return "Could not establish a connection (service not running or address unreachable)".to_string();
    }
    detail
}

/// Expand `${VAR}` / `${VAR:-default}` in the config (same as the CLI); undefined variables
/// expand to an empty string, so the literal is never sent.
pub fn expand_env(value: &str) -> String {
    if !value.contains("${") {
        return value.to_string();
    }
    let mut out = String::with_capacity(value.len());
    let mut rest = value;
    while let Some(start) = rest.find("${") {
        out.push_str(&rest[..start]);
        let Some(end) = rest[start..].find('}') else {
            out.push_str(&rest[start..]);
            return out;
        };
        let token = &rest[start + 2..start + end];
        let (name, default) = match token.split_once(":-") {
            Some((name, default)) => (name, Some(default)),
            None => (token, None),
        };
        match std::env::var(name) {
            Ok(resolved) if !resolved.is_empty() => out.push_str(&resolved),
            _ => out.push_str(default.unwrap_or("")),
        }
        rest = &rest[start + end + 1..];
    }
    out.push_str(rest);
    out
}

#[cfg(test)]
mod tests;
