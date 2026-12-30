//! Where the agents' `iko --app-mcp` processes reach the running app
//! (thock-agents `app_control`): they ask, the window shows. SECURITY.md,
//! "What an agent can do in Iko's window".
//!
//! Loopback only, on a free port, with a secret made at every start and kept
//! in a file only the user can open. One line of JSON each way: whatever does
//! not begin with a call that has the secret (a browser speaks HTTP) is closed
//! without an answer.

use crate::settings::AppSettings;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use serde_json::{json, Value};
use tauri::{Emitter, Manager};
use thock_agents::app_control::{link_path, Answer, Call, Link, Picture, MAX_LINE};
use thock_terminal::artifact::{PublishError, Published, Timeouts};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::oneshot;

/// How long a caller may take to say what it wants.
const CALL_TIMEOUT: Duration = Duration::from_secs(5);
/// Less than `app_control` waits for.
const WINDOW_TIMEOUT: Duration = Duration::from_secs(20);
/// Shorter, because what follows in the page takes its time too.
const USE_TIMEOUT: Duration = Duration::from_secs(10);

/// One listener for the life of the app, from the first time it is wanted.
static STARTED: AtomicBool = AtomicBool::new(false);

fn is_on() -> bool {
    crate::settings::read_settings().is_ok_and(|settings| settings.app_control == Some(true))
}

/// Reading a page needs the user's yes for its site, asked in the Browser panel
/// (`readers.ts`). Who never chose gets that question; who turned the reading
/// off gets none.
fn reads_pages(settings: &AppSettings) -> bool {
    settings.app_control == Some(true) && settings.app_read_pages != Some(false)
}

/// Using it too (click, write, press keys): only with the reading on, and with
/// a yes of its own for the site.
fn uses_pages(settings: &AppSettings) -> bool {
    reads_pages(settings) && settings.app_use_pages != Some(false)
}

fn may(allows: fn(&AppSettings) -> bool) -> bool {
    crate::settings::read_settings().is_ok_and(|settings| allows(&settings))
}

/// The user's choice, from the question at the first start or from Settings.
/// Desktop only, never in web/dispatch.rs: a remote client must not be able to
/// hand the agents the window of this computer.
#[tauri::command(async)]
pub fn app_control_set(app: tauri::AppHandle, on: bool) -> Result<(), String> {
    save(|settings| settings.app_control = Some(on))?;
    start(&app);
    let _ = app.emit("settings://changed", ());
    Ok(())
}

/// Whether the agents may read the pages of the Browser panel, a site at a
/// time. Desktop only, like `app_control_set`.
#[tauri::command(async)]
pub fn app_read_pages_set(app: tauri::AppHandle, on: bool) -> Result<(), String> {
    save(|settings| settings.app_read_pages = Some(on))?;
    let _ = app.emit("settings://changed", ());
    Ok(())
}

/// Whether they may use them too. Desktop only, like `app_control_set`.
#[tauri::command(async)]
pub fn app_use_pages_set(app: tauri::AppHandle, on: bool) -> Result<(), String> {
    save(|settings| settings.app_use_pages = Some(on))?;
    let _ = app.emit("settings://changed", ());
    Ok(())
}

fn save(change: impl FnOnce(&mut AppSettings)) -> Result<(), String> {
    let _guard = crate::settings::settings_write_lock();
    let mut settings = crate::settings::read_settings()?;
    change(&mut settings);
    // A warning is about some other field; ours is on disk by then.
    if let Some(warning) = crate::settings::persist_settings_committed(&mut settings)? {
        eprintln!("[app-link] settings saved with a warning: {warning}");
    }
    Ok(())
}

/// Listens if the user turned the tools on; turned off again, `run` refuses.
pub fn start(app: &tauri::AppHandle) {
    if !is_on() || STARTED.swap(true, Ordering::SeqCst) {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        if let Err(error) = listen(app).await {
            STARTED.store(false, Ordering::SeqCst);
            eprintln!("[app-link] agents cannot reach the window: {error}");
        }
    });
}

async fn listen(app: tauri::AppHandle) -> Result<(), String> {
    let listener = TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0)).await.map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let token = crate::mcp_server::new_token();
    let link = serde_json::to_string(&Link { port, token: token.clone() }).map_err(|e| e.to_string())?;
    crate::settings::atomic_write(&link_path(), &link)?;
    loop {
        match listener.accept().await {
            Ok((stream, _)) => {
                let (app, token) = (app.clone(), token.clone());
                tauri::async_runtime::spawn(async move {
                    serve(stream, &token, |call, gone| async move { run(&app, call, gone).await }).await;
                });
            }
            Err(error) => {
                eprintln!("[app-link] accept: {error}");
                // Out of file handles, most likely: do not spin.
                tokio::time::sleep(Duration::from_secs(1)).await;
            }
        }
    }
}

/// What a tool gives back.
struct Said {
    text: String,
    image: Option<Picture>,
}

impl From<String> for Said {
    fn from(text: String) -> Self {
        Self { text, image: None }
    }
}

/// `run` also gets a signal for when the caller hangs up before the answer.
async fn serve<F>(mut stream: TcpStream, token: &str, run: impl FnOnce(Call, oneshot::Receiver<()>) -> F)
where
    F: std::future::Future<Output = Result<Said, String>>,
{
    let mut line = String::new();
    let read = async { BufReader::new((&mut stream).take(MAX_LINE)).read_line(&mut line).await };
    if !matches!(tokio::time::timeout(CALL_TIMEOUT, read).await, Ok(Ok(_))) {
        return;
    }
    let Ok(call) = serde_json::from_str::<Call>(&line) else { return };
    if !crate::mcp_server::same_secret(&call.token, token) {
        return;
    }
    let (hang_up, gone) = oneshot::channel();
    let mut running = std::pin::pin!(run(call, gone));
    let answer = tokio::select! {
        answer = &mut running => answer,
        () = closed(&mut stream) => {
            let _ = hang_up.send(());
            // To its end all the same: only publishing stops halfway.
            let _ = running.await;
            return;
        }
    };
    let answer = match answer {
        Ok(Said { text, image }) => Answer { ok: true, text, image },
        Err(text) => Answer { ok: false, text, image: None },
    };
    if let Ok(mut answer) = serde_json::to_vec(&answer) {
        answer.push(b'\n');
        let _ = stream.write_all(&answer).await;
    }
}

async fn closed(stream: &mut TcpStream) {
    let mut rest = [0u8; 64];
    while matches!(stream.read(&mut rest).await, Ok(read) if read > 0) {}
}

async fn run(app: &tauri::AppHandle, call: Call, gone: oneshot::Receiver<()>) -> Result<Said, String> {
    // A CLI started before the user changed their mind still has the tools.
    if !is_on() {
        return Err(TURNED_OFF.into());
    }
    // Nothing for the window to do: the page goes from the file to claude.ai.
    if call.tool == "publish_artifact" {
        return publish(app, &call, gone).await.map(Said::from);
    }
    let mut args = json!({ "tool": call.tool, "workspace": call.workspace });
    match call.tool.as_str() {
        "open_page" => args["url"] = call.args["url"].clone(),
        "open_file" => {
            let db = app.state::<std::sync::Arc<crate::db::Db>>();
            let written = call.args["path"].as_str().unwrap_or_default();
            args["path"] = json!(file_to_show(&db, Path::new(&call.workspace), written)?);
            args["line"] = call.args["line"].clone();
        }
        "show_panel" => args["panel"] = call.args["panel"].clone(),
        "message_chat" => {
            args["chat"] = call.args["chat"].clone();
            args["message"] = call.args["message"].clone();
        }
        "reload_page" | "status" => {}
        "read_page" | "page_image" if !may(reads_pages) => {
            return Err("The user turned this off. If it would help, tell them where: Settings, General, Agents at work, \"Let agents read pages\".".into());
        }
        "read_page" | "page_image" => {}
        "use_page" if !may(uses_pages) => {
            return Err("The user turned this off. If it would help, tell them where: Settings, General, Agents at work, \"Let agents use pages\".".into());
        }
        // The window shows what is being done, so it is told: never the text.
        "use_page" => args["action"] = call.args["action"].clone(),
        other => return Err(format!("unknown tool: {other}")),
    }
    let action = if call.tool == "use_page" { Some(crate::site_act::Action::parse(&call.args)?) } else { None };
    // Before the window is asked: a Stop pressed meanwhile counts.
    let stops = crate::site_act::stops();
    let patience = if action.is_some() { USE_TIMEOUT } else { WINDOW_TIMEOUT };
    let answer = crate::mcp_server::ask_window(app, "app_control", args, patience).await?;
    if let Some(action) = action {
        return tokio::select! {
            done = crate::site_act::act(app, allowed(answer)?, action, stops) => done.map(Said::from),
            // Nobody waits for it: what is not done yet is not done.
            Ok(()) = gone => Err("stopped".into()),
        };
    }
    // The window said which page, and that the user allows its site.
    match call.tool.as_str() {
        "read_page" => {
            let from = call.args["from"].as_u64().and_then(|from| usize::try_from(from).ok()).unwrap_or(0);
            return Ok(crate::site_read::text(app, allowed(answer)?, from).await?.into());
        }
        "page_image" => {
            let (text, image) = crate::site_read::image(app, allowed(answer)?).await?;
            return Ok(Said { text, image: Some(image) });
        }
        _ => {}
    }
    Ok(match answer {
        Value::String(text) => text,
        other => other.to_string(),
    }
    .into())
}

const TURNED_OFF: &str = "The user turned these tools off in Iko's settings.";

async fn publish(app: &tauri::AppHandle, call: &Call, gone: oneshot::Receiver<()>) -> Result<String, String> {
    let file = || {
        let db = app.state::<std::sync::Arc<crate::db::Db>>();
        let written = call.args["path"].as_str().unwrap_or_default();
        open_file_of(&db, Path::new(&call.workspace), written).map(|(_, real)| real)
    };
    file()?;
    // Again when its turn comes: the wait is long enough to change them.
    let still = || if is_on() { file().map_err(PublishError::Failed) } else { Err(PublishError::Failed(TURNED_OFF.into())) };
    let job = uuid::Uuid::new_v4().to_string();
    let as_new = call.args["as_new"].as_bool().unwrap_or(false);
    let publisher = app.state::<crate::artifact::ArtifactState>();
    let ticket = publisher.0.enter(&job, Timeouts::default());
    let mut run = std::pin::pin!(crate::artifact::publish_file(app, ticket, as_new, still));
    let done = tokio::select! {
        done = &mut run => done,
        Ok(()) = gone => {
            publisher.0.cancel(&job);
            run.await
        }
    };
    let page = done.map_err(|error| why_not_published(&error))?;
    Ok(published(&page))
}

/// The address and the title close together, as the chat looks for them
/// (`published-in-chat.ts`).
fn published(page: &Published) -> String {
    let mut answer = json!({
        "url": page.url,
        "title": page.title,
        "updated": page.updated,
        "visible_to": "only the user, until they share it from the page on claude.ai",
    });
    if !page.remembered {
        answer["note"] = json!("Iko could not remember this link: publishing the file again will make another page.");
    }
    answer.to_string()
}

/// For the agent, which tells the user in their language.
fn why_not_published(error: &PublishError) -> String {
    let reason = match error {
        PublishError::ClaudeNotFound => "Claude Code is not installed on this computer, and Iko publishes through it.".into(),
        PublishError::CliTooOld => "this version of Claude Code is too old: the user has to update it.".into(),
        PublishError::UnknownCli => "Claude Code did something Iko does not recognise, probably after an update. Updating Iko may fix it.".into(),
        PublishError::NotLoggedIn => "Claude Code is not signed in with a claude.ai account. The user can sign in with `claude auth login`.".into(),
        PublishError::ArtifactsDisabled => "artifacts are turned off in the settings of Claude Code or by the user's organization.".into(),
        PublishError::InvalidFile(kind) => match kind.as_str() {
            "type" => "only .html, .htm and .md files can be published.".into(),
            "empty" => "the file is empty.".into(),
            "encoding" => "the file is not UTF-8 text.".into(),
            other => format!("the file cannot be read: {other}"),
        },
        PublishError::FileTooLarge => "the file is larger than claude.ai accepts.".into(),
        PublishError::FileTooLargeToRead => "the file is too large for Claude Code to read. Make it smaller, for example with lighter images.".into(),
        PublishError::PermissionDenied(what) => format!("Claude Code asked for or refused a permission: {what}"),
        PublishError::Timeout => "it took too long. The page may be there all the same: the user can look on claude.ai before trying again.".into(),
        PublishError::UrlNotFound => "Claude Code finished without giving the link. The page may be there all the same: the user can look on claude.ai.".into(),
        PublishError::Cancelled => "it was stopped.".into(),
        PublishError::Busy => "Iko is publishing another page. Try again when it has finished.".into(),
        PublishError::Declined(words) => format!("the Claude session that publishes ended without doing it. It said: {words}"),
        PublishError::UnexpectedAction(what) => format!("the Claude session that publishes tried to do something else, so Iko stopped it: {what}. Trying again rarely helps: tell the user."),
        PublishError::Failed(detail) => detail.clone(),
    };
    format!("Not published: {reason}")
}

fn allowed(answer: Value) -> Result<crate::site_read::Allowed, String> {
    serde_json::from_value(answer).map_err(|error| format!("Iko did not say which page: {error}"))
}

/// The file as the window opens it. Outside the projects and the allowed
/// folders it is refused here, so an agent never raises the question for more
/// access by itself.
fn file_to_show(db: &crate::db::Db, workspace: &Path, written: &str) -> Result<PathBuf, String> {
    let (path, real) = open_file_of(db, workspace, written)?;
    // As the project's tree names it, unless ".." has to be walked.
    let walks = path.components().any(|part| matches!(part, std::path::Component::ParentDir | std::path::Component::CurDir));
    Ok(if walks { real } else { path })
}

/// A file the app may read already: its path as written, and with links resolved.
fn open_file_of(db: &crate::db::Db, workspace: &Path, written: &str) -> Result<(PathBuf, PathBuf), String> {
    if written.trim().is_empty() {
        return Err("path is empty".into());
    }
    let path = workspace.join(written);
    let real = crate::files::ensure_registered(&path.to_string_lossy(), db)
        .map_err(|_| format!("{written} is outside the projects and folders open in Iko: the user has to open that folder first"))?;
    if !real.is_file() {
        return Err(format!("{written} is not a file"));
    }
    Ok((path, real))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Refused without a word on screen, an agent looked broken: a site is asked
    /// for unless the user turned the reading off.
    #[test]
    fn pages_are_a_question_until_the_user_turns_them_off() {
        let settings = |app, read, using| {
            let mut all = AppSettings::default();
            (all.app_control, all.app_read_pages, all.app_use_pages) = (app, read, using);
            all
        };
        for (app, read, using, reads, uses) in [
            (Some(true), None, None, true, true),
            (Some(true), Some(true), None, true, true),
            (Some(true), Some(true), Some(false), true, false),
            (Some(true), Some(false), None, false, false),
            (Some(true), Some(false), Some(true), false, false),
            (None, None, None, false, false),
            (Some(false), Some(true), Some(true), false, false),
        ] {
            let all = settings(app, read, using);
            assert_eq!((reads_pages(&all), uses_pages(&all)), (reads, uses), "{app:?} {read:?} {using:?}");
        }
    }

    async fn exchange(sent: &str) -> (String, bool) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mut client = TcpStream::connect(listener.local_addr().unwrap()).await.unwrap();
        let (stream, _) = listener.accept().await.unwrap();
        client.write_all(sent.as_bytes()).await.unwrap();
        let mut ran = false;
        serve(stream, "secret", |call, _gone| {
            ran = true;
            async move { Ok(format!("did {}", call.tool).into()) }
        })
        .await;
        let mut answer = String::new();
        client.read_to_string(&mut answer).await.unwrap();
        (answer, ran)
    }

    fn call(token: &str) -> String {
        format!("{}\n", json!({ "token": token, "workspace": "/w", "tool": "status", "args": {} }))
    }

    #[tokio::test]
    async fn only_a_call_with_the_secret_runs() {
        let (answer, ran) = exchange(&call("secret")).await;
        assert!(ran);
        assert_eq!(serde_json::from_str::<Value>(&answer).unwrap(), json!({ "ok": true, "text": "did status" }));
        for refused in [call("guess"), call(""), "POST / HTTP/1.1\r\nHost: localhost\r\n\r\n".into(), "\n".into()] {
            assert_eq!(exchange(&refused).await, (String::new(), false), "{refused:?}");
        }
    }

    #[tokio::test]
    async fn a_caller_that_hangs_up_is_noticed_before_the_end() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mut client = TcpStream::connect(listener.local_addr().unwrap()).await.unwrap();
        let (stream, _) = listener.accept().await.unwrap();
        client.write_all(call("secret").as_bytes()).await.unwrap();
        drop(client);
        let mut stopped = false;
        let served = serve(stream, "secret", |_, gone| {
            let stopped = &mut stopped;
            async move {
                *stopped = gone.await.is_ok();
                Err("stopped".into())
            }
        });
        tokio::time::timeout(Duration::from_secs(5), served).await.unwrap();
        assert!(stopped);
    }

    #[test]
    fn an_agent_waits_longer_than_publishing_can_take() {
        let limits = Timeouts::default();
        assert!(limits.whole + Duration::from_secs(10) < thock_agents::app_control::PUBLISH_TIMEOUT);
        // The last in line still gets a session worth starting.
        assert!(limits.whole - limits.turn - limits.auth > Duration::from_secs(120));
    }

    #[test]
    fn the_agent_gets_the_link_or_the_reason() {
        let page = |remembered| Published {
            url: "https://claude.ai/code/artifact/x".into(),
            title: Some("Routes".into()),
            updated: false,
            remembered,
        };
        let said: Value = serde_json::from_str(&published(&page(true))).unwrap();
        assert_eq!((said["url"].as_str(), said["title"].as_str()), (Some("https://claude.ai/code/artifact/x"), Some("Routes")));
        assert!(said.get("note").is_none());
        assert!(published(&page(false)).contains("another page"));
        for (error, word) in [
            (PublishError::NotLoggedIn, "claude auth login"),
            (PublishError::InvalidFile("type".into()), ".html"),
            (PublishError::Busy, "another page"),
            (PublishError::UnexpectedAction("Bash(command)".into()), "Bash(command)"),
            (PublishError::PermissionDenied("Tool use".into()), "Tool use"),
            (PublishError::Declined("no".into()), "It said: no"),
        ] {
            let said = why_not_published(&error);
            assert!(said.starts_with("Not published: ") && said.contains(word), "{said}");
        }
    }

    #[test]
    fn a_file_is_shown_only_from_an_open_project() {
        let root = std::env::temp_dir().join(format!("iko-app-link-{}", uuid::Uuid::new_v4()));
        let project = root.join("project");
        std::fs::create_dir_all(project.join("src")).unwrap();
        std::fs::write(project.join("src/a.ts"), "a").unwrap();
        std::fs::write(root.join("secret.txt"), "s").unwrap();
        let db = crate::db::Db::open_at(&root.join("test.db")).unwrap();
        crate::files::grant_root_in(&db, &project.to_string_lossy()).unwrap();

        assert_eq!(file_to_show(&db, &project, "src/a.ts").unwrap(), project.join("src/a.ts"));
        assert!(file_to_show(&db, &project, "src/../src/a.ts").unwrap().ends_with("src/a.ts"));
        // What is published is the file itself, not a link that can move.
        assert!(open_file_of(&db, &project, "src/a.ts").unwrap().1.ends_with("project/src/a.ts"));
        assert!(file_to_show(&db, &project, "src").unwrap_err().contains("not a file"));
        for outside in ["../secret.txt".to_string(), root.join("secret.txt").to_string_lossy().into_owned()] {
            assert!(file_to_show(&db, &project, &outside).unwrap_err().contains("outside"), "{outside}");
        }
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(root.join("secret.txt"), project.join("link.txt")).unwrap();
            assert!(file_to_show(&db, &project, "link.txt").is_err());
            assert!(open_file_of(&db, &project, "link.txt").is_err());
        }
        let _ = std::fs::remove_dir_all(root);
    }
}
