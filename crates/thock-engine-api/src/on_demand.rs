//! Shape handed to engines for "start on demand" MCP entries. The host
//! (`mcp::launch::on_demand_servers`) picks the effective entries and has already
//! wrapped their commands in the `--mcp-lazy --` proxy; the engine adapter only
//! writes them into its own per-launch override channel (claude/codebuddy
//! `--mcp-config`, codex `-c`, omp workspace `.omp/mcp.json`).

/// A server to be switched to launching through the proxy. `command`/`args` are
/// already the proxy command (this app's exe + `--mcp-lazy -- <orig command>
/// <orig args>`); `env`/`cwd` are the original config values (not expanded,
/// the CLI expands them by its own rules).
#[derive(Debug, Clone, Default)]
pub struct OnDemandServer {
    pub name: String,
    pub command: String,
    pub args: Vec<String>,
    pub env: Vec<(String, String)>,
    pub cwd: Option<String>,
    /// For a server with a slow tool: Codex gives up on a call after 60 s.
    /// Claude Code and OMP wait for minutes by themselves.
    pub tool_timeout_sec: Option<u32>,
}

/// Valore di `AppSettings.mcp_launch_modes` per «start on demand» (mcp/launch.rs).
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

/// codex `-c mcp_servers.<name>.…` is a dotted path: a `.` or quotes in the name
/// would break it.
pub fn plain_name(name: &str) -> bool {
    name.chars()
        .all(|ch| ch.is_ascii_alphanumeric() || ch == '_' || ch == '-')
}

impl OnDemandServer {
    /// claude / codebuddy `--mcp-config` entry: a same-name entry overrides the whole
    /// entry; env/cwd are carried as-is (values not expanded, the CLI expands them
    /// by its own rules).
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

    /// One entry of the ACP `mcpServers` list (stdio is the only transport
    /// every ACP agent has to take).
    pub fn acp_json(&self) -> serde_json::Value {
        let env: Vec<_> = self
            .env
            .iter()
            .map(|(name, value)| serde_json::json!({ "name": name, "value": value }))
            .collect();
        serde_json::json!({ "name": self.name, "command": self.command, "args": self.args, "env": env })
    }

    /// codex `-c` override: merged per key, only command/args change, other fields
    /// are still inherited. Entries whose name contains `.`, quotes etc. that would
    /// break the dotted path are skipped (they keep starting with the session).
    pub fn codex_overrides(&self, quote: impl Fn(&str) -> String) -> Option<Vec<String>> {
        if !plain_name(&self.name) {
            return None;
        }
        let args = self.args.iter().map(|arg| quote(arg)).collect::<Vec<_>>().join(",");
        let mut overrides = vec![
            format!("mcp_servers.{}.command={}", self.name, quote(&self.command)),
            format!("mcp_servers.{}.args=[{args}]", self.name),
        ];
        overrides.extend(self.tool_timeout_sec.map(|limit| format!("mcp_servers.{}.tool_timeout_sec={limit}", self.name)));
        Some(overrides)
    }

    /// For injection into the omp workspace `.omp/mcp.json`: workspace entries win
    /// over user entries. Entries with env are not injected (`workspace_env` in
    /// `mcp::launch::unsupported_reason`): checked again here,
    /// in case the config file gained env between reading the list and sending.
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

/// claude / codebuddy: write the on-demand entries to a private 0600 file for
/// `--mcp-config`. Entries carry the user's env (may contain keys), so they must
/// not go into argv. The directory is on the startup sweep list
/// (engine/reader.rs `sweep_staging_dirs`); leftovers from a crash are deleted on
/// the next start.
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
