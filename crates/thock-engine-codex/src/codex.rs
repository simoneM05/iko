use super::{command_for_binary, BuiltCommand, Engine, EngineEvent, SendRequest};
use serde_json::Value;

/// Codex runs on its app-server transport (`codex_app`): only that protocol
/// carries the model's question tool (`item/tool/requestUserInput`) and the
/// plan turns. This module builds the app-server command and the
/// process-scoped channel/memory overrides it carries.
pub struct CodexEngine;

/// TOML basic-string literal for a `-c key=<value>` override. codex parses
/// the value as TOML, so a Windows path's backslashes would otherwise read
/// as escape sequences.
fn toml_string(value: &str) -> String {
    let mut out = String::with_capacity(value.len() + 2);
    out.push('"');
    for ch in value.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04X}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// Mount the per-bot memory tool on this one launch. codex discovers MCP
/// servers from `config.toml`, but `-c key=value` overrides (dotted path,
/// TOML-parsed value) apply to this process only: no file is written, so a
/// crash cannot strand the entry inside the user's config and there is
/// nothing to restore afterwards. The Bot id rides in argv so concurrent
/// sessions cannot cross ledgers.
///
/// `-c` is a top-level option, so every caller has to add these BEFORE the
/// subcommand.
fn apply_memory(cmd: &mut tokio::process::Command, req: &SendRequest) -> Result<(), String> {
    let Some(bot_id) = req.memory_bot.as_deref() else {
        return Ok(());
    };
    let spec = crate::memory::mcp::bound_spec(bot_id)?;
    let name = spec.name;
    let args = spec
        .args
        .iter()
        .map(|arg| toml_string(arg))
        .collect::<Vec<_>>()
        .join(", ");
    let mut overrides = vec![
        format!("mcp_servers.{name}.command={}", toml_string(&spec.command)),
        format!("mcp_servers.{name}.args=[{args}]"),
    ];
    for (key, value) in &spec.env {
        overrides.push(format!(
            "mcp_servers.{name}.env.{key}={}",
            toml_string(value)
        ));
    }
    for value in overrides {
        cmd.arg("-c").arg(value);
    }
    Ok(())
}

/// Process-scoped equivalents of the provider keys formerly written into
/// config.toml/auth.json. Explicit model/effort picks still win.
pub fn apply_channel(
    command: &mut tokio::process::Command,
    provider: &Value,
    env: &std::collections::HashMap<String, String>,
    req: &SendRequest,
) -> Result<(), String> {
    use toml::Value as Toml;
    let text = provider
        .pointer("/settingsConfig/config")
        .and_then(Value::as_str)
        .unwrap_or("");
    // Do not put parser diagnostics here: they can contain credentials from TOML.
    let mut config: toml::Table =
        toml::from_str(text).map_err(|_| "Invalid Codex channel config.toml".to_string())?;
    let api_key = env.get("OPENAI_API_KEY");
    let base_url = env.get("OPENAI_BASE_URL");
    if text.trim().is_empty() {
        if let Some(model) = provider
            .get("model")
            .and_then(Value::as_str)
            .filter(|s| !s.trim().is_empty())
        {
            config.insert("model".into(), Toml::String(model.into()));
        }
    }
    // A flat channel must select its own provider, even when the native file
    // selects a different relay. Credentials travel in env, never in argv.
    if !config.contains_key("model_provider") && (base_url.is_some() || api_key.is_some()) {
        config.insert("model_provider".into(), Toml::String("thock".into()));
        let table = toml::Table::from_iter([
            ("name".into(), Toml::String("Kitsubi".into())),
            (
                "base_url".into(),
                Toml::String(
                    base_url
                        .cloned()
                        .unwrap_or_else(|| "https://api.openai.com/v1".into()),
                ),
            ),
            ("wire_api".into(), Toml::String("responses".into())),
        ]);
        config.insert(
            "model_providers".into(),
            Toml::Table(toml::Table::from_iter([(
                "thock".into(),
                Toml::Table(table),
            )])),
        );
    }
    if let Some(key) = api_key {
        let selected = config
            .get("model_provider")
            .and_then(Toml::as_str)
            .unwrap_or("openai")
            .to_string();
        let providers = config
            .entry("model_providers")
            .or_insert_with(|| Toml::Table(Default::default()))
            .as_table_mut()
            .ok_or("Codex channel model_providers must be a table")?;
        let table = providers
            .entry(selected.clone())
            .or_insert_with(|| Toml::Table(Default::default()))
            .as_table_mut()
            .ok_or("Codex channel provider must be a table")?;
        table
            .entry("name")
            .or_insert_with(|| Toml::String(selected));
        table.insert("env_key".into(), Toml::String("THOCK_CODEX_API_KEY".into()));
        table.insert("requires_openai_auth".into(), Toml::Boolean(false));
        table.remove("experimental_bearer_token");
        command.env("THOCK_CODEX_API_KEY", key);
    }
    // Provider documents may authenticate via literal headers or a bearer
    // token. Move those to env too, so process listings do not reveal them.
    if let Some(providers) = config
        .get_mut("model_providers")
        .and_then(Toml::as_table_mut)
    {
        for (provider_index, (_, table)) in providers.iter_mut().enumerate() {
            let table = table
                .as_table_mut()
                .ok_or("Codex channel provider must be a table")?;
            if let Some(token) = table.remove("experimental_bearer_token") {
                let token = token
                    .as_str()
                    .ok_or("Codex channel bearer token must be a string")?;
                let key = format!("THOCK_CODEX_BEARER_{provider_index}");
                command.env(&key, token);
                table.insert("env_key".into(), Toml::String(key));
                table.insert("requires_openai_auth".into(), Toml::Boolean(false));
            }
            if let Some(headers) = table.remove("http_headers") {
                let headers = headers
                    .as_table()
                    .ok_or("Codex channel headers must be a table")?;
                let env_headers = table
                    .entry("env_http_headers")
                    .or_insert_with(|| Toml::Table(Default::default()))
                    .as_table_mut()
                    .ok_or("Codex channel env headers must be a table")?;
                for (header_index, (header, value)) in headers.iter().enumerate() {
                    let value = value
                        .as_str()
                        .ok_or("Codex channel header must be a string")?;
                    let key = env_headers
                        .entry(header.clone())
                        .or_insert_with(|| {
                            Toml::String(format!(
                                "THOCK_CODEX_HEADER_{provider_index}_{header_index}"
                            ))
                        })
                        .as_str()
                        .ok_or("Codex channel header env key must be a string")?;
                    // Preserve the CLI's env-header-over-literal-header precedence.
                    if !env.contains_key(key) && std::env::var_os(key).is_none() {
                        command.env(key, value);
                    }
                }
            }
        }
    }
    // Keep the existing provider contract: unrelated native hooks, trust and
    // MCP settings are inherited, not replaced by a channel's document.
    // `disable_response_storage` is retired by current Codex versions: they
    // log it as an ignored session flag, so saved legacy channels must not
    // keep injecting it as a process override.
    for key in [
        "model",
        "model_provider",
        "model_reasoning_effort",
        "model_context_window",
        "model_auto_compact_token_limit",
        "preferred_auth_method",
        "model_providers",
    ] {
        if (key == "model" && req.model.is_some())
            || (key == "model_reasoning_effort" && req.effort.is_some())
        {
            continue;
        }
        if let Some(value) = config.get(key) {
            command.arg("-c").arg(format!("{key}={value}"));
        }
    }
    Ok(())
}

impl Engine for CodexEngine {
    fn id(&self) -> &'static str {
        "codex"
    }

    /// Codex's app-server is the only transport that can hand the user a
    /// question: `codex exec` declares `request_user_input is not supported in
    /// exec mode` and picks the answers itself.
    fn drives_own_transport(&self) -> bool {
        true
    }

    /// The command the driver spawns. Model/effort/provider flags land on it
    /// from [`apply_channel`] like any child; only the app-server's own
    /// switches live here (the question tool on, skill MCP auto-install off).
    fn host_command(&self, req: &SendRequest, bin: &str) -> Result<BuiltCommand, String> {
        let mut cmd = command_for_binary(bin);
        apply_memory(&mut cmd, req)?;
        // The native client identity (codex_app::initialize_params) makes Codex
        // treat this client as first-party, which unlocks skill MCP-dependency
        // auto-install: with approval "never" and full access, naming a skill
        // (repo-provided ones included) writes its MCP servers into the global
        // config.toml without asking. Keep it off as before; Codex ignores
        // unknown feature keys, so older CLIs still start.
        cmd.arg("-c");
        cmd.arg("features.skill_mcp_dependency_install=false");
        cmd.arg("app-server");
        // Without this the model never asks: it emits a plain agent message
        // (plus a sleep item) instead of a client request.
        cmd.arg("--enable");
        cmd.arg("default_mode_request_user_input");
        // Fast mode is Codex's service_tier=priority; the driver's thread/start
        // carries model and sandbox, but not the tier.
        if let Some(tier) = req.service_tier.as_deref() {
            if !matches!(tier, "default" | "priority") {
                return Err("Invalid Codex service tier".to_string());
            }
            cmd.arg("-c");
            cmd.arg(format!("service_tier=\"{tier}\""));
        }
        if let Some(effort) = req.effort.as_deref() {
            cmd.arg("-c");
            cmd.arg(format!("model_reasoning_effort=\"{effort}\""));
        }
        Ok(BuiltCommand {
            command: cmd,
            stdin_payload: None,
            // The driver answers parked questions on this pipe.
            keep_stdin_open: true,
            cleanup_files: Vec::new(),
            mcp_restore: None,
            // The app-server assigns the thread id; a resume passes
            // thread/resume with the id the conversation already holds.
            preassigned_session_id: None,
        })
    }

    fn supports_images(&self) -> bool {
        true // app-server `localImage` input items (codex_app)
    }
    fn supports_memory(&self) -> bool {
        true
    }
    /// On-demand entries: `-c mcp_servers.<name>.command/args` merge key by key into the user definition,
    /// env/cwd/timeout etc. are still inherited. `-c` placed after app-server still takes effect (same as
    /// service_tier above).
    fn mount_on_demand(
        &self,
        built: &mut BuiltCommand,
        servers: &[thock_engine_api::on_demand::OnDemandServer],
        _workspace: &std::path::Path,
    ) -> Result<(), String> {
        for server in servers {
            let Some(overrides) = server.codex_overrides(toml_string) else {
                continue;
            };
            for value in overrides {
                built.command.arg("-c").arg(value);
            }
        }
        Ok(())
    }
    fn supports_effort(&self) -> bool {
        true
    }
    fn supports_compact(&self) -> bool {
        true
    }
    fn supported_permissions(&self) -> &'static [&'static str] {
        &["auto", "manual", "bypass", "plan"]
    }

    /// Manual plan approval follows the next_turn lifecycle (turn/start collaborationMode.plan
    /// -> full plan item -> on approval, atomically create one default execution turn), delivered by the
    /// app-server transport (see codex_app.rs).
    fn plan_approval(&self) -> super::plan_review::PlanApproval {
        super::plan_review::PlanApproval::Typed {
            review_kind: super::plan_review::PlanReviewKind::NextTurn,
            evidence: "0.154.0 experimental schema TurnStartParams.collaborationMode + item/completed plan item",
            limitations: "All related fields are EXPERIMENTAL; the approval point is client-arbitrated; recovery across restarts requires re-fetching the plan item and comparing",
        }
    }

    /// Never invoked: codex drives its own transport, so `send_host_stream`
    /// branches before any child command is built.
    fn build_command(&self, _req: &SendRequest, _bin: &str) -> Result<BuiltCommand, String> {
        Err("codex runs on its app-server transport; no child process to build".to_string())
    }

    /// Never invoked: app-server notifications are projected in `codex_app`.
    fn parse_line(&self, _line: &str, _out: &mut Vec<EngineEvent>) {}
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::Engine;

    fn argv(req: &SendRequest) -> Vec<String> {
        CodexEngine
            .host_command(req, "fake-bin")
            .unwrap()
            .command
            .as_std()
            .get_args()
            .map(|a| a.to_string_lossy().to_string())
            .collect()
    }

    fn base_req() -> SendRequest {
        SendRequest {
            session_id: None,
            workspace: std::path::PathBuf::from("/tmp"),
            prompt: "hi".into(),
            prompt_contributions: Vec::new(),
            native_compact: false,
            images: Vec::new(),
            model: Some("gpt-6-astra".into()),
            effort: None,
            service_tier: None,
            permission: Some("auto".into()),
            additional_dirs: Vec::new(),
            context_off: Default::default(),
            provider_id: None,
            memory_bot: None,
            allowed_tools: None,
            no_tools: false,
            app_server: None,
        }
    }

    fn channel_command(provider: &Value, req: &SendRequest) -> tokio::process::Command {
        let mut built = CodexEngine.host_command(req, "fake-bin").unwrap();
        let env = crate::provider_files::channel_env("codex", provider).unwrap();
        built.command.envs(&env);
        apply_channel(&mut built.command, provider, &env, req).unwrap();
        built.command
    }

    fn overrides(command: &tokio::process::Command) -> toml::Table {
        let args: Vec<_> = command
            .as_std()
            .get_args()
            .map(|s| s.to_string_lossy())
            .collect();
        let mut result = toml::Table::new();
        for pair in args.windows(2) {
            if pair[0] == "-c" {
                result.extend(toml::from_str::<toml::Table>(&pair[1]).unwrap());
            }
        }
        result
    }

    #[test]
    fn memory_tool_mounts_through_config_overrides() {
        let mut req = base_req();
        req.memory_bot = Some("bot-1".into());
        let built = CodexEngine.host_command(&req, "fake-bin").unwrap();
        let args: Vec<String> = built
            .command
            .as_std()
            .get_args()
            .map(|a| a.to_string_lossy().to_string())
            .collect();
        // Each `-c` value is parsed as TOML here, which is also the contract
        // codex itself enforces: an unparsable override is not a literal.
        // They are read one by one because every one of them roots at
        // `mcp_servers` — merging them into a single table would overwrite.
        let tables: Vec<toml::Table> = args
            .windows(2)
            .filter(|pair| pair[0] == "-c")
            .map(|pair| {
                toml::from_str::<toml::Table>(&pair[1])
                    .unwrap_or_else(|e| panic!("{}: {e}", pair[1]))
            })
            .collect();
        let mounted = |key: &str| -> Option<&toml::Value> {
            tables.iter().find_map(|table| {
                table
                    .get("mcp_servers")?
                    .get(crate::memory::mcp::SERVER_NAME)?
                    .get(key)
            })
        };
        let command = mounted("command")
            .and_then(toml::Value::as_str)
            .unwrap_or_else(|| panic!("memory tool not mounted: {args:?}"));
        // The memory server is this executable in its --memory-mcp mode.
        assert_eq!(
            std::path::Path::new(command),
            std::env::current_exe().unwrap().as_path()
        );
        let mounted_args: Vec<&str> = mounted("args")
            .and_then(toml::Value::as_array)
            .unwrap_or_else(|| panic!("{args:?}"))
            .iter()
            .filter_map(toml::Value::as_str)
            .collect();
        assert_eq!(mounted_args, ["--memory-mcp", "--bot-id", "bot-1"]);
        // `-c` is a top-level option: the app-server subcommand has to come
        // after every override.
        let subcommand = args
            .iter()
            .position(|a| a == "app-server")
            .unwrap_or_else(|| panic!("{args:?}"));
        let last_override = args
            .iter()
            .rposition(|a| a.starts_with("mcp_servers."))
            .unwrap_or_else(|| panic!("{args:?}"));
        assert!(last_override < subcommand, "{args:?}");
        // Off by default: no memory tool on an ordinary turn.
        let off = CodexEngine.host_command(&base_req(), "fake-bin").unwrap();
        assert!(overrides(&off.command).get("mcp_servers").is_none());
    }

    /// Codex's manual plan approval capability: typed next_turn, and plan is back in
    /// the supported list (resolve_permission no longer silently falls back to auto).
    #[test]
    fn plan_approval_is_typed_next_turn_and_advertised() {
        assert!(CodexEngine.supported_permissions().contains(&"plan"));
        match CodexEngine.plan_approval() {
            crate::engine::plan_review::PlanApproval::Typed {
                review_kind,
                evidence,
                limitations,
            } => {
                assert_eq!(
                    review_kind,
                    crate::engine::plan_review::PlanReviewKind::NextTurn
                );
                assert!(evidence.contains("collaborationMode"), "{evidence}");
                assert!(!limitations.is_empty());
            }
            other => panic!("codex must declare typed next_turn plan approval, got {other:?}"),
        }
    }

    #[test]
    fn toml_string_escapes_paths_that_would_read_as_escapes() {
        // codex parses the value as TOML: a bare quoted Windows path would
        // turn \t into a tab and \U into an escape.
        assert_eq!(toml_string(r"C:\tmp\x"), r#""C:\\tmp\\x""#);
        assert_eq!(toml_string("a\"b"), r#""a\"b""#);
    }

    #[test]
    fn channel_toml_is_applied_for_new_and_resumed_sessions_without_auth_in_argv() {
        let provider = serde_json::json!({"settingsConfig": {
            "auth": {"OPENAI_API_KEY":"test-channel-secret"},
            "config": "disable_response_storage = true\nmodel_provider = \"relay\"\nmodel = \"channel-model\"\nmodel_reasoning_effort = \"low\"\n[model_providers.relay]\nname = \"Relay\"\nbase_url = \"https://relay.example/v1\"\nwire_api = \"responses\"\nrequires_openai_auth = true\n[model_providers.relay.http_headers]\nX-Route = \"channel\"\n"
        }});
        for session_id in [None, Some("existing-session".into())] {
            let mut req = base_req();
            req.session_id = session_id;
            req.effort = Some("high".into());
            let command = channel_command(&provider, &req);
            let config = overrides(&command);
            assert_eq!(config["model_provider"].as_str(), Some("relay"));
            assert_eq!(config["model_reasoning_effort"].as_str(), Some("high"));
            assert!(!config.contains_key("model"), "explicit -m wins");
            assert!(!config.contains_key("disable_response_storage"));
            let relay = &config["model_providers"]["relay"];
            assert_eq!(relay["base_url"].as_str(), Some("https://relay.example/v1"));
            assert!(relay.get("http_headers").is_none());
            let header_key = relay["env_http_headers"]["X-Route"].as_str().unwrap();
            assert!(command
                .as_std()
                .get_envs()
                .any(|(key, value)| key == header_key
                    && value == Some(std::ffi::OsStr::new("channel"))));
            assert_eq!(relay["requires_openai_auth"].as_bool(), Some(false));
            assert_eq!(relay["env_key"].as_str(), Some("THOCK_CODEX_API_KEY"));
            assert!(command
                .as_std()
                .get_envs()
                .any(|(k, v)| k == "THOCK_CODEX_API_KEY"
                    && v == Some(std::ffi::OsStr::new("test-channel-secret"))));
            assert!(!command
                .as_std()
                .get_args()
                .any(|s| s.to_string_lossy().contains("test-channel-secret")));
        }
    }

    #[test]
    fn flat_channels_select_independent_providers_and_models() {
        let mut req = base_req();
        req.model = None;
        let a = channel_command(
            &serde_json::json!({"baseUrl":"https://a.example", "apiKey":"key-a", "model":"model-a"}),
            &req,
        );
        let b = channel_command(
            &serde_json::json!({"baseUrl":"https://b.example", "apiKey":"key-b", "model":"model-b"}),
            &req,
        );
        for (command, base, model) in [
            (&a, "https://a.example", "model-a"),
            (&b, "https://b.example", "model-b"),
        ] {
            let config = overrides(command);
            assert_eq!(config["model_provider"].as_str(), Some("thock"));
            assert_eq!(
                config["model_providers"]["thock"]["base_url"].as_str(),
                Some(base)
            );
            assert_eq!(config["model"].as_str(), Some(model));
        }
    }

    #[test]
    fn channel_context_limits_are_process_overrides() {
        let provider = serde_json::json!({"settingsConfig": {"config":
            "model_context_window = 1000000\nmodel_auto_compact_token_limit = 900000"}});
        let command = channel_command(&provider, &base_req());
        let config = overrides(&command);
        assert_eq!(config["model_context_window"].as_integer(), Some(1_000_000));
        assert_eq!(
            config["model_auto_compact_token_limit"].as_integer(),
            Some(900_000)
        );
    }

    #[test]
    fn malformed_channel_toml_fails_without_exposing_source() {
        let mut command = tokio::process::Command::new("codex");
        let provider =
            serde_json::json!({"settingsConfig":{"config":"key = super-secret-invalid-toml"}});
        let error =
            apply_channel(&mut command, &provider, &Default::default(), &base_req()).unwrap_err();
        assert_eq!(error, "Invalid Codex channel config.toml");
    }

    #[test]
    fn effort_and_fast_tier_pass_through() {
        let mut req = base_req();
        req.effort = Some("ultra".into());
        req.service_tier = Some("priority".into());
        let args = argv(&req);
        assert!(args.iter().any(|a| a == "model_reasoning_effort=\"ultra\""));
        assert!(args.iter().any(|a| a == "service_tier=\"priority\""));
    }

    #[test]
    fn max_effort_is_not_clamped_to_xhigh() {
        let mut req = base_req();
        req.effort = Some("max".into());
        let args = argv(&req);
        assert!(args.iter().any(|a| a == "model_reasoning_effort=\"max\""));
        assert!(!args.iter().any(|a| a.contains("xhigh")));
    }

    #[test]
    fn host_command_carries_effort_override() {
        let mut req = base_req();
        req.effort = Some("high".into());
        let built = CodexEngine.host_command(&req, "fake-bin").unwrap();
        let args: Vec<String> = built
            .command
            .as_std()
            .get_args()
            .map(|a| a.to_string_lossy().to_string())
            .collect();
        assert!(args.iter().any(|a| a == "model_reasoning_effort=\"high\""));
    }

    /// Native identity makes Codex treat the app-server client as first-party,
    /// which unlocks skill MCP-dependency auto-install. Under approval "never"
    /// plus full access it writes the skill's MCP servers into the global
    /// config.toml without asking (verified on codex 0.167, repo-provided
    /// skills included), so every app-server launch must keep it off.
    #[test]
    fn host_command_disables_skill_mcp_dependency_install() {
        for permission in [Some("bypass"), Some("auto"), Some("plan"), None] {
            let mut req = base_req();
            req.permission = permission.map(str::to_string);
            let built = CodexEngine.host_command(&req, "fake-bin").unwrap();
            assert_eq!(
                overrides(&built.command)
                    .get("features")
                    .and_then(|features| features.get("skill_mcp_dependency_install")),
                Some(&toml::Value::Boolean(false)),
                "{permission:?}"
            );
            let args: Vec<String> = built
                .command
                .as_std()
                .get_args()
                .map(|a| a.to_string_lossy().to_string())
                .collect();
            let flag = args
                .iter()
                .position(|a| a == "features.skill_mcp_dependency_install=false")
                .unwrap_or_else(|| panic!("{args:?}"));
            let subcommand = args
                .iter()
                .position(|a| a == "app-server")
                .unwrap_or_else(|| panic!("{args:?}"));
            assert!(flag < subcommand, "{args:?}");
        }
    }
}
