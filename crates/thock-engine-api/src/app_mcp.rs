//! The server that lets an agent act on Kitsubi's window (`<exe> --app-mcp`,
//! thock-agents `app_control`): its name, its tools and how an engine starts
//! it. Every engine gets it: on its command line where it takes servers there
//! (`Engine::mount_on_demand`), else from `SendRequest::app_server`.

use crate::request::BuiltCommand;
use crate::on_demand::OnDemandServer;

/// Not "kitsubi": a user may have an entry of that name.
pub const SERVER_NAME: &str = "kitsubi-app";
pub const FLAG: &str = "--app-mcp";
pub const WORKSPACE_ARG: &str = "--workspace";

/// Tools that only show, inside Kitsubi, what the agent may read already: Claude
/// runs them without asking. `open_page` and `reload_page` are not here: an
/// address can carry data out, so the permission mode of the chat decides.
/// The same for `publish_artifact`, which sends a file to claude.ai.
pub const QUIET_TOOLS: [&str; 3] = ["status", "open_file", "show_panel"];

/// The entry for one launch in `workspace`. Nothing in it changes from one
/// message to the next, or Claude's process could not be used again.
pub fn server(workspace: &std::path::Path) -> Result<OnDemandServer, String> {
    let exe = std::env::current_exe().map_err(|e| format!("resolve own exe for the app tools: {e}"))?;
    Ok(OnDemandServer {
        name: SERVER_NAME.to_string(),
        command: exe.to_string_lossy().into_owned(),
        args: vec![FLAG.to_string(), WORKSPACE_ARG.to_string(), workspace.to_string_lossy().into_owned()],
        // Publishing a page is stopped by the app before this.
        tool_timeout_sec: Some(300),
        ..Default::default()
    })
}

/// The entry for a host that serves every project at once (dsh): each call
/// names its folder, and the app refuses one that is not an open project.
pub fn server_for_any_project() -> Result<OnDemandServer, String> {
    let mut server = server(std::path::Path::new(""))?;
    server.args.truncate(1);
    Ok(server)
}

/// How claude and codebuddy take `servers`: ours on the command line, as it
/// holds nothing private, the user's in a private file.
pub fn mount_for_claude(built: &mut BuiltCommand, servers: &[OnDemandServer], staging_dir: &str) -> Result<(), String> {
    let (ours, others): (Vec<_>, Vec<_>) = servers.iter().cloned().partition(|server| server.name == SERVER_NAME);
    if let Some(ours) = ours.first() {
        let config = serde_json::json!({ "mcpServers": { SERVER_NAME: ours.claude_json() } });
        built.command.arg("--mcp-config").arg(config.to_string());
        built.command.arg("--allowedTools").args(QUIET_TOOLS.map(|tool| format!("mcp__{SERVER_NAME}__{tool}")));
    }
    if !others.is_empty() {
        let path = crate::on_demand::stage_claude_config(&others, staging_dir)?;
        built.cleanup_files.push(path.clone());
        built.command.arg("--mcp-config").arg(path);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pages_are_never_approved_beforehand() {
        assert_eq!(QUIET_TOOLS, ["status", "open_file", "show_panel"]);
        assert_eq!(server(std::path::Path::new("/w")).unwrap().args, ["--app-mcp", "--workspace", "/w"]);
    }

    #[test]
    fn codex_waits_for_a_page_to_be_published() {
        let overrides = server(std::path::Path::new("/w")).unwrap().codex_overrides(|text| format!("{text:?}")).unwrap();
        assert!(overrides.contains(&"mcp_servers.kitsubi-app.tool_timeout_sec=300".to_string()), "{overrides:?}");
        let other = OnDemandServer { name: "docs".into(), ..Default::default() };
        assert_eq!(other.codex_overrides(|text| text.into()).unwrap().len(), 2);
    }
}
