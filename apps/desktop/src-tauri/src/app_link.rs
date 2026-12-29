//! Where the agents' `iko --app-mcp` processes reach the running app
//! (thock-agents `app_control`): they ask, the window shows. SECURITY.md,
//! "What an agent can do in Iko's window".
//!
//! Loopback only, on a free port, with a secret made at every start and kept
//! in a file only the user can open. One line of JSON each way: whatever does
//! not begin with a call that has the secret (a browser speaks HTTP) is closed
//! without an answer.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use serde_json::{json, Value};
use tauri::{Emitter, Manager};
use thock_agents::app_control::{link_path, Answer, Call, Link, Picture, MAX_LINE};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};

/// How long a caller may take to say what it wants.
const CALL_TIMEOUT: Duration = Duration::from_secs(5);
/// Less than `app_control` waits for.
const WINDOW_TIMEOUT: Duration = Duration::from_secs(20);

/// One listener for the life of the app, from the first time it is wanted.
static STARTED: AtomicBool = AtomicBool::new(false);

fn is_on() -> bool {
    crate::settings::read_settings().is_ok_and(|settings| settings.app_control == Some(true))
}

/// Reading a page is a choice of its own: whoever turned the tools on before
/// there was any does not get it with them.
fn reads_pages() -> bool {
    crate::settings::read_settings().is_ok_and(|settings| settings.app_read_pages == Some(true))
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

fn save(change: impl FnOnce(&mut crate::settings::AppSettings)) -> Result<(), String> {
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
                    serve(stream, &token, |call| async move { run(&app, call).await }).await;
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

async fn serve<F>(mut stream: TcpStream, token: &str, run: impl FnOnce(Call) -> F)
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
    let answer = match run(call).await {
        Ok(Said { text, image }) => Answer { ok: true, text, image },
        Err(text) => Answer { ok: false, text, image: None },
    };
    if let Ok(mut answer) = serde_json::to_vec(&answer) {
        answer.push(b'\n');
        let _ = stream.write_all(&answer).await;
    }
}

async fn run(app: &tauri::AppHandle, call: Call) -> Result<Said, String> {
    // A CLI started before the user changed their mind still has the tools.
    if !is_on() {
        return Err("The user turned these tools off in Iko's settings.".into());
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
        "reload_page" | "status" => {}
        "read_page" | "page_image" if !reads_pages() => {
            return Err("The user has not turned this on. If it would help, tell them where: Settings, General, Agents at work, \"Let agents read pages\".".into());
        }
        "read_page" | "page_image" => {}
        other => return Err(format!("unknown tool: {other}")),
    }
    let answer = crate::mcp_server::ask_window(app, "app_control", args, WINDOW_TIMEOUT).await?;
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

fn allowed(answer: Value) -> Result<crate::site_read::Allowed, String> {
    serde_json::from_value(answer).map_err(|error| format!("Iko did not say which page: {error}"))
}

/// The file as the window opens it. Outside the projects and the allowed
/// folders it is refused here, so an agent never raises the question for more
/// access by itself.
fn file_to_show(db: &crate::db::Db, workspace: &Path, written: &str) -> Result<PathBuf, String> {
    if written.trim().is_empty() {
        return Err("path is empty".into());
    }
    let path = workspace.join(written);
    let real = crate::files::ensure_registered(&path.to_string_lossy(), db)
        .map_err(|_| format!("{written} is outside the projects and folders open in Iko: the user has to open that folder first"))?;
    if !real.is_file() {
        return Err(format!("{written} is not a file"));
    }
    // As the project's tree names it, unless ".." has to be walked.
    let walks = path.components().any(|part| matches!(part, std::path::Component::ParentDir | std::path::Component::CurDir));
    Ok(if walks { real } else { path })
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn exchange(sent: &str) -> (String, bool) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mut client = TcpStream::connect(listener.local_addr().unwrap()).await.unwrap();
        let (stream, _) = listener.accept().await.unwrap();
        client.write_all(sent.as_bytes()).await.unwrap();
        let mut ran = false;
        serve(stream, "secret", |call| {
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
        assert!(file_to_show(&db, &project, "src").unwrap_err().contains("not a file"));
        for outside in ["../secret.txt".to_string(), root.join("secret.txt").to_string_lossy().into_owned()] {
            assert!(file_to_show(&db, &project, &outside).unwrap_err().contains("outside"), "{outside}");
        }
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(root.join("secret.txt"), project.join("link.txt")).unwrap();
            assert!(file_to_show(&db, &project, "link.txt").is_err());
        }
        let _ = std::fs::remove_dir_all(root);
    }
}
