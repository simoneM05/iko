//! Environment of the hidden session, and the user's own "no artifacts"
//! switches, which `--restricted` would otherwise ignore.

use std::ffi::{OsStr, OsString};
use std::path::Path;

use serde_json::Value;

use super::transcript::SERVER;

/// Identity of a Claude Code session this process may have been started from.
/// Left in place they make the child believe it is a nested session.
const SESSION_VARS: [&str; 7] = [
    "CLAUDECODE",
    "AI_AGENT",
    "CLAUDE_PID",
    "CLAUDE_EFFORT",
    "CLAUDE_CODE_ENTRYPOINT",
    "CLAUDE_CODE_EXECPATH",
    "CLAUDE_CODE_SSE_PORT",
];
const SESSION_PREFIXES: [&str; 4] = [
    "CLAUDE_CODE_SESSION_",
    "CLAUDE_CODE_CHILD_",
    "CLAUDE_CODE_MESSAGING_",
    "CLAUDE_CODE_STARTER_",
];
/// Publishing only works with the claude.ai login. A key in the environment
/// would take its place, or stop the session on a "use this key?" dialog.
const KEY_VARS: [&str; 2] = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"];
/// `env` entries of the user's Claude settings worth keeping although the
/// session does not load that file: network and privacy, never credentials.
const SETTINGS_ENV: [&str; 11] = [
    "HTTP_PROXY",
    "HTTPS_PROXY",
    "NO_PROXY",
    "http_proxy",
    "https_proxy",
    "no_proxy",
    "NODE_EXTRA_CA_CERTS",
    "DISABLE_TELEMETRY",
    "DISABLE_ERROR_REPORTING",
    "DO_NOT_TRACK",
    "CLAUDE_CODE_DISABLE_ARTIFACT",
];

fn is_dropped(name: &OsStr) -> bool {
    let name = name.to_string_lossy();
    let name = if cfg!(windows) { name.to_ascii_uppercase() } else { name.into_owned() };
    SESSION_VARS.contains(&name.as_str())
        || KEY_VARS.contains(&name.as_str())
        || SESSION_PREFIXES.iter().any(|prefix| name.starts_with(prefix))
}

pub fn child_env(
    parent: impl IntoIterator<Item = (OsString, OsString)>,
    settings: &Value,
    path: OsString,
    locale: &str,
) -> Vec<(OsString, OsString)> {
    let mut vars: Vec<(OsString, OsString)> =
        parent.into_iter().filter(|(name, _)| !is_dropped(name)).collect();
    for key in SETTINGS_ENV {
        if let Some(value) = settings.pointer(&format!("/env/{key}")).and_then(Value::as_str) {
            set(&mut vars, key, value.into());
        }
    }
    set(&mut vars, "PATH", path);
    set(&mut vars, "CLAUDE_CODE_ARTIFACT_AUTO_OPEN", "0".into());
    set(&mut vars, "TERM", "xterm-256color".into());
    for key in ["LANG", "LC_ALL", "LC_CTYPE"] {
        set(&mut vars, key, locale.into());
    }
    vars
}

fn set(vars: &mut Vec<(OsString, OsString)>, key: &str, value: OsString) {
    vars.retain(|(name, _)| !thock_core::process::shell_env::env_name_eq(name, key));
    vars.push((key.into(), value));
}

/// Artifacts switched off in a Claude settings file.
pub fn turns_artifacts_off(settings: &Value) -> bool {
    let denied = settings
        .pointer("/permissions/deny")
        .and_then(Value::as_array)
        .is_some_and(|rules| rules.iter().filter_map(Value::as_str).any(|rule| {
                rule == "Artifact" || rule == SERVER || rule.strip_prefix(SERVER).is_some_and(|tool| matches!(tool, "__*" | "__publish_files"))
            }));
    denied
        || settings.get("enableArtifact") == Some(&Value::Bool(false))
        || settings.get("disableArtifact") == Some(&Value::Bool(true))
}

pub fn read_settings(path: &Path) -> Value {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or(Value::Null)
}

/// A project can opt out too. Its settings are only ever used to refuse.
pub fn project_turns_artifacts_off(file: &Path) -> bool {
    file.ancestors().skip(1).any(|dir| {
        ["settings.json", "settings.local.json"]
            .iter()
            .any(|name| turns_artifacts_off(&read_settings(&dir.join(".claude").join(name))))
    })
}

#[cfg(test)]
mod tests {
    use super::super::test_util::Scratch;
    use super::*;
    use serde_json::json;

    fn get<'a>(vars: &'a [(OsString, OsString)], key: &str) -> Option<&'a str> {
        let mut hits = vars.iter().filter(|(name, _)| name == key);
        let value = hits.next().and_then(|(_, value)| value.to_str());
        assert!(hits.next().is_none(), "{key} set twice");
        value
    }

    #[test]
    fn drops_the_parent_session_and_keeps_preferences() {
        let parent = [
            ("CLAUDECODE", "1"),
            ("CLAUDE_CODE_ENTRYPOINT", "cli"),
            ("CLAUDE_CODE_CHILD_SESSION", "1"),
            ("CLAUDE_CODE_CHILD_NOTES_DIR", "/x"),
            ("CLAUDE_CODE_SESSION_ID", "abc"),
            ("CLAUDE_CODE_MESSAGING_TOKEN", "secret"),
            ("ANTHROPIC_API_KEY", "sk"),
            ("CLAUDE_CONFIG_DIR", "/cfg"),
            ("CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY", "1"),
            ("CLAUDE_CODE_ARTIFACT_AUTO_OPEN", "1"),
            ("HTTPS_PROXY", "http://old"),
            ("PATH", "/bin"),
            ("HOME", "/home/u"),
        ]
        .map(|(k, v)| (OsString::from(k), OsString::from(v)));
        let settings = json!({"env": {
            "HTTPS_PROXY": "http://new",
            "ANTHROPIC_API_KEY": "sk2",
            "ANTHROPIC_BASE_URL": "https://relay",
        }});
        let vars = child_env(parent, &settings, "/opt/bin".into(), "it_IT.UTF-8");
        for gone in [
            "CLAUDECODE",
            "CLAUDE_CODE_ENTRYPOINT",
            "CLAUDE_CODE_CHILD_SESSION",
            "CLAUDE_CODE_CHILD_NOTES_DIR",
            "CLAUDE_CODE_SESSION_ID",
            "CLAUDE_CODE_MESSAGING_TOKEN",
            "ANTHROPIC_API_KEY",
            "ANTHROPIC_BASE_URL",
        ] {
            assert_eq!(get(&vars, gone), None, "{gone}");
        }
        assert_eq!(get(&vars, "CLAUDE_CONFIG_DIR"), Some("/cfg"));
        assert_eq!(get(&vars, "CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY"), Some("1"));
        assert_eq!(get(&vars, "CLAUDE_CODE_ARTIFACT_AUTO_OPEN"), Some("0"));
        assert_eq!(get(&vars, "HTTPS_PROXY"), Some("http://new"));
        assert_eq!(get(&vars, "PATH"), Some("/opt/bin"));
        assert_eq!(get(&vars, "HOME"), Some("/home/u"));
    }

    #[test]
    fn honours_every_way_to_turn_artifacts_off() {
        assert!(turns_artifacts_off(&json!({"enableArtifact": false})));
        assert!(turns_artifacts_off(&json!({"disableArtifact": true})));
        assert!(turns_artifacts_off(&json!({"permissions": {"deny": ["Bash", "Artifact"]}})));
        assert!(turns_artifacts_off(&json!({"permissions": {"deny": ["mcp__claude-artifacts"]}})));
        assert!(turns_artifacts_off(&json!({"permissions": {"deny": ["mcp__claude-artifacts__publish_files"]}})));
        assert!(!turns_artifacts_off(&json!({"permissions": {"deny": ["mcp__claude-artifacts__read_file"]}})));
        assert!(!turns_artifacts_off(&json!({"enableArtifact": true})));
        assert!(!turns_artifacts_off(&Value::Null));

        let root = Scratch::new();
        std::fs::create_dir_all(root.0.join("repo/.claude")).unwrap();
        let page = root.0.join("repo/docs/page.html");
        assert!(!project_turns_artifacts_off(&page));
        std::fs::write(root.0.join("repo/.claude/settings.json"), r#"{"enableArtifact":false}"#)
            .unwrap();
        assert!(project_turns_artifacts_off(&page));
    }
}
