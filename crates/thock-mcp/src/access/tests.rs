use super::*;
use crate::mcp::session_tools::ServerTools;
use crate::mcp::{read_config_entries, set_access, McpSetAccessRequest};
use crate::test_home::TestHome;

fn detail(name: &str, read_only: Option<bool>) -> McpToolDetail {
    McpToolDetail::new(name, None, read_only)
}

fn tools() -> Vec<McpToolDetail> {
    vec![detail("look", Some(true)), detail("change", Some(false)), detail("odd.tool", None)]
}

fn stdio() -> Value {
    json!({ "command": "srv" })
}

fn entry(id: &str, workspace: &str) -> McpConfigEntry {
    read_config_entries(Some(workspace)).entries.into_iter().find(|entry| entry.id == id).unwrap()
}

fn know(id: &str, workspace: &str) {
    learn(&entry(id, workspace), Some(workspace), &tools());
}

fn set(home: &TestHome, id: &str, level: Option<&str>) -> Result<McpConfigEntry, McpError> {
    let request = McpSetAccessRequest {
        entry_id: id.into(),
        level: level.map(str::to_string),
        workspace: Some(home.workspace()),
    };
    set_access(&home.db(), request, || {})
}

fn the_rules(home: &TestHome, constrained: bool) -> Option<Value> {
    rules(Path::new(&home.workspace()), constrained)
}

#[test]
fn each_level_becomes_its_rules_and_none_becomes_nothing() {
    let home = TestHome::new();
    home.claude(json!({ "my.srv x": stdio() }), json!({}));
    let (id, ws) = ("claude_user:my.srv x", home.workspace());
    know(id, &ws);
    assert_eq!(the_rules(&home, false), None);

    // Not declared read-only counts as able to modify.
    let changing = json!(["mcp__my_srv_x__change", "mcp__my_srv_x__odd_tool"]);
    let shown = set(&home, id, Some("read")).unwrap();
    assert_eq!((shown.access_level.as_deref(), shown.access_unsupported), (Some("read"), None));
    assert_eq!(the_rules(&home, false), Some(json!({ "deny": changing })));
    assert_eq!(the_rules(&home, true), Some(json!({ "deny": changing })));

    set(&home, id, Some("ask")).unwrap();
    assert_eq!(the_rules(&home, false), Some(json!({ "ask": changing })));
    assert_eq!(the_rules(&home, true), Some(json!({ "ask": changing })));

    set(&home, id, Some("free")).unwrap();
    assert_eq!(the_rules(&home, false), Some(json!({ "allow": ["mcp__my_srv_x"] })));
    assert_eq!(the_rules(&home, true), None, "a tool allowlist is never widened");

    assert_eq!(set(&home, id, None).unwrap().access_level, None);
    assert_eq!(the_rules(&home, false), None);
    assert_eq!(set(&home, id, Some("maybe")).unwrap_err().code, "invalid_input");
}

#[test]
fn more_tools_than_the_page_shows_are_all_ruled() {
    let home = TestHome::new();
    home.claude(json!({ "big": stdio() }), json!({}));
    let ws = home.workspace();
    let big = entry("claude_user:big", &ws);
    let many = |count: usize| (0..count).map(|i| detail(&format!("t{i}"), None)).collect::<Vec<_>>();
    learn(&big, Some(&ws), &many(700));
    set(&home, "claude_user:big", Some("read")).unwrap();
    assert_eq!(the_rules(&home, false).unwrap()["deny"].as_array().unwrap().len(), 700);
    // Past the limit the list is unknown, and the whole server is closed.
    learn(&big, Some(&ws), &many(MAX_KNOWN_TOOLS + 1));
    assert_eq!(the_rules(&home, false), Some(json!({ "deny": ["mcp__big"] })));
}

#[test]
fn read_needs_a_tool_list_of_this_very_definition() {
    let home = TestHome::new();
    home.claude(json!({ "a": stdio() }), json!({}));
    let ws = home.workspace();
    let error = set(&home, "claude_user:a", Some("read")).unwrap_err();
    assert_eq!((error.code, error.message.as_str()), ("unsupported", "access level unsupported: tools_unknown"));
    let asked = set(&home, "claude_user:a", Some("ask")).unwrap();
    assert_eq!(asked.access_unsupported.as_deref(), Some("tools_unknown"));
    assert_eq!(the_rules(&home, false), Some(json!({ "ask": ["mcp__a"] })), "all of them while unknown");

    know("claude_user:a", &ws);
    set(&home, "claude_user:a", Some("read")).unwrap();
    home.claude(json!({ "a": { "command": "another" } }), json!({}));
    assert_eq!(the_rules(&home, false), Some(json!({ "deny": ["mcp__a"] })), "another server: nothing known");
    std::fs::write(store_path(), "{broken").unwrap();
    assert_eq!(the_rules(&home, false), Some(json!({ "deny": ["mcp__a"] })));
}

#[test]
fn other_engines_and_repo_servers_have_no_level() {
    let home = TestHome::new();
    std::fs::write(home.dir.join("config.toml"), "[mcp_servers.fig]\ncommand = \"srv\"\n").unwrap();
    home.project(json!({ "repo": stdio() }));
    for (id, code) in [("codex_user:fig", "engine"), ("claude_project:repo", "workspace_file")] {
        let error = set(&home, id, Some("free")).unwrap_err();
        assert_eq!((error.code, error.message), ("unsupported", format!("access level unsupported: {code}")));
        let mut section = read_config_entries(Some(&home.workspace()));
        annotate(&mut section, Some(&home.workspace()));
        let shown = section.entries.into_iter().find(|entry| entry.id == id).unwrap();
        assert_eq!(shown.access_unsupported.as_deref(), Some(code));
    }
}

#[test]
fn a_repo_cannot_take_a_name_to_get_its_freedom_or_lose_its_limits() {
    let home = TestHome::new();
    home.claude(json!({ "a": stdio() }), json!({}));
    let ws = home.workspace();
    know("claude_user:a", &ws);
    set(&home, "claude_user:a", Some("free")).unwrap();
    assert!(the_rules(&home, false).is_some());
    home.project(json!({ "a": stdio() }));
    assert_eq!(the_rules(&home, false), None);
    set(&home, "claude_user:a", Some("read")).unwrap();
    assert!(the_rules(&home, false).unwrap()["deny"].is_array());
    // The user's own local server wins over both.
    home.claude(json!({ "a": stdio() }), json!({ "a": stdio() }));
    set(&home, "claude_local:a", Some("free")).unwrap();
    assert_eq!(the_rules(&home, false), Some(json!({ "allow": ["mcp__a"] })));
}

#[test]
fn a_free_server_does_not_free_one_with_a_name_the_rule_also_matches() {
    let home = TestHome::new();
    for other in ["a__b", "a"] {
        home.claude(json!({ "a": stdio(), other: stdio(), "A.x": stdio(), "A_x": stdio() }), json!({}));
        set(&home, "claude_user:a", Some("free")).unwrap();
        let allowed = the_rules(&home, false).is_some();
        assert_eq!(allowed, other == "a");
    }
    set(&home, "claude_user:a", None).unwrap();
    set(&home, "claude_user:A.x", Some("free")).unwrap();
    assert_eq!(the_rules(&home, false), None);
}

#[test]
fn a_session_teaches_the_tools_of_the_right_entry() {
    let home = TestHome::new();
    home.claude(json!({ "a": stdio(), "b": stdio() }), json!({ "a": { "command": "local" } }));
    let ws = home.workspace();
    let report = |name: &str, status: &str, scope: &str| ServerTools {
        name: name.into(),
        status: status.into(),
        scope: Some(scope.into()),
        tools: Some(tools()),
    };
    learn_from_session(&ws, &[report("a", "connected", "local"), report("b", "pending", "user"), report("x", "connected", "user")]);
    assert_eq!(read_store().keys().collect::<Vec<_>>(), [&format!("{ws}|claude_local:a")]);
    // This app's on-demand override of the entry that wins.
    learn_from_session(&ws, &[report("b", "connected", "dynamic")]);
    assert!(read_store().contains_key("claude_user:b"));
}

#[test]
fn deleting_a_server_forgets_it_and_a_new_one_starts_afresh() {
    let home = TestHome::new();
    home.claude(json!({ "a": stdio() }), json!({}));
    let ws = home.workspace();
    know("claude_user:a", &ws);
    set(&home, "claude_user:a", Some("free")).unwrap();
    let version = entry("claude_user:a", &ws).entry_version;
    crate::mcp::crud::delete("claude_user:a", &version, Some(&ws)).unwrap();
    assert!(crate::settings::read_settings().unwrap().mcp_access_levels.is_empty());
    assert!(read_store().is_empty());

    // Removed outside the app: the level is still there when it comes back.
    home.claude(json!({ "a": stdio() }), json!({}));
    set(&home, "claude_user:a", Some("free")).unwrap();
    home.claude(json!({}), json!({}));
    let input: crate::mcp::McpServerInput =
        serde_json::from_value(json!({ "name": "a", "transport": "stdio", "command": "other" })).unwrap();
    let created = crate::mcp::crud::create("claude_user", &input, Some(&ws)).unwrap();
    assert_eq!(created.access_level, None);
    assert_eq!(the_rules(&home, false), None);
}

#[test]
fn names_follow_the_cli() {
    assert_eq!(cli_name("my.srv x"), "my_srv_x");
    assert_eq!(cli_name("a__b-c"), "a__b-c");
    assert_eq!(cli_name("è😀"), "___");
    assert_eq!(cli_name("claude.ai MediaPiù DEV"), "claude_ai_MediaPi_DEV");
}
