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

impl Fake {
    fn request(&self) -> PublishRequest {
        PublishRequest {
            job_id: "job".into(),
            bin: self.bin.to_string_lossy().into_owned(),
            path: self.page.clone(),
            as_new: false,
            timeouts: Timeouts { auth: Duration::from_secs(10), total: Duration::from_secs(10) },
        }
    }
    async fn publish(&self) -> Result<Published, PublishError> {
        Publisher::default().publish(&self.home, self.request(), |_| {}).await
    }
    fn read(&self, name: &str) -> String {
        std::fs::read_to_string(self.root.0.join(name)).unwrap_or_default()
    }
    /// No process, no transcript, no copy of the page.
    fn assert_clean(&self) {
        for name in ["pid", "child"] {
            let Ok(pid) = self.read(name).trim().parse::<i32>() else { continue };
            // A killed grandchild is reaped by init a moment later.
            let state = std::fs::read_to_string(format!("/proc/{pid}/stat")).unwrap_or_default();
            assert!(state.is_empty() || state.contains(") Z "), "{name} {pid} still running");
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
async fn publishes_then_updates_the_same_page() {
    let fake = fake(SIGNED_IN, &success());
    let stages = Arc::new(Mutex::new(Vec::new()));
    let seen = stages.clone();
    let publisher = Publisher::default();
    let page = publisher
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
    assert_eq!(fake.publish().await, Err(PublishError::UnexpectedAction));
    assert!(fake.read("args").contains(URL));
    fake.assert_clean();
}

#[tokio::test]
async fn reports_a_missing_cli_and_login() {
    let ok = fake(SIGNED_IN, &success());
    for bin in ["claude".to_string(), "/nonexistent/claude".to_string()] {
        let request = PublishRequest { bin, ..ok.request() };
        let result = Publisher::default().publish(&ok.home, request, |_| {}).await;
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
    let mut request = fake.request();
    request.timeouts.total = Duration::from_millis(800);
    let started = Instant::now();
    let result = Publisher::default().publish(&fake.home, request, |_| {}).await;
    assert_eq!(result, Err(PublishError::Timeout));
    assert!(started.elapsed() < Duration::from_secs(5));
    fake.assert_clean();
}

#[tokio::test]
async fn cancelling_kills_the_session_and_allows_another_run() {
    let fake = Arc::new(fake(SIGNED_IN, "trap '' HUP TERM INT"));
    let publisher = Arc::new(Publisher::default());
    let run = {
        let (fake, publisher) = (fake.clone(), publisher.clone());
        tokio::spawn(async move { publisher.publish(&fake.home, fake.request(), |_| {}).await })
    };
    while fake.read("cwd").is_empty() {
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    let busy = publisher.publish(&fake.home, fake.request(), |_| {}).await;
    assert_eq!(busy, Err(PublishError::Busy));
    publisher.cancel("another job");
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert!(!run.is_finished());
    publisher.cancel("job");
    assert_eq!(run.await.unwrap(), Err(PublishError::Cancelled));
    fake.assert_clean();
    assert!(publisher.lock().is_none());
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
    assert_eq!(other.publish().await, Err(PublishError::PermissionDenied));
    other.assert_clean();
    let tool = fake(SIGNED_IN, &ask("Publishing"));
    assert_eq!(tool.publish().await, Err(PublishError::PermissionDenied));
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
    assert_eq!(bad.publish().await, Err(PublishError::UnexpectedAction));
    assert_eq!(bad.read("answer"), "", "held call was approved");

    // A request with no checked call behind it, and a second one for a call
    // already approved.
    let silent = fake(SIGNED_IN, &ask("Artifact(\"my-page.html\")"));
    assert_eq!(silent.publish().await, Err(PublishError::PermissionDenied));
    assert_eq!(silent.read("answer"), "");
    let twice = format!("{call}\n{0}\n{0}", ask("Artifact(\"my-page.html\")"));
    let twice = fake(SIGNED_IN, &twice);
    assert_eq!(twice.publish().await, Err(PublishError::PermissionDenied));
    assert_eq!(twice.read("answer"), "1\n");
}

#[tokio::test]
async fn reports_how_the_session_ended() {
    let cases = [
        ("end", PublishError::Declined(String::new())),
        ("call '{\"file_path\":\"my-page.html\"}'; result '{}'", PublishError::UrlNotFound),
        ("call '{\"file_path\":\"/etc/hostname\"}'", PublishError::UnexpectedAction),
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
