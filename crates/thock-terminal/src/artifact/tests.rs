//! The whole run against a fake `claude`: nothing is ever published.

use std::os::unix::fs::PermissionsExt;
use std::time::Instant;

use super::test_util::Scratch;
use super::*;

const URL: &str = "https://claude.ai/code/artifact/05f2520e-059b-4eef-9098-b9ffe8cf94d3";
/// The same page, as shown to the user.
const SHOWN: &str = "https://claude.ai/artifact/1jbD8r6gtpZ9bEYTqKr8PL";
const SIGNED_IN: &str = r#""loggedIn":true,"authMethod":"claude.ai""#;

struct Fake {
    root: Scratch,
    home: Home,
    bin: PathBuf,
    page: PathBuf,
}

/// `body` runs as the interactive session, with `$T` the transcript and
/// helpers for the records it appends there.
fn fake(auth: &str, body: &str) -> Fake {
    let root = Scratch::new();
    let dir = root.0.display();
    let script = format!(
        r#"#!/bin/sh
if [ "$1" = auth ]; then
  printf '%s' '{{{auth},"projectsDirectory":"{dir}/projects","configDirectory":"{dir}/config"}}'
  exit 0
fi
echo $$ > "{dir}/pid"
env > "{dir}/env"
for arg in "$@"; do printf '%s\n' "$arg"; done > "{dir}/args"
pwd > "{dir}/cwd"
ls > "{dir}/files"
T="{dir}/projects/p/$2.jsonl"
call() {{ printf '{{"type":"assistant","message":{{"content":[{{"type":"tool_use","id":"t","name":"Artifact","input":%s}}]}}}}\n' "$1" >> "$T"; }}
result() {{ printf '{{"type":"user","toolUseResult":%s,"message":{{"content":[{{"type":"tool_result","tool_use_id":"t","content":"ok"}}]}}}}\n' "$1" >> "$T"; }}
mcp() {{ printf '{{"type":"assistant","message":{{"content":[{{"type":"tool_use","id":"m","name":"mcp__claude-artifacts__%s","input":%s}}]}}}}\n' "$1" "$2" >> "$T"; }}
answered() {{ printf '{{"type":"user","message":{{"content":[{{"type":"tool_result","tool_use_id":"m","content":[{{"type":"text","text":"%s"}}]}}]}}}}\n' "$1" >> "$T"; }}
end() {{ echo '{{"type":"system","subtype":"turn_duration"}}' >> "$T"; }}
{body}
sleep 60
"#
    );
    std::fs::create_dir_all(root.0.join("projects/p")).unwrap();
    std::fs::create_dir_all(root.0.join("config")).unwrap();
    let bin = root.0.join("claude");
    std::fs::write(&bin, script).unwrap();
    std::fs::set_permissions(&bin, std::fs::Permissions::from_mode(0o700)).unwrap();
    let page = root.0.join("my page.html");
    std::fs::write(&page, "<title>T</title>").unwrap();
    Fake { home: Home(root.0.join("home")), root, bin, page }
}

fn limits() -> Timeouts {
    Timeouts {
        auth: Duration::from_secs(10),
        total: Duration::from_secs(10),
        stall: Duration::from_secs(2),
        turn: Duration::from_secs(10),
        whole: Duration::from_secs(30),
    }
}

impl Fake {
    fn request(&self) -> PublishRequest {
        PublishRequest {
            bin: self.bin.to_string_lossy().into_owned(),
            path: self.page.clone(),
            as_new: false,
        }
    }
    async fn publish(&self) -> Result<Published, PublishError> {
        let publisher = Publisher::default();
        let ticket = publisher.enter("job", limits());
        ticket.publish(&self.home, self.request(), |_| {}).await
    }
    fn read(&self, name: &str) -> String {
        std::fs::read_to_string(self.root.0.join(name)).unwrap_or_default()
    }
    /// No process, no transcript, no copy of the page.
    fn assert_clean(&self) {
        for name in ["pid", "child"] {
            let Ok(pid) = self.read(name).trim().parse::<i32>() else { continue };
            // SIGKILL returns before the process is gone, and a killed
            // grandchild is reaped by init a moment later.
            let gone = || {
                let state = std::fs::read_to_string(format!("/proc/{pid}/stat")).unwrap_or_default();
                state.is_empty() || state.contains(") Z ")
            };
            let deadline = Instant::now() + Duration::from_secs(2);
            while !gone() && Instant::now() < deadline {
                std::thread::sleep(Duration::from_millis(10));
            }
            assert!(gone(), "{name} {pid} still running");
        }
        let count = |dir: PathBuf| std::fs::read_dir(dir).map(|d| d.count()).unwrap_or(0);
        assert_eq!(count(self.root.0.join("projects/p")), 0, "transcript left");
        assert_eq!(count(self.home.stage()), 0, "copy left");
    }
}

fn success() -> String {
    format!(
        r#"call '{{"file_path":"my-page.html"}}'
result '{{"url":"{URL}","title":"T","updated":false}}'"#
    )
}

#[tokio::test]
async fn rejected_version_never_starts_an_upload() {
    let fake = fake(SIGNED_IN, &success());
    let publisher = Publisher::default();
    let expected = std::fs::read(&fake.page).unwrap();
    let result = publisher.enter("check", limits())
        .publish_checked(&fake.home, fake.request(), |_| {}, |bytes, destination| {
            assert_eq!(bytes, expected);
            assert_eq!(destination, None);
            Err(PublishError::Cancelled)
        }).await;
    assert!(matches!(result, Err(PublishError::Cancelled)));
    assert!(fake.read("args").is_empty());
    assert!(inspect(&fake.home, &fake.page).unwrap().existing_url.is_none());
    fake.assert_clean();
}

#[tokio::test]
async fn publishes_then_updates_the_same_page() {
    let fake = fake(SIGNED_IN, &success());
    let stages = Arc::new(Mutex::new(Vec::new()));
    let seen = stages.clone();
    let publisher = Publisher::default();
    let page = publisher
        .enter("job", limits())
        .publish(&fake.home, fake.request(), move |stage| seen.lock().unwrap().push(stage))
        .await
        .unwrap();
    assert_eq!((page.url.as_str(), page.updated, page.remembered), (SHOWN, false, true));
    assert_eq!(*stages.lock().unwrap(), [Stage::Starting, Stage::Publishing]);
    fake.assert_clean();

    let args = fake.read("args");
    for expected in ["--restricted", "--strict-mcp-config", "--tools=Read,Artifact", "haiku"] {
        assert!(args.lines().any(|arg| arg == expected), "{expected}");
    }
    assert!(!args.contains("bypass") && !args.contains("dangerously"));
    assert!(args.contains("my-page.html") && !args.contains(URL));
    assert_eq!(fake.read("files"), "my-page.html\n");
    assert_eq!(fake.read("cwd").trim(), fake.home.stage().to_str().unwrap());
    let env = fake.read("env");
    assert!(env.contains("CLAUDE_CODE_ARTIFACT_AUTO_OPEN=0"));
    assert!(!env.lines().any(|line| line.starts_with("CLAUDECODE=")));

    // The second run gets the link, and must use it.
    assert_eq!(inspect(&fake.home, &fake.page).unwrap().existing_url.as_deref(), Some(SHOWN));
    assert!(matches!(fake.publish().await, Err(PublishError::UnexpectedAction(_))));
    assert!(fake.read("args").contains(URL));
    fake.assert_clean();
}

/// Since Claude Code 2.1.358 some logins have the `claude-artifacts` tools in
/// place of `Artifact`.
#[tokio::test]
async fn publishes_and_updates_with_the_tools_that_replace_artifact() {
    let answer = |updated: &str| format!(r#"answered '{{\"slug\":\"x\",{updated}\"title\":\"T\",\"url\":\"{SHOWN}\"}} (saved)'"#);
    let create = r#"mcp publish_files '{"files":[{"as":"index.html","path":"'"$PWD"'/my-page.html"}],"title":"T","icon":"chart"}'"#;
    let question = ask("claude-artifacts - publish_files (MCP)(files: my-page.html)");
    let run = fake(SIGNED_IN, &format!("{create}\n{question}\n{}", answer("")));
    let page = run.publish().await.unwrap();
    assert_eq!((page.url.as_str(), page.title.as_deref(), page.updated), (SHOWN, Some("T"), false));
    assert_eq!(run.read("answer"), "1\n");
    assert!(run.read("args").contains(r#""ask":["Artifact","mcp__claude-artifacts"]"#), "every call waits for Iko");
    run.assert_clean();

    // The same file again: the page it already has.
    let update = r#"mcp get_artifact '{"slug":"05f2520e-059b-4eef-9098-b9ffe8cf94d3"}'
answered '{}'
mcp publish_files '{"slug":"05f2520e-059b-4eef-9098-b9ffe8cf94d3","base_version":"1-a","files":[{"as":"index.html","path":"my-page.html"}]}'"#;
    let script = std::fs::read_to_string(&run.bin).unwrap();
    std::fs::write(&run.bin, script.replace(create, update)).unwrap();
    let page = run.publish().await.unwrap();
    assert_eq!((page.url.as_str(), page.updated), (SHOWN, true));
}

#[tokio::test]
async fn update_reads_wait_for_checked_transcript_calls() {
    for (tool, title) in [
        ("guide", "Claude Artifacts — Guide Tool: (MCP)"),
        ("get_artifact", "Claude Artifacts — Get Artifact Tool: (MCP)"),
        ("read_file", "Claude Artifacts — Read Artifact Tool: (MCP)"),
    ] {
        let input = if tool == "guide" { "{}" } else { r#"{"slug":"05f2520e-059b-4eef-9098-b9ffe8cf94d3","path":"index.html"}"# };
        let body = format!("mcp {tool} '{input}'\n{}\nanswered '{{}}'\n{}", ask(title), success());
        let run = fake(SIGNED_IN, &body);
        super::links::set(&run.home.links(), &run.page, URL).unwrap();
        // The helper call must get exactly one approval before publication.
        let _ = run.publish().await;
        assert_eq!(run.read("answer"), "1\n", "{tool}");
        run.assert_clean();
    }
}

#[tokio::test]
async fn reports_a_missing_cli_and_login() {
    let ok = fake(SIGNED_IN, &success());
    for bin in ["claude".to_string(), "/nonexistent/claude".to_string()] {
        let request = PublishRequest { bin, ..ok.request() };
        let result = Publisher::default().enter("job", limits()).publish(&ok.home, request, |_| {}).await;
        assert_eq!(result, Err(PublishError::ClaudeNotFound));
    }
    for auth in [
        r#""loggedIn":false,"authMethod":"none""#,
        r#""loggedIn":true,"authMethod":"api_key""#,
    ] {
        let fake = fake(auth, &success());
        assert_eq!(fake.publish().await, Err(PublishError::NotLoggedIn));
        assert_eq!(fake.read("pid"), "", "no session without a login");
    }
}

#[tokio::test]
async fn respects_artifacts_turned_off_by_the_user() {
    let fake = fake(SIGNED_IN, &success());
    std::fs::write(fake.root.0.join("config/settings.json"), r#"{"enableArtifact":false}"#).unwrap();
    assert_eq!(fake.publish().await, Err(PublishError::ArtifactsDisabled));
    assert_eq!(fake.read("pid"), "");
}

#[tokio::test]
async fn a_hung_session_times_out_and_is_killed() {
    let fake = fake(SIGNED_IN, "trap '' HUP TERM INT; sleep 61 & echo $! > ../../child");
    let short = Duration::from_millis(800);
    // The wait for a turn counts too: what is left is the session's.
    for timeouts in [Timeouts { total: short, ..limits() }, Timeouts { whole: short, ..limits() }] {
        let started = Instant::now();
        let publisher = Publisher::default();
        let result = publisher.enter("job", timeouts).publish(&fake.home, fake.request(), |_| {}).await;
        assert_eq!(result, Err(PublishError::Timeout));
        assert!(started.elapsed() < Duration::from_secs(5));
        fake.assert_clean();
    }
}

#[tokio::test]
async fn cancelling_kills_the_session_and_allows_another_run() {
    let fake = Arc::new(fake(SIGNED_IN, "trap '' HUP TERM INT"));
    let publisher = Arc::new(Publisher::default());
    let run = {
        let (fake, publisher) = (fake.clone(), publisher.clone());
        tokio::spawn(async move { publisher.enter("job", limits()).publish(&fake.home, fake.request(), |_| {}).await })
    };
    while fake.read("cwd").is_empty() {
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    let impatient = Timeouts { turn: Duration::from_millis(50), ..limits() };
    let stages = Mutex::new(Vec::new());
    let busy = publisher.enter("next", impatient).turn(&|stage| stages.lock().unwrap().push(stage)).await;
    assert_eq!((busy, stages.into_inner().unwrap()), (Err(PublishError::Busy), vec![Stage::Waiting]));
    publisher.cancel("another job");
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert!(!run.is_finished());
    publisher.cancel("job");
    assert_eq!(run.await.unwrap(), Err(PublishError::Cancelled));
    fake.assert_clean();
    assert!(publisher.lock().is_empty());
    assert_eq!(publisher.enter("next", limits()).turn(&|_| {}).await, Ok(()));
}

#[tokio::test]
async fn a_stop_counts_from_the_first_moment() {
    let fake = fake(SIGNED_IN, &success());
    let publisher = Publisher::default();
    // Before anything has begun.
    let ticket = publisher.enter("early", limits());
    publisher.cancel("early");
    assert_eq!(ticket.publish(&fake.home, fake.request(), |_| {}).await, Err(PublishError::Cancelled));
    assert_eq!(fake.read("pid"), "", "no session after a stop");
    // While another page is being published, and when Iko closes.
    let mut first = publisher.enter("first", limits());
    first.turn(&|_| {}).await.unwrap();
    for stop in [|p: &Publisher| p.cancel("waiting"), |p: &Publisher| p.kill_all()] {
        let mut waiting = publisher.enter("waiting", limits());
        let (turn, ()) = tokio::join!(waiting.turn(&|_| {}), async { stop(&publisher) });
        assert_eq!(turn, Err(PublishError::Cancelled));
    }
}

#[tokio::test]
async fn trusts_only_its_own_folder_and_denies_every_other_request() {
    let dialog = |folder: &str| {
        format!(
            "printf 'Permission Required: Accessing workspace:\\r\\n%s\\r\\ny. Yes\\r\\nEnter y/n: ' {folder}\n\
             read answer; [ \"$answer\" = y ] || exit 3\n{}",
            success()
        )
    };
    let ours = fake(SIGNED_IN, &dialog("\"$(pwd)\""));
    assert_eq!(ours.publish().await.unwrap().url, SHOWN);
    let other = fake(SIGNED_IN, &dialog("/home/someone/project"));
    assert!(matches!(other.publish().await, Err(PublishError::PermissionDenied(_))));
    other.assert_clean();
    // The wording since Claude Code 2.1.358.
    let reworded = |folder: &str| {
        format!(
            "printf 'Permission Required: Trust this folder?\\r\\n> %s\\r\\nFiles here can run code without asking.\\r\\ny. Yes, I trust this folder\\r\\nn. No, exit\\r\\nEnter y/n: ' {folder}\n\
             read answer; [ \"$answer\" = y ] || exit 3\n{}",
            success()
        )
    };
    let ours = fake(SIGNED_IN, &reworded("\"$(pwd)\""));
    assert_eq!(ours.publish().await.unwrap().url, SHOWN);
    for other in [reworded("/home/someone/project"), reworded("\"$(pwd)/..\""), reworded("x").replace("Trust this folder?", "Run setup?")] {
        let other = fake(SIGNED_IN, &other);
        assert!(matches!(other.publish().await, Err(PublishError::PermissionDenied(_))));
        other.assert_clean();
    }
    let tool = fake(SIGNED_IN, &ask("Publishing"));
    let asked = "Permission Required: Tool use > Publishing".to_string();
    assert_eq!(tool.publish().await, Err(PublishError::PermissionDenied(asked)));
    tool.assert_clean();
}

/// The CLI's request; the answer typed by Thock ends up in `answer`.
fn ask(what: &str) -> String {
    format!(
        "printf 'Permission Required: Tool use\\r\\n> {what}\\r\\n1. Yes\\r\\n2. No\\r\\nSelect with numbers'\n\
         read answer; echo \"$answer\" >> ../../answer\n"
    )
}

#[tokio::test]
async fn approves_the_checked_call_once_and_never_an_unexpected_one() {
    let (call, result) = {
        let body = success();
        let (call, result) = body.split_once('\n').unwrap();
        (call.to_string(), result.to_string())
    };
    let good = fake(SIGNED_IN, &format!("{call}\n{}\n{result}", ask("Artifact(\"my-page.html\")")));
    assert_eq!(good.publish().await.unwrap().url, SHOWN);
    assert_eq!(good.read("answer"), "1\n");

    let forced = "call '{\"file_path\":\"my-page.html\",\"force\":true}'";
    let bad = fake(SIGNED_IN, &format!("{forced}\n{}", ask("Artifact(\"my-page.html\")")));
    assert!(matches!(bad.publish().await, Err(PublishError::UnexpectedAction(_))));
    assert_eq!(bad.read("answer"), "", "held call was approved");

    // A request with no checked call behind it, and a second one for a call
    // already approved.
    let silent = fake(SIGNED_IN, &ask("Artifact(\"my-page.html\")"));
    assert!(matches!(silent.publish().await, Err(PublishError::PermissionDenied(_))));
    assert_eq!(silent.read("answer"), "");
    let twice = format!("{call}\n{0}\n{0}", ask("Artifact(\"my-page.html\")"));
    let twice = fake(SIGNED_IN, &twice);
    assert!(matches!(twice.publish().await, Err(PublishError::PermissionDenied(_))));
    assert_eq!(twice.read("answer"), "1\n");
}

/// After a CLI update: new wording around the question is fine, a question or
/// a start nobody recognises ends soon and approves nothing.
#[tokio::test]
async fn survives_new_wording_and_reports_an_unknown_cli() {
    let body = success();
    let (call, result) = body.split_once('\n').unwrap();
    let reworded = |what: &str| {
        format!("printf 'Allow this?\\r\\n{what}\\r\\n❯ 1. Yes\\r\\n2. No'\nread answer; echo \"$answer\" >> ../../answer\n")
    };
    let new_text = fake(SIGNED_IN, &format!("{call}\n{}\n{result}", reworded("Publish my-page.html")));
    assert_eq!(new_text.publish().await.unwrap().url, SHOWN);
    let other_tool = fake(SIGNED_IN, &format!("{call}\n{}", reworded("> Read(/etc/hostname)")));
    assert!(matches!(other_tool.publish().await, Err(PublishError::PermissionDenied(_))));
    assert_eq!(other_tool.read("answer"), "");

    for body in [format!("{call}\nprintf 'Press P to publish'"), "printf 'Welcome to Claude 9'".into()] {
        let fake = fake(SIGNED_IN, &body);
        let started = std::time::Instant::now();
        assert_eq!(fake.publish().await, Err(PublishError::UnknownCli), "{body}");
        assert!(started.elapsed() < Duration::from_secs(6));
        fake.assert_clean();
    }
}

/// Run by hand after a Claude Code update:
/// `cargo test -p thock-terminal --lib real_cli -- --ignored --nocapture`.
/// Uses the installed CLI and its login up to the question whether to publish,
/// then ends the session: it never publishes.
#[tokio::test]
#[ignore = "starts the real Claude Code and uses the plan"]
async fn real_cli_still_works_up_to_the_approval() {
    let root = Scratch::new();
    let home = Home(root.0.join("home"));
    let page = root.0.join("check.html");
    std::fs::write(&page, "<title>Compatibility check</title><p>Never published.</p>").unwrap();
    let bin = thock_core::process::resolve::find_cli_binary("claude", None)
        .expect("claude not installed")
        .to_string_lossy()
        .into_owned();
    let job = Arc::new(Job::default());
    let auth = auth_status(&bin, &job, Duration::from_secs(20)).await.unwrap();
    let staged = source::Staged::create(&home.stage(), &source::load(&page).unwrap()).unwrap();
    let run = session::Session {
        bin,
        env: child_env(&env::read_settings(&auth.config_dir.join("settings.json"))),
        staged,
        existing_url: None,
        projects_dir: auth.projects_dir,
        timeout: Duration::from_secs(120),
        stall: Duration::from_secs(45),
        stop_at_approval: true,
        job,
    };
    let end = tokio::task::spawn_blocking(move || run.run(&|_| {})).await.unwrap();
    assert_eq!(end.unwrap_err(), PublishError::Failed("approval reached".into()));
}

#[tokio::test]
async fn reports_how_the_session_ended() {
    let cases = [
        ("end", PublishError::Declined(String::new())),
        ("call '{\"file_path\":\"my-page.html\"}'; result '{}'", PublishError::UrlNotFound),
        ("call '{\"file_path\":\"/etc/hostname\"}'", PublishError::UnexpectedAction("Artifact(file_path)".into())),
        ("echo \"error: unknown option '--restricted'\"; exit 1", PublishError::CliTooOld),
        ("echo boom; exit 1", PublishError::Failed("boom".into())),
        ("echo \"Let's get started.\"", PublishError::NotLoggedIn),
    ];
    for (body, expected) in cases {
        let fake = fake(SIGNED_IN, body);
        assert_eq!(fake.publish().await, Err(expected), "{body}");
        fake.assert_clean();
    }
}

#[tokio::test]
async fn falls_back_to_the_screen_without_a_transcript() {
    let body = format!("printf '\\033[2mCreated \\033[0m⧉ {}\\r\\n{}\\r\\n'", &URL[..50], &URL[50..]);
    let fake = fake(SIGNED_IN, &body);
    assert_eq!(fake.publish().await.unwrap().url, SHOWN);
    fake.assert_clean();
}
