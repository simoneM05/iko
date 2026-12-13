//! Come i motori montano il server MCP `memory` dell'app (memory/mcp.rs):
//! nome, variabile d'ambiente del Bot e comando (questo stesso eseguibile con
//! `--memory-mcp`). Il server vero resta nell'app; qui c'è solo la forma che
//! i crate motore scrivono nei loro canali (argv, `.omp/mcp.json`).

use thock_core::mcp_inject::McpServerSpec;

/// 环境变量名：omp 注入的工作区 mcp.json 不带每次运行的 Bot id，靠父 CLI 进程
/// 继承下来的这个变量把身份带进 MCP 子进程。
pub const BOT_ENV: &str = "THOCK_MEMORY_BOT";

/// MCP 服务器名。claude/codex 的挂载与 preapprove（`mcp__thock-memory`）都以
/// 它为准。
pub const SERVER_NAME: &str = "thock-memory";

fn spec_with(args: Vec<String>) -> Result<McpServerSpec, String> {
    let exe = std::env::current_exe().map_err(|e| format!("resolve own exe for memory: {e}"))?;
    Ok(McpServerSpec {
        name: SERVER_NAME.to_string(),
        command: exe.to_string_lossy().into_owned(),
        args,
        env: Vec::new(),
    })
}

/// 注入式挂载（omp 的工作区 `.omp/mcp.json`）：文档里不带每次运行的 Bot
/// id，身份由父进程的 [`BOT_ENV`] 继承给子进程（见 engine/pi_family.rs）。
pub fn server_spec() -> Result<McpServerSpec, String> {
    spec_with(vec!["--memory-mcp".to_string()])
}

/// 参数式挂载（claude 的 --mcp-config / codex 的 -c）：Bot id 直接写进 argv。
pub fn bound_spec(bot_id: &str) -> Result<McpServerSpec, String> {
    spec_with(vec![
        "--memory-mcp".to_string(),
        "--bot-id".to_string(),
        bot_id.to_string(),
    ])
}
