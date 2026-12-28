//! Sign-in against a fake `claude`: no browser, no network, no real config.

use super::*;
use crate::test_home::TestHome;
use serde_json::json;

fn remote() -> serde_json::Value {
    json!({ "type": "http", "url": "https://mcp.example.com/mcp" })
}

fn a_plan(key: &str, home: &TestHome) -> Plan {
    Plan { action: Action::Login, key: key.into(), name: "-rem".into(), cwd: home.dir.clone() }
}

fn asks(entry_id: &str, workspace: Option<&str>) -> McpLoginRequest {
    McpLoginRequest { entry_id: entry_id.into(), workspace: workspace.map(str::to_string), plan_fingerprint: None }
}

fn wait_for(path: &std::path::Path) {
    let deadline = Instant::now() + Duration::from_secs(10);
    while !path.exists() {
        assert!(Instant::now() < deadline, "the fake CLI did not start");
        std::thread::sleep(Duration::from_millis(20));
    }
}

fn alive(pid_file: &std::path::Path) -> bool {
    let pid: i32 = std::fs::read_to_string(pid_file).unwrap().trim().parse().unwrap();
    // SAFETY: signal 0 only asks whether the process exists.
    unsafe { libc::kill(pid, 0) == 0 }
}

#[test]
fn the_name_is_never_an_option_and_the_cli_gets_a_terminal() {
    let home = TestHome::new();
    let bin = home.script("claude", r#"for a in "$@"; do printf '%s\n' "$a"; done > args; pwd > cwd; [ -t 0 ] && [ -t 1 ] && exit 0; exit 3"#);
    let result = run(&a_plan("args", &home), &bin, Duration::from_secs(10)).unwrap();
    assert_eq!(result, McpLoginResult { status: "connected", message: None });
    assert_eq!(std::fs::read_to_string(home.dir.join("args")).unwrap(), "mcp\nlogin\n--\n-rem\n");
    assert!(JOBS.lock().get("args").is_none(), "the entry is free again");
}

#[test]
fn only_the_users_own_remote_claude_servers_sign_in() {
    let home = TestHome::new();
    home.claude(
        json!({ "rem": remote(), "old": { "type": "sse", "url": "https://x.example/sse" },
                "local": { "command": "npx" }, "same": remote(), "a&b": remote() }),
        json!({ "mine": remote() }),
    );
    home.project(json!({ "repo": remote(), "same": remote() }));
    let ws = home.workspace();
    let plan = |id: &str, workspace: Option<&str>| super::plan(Action::Login, &asks(id, workspace), workspace);
    let code = |id: &str| plan(id, Some(&ws)).unwrap_err();

    let user = plan("claude_user:rem", Some(&ws)).unwrap();
    assert_eq!((user.name.as_str(), user.cwd), ("rem", crate::paths::app_home()));
    assert!(plan("claude_user:old", None).is_ok());
    // The project's server of the same name is never reached: not run from its folder.
    assert_eq!(plan("claude_user:same", Some(&ws)).unwrap().cwd, crate::paths::app_home());
    let mine = plan("claude_local:mine", Some(&ws)).unwrap();
    assert_eq!(mine.cwd, PathBuf::from(&ws));

    // One that came with the project only as the user confirmed it.
    assert_eq!(code("claude_project:repo").code, "conflict");
    let confirmed = |id: &str, fingerprint: &str| {
        let request = McpLoginRequest { plan_fingerprint: Some(fingerprint.into()), ..asks(id, Some(&ws)) };
        super::plan(Action::Login, &request, Some(&ws))
    };
    assert_eq!(confirmed("claude_project:repo", "0000").unwrap_err().code, "conflict");
    let seen = |id: &str| {
        let request = serde_json::from_value(json!({ "entryId": id, "workspace": ws })).unwrap();
        crate::probe::probe_plan(&home.db(), &request).unwrap().fingerprint
    };
    let repo = seen("claude_project:repo");
    assert_eq!(confirmed("claude_project:repo", &repo).unwrap().cwd, PathBuf::from(&ws));
    // Two servers of one name: the CLI could pick the one not shown.
    assert_eq!(confirmed("claude_project:same", &seen("claude_project:same")).unwrap_err().message, "sign-in unavailable: shadowed");
    home.project(json!({ "repo": { "type": "http", "url": "https://elsewhere.example/mcp" } }));
    assert_eq!(confirmed("claude_project:repo", &repo).unwrap_err().code, "conflict", "the file changed since");
    assert_eq!(code("claude_user:local").message, "sign-in unavailable: transport");
    assert_eq!(code("claude_user:a&b").message, "sign-in unavailable: name");
    assert_eq!(code("claude_user:nope").code, "not_found");
    assert_eq!(code("claude_user:--no-browser").code, "not_found");

    // Something else answers to the name where the CLI runs.
    std::fs::write(home.dir.join(".mcp.json"), json!({ "mcpServers": { "rem": remote() } }).to_string()).unwrap();
    assert_eq!(code("claude_user:rem").message, "sign-in unavailable: shadowed");
}

#[test]
fn other_engines_are_refused() {
    let home = TestHome::new();
    std::fs::write(home.dir.join("config.toml"), "[mcp_servers.fig]\nurl = \"https://x.example/mcp\"\n").unwrap();
    assert_eq!(plan(Action::Login, &asks("codex_user:fig", None), None).unwrap_err().message, "sign-in unavailable: engine");
}

#[test]
fn cancel_ends_the_cli_and_a_second_sign_in_waits_its_turn() {
    let home = TestHome::new();
    home.claude(json!({ "rem": remote() }), json!({}));
    let db = home.db();
    let bin = home.script("claude", r#"echo $$ > pid.tmp; mv pid.tmp pid; exec sleep 60"#);
    let request = asks("claude_user:rem", Some(&home.workspace()));
    // Nothing under way: not an error.
    cancel(&db, &request).unwrap();

    let pid = crate::paths::app_home().join("pid");
    std::thread::scope(|scope| {
        let first = scope.spawn(|| login(&db, &request, &bin).unwrap());
        wait_for(&pid);
        assert_eq!(login(&db, &request, &bin).unwrap_err().code, "conflict");
        assert!(alive(&pid), "the refused one leaves the first alone");
        cancel(&db, &request).unwrap();
        assert_eq!(first.join().unwrap(), McpLoginResult::cancelled());
    });
    assert!(!alive(&pid));
}

#[test]
fn the_time_limit_ends_the_cli_but_not_the_browser_it_opened() {
    let home = TestHome::new();
    let bin = home.script("claude", r#"sleep 20 & echo $! > browser; echo $$ > pid; exec sleep 60"#);
    let result = run(&a_plan("timeout", &home), &bin, Duration::from_millis(700)).unwrap();
    assert_eq!(result.status, "failed");
    assert!(!alive(&home.dir.join("pid")));
    assert!(alive(&home.dir.join("browser")));
    let browser: i32 = std::fs::read_to_string(home.dir.join("browser")).unwrap().trim().parse().unwrap();
    // SAFETY: a process this test started.
    unsafe { libc::kill(browser, libc::SIGKILL) };
}

#[test]
fn the_app_leaving_ends_every_sign_in() {
    let home = TestHome::new();
    let bin = home.script("claude", r#"echo $$ > pid.tmp; mv pid.tmp pid; exec sleep 60"#);
    let pid = home.dir.join("pid");
    std::thread::scope(|scope| {
        let running = scope.spawn(|| run(&a_plan("exit", &home), &bin, Duration::from_secs(30)).unwrap());
        wait_for(&pid);
        cancel_all();
        assert!(!alive(&pid), "ended before cancel_all returns");
        assert_eq!(running.join().unwrap().status, "cancelled");
    });
}

#[test]
fn a_failure_gives_the_reason_without_links_or_codes() {
    let home = TestHome::new();
    let bin = home.script(
        "claude",
        r#"echo 'Starting authentication for "rem"'
printf '\033]8;;https://a.example/authorize?state=SECRETSTATE\007https://a.example/authorize?state=SECRETSTATE\033]8;;\007\n'
printf '\033[31mCouldn'"'"'t complete authentication for "rem": refused code=abc123 by eyJhbGciOiJIUzI1NiJ9.e30\033[0m\n'
exit 1"#,
    );
    let result = run(&a_plan("fail", &home), &bin, Duration::from_secs(10)).unwrap();
    assert_eq!(result.status, "failed");
    assert_eq!(
        result.message.as_deref(),
        Some("Couldn't complete authentication for \"rem\": refused *** by ***")
    );
}

#[test]
fn output_is_cleaned_and_kept_short() {
    assert_eq!(clean(""), None);
    assert_eq!(clean("Waiting for authorization… (^C to cancel)\r\nOr paste the redirect URL here: "), None);
    assert_eq!(clean("see http://localhost:1/callback?code=x"), None);
    assert_eq!(clean("Bearer abcdef failed").as_deref(), Some("*** failed"));
    assert_eq!(clean(&"word ".repeat(200)).unwrap().chars().count(), MAX_MESSAGE);
}

const LINK: &str = "https://a.example/authorize?client_id=c&redirect_uri=http%3A%2F%2Flocalhost%3A4545%2Fcallback&state=S1";

#[test]
fn without_a_browser_the_link_is_given_and_the_return_address_reaches_the_cli() {
    let home = TestHome::new();
    home.claude(json!({ "rem": remote() }), json!({}));
    let db = home.db();
    let request = asks("claude_user:rem", None);
    assert_eq!(link(&db, &request).unwrap(), None, "nothing under way");
    assert_eq!(answer(&db, &request, "http://localhost:4545/callback?code=c&state=S1").unwrap_err().code, "not_found");
    let bin = home.script(
        "claude",
        &format!(
            r#"echo $$ > pid.tmp; mv pid.tmp pid
printf 'If the browser didn'"'"'t open, visit:\r\n  \033]8;;%s\007%s\033]8;;\007\r\n' '{LINK}' '{LINK}'
printf 'Or paste the redirect URL here: '; read address; printf '%s' "$address" > pasted"#
        ),
    );
    std::thread::scope(|scope| {
        let running = scope.spawn(|| login(&db, &request, &bin).unwrap());
        wait_for(&crate::paths::app_home().join("pid"));
        assert_eq!(link(&db, &request).unwrap().as_deref(), Some(LINK));
        let error = answer(&db, &request, "http://localhost:4545/callback?code=SECRET&state=other").unwrap_err();
        assert_eq!(error.code, "invalid_input");
        assert!(!format!("{error:?}").contains("SECRET"));
        answer(&db, &request, " http://localhost:4545/callback?code=c1&state=S1\n").unwrap();
        assert_eq!(running.join().unwrap().status, "connected");
    });
    let pasted = std::fs::read_to_string(crate::paths::app_home().join("pasted")).unwrap();
    assert_eq!(pasted, "http://localhost:4545/callback?code=c1&state=S1");
}

#[test]
fn only_the_return_address_of_this_sign_in_is_typed() {
    let link = Url::parse(LINK).unwrap();
    assert!(return_address(&link, "http://localhost:4545/callback?code=c&state=S1").is_some());
    for other in [
        "", "hello", "\u{3}", LINK,
        "http://localhost:4545/callback?state=S1",
        "http://localhost:4545/callback?code=&state=S1",
        "http://localhost:4545/callback?code=c",
        "http://localhost:4545/callback?code=c&state=S2",
        "http://localhost:4546/callback?code=c&state=S1",
        "http://localhost:4545/other?code=c&state=S1",
        "https://localhost:4545/callback?code=c&state=S1",
        "http://evil.example/callback?code=c&state=S1",
        "http://localhost:4545/callback?error=access_denied&state=S1",
    ] {
        assert_eq!(return_address(&link, other), None, "{other}");
    }
    let typed = return_address(&link, "http://localhost:4545/callback?code=a\u{3}\rb&state=S1");
    assert!(typed.is_none_or(|address| !address.contains(char::is_control)));
}

#[test]
fn a_link_still_being_printed_is_not_given() {
    assert!(printed_link(&LINK[..LINK.len() - 4]).is_none());
    assert!(printed_link("visit https://a.example/help\n").is_none());
    assert_eq!(printed_link(&format!("visit:\r\n  {LINK}\r\nOr paste: http://localhost:4545/callback?code=x\r\n")).unwrap().as_str(), LINK);
}

#[test]
fn signing_out_asks_the_cli_and_forgets_what_the_session_said() {
    let home = TestHome::new();
    home.claude(json!({ "gone-rem": remote() }), json!({}));
    let ws = home.workspace();
    crate::runtime::register_run("run-logout", &ws);
    crate::runtime::record_from_run("run-logout", None, vec![("gone-rem".into(), Some("connected".into()))], vec![]);
    let bin = home.script("claude", r#"printf '%s ' "$@" > args"#);
    let result = logout(&home.db(), &asks("claude_user:gone-rem", Some(&ws)), &bin).unwrap();
    assert_eq!(result, McpLoginResult { status: "signedOut", message: None });
    assert_eq!(std::fs::read_to_string(crate::paths::app_home().join("args")).unwrap(), "mcp logout -- gone-rem ");
    assert_eq!(crate::runtime::claude_section(Some(&ws)).entries[0].status.as_deref(), Some("needs-auth"));
}

/// The installed CLI against a local OAuth server started by hand, with a
/// config folder and an opener that belong to the test.
#[test]
#[ignore = "needs THOCK_TEST_CLAUDE_BIN, a fake OAuth server (THOCK_TEST_OAUTH_URL) and a fake BROWSER"]
fn live_sign_in_with_the_installed_cli() {
    let bin = std::env::var("THOCK_TEST_CLAUDE_BIN").unwrap();
    let url = std::env::var("THOCK_TEST_OAUTH_URL").unwrap();
    let home = TestHome::new();
    home.claude(json!({ "rem": { "type": "http", "url": url } }), json!({}));
    let request = asks("claude_user:rem", None);
    let db = home.db();
    assert_eq!(login(&db, &request, &bin).unwrap(), McpLoginResult { status: "connected", message: None });
}

/// The same, with a browser that never opens: the link goes out, the address
/// comes back pasted; then out again.
#[test]
#[ignore = "needs THOCK_TEST_CLAUDE_BIN, a fake OAuth server (THOCK_TEST_OAUTH_URL) and BROWSER=true"]
fn live_sign_in_by_hand_and_sign_out() {
    let bin = std::env::var("THOCK_TEST_CLAUDE_BIN").unwrap();
    let url = std::env::var("THOCK_TEST_OAUTH_URL").unwrap();
    let home = TestHome::new();
    home.claude(json!({ "rem": { "type": "http", "url": url } }), json!({}));
    let (db, request) = (home.db(), asks("claude_user:rem", None));
    std::thread::scope(|scope| {
        let running = scope.spawn(|| login(&db, &request, &bin).unwrap());
        let deadline = Instant::now() + Duration::from_secs(20);
        while JOBS.lock().is_empty() && Instant::now() < deadline {
            std::thread::sleep(POLL);
        }
        let link = link(&db, &request).unwrap().unwrap();
        let back = std::process::Command::new("curl").args(["-s", "-o", "/dev/null", "-w", "%{redirect_url}", &link]).output().unwrap();
        answer(&db, &request, &String::from_utf8(back.stdout).unwrap()).unwrap();
        assert_eq!(running.join().unwrap().status, "connected");
    });
    assert_eq!(logout(&db, &request, &bin).unwrap().status, "signedOut");
}
