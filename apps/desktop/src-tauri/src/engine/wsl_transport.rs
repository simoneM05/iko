//! WSL remote spawn channel — wraps the locally built engine command to run via `ssh → wsl.exe`.
//!
//! When a workspace row carries `meta.wsl` (written by plugin `workspaces.add`, see plugin-sdk 0.3.3),
//! `send_message` uses this module to place the engine process inside the distro of a remote Windows host:
//!
//! 1. Generate an in-distro script: first `cd` into the in-distro workspace, then run the **in-distro** engine
//!    path `exec <cli> <args…>` (argv[0] resolved via the `enginePaths` table or remote
//!    `command -v` — local macOS/Windows paths do not exist in Linux);
//! 2. One `ssh <host> "wsl.exe -d <distro> -- tee /tmp/thock-wsl-<id>.sh"`
//!    writes the script in plain text via stdin (script content stays out of the command string, zero escaping needed);
//! 3. The actual run process = `ssh <host> "wsl.exe -d <distro> -- bash /tmp/….sh"`
//!    (the command string has only fixed words, no `$`/`|`/`>`/backticks, inert under both cmd/PowerShell),
//!    the script starts with `exec` (bash is replaced by the CLI): stdin (prompt payload) and
//!    stdout (NDJSON stream) pass straight through this pipe; process-group kill → ssh drops → remote
//!    SIGHUP reaches the CLI directly, same interrupt semantics as local.
//!
//! Auth: direct key (BatchMode), or an SSH ControlMaster pre-established by the plugin
//! (`controlPath` passed via meta; local ssh reuses the existing master connection, no password prompt).
//! The remote script on disk is harmless (only the command line; the prompt goes via stdin and never hits disk).

use std::collections::HashMap;
use std::path::PathBuf;
use std::process::Stdio;
use std::time::Duration;

use tokio::process::Command;

/// Global deadline for short remote calls (script upload / model catalog / history replay fetch).
/// ssh_options' ConnectTimeout only covers the TCP connect; a remote hang after connect (wsl.exe
/// unresponsive / pipe full) would otherwise leave the tauri command future never resolving; the frontend has no
/// cancel path, so send / model selection / history paging would all hang until app restart. The engine session itself
/// (the long-lived run command produced by wrap) is not covered — its lifetime is the turn's lifetime.
const REMOTE_CALL_TIMEOUT: Duration = Duration::from_secs(30);

/// Shape of `meta.wsl` (written by plugin thock-plugin-wsl; other plugins may reuse the same shape).
#[derive(Debug, Clone)]
pub struct WslTransport {
    /// Windows host address (IP/hostname).
    pub host: String,
    pub port: u16,
    pub user: String,
    /// Distro name (wsl.exe -d).
    pub distro: String,
    /// SSH ControlMaster socket path; None = plain BatchMode (key auth).
    pub control_path: Option<String>,
    /// Absolute path of engine bins inside the distro (bin name → path, written by the plugin probe).
    pub engine_paths: HashMap<String, String>,
    /// Workspace path inside the distro (`cd` target; default = distro's default cwd).
    pub workspace: Option<String>,
}

/// Extract the transport description from the workspace `meta` JSON; shape mismatch = None (run as a local workspace).
pub fn from_workspace_meta(meta: &serde_json::Value) -> Option<WslTransport> {
    let wsl = meta.get("wsl")?;
    let host = wsl.get("host")?.as_str()?.trim().to_string();
    if !is_safe_host(&host) {
        return None;
    }
    let user = wsl.get("user")?.as_str()?.trim().to_string();
    if !is_safe_user(&user) {
        return None;
    }
    let distro = wsl.get("distro")?.as_str()?.trim().to_string();
    if !is_safe_distro(&distro) {
        return None;
    }
    let engine_paths = wsl
        .get("enginePaths")
        .and_then(|v| v.as_object())
        .map(|o| {
            o.iter()
                .filter_map(|(k, v)| {
                    let path = v.as_str()?.trim();
                    (!path.is_empty()).then(|| (k.clone(), path.to_string()))
                })
                .collect()
        })
        .unwrap_or_default();
    Some(WslTransport {
        host,
        port: match wsl.get("port") {
            Some(v) => v.as_u64()?.try_into().ok()?,
            None => 22,
        },
        user,
        distro,
        control_path: wsl
            .get("controlPath")
            .and_then(|v| v.as_str())
            .map(str::to_string)
            .filter(|s| !s.trim().is_empty()),
        engine_paths,
        workspace: wsl
            .get("workspace")
            .and_then(|v| v.as_str())
            .map(str::to_string)
            .filter(|s| !s.trim().is_empty()),
    })
}

/// Character whitelist for meta.wsl fields — these values come from db rows written by plugins/IPC and are later spliced into
/// the local ssh argv and the remote Windows command string; validation is centralized at the parse entry, and any violation is treated as None
/// (local workspace) as a whole, fail-closed.

/// ssh login name: Linux username charset, and must not start with `-` — otherwise `user@host`
/// as a whole would be swallowed by ssh's getopt as an option (`-oProxyCommand=…` → local command execution).
fn is_safe_user(user: &str) -> bool {
    !user.is_empty()
        && !user.starts_with('-')
        && user
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
}

/// Host address: IP/hostname/IPv6, likewise must not start with `-` (getopt option injection).
fn is_safe_host(host: &str) -> bool {
    !host.is_empty()
        && !host.starts_with('-')
        && host
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | ':'))
}

/// Distro name: spliced into a double-quoted string interpreted by the remote DefaultShell; under PowerShell `$(…)`/
/// backticks, and under cmd `%VAR%`, are still evaluated inside quotes — only alphanumerics and `._- ` are allowed.
fn is_safe_distro(distro: &str) -> bool {
    !distro.is_empty()
        && distro
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | ' '))
}

/// Whitelist for the in-distro workspace path (written unquoted in the script as `cd <ws>`: bash natively expands a leading
/// `~`; spaces/`$`/`;` etc. are all rejected). The send path's
/// build_script and the catalog path's models/wsl.rs share the same rule.
pub(crate) fn is_safe_workspace(ws: &str) -> bool {
    !ws.is_empty()
        && ws
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '/' | '_' | '.' | '-' | '~'))
}

/// POSIX single-quote wrapping of a single argv element (inside a bash script).
pub(crate) fn sh_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', r"'\''"))
}

/// Extract program + args + explicit env from a tokio Command (all construction sites are in this crate,
/// get_envs only contains entries explicitly set by build_command, not the inherited environment). env is carried across machines via
/// `export` in the script header (MAX_THINKING_TOKENS etc.; values always sh_quote'd).
fn program_args_env(command: &Command) -> (String, Vec<String>, Vec<(String, String)>) {
    let std_cmd = command.as_std();
    let program = std_cmd.get_program().to_string_lossy().into_owned();
    let args = std_cmd
        .get_args()
        .map(|a| a.to_string_lossy().into_owned())
        .collect();
    let envs = std_cmd
        .get_envs()
        .filter_map(|(k, v)| {
            let key = k.to_string_lossy().into_owned();
            // env keys must be valid shell identifiers, otherwise drop them rather than put them in the script
            let valid = key.starts_with(|c: char| c.is_ascii_alphabetic() || c == '_')
                && key.chars().all(|c| c.is_ascii_alphanumeric() || c == '_');
            let value = v?.to_string_lossy().into_owned();
            valid.then(|| (key, value))
        })
        .collect();
    (program, args, envs)
}

/// Common ssh options (key auth BatchMode; reuse without password if a ControlMaster exists).
fn ssh_options(transport: &WslTransport) -> Vec<String> {
    let mut opts = vec![
        "-o".to_string(),
        // Trust on first use (TOFU): later changes to known hosts are still blocked, but the first connection does not verify the fingerprint —
        // a first connection on the LAN can be MITM'd unnoticed. Usability trade-off: the first-connect prompt is left to the plugin's
        // connection flow; to enforce it strictly later, meta could carry the known host fingerprint.
        "StrictHostKeyChecking=accept-new".to_string(),
        "-o".to_string(),
        "ConnectTimeout=10".to_string(),
        "-p".to_string(),
        transport.port.to_string(),
    ];
    match &transport.control_path {
        // Master connection exists → no password prompt will occur; BatchMode
        // keeps a dead master from hanging the spawn waiting on input.
        Some(cp) => {
            opts.push("-o".to_string());
            opts.push(format!("ControlPath={cp}"));
            opts.push("-o".to_string());
            opts.push("BatchMode=yes".to_string());
        }
        None => {
            opts.push("-o".to_string());
            opts.push("BatchMode=yes".to_string());
        }
    }
    opts
}

fn ssh_target(transport: &WslTransport) -> String {
    format!("{}@{}", transport.user, transport.host)
}

/// Common ssh command skeleton: options + `--` + destination. `--` ends getopt parsing,
/// so destination is never treated as an option (user/host also have whitelists; this is defense in depth).
fn base_ssh_command(transport: &WslTransport) -> Command {
    let mut command = Command::new("ssh");
    for opt in ssh_options(transport) {
        command.arg(opt);
    }
    command.arg("--");
    command.arg(ssh_target(transport));
    command
}

fn wsl_command_string(transport: &WslTransport, remote_argv: &[&str]) -> String {
    let distro = transport.distro.replace('"', "");
    let joined = remote_argv
        .iter()
        .map(|a| {
            // Windows-side quoting for the string the remote DefaultShell will
            // hand to wsl.exe: double quotes, no $ / backtick / | inside (the
            // caller guarantees the safe charset: tee/bash and the UUID path are fixed words,
            // distro already passed the whitelist in from_workspace_meta, replace is just defense in depth).
            format!("\"{a}\"")
        })
        .collect::<Vec<_>>()
        .join(" ");
    format!("wsl.exe -d \"{distro}\" -- {joined}")
}

/// Resolve the local argv[0] to the executable path inside the distro:
/// 1. hit in the `enginePaths` table (program's basename or exact program);
/// 2. otherwise fall back to `command -v` resolution inside the script (remote PATH semantics).
fn resolve_remote_program(program: &str, transport: &WslTransport) -> String {
    let base = PathBuf::from(program)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| program.to_string());
    if let Some(p) = transport
        .engine_paths
        .get(program)
        .or_else(|| transport.engine_paths.get(&base))
    {
        return p.clone();
    }
    format!("__RESOLVE__{base}")
}

/// Generate the script text executed inside the distro. The workspace path comes from plugin registration (whitelist in
/// is_safe_workspace) and is written **unquoted** — bash natively expands a leading `~`
/// (form verified on a real machine by tmd 2026-09-13; `~` inside quotes is not expanded, and manually splicing `$HOME`
/// is fragile).
fn build_script(
    program: &str,
    args: &[String],
    envs: &[(String, String)],
    transport: &WslTransport,
) -> String {
    let mut script = String::new();
    script.push_str("set -e\n");
    // Delete the script as soon as it is on disk: bash keeps reading an already-open fd unaffected by unlink (it can also be deleted under exec, which replaces
    // the process image; an EXIT trap does not fire under exec, hence no trap).
    script.push_str("rm -f \"$0\"\n");
    // env explicitly set by build_command is carried across machines (keys are restricted to shell identifiers, values always
    // single-quoted): MAX_THINKING_TOKENS / GROK_DISABLE_AUTOUPDATER etc.
    for (key, value) in envs {
        script.push_str(&format!("export {key}={}\n", sh_quote(value)));
    }
    if let Some(ws) = &transport.workspace {
        if !is_safe_workspace(ws) {
            return format!("echo 'workspace path contains unsupported characters' >&2; exit 60\n");
        }
        script.push_str(&format!("cd {ws} || exit 61\n"));
    }
    let resolved = resolve_remote_program(program, transport);
    if let Some(base) = resolved.strip_prefix("__RESOLVE__") {
        // Resolve via a login shell (PATH after ~/.profile): a non-login `command -v`
        // cannot find ~/.local/bin (measured by tmd 2026-09-12), where engines are often installed.
        script.push_str(&format!(
            "bin=$(bash -lc {}) || exit 62\n",
            sh_quote(&format!("command -v {base}"))
        ));
        script.push_str("exec \"$bin\"");
    } else {
        script.push_str("exec ");
        script.push_str(&sh_quote(&resolved));
    }
    for a in args {
        script.push(' ');
        script.push_str(&sh_quote(a));
    }
    script.push('\n');
    script
}

fn private_script_upload_command(transport: &WslTransport, remote_path: &str) -> Result<String, String> {
    // Only internally generated filenames cross the Windows default-shell
    // layer. Do not put POSIX variables or nested double quotes in its argv.
    let id = remote_path.strip_prefix("/tmp/thock-wsl-")
        .and_then(|name| name.strip_suffix(".sh"))
        .ok_or_else(|| "invalid private remote script path".to_string())?;
    if id.len() != 32 || !id.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err("invalid private remote script path".into());
    }
    let body = format!("umask 077; set -C; cat > {}", sh_quote(remote_path));
    Ok(wsl_command_string(transport, &["bash", "-c", &body]))
}

/// Upload through stdin into an owner-only, exclusively created script. Native
/// session edits can contain the full transcript, so the remote umask cannot leak it.
async fn upload_script(
    transport: &WslTransport,
    script_body: &str,
    remote_path: &str,
) -> Result<(), String> {
    let mut command = base_ssh_command(transport);
    command.arg(private_script_upload_command(transport, remote_path)?);
    // Discard stderr directly: piping it without ever reading would deadlock with wait once the remote fills the pipe buffer;
    // error details never go into the error message anyway (a fixed hint follows below).
    command
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    let mut child = command
        .spawn()
        .map_err(|e| format!("ssh script upload failed: {e}"))?;
    // Bound pipe write, shutdown, and process completion together. A blocked
    // remote reader otherwise fills stdin before the wait-only deadline starts.
    let upload = async {
        let mut stdin = child.stdin.take()
            .ok_or_else(|| "ssh script upload has no stdin".to_string())?;
        use tokio::io::AsyncWriteExt;
        stdin.write_all(script_body.as_bytes()).await
            .map_err(|e| format!("ssh script write failed: {e}"))?;
        stdin.shutdown().await
            .map_err(|e| format!("Could not close the ssh script upload: {e}"))?;
        drop(stdin);
        child.wait().await.map_err(|e| format!("Waiting for the ssh script upload failed: {e}"))
    };
    let status = match tokio::time::timeout(REMOTE_CALL_TIMEOUT, upload).await {
        Ok(result) => result?,
        Err(_) => {
            let _ = child.start_kill();
            return Err(format!(
                "wsl script upload timed out ({}s; check whether wsl.exe on the remote host is unresponsive)",
                REMOTE_CALL_TIMEOUT.as_secs()
            ));
        }
    };
    if !status.success() {
        return Err("wsl script upload failed (check the remote host connection/authentication; the ControlMaster may have expired, reconnect in the WSL host settings)".to_string());
    }
    Ok(())
}

/// Wrap result: the rebuilt ssh command + a local temp marker file (cleaned up when the run ends).
pub struct Wrapped {
    pub command: Command,
    pub cleanup_files: Vec<PathBuf>,
    /// Marks that this spawn must not set a local current_dir (the remote path does not exist locally).
    pub skip_local_cwd: bool,
}

/// Wrap the engine command produced by build_command into a remote ssh execution. Returns Err on failure.
pub async fn wrap(command: Command, transport: &WslTransport) -> Result<Wrapped, String> {
    let (program, args, envs) = program_args_env(&command);
    let script = build_script(&program, &args, &envs, transport);
    let script_id = uuid::Uuid::new_v4().simple().to_string();
    let remote_path = format!("/tmp/thock-wsl-{script_id}.sh");
    upload_script(transport, &script, &remote_path).await?;

    let local_tmp = std::env::temp_dir().join(format!("thock-wsl-{script_id}.marker"));
    std::fs::write(&local_tmp, b"").map_err(|e| format!("Could not write the temporary file: {e}"))?;

    let mut wrapped = base_ssh_command(transport);
    // The script is already on disk in plain text; the run string contains only fixed words.
    wrapped.arg(wsl_command_string(transport, &["bash", &remote_path]));
    Ok(Wrapped {
        command: wrapped,
        cleanup_files: vec![local_tmp],
        skip_local_cwd: true,
    })
}

/// Lets send_message decide whether a workspace is remote (reads the db row's meta JSON directly).
pub fn transport_from_meta_json(meta_json: Option<&str>) -> Option<WslTransport> {
    let raw = meta_json?;
    let value: serde_json::Value = serde_json::from_str(raw).ok()?;
    from_workspace_meta(&value)
}

/// For callers to look up in the workspace meta table (path → meta text).
pub fn workspace_meta_json(db: &crate::db::Db, workspace_path: &str) -> Option<String> {
    let conn = db.read();
    conn.query_row(
        "SELECT meta FROM workspaces WHERE path = ?1",
        [workspace_path],
        |r| r.get::<_, Option<String>>(0),
    )
    .ok()
    .flatten()
}

/// Lets send_message point the local cwd at a directory guaranteed to exist (remote workspace case).
pub fn fallback_cwd() -> &'static std::path::Path {
    std::path::Path::new(".")
}

/// Run a script remotely and capture stdout (short commands like model lists; two steps, upload + run,
/// reusing the same ssh/wsl strings as the send path — ControlMaster/key auth from the same source).
/// The return value already has transport-layer noise stripped (NUL residue and wsl.exe diagnostic lines; specific to the wsl channel,
/// the payload itself is unaffected), so callers need not handle it again.
pub async fn run_script_output(
    transport: &WslTransport,
    script_body: &str,
) -> Result<String, String> {
    let script_id = uuid::Uuid::new_v4().simple().to_string();
    let remote_path = format!("/tmp/thock-wsl-{script_id}.sh");
    // The caller's script is likewise deleted once on disk (bash keeps reading from the open fd, unlink does not affect execution).
    let body = format!("rm -f \"$0\"\n{script_body}");
    upload_script(transport, &body, &remote_path).await?;
    let mut command = base_ssh_command(transport);
    command.arg(wsl_command_string(transport, &["bash", &remote_path]));
    command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    // Global deadline (rationale in REMOTE_CALL_TIMEOUT): model catalog / history replay both go
    // through here; a remote hang must not freeze the frontend. kill_on_drop: after the timeout the output future is
    // dropped, which SIGKILLs the local ssh (the remote script is deleted once on disk, nothing left behind).
    command.kill_on_drop(true);
    let output = match tokio::time::timeout(REMOTE_CALL_TIMEOUT, command.output()).await {
        Ok(result) => result.map_err(|e| format!("Remote command failed: {e}"))?,
        Err(_) => {
            return Err(format!(
                "Remote command timed out ({}s; check whether wsl.exe on the remote host is unresponsive)",
                REMOTE_CALL_TIMEOUT.as_secs()
            ));
        }
    };
    if !output.status.success() {
        return Err(format!(
            "Remote command exit code {:?}: {}",
            output.status.code(),
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }
    Ok(String::from_utf8_lossy(&strip_transport_noise(output.stdout.as_slice())).to_string())
}

/// wsl.exe transport-layer noise: NUL residue (after UTF-16LE lossy decoding) and diagnostic lines starting with `wsl:`/`wsl.`.
/// Line structure is preserved (multi-line output is stripped line by line); payload lines pass through unchanged.
fn strip_transport_noise(raw: &[u8]) -> Vec<u8> {
    let text = String::from_utf8_lossy(raw).replace('\0', "");
    text.lines()
        .filter(|l| {
            let t = l.trim_start();
            !(t.starts_with("wsl:") || t.starts_with("wsl."))
        })
        .map(|l| format!("{l}\n"))
        .collect::<Vec<_>>()
        .join("")
        .into_bytes()
}

/// Workspace path → transport description in one step (db read + meta shape parsing are both centralized here,
/// so callers no longer combine the two lookups themselves).
pub fn transport_for_workspace(db: &crate::db::Db, workspace_path: &str) -> Option<WslTransport> {
    transport_from_meta_json(workspace_meta_json(db, workspace_path).as_deref())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn private_script_upload_rejects_non_generated_paths() {
        for path in ["/tmp/other.sh", "/tmp/thock-wsl-$(id).sh", "/tmp/thock-wsl-00.sh", "/tmp/thock-wsl-0123456789abcdef0123456789abcdef.sh;echo injected"] {
            assert!(private_script_upload_command(&tp(), path).is_err());
        }
    }

    fn tp() -> WslTransport {
        WslTransport {
            host: "10.0.0.2".into(),
            port: 22,
            user: "dev".into(),
            distro: "Ubuntu-22.04".into(),
            control_path: None,
            engine_paths: HashMap::from([(
                "omp".to_string(),
                "/home/dev/.local/bin/omp".to_string(),
            )]),
            workspace: Some("/home/dev/proj".into()),
        }
    }

    #[test]
    fn meta_parses_engine_paths_and_workspace() {
        let meta = json!({"wsl": {
            "host": "10.0.0.2", "port": 2222, "user": "dev", "distro": "Ubuntu",
            "controlPath": "/tmp/m", "workspace": "/home/dev/p",
            "enginePaths": {"omp": "/home/dev/.local/bin/omp"}
        }});
        let t = from_workspace_meta(&meta).unwrap();
        assert_eq!(t.port, 2222);
        assert_eq!(t.control_path.as_deref(), Some("/tmp/m"));
        assert_eq!(
            t.engine_paths.get("omp").unwrap(),
            "/home/dev/.local/bin/omp"
        );
        assert_eq!(t.workspace.as_deref(), Some("/home/dev/p"));
    }

    #[test]
    fn script_maps_bin_cd_and_quotes_args() {
        let script = build_script(
            "/Users/x/.local/bin/omp",
            &[
                "-p".into(),
                "hello world".into(),
                "--resume".into(),
                "s-1".into(),
            ],
            &[],
            &tp(),
        );
        assert!(script.starts_with("set -e\n"));
        assert!(script.contains("cd /home/dev/proj || exit 61"));
        // argv[0] basename "omp" hits enginePaths → in-distro path
        assert!(script.contains("exec '/home/dev/.local/bin/omp'"));
        assert!(script.contains("'hello world'"));
        // the local mac path must never remain
        assert!(!script.contains("/Users/"));
    }

    #[test]
    fn script_keeps_tilde_unquoted_for_native_expansion() {
        let mut t = tp();
        t.workspace = Some("~/code/proj".into());
        let script = build_script("omp", &[], &[], &t);
        assert!(script.contains("cd ~/code/proj || exit 61"));
        // quoting would kill bash's tilde expansion — must never appear
        assert!(!script.contains("\"~/"));
    }

    #[test]
    fn script_rejects_space_paths() {
        let mut t = tp();
        t.workspace = Some("/home/dev/my proj".into());
        let script = build_script("omp", &[], &[], &t);
        assert!(script.contains("exit 60"));
    }

    #[test]
    fn script_falls_back_to_command_v() {
        let script = build_script("kimi", &[], &[], &tp());
        assert!(script.contains("bin=$(bash -lc 'command -v kimi') || exit 62"));
        assert!(script.contains("exec \"$bin\""));
    }

    #[test]
    fn remote_command_string_is_shell_inert() {
        let s = wsl_command_string(&tp(), &["bash", "/tmp/x.sh"]);
        assert_eq!(s, "wsl.exe -d \"Ubuntu-22.04\" -- \"bash\" \"/tmp/x.sh\"");
        assert!(!s.contains('$') && !s.contains('|') && !s.contains('`'));
    }

    #[test]
    fn meta_rejects_ssh_option_injection_user() {
        // user starts with `-`: `user@host` would be swallowed by ssh getopt as a -o option
        // (ProxyCommand → local command execution), must be rejected entirely.
        let meta = json!({"wsl": {
            "host": "10.0.0.2", "user": "-oProxyCommand=/tmp/evil@x", "distro": "Ubuntu"
        }});
        assert!(from_workspace_meta(&meta).is_none());
    }

    #[test]
    fn meta_rejects_dash_host_and_bad_chars() {
        for host in ["-oProxyCommand=x", "ho st", "ho;st", "ho`id`st"] {
            let meta = json!({"wsl": { "host": host, "user": "dev", "distro": "Ubuntu" }});
            assert!(from_workspace_meta(&meta).is_none(), "host: {host}");
        }
        // IPv6 / hostname / dotted username are valid forms
        let meta = json!({"wsl": {
            "host": "::1", "user": "dev.ops-1_x", "distro": "Ubuntu"
        }});
        assert!(from_workspace_meta(&meta).is_some());
    }

    #[test]
    fn meta_rejects_distro_shell_chars() {
        // inside PowerShell double quotes $(…)/backticks are still evaluated, under cmd %VAR% is still expanded
        for distro in ["Ubuntu$(id)", "u`id`", "u%PATH%", "u\"&id", "u|id"] {
            let meta = json!({"wsl": { "host": "10.0.0.2", "user": "dev", "distro": distro }});
            assert!(from_workspace_meta(&meta).is_none(), "distro: {distro}");
        }
        let meta = json!({"wsl": {
            "host": "10.0.0.2", "user": "dev", "distro": "Ubuntu-22.04 LTS"
        }});
        assert!(from_workspace_meta(&meta).is_some());
    }

    #[test]
    fn workspace_allowlist() {
        assert!(is_safe_workspace("/home/dev/proj"));
        assert!(is_safe_workspace("~/code/proj"));
        assert!(!is_safe_workspace("/home/dev/my proj"));
        assert!(!is_safe_workspace("/a;id"));
        assert!(!is_safe_workspace("/a$(id)"));
        assert!(!is_safe_workspace(""));
    }

    #[test]
    fn script_exports_env_and_self_deletes() {
        let envs = vec![("MAX_THINKING_TOKENS".to_string(), "65536".to_string())];
        let script = build_script("omp", &[], &envs, &tp());
        // deleted once on disk (trap does not fire under exec, unlink of a script with an open fd is still safe)
        assert!(script.contains("rm -f \"$0\""));
        assert!(script.contains("export MAX_THINKING_TOKENS='65536'"));
        // values containing single quotes/whitespace also go through sh_quote, never spliced directly
        let envs = vec![("X_Y".to_string(), "a'b c".to_string())];
        let script = build_script("omp", &[], &envs, &tp());
        assert!(script.contains("export X_Y='a'\\''b c'"));
    }

    #[test]
    fn ssh_command_separates_destination_with_double_dash() {
        let cmd = base_ssh_command(&tp());
        let args: Vec<String> = cmd
            .as_std()
            .get_args()
            .map(|a| a.to_string_lossy().into_owned())
            .collect();
        let dashdash = args.iter().position(|a| a == "--").expect("missing --");
        // `--` is immediately followed by destination, and there is no non-option value before destination
        assert_eq!(args[dashdash + 1], "dev@10.0.0.2");
        assert!(args[..dashdash]
            .iter()
            .all(|a| a.starts_with('-') || !a.contains('@')));
    }

    #[test]
    fn workspace_meta_json_reads_without_waiting_for_writer_mutex() {
        let dir = std::env::temp_dir().join(format!("thock-wsl-meta-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let db = crate::db::Db::open_at(&dir.join("app.db")).unwrap();
        db.0.lock()
            .execute(
                "INSERT INTO workspaces(id, path, name, sort_order, meta)
                 VALUES('w1', '/ws/proj', 'proj', 0, '{\"wsl\":{\"host\":\"10.0.0.2\"}}')",
                [],
            )
            .unwrap();
        let _writer_guard = db.0.lock();
        let meta = workspace_meta_json(&db, "/ws/proj");
        assert_eq!(meta.as_deref(), Some("{\"wsl\":{\"host\":\"10.0.0.2\"}}"));
        drop(_writer_guard);
        drop(db);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
