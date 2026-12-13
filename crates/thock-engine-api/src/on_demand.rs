//! MCP 条目「按需启动」交给引擎的形状。宿主（`mcp::launch::on_demand_servers`）
//! 选出生效条目，并已把命令包成 `--mcp-lazy --` 代理；引擎适配器只负责把它
//! 写进自己的逐次覆盖通道（claude/codebuddy `--mcp-config`、codex `-c`、
//! omp 工作区 `.omp/mcp.json`）。

/// 一个要改成经代理启动的服务。`command`/`args` 已经是代理命令（本应用 exe +
/// `--mcp-lazy -- <原命令> <原参数>`）；`env`/`cwd` 是配置里的原值（不展开，
/// 交给 CLI 自己按原规则展开）。
#[derive(Debug, Clone, Default)]
pub struct OnDemandServer {
    pub name: String,
    pub command: String,
    pub args: Vec<String>,
    pub env: Vec<(String, String)>,
    pub cwd: Option<String>,
}

/// Valore di `AppSettings.mcp_launch_modes` per «按需启动» (mcp/launch.rs).
pub const ON_DEMAND: &str = "onDemand";

/// argv[1] che mette l'eseguibile dell'app in modalità proxy (mcp/lazy.rs).
pub const LAZY_FLAG: &str = "--mcp-lazy";

/// Riscrive un server stdio perché il motore lo lanci attraverso il proxy
/// `--mcp-lazy` di questo stesso eseguibile.
pub fn lazy_wrap(command: &str, args: &[String]) -> Result<(String, Vec<String>), String> {
    let exe = std::env::current_exe().map_err(|e| format!("resolve own exe for MCP proxy: {e}"))?;
    let mut wrapped = vec![LAZY_FLAG.to_string(), "--".to_string(), command.to_string()];
    wrapped.extend(args.iter().cloned());
    Ok((exe.to_string_lossy().into_owned(), wrapped))
}

/// codex `-c mcp_servers.<name>.…` 是点路径：名字里的 `.`、引号会把它拆坏。
pub fn plain_name(name: &str) -> bool {
    name.chars()
        .all(|ch| ch.is_ascii_alphanumeric() || ch == '_' || ch == '-')
}

impl OnDemandServer {
    /// claude / codebuddy `--mcp-config` 条目：同名覆盖整条，env/cwd 原样带上
    /// （值不展开，交给 CLI 自己按原规则展开）。
    pub fn claude_json(&self) -> serde_json::Value {
        let mut server =
            serde_json::json!({ "type": "stdio", "command": self.command, "args": self.args });
        if !self.env.is_empty() {
            let env: serde_json::Map<String, serde_json::Value> = self
                .env
                .iter()
                .map(|(key, value)| (key.clone(), serde_json::Value::String(value.clone())))
                .collect();
            server["env"] = serde_json::Value::Object(env);
        }
        if let Some(cwd) = &self.cwd {
            server["cwd"] = serde_json::Value::String(cwd.clone());
        }
        server
    }

    /// codex `-c` 覆盖：按键合并，只改 command/args，其余字段继续继承。
    /// 名字里带 `.`、引号等会破坏点路径的条目跳过（保持随会话启动）。
    pub fn codex_overrides(&self, quote: impl Fn(&str) -> String) -> Option<Vec<String>> {
        if !plain_name(&self.name) {
            return None;
        }
        let args = self.args.iter().map(|arg| quote(arg)).collect::<Vec<_>>().join(",");
        Some(vec![
            format!("mcp_servers.{}.command={}", self.name, quote(&self.command)),
            format!("mcp_servers.{}.args=[{args}]", self.name),
        ])
    }

    /// omp 工作区 `.omp/mcp.json` 注入用：工作区条目优先于用户条目。带 env 的
    /// 条目不注入（`mcp::launch::unsupported_reason` 的 `workspace_env`）：这里再拦一次，
    /// 防止读清单与发送之间配置文件被改出 env。
    pub fn omp_spec(&self) -> Result<thock_core::mcp_inject::McpServerSpec, String> {
        if !self.env.is_empty() {
            return Err(format!("{}: entries with env are not written to the workspace", self.name));
        }
        Ok(thock_core::mcp_inject::McpServerSpec {
            name: self.name.clone(),
            command: self.command.clone(),
            args: self.args.clone(),
            env: Vec::new(),
        })
    }
}

/// claude / codebuddy：把按需条目写进私有 0600 文件交给 `--mcp-config`。
/// 条目带着用户的 env（可能含密钥），不能放进 argv。目录在启动清扫名单里
/// （engine/reader.rs `sweep_staging_dirs`），崩溃残留下次启动会删。
pub fn stage_claude_config(
    servers: &[OnDemandServer],
    staging_dir: &str,
) -> Result<std::path::PathBuf, String> {
    let mut map = serde_json::Map::new();
    for server in servers {
        map.insert(server.name.clone(), server.claude_json());
    }
    let content = serde_json::to_vec(&serde_json::json!({ "mcpServers": map }))
        .map_err(|e| format!("serialize on-demand MCP config: {e}"))?;
    let directory = thock_core::paths::app_home().join(staging_dir);
    std::fs::create_dir_all(&directory).map_err(|e| format!("create {staging_dir}: {e}"))?;
    let path = directory.join(format!("mcp-on-demand-{}.json", uuid::Uuid::new_v4()));
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(&path).map_err(|e| format!("create {}: {e}", path.display()))?;
    if let Err(error) = std::io::Write::write_all(&mut file, &content) {
        drop(file);
        let _ = std::fs::remove_file(&path);
        return Err(format!("write on-demand MCP config: {error}"));
    }
    Ok(path)
}
