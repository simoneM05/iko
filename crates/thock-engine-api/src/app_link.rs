//! How a process reaches the running app to act on its window: one call, one
//! answer (the other end is `app_link.rs` of the desktop crate). Used by the
//! MCP server of the agents (thock-agents `app_control`) and by the engine of
//! the local models, which has no MCP client.

use std::net::Ipv4Addr;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::TcpStream;

/// Where the running app listens.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Link {
    pub port: u16,
    pub token: String,
}

/// One call, one line of JSON each way.
#[derive(Debug, Serialize, Deserialize)]
pub struct Call {
    pub token: String,
    pub workspace: String,
    pub tool: String,
    pub args: Value,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct Answer {
    pub ok: bool,
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image: Option<Picture>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct Picture {
    /// In base64.
    pub data: String,
    pub mime: String,
}

/// Longest call the app reads.
pub const MAX_LINE: u64 = 64 * 1024;
/// Longest answer: a picture of a page fits.
const MAX_ANSWER: u64 = 16 * 1024 * 1024;
/// More than the app gives its window to answer, the wait for the user and what
/// is then done in the page included.
const ANSWER_TIMEOUT: Duration = Duration::from_secs(65);
/// More than "Publish as artifact" may take, its wait included
/// (`Timeouts::whole` in thock-terminal).
pub const PUBLISH_TIMEOUT: Duration = Duration::from_secs(280);
pub const PUBLISH: &str = "publish_artifact";

pub fn link_path() -> PathBuf {
    thock_core::paths::app_home().join("app-link.json")
}

const CLOSED: &str = "Kitsubi is not running, so nothing was shown.";

/// Dropped before the answer, it closes the connection: the app takes that as
/// "no longer wanted".
pub async fn ask_app(link: &Path, workspace: &str, tool: &str, args: Value) -> Result<Answer, String> {
    let link: Link = std::fs::read_to_string(link)
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .ok_or(CLOSED)?;
    let mut stream = TcpStream::connect((Ipv4Addr::LOCALHOST, link.port)).await.map_err(|_| CLOSED)?;
    let io = |error: std::io::Error| format!("Kitsubi did not answer: {error}");
    let call = Call { token: link.token, workspace: workspace.into(), tool: tool.into(), args };
    let mut line = serde_json::to_vec(&call).map_err(|e| e.to_string())?;
    line.push(b'\n');
    if line.len() as u64 > MAX_LINE {
        return Err("That is too long: 60 KB at most. Put it in a file of the project and say where it is.".into());
    }
    stream.write_all(&line).await.map_err(io)?;
    let mut answer = String::new();
    let limit = if tool == PUBLISH { PUBLISH_TIMEOUT } else { ANSWER_TIMEOUT };
    tokio::time::timeout(limit, BufReader::new(stream.take(MAX_ANSWER)).read_line(&mut answer))
        .await
        .map_err(|_| match tool {
            PUBLISH => "Kitsubi did not answer in time. The page may be on claude.ai all the same: the user can look there before trying again.",
            _ => "Kitsubi did not answer in time.",
        })?
        .map_err(io)?;
    let answer: Answer = serde_json::from_str(&answer).map_err(|_| "Kitsubi refused the call.".to_string())?;
    if answer.ok { Ok(answer) } else { Err(answer.text) }
}
