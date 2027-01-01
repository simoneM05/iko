//! What a live Claude session says about its servers' tools, and how it takes up
//! a sign-in done meanwhile. The CLI answers `mcp_status` and `mcp_reconnect`
//! control requests on the pipe it already has: no process is started and no
//! turn is paid.

use super::McpToolDetail;
use serde_json::{json, Value};

const REQUEST_ID: &str = "kitsubi-mcp-status";
const RECONNECT_ID: &str = "kitsubi-mcp-reconnect";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ServerTools {
    pub name: String,
    pub status: String,
    /// Where its definition comes from: user | local | project | dynamic | …
    pub scope: Option<String>,
    /// None: the CLI has no list for it (not connected).
    pub tools: Option<Vec<McpToolDetail>>,
}

/// The line to write to the session, once its `init` has arrived.
pub fn request_line() -> String {
    json!({
        "type": "control_request",
        "request_id": REQUEST_ID,
        "request": { "subtype": "mcp_status" },
    })
    .to_string()
}

/// Asks the session to connect to one server again: it reads the sign-in the
/// CLI keeps only when it connects. A name it does not have is only refused.
pub fn reconnect_line(name: &str) -> String {
    json!({
        "type": "control_request",
        "request_id": RECONNECT_ID,
        "request": { "subtype": "mcp_reconnect", "serverName": name },
    })
    .to_string()
}

/// The answer to [`reconnect_line`], whichever it is: time to ask for the tools.
pub fn answers_reconnect(line: &str) -> bool {
    line.contains(RECONNECT_ID)
        && serde_json::from_str::<Value>(line)
            .is_ok_and(|value| value["type"] == "control_response" && value["response"]["request_id"] == RECONNECT_ID)
}

/// Whether this output line is the `init` of a session that has MCP servers.
pub fn starts_with_servers(line: &str) -> bool {
    // Cheap test first: this sees every line of the stream.
    line.contains(r#""init""#)
        && serde_json::from_str::<Value>(line).is_ok_and(|value| {
            value["type"] == "system"
                && value["subtype"] == "init"
                && value["mcp_servers"].as_array().is_some_and(|servers| !servers.is_empty())
        })
}

/// The answer to [`request_line`]. Only names, states and what the tools
/// declare are taken: the rest holds the servers' config, secrets included.
pub fn parse_answer(line: &str) -> Option<Vec<ServerTools>> {
    if !line.contains(REQUEST_ID) {
        return None;
    }
    let value: Value = serde_json::from_str(line).ok()?;
    let response = &value["response"];
    if value["type"] != "control_response" || response["request_id"] != REQUEST_ID {
        return None;
    }
    let text = |value: &Value| value.as_str().map(str::to_string);
    let servers = response.pointer("/response/mcpServers")?.as_array()?;
    let server = |server: &Value| {
        let tools = server["tools"].as_array().map(|tools| {
            let tool = |tool: &Value| {
                // Left out by the CLI when false: that reads as "does not say".
                let read_only = tool["annotations"]["readOnly"].as_bool();
                Some(McpToolDetail::new(tool["name"].as_str()?, tool["description"].as_str(), read_only))
            };
            tools.iter().filter_map(tool).collect()
        });
        Some(ServerTools {
            name: text(&server["name"])?,
            status: text(&server["status"])?,
            scope: text(&server["scope"]),
            tools,
        })
    };
    Some(servers.iter().filter_map(server).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Recorded from Claude Code 2.1.358 with a test server.
    #[test]
    fn a_real_answer_gives_the_tools_and_drops_the_config() {
        let line = r#"{"type":"control_response","response":{"subtype":"success","request_id":"kitsubi-mcp-status","response":{"mcpServers":[{"name":"my.srv x","status":"connected","config":{"type":"stdio","command":"python3","env":{"K":"secret"}},"scope":"dynamic","tools":[{"name":"look","annotations":{"readOnly":true}},{"name":"change","annotations":{}}]},{"name":"off","status":"needs-auth","scope":"user"}]}}}"#;
        let servers = parse_answer(line).unwrap();
        assert_eq!(servers[0].scope.as_deref(), Some("dynamic"));
        assert_eq!(
            servers[0].tools.as_deref().unwrap(),
            [McpToolDetail::new("look", None, Some(true)), McpToolDetail::new("change", None, None)]
        );
        assert_eq!((servers[1].status.as_str(), &servers[1].tools), ("needs-auth", &None));
        assert!(!format!("{servers:?}").contains("secret"));
    }

    /// Both answers recorded from Claude Code 2.1.358.
    #[test]
    fn an_answered_reconnect_is_recognised() {
        assert!(answers_reconnect(r#"{"type":"control_response","response":{"subtype":"success","request_id":"kitsubi-mcp-reconnect"}}"#));
        assert!(answers_reconnect(
            r#"{"type":"control_response","response":{"subtype":"error","request_id":"kitsubi-mcp-reconnect","error":"Server status: needs-auth","error_code":"mcp_server_needs_auth"}}"#
        ));
        assert!(!answers_reconnect(&reconnect_line("a")));
        assert!(!answers_reconnect(r#"{"type":"assistant","text":"kitsubi-mcp-reconnect"}"#));
        let line: Value = serde_json::from_str(&reconnect_line("a \"b\"\n")).unwrap();
        assert_eq!(line["request"], json!({ "subtype": "mcp_reconnect", "serverName": "a \"b\"\n" }));
        assert!(!reconnect_line("a\nb").contains('\n'), "one line on the pipe");
    }

    #[test]
    fn other_lines_are_left_alone() {
        assert!(parse_answer(r#"{"type":"assistant","text":"kitsubi-mcp-status"}"#).is_none());
        assert!(parse_answer(r#"{"type":"control_response","response":{"subtype":"error","request_id":"kitsubi-mcp-status","error":"?"}}"#).is_none());
        assert!(starts_with_servers(r#"{"type":"system","subtype":"init","mcp_servers":[{"name":"a","status":"pending"}]}"#));
        for other in [
            r#"{"type":"system","subtype":"init","mcp_servers":[]}"#,
            r#"{"type":"system","subtype":"init"}"#,
            r#"{"type":"assistant","message":{"content":"\"init\""}}"#,
        ] {
            assert!(!starts_with_servers(other), "{other}");
        }
    }
}
