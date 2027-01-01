//! Where the agents' `kitsubi --app-mcp` processes reach the running app
//! (thock-agents `app_control`): they ask, the window shows. SECURITY.md,
//! "What an agent can do in Kitsubi's window".
//!
//! Loopback only, on a free port, with a secret made at every start and kept
//! in a file only the user can open. One line of JSON each way: whatever does
//! not begin with a call that has the secret (a browser speaks HTTP) is closed
//! without an answer.

use crate::files::FileUse;
use crate::settings::{AppSettings, SiteAccess};
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use serde_json::{json, Value};
use tauri::{Emitter, Manager};
use thock_agents::app_control::{link_path, Answer, Call, Link, Picture, MAX_LINE};
use thock_terminal::artifact::{PublishError, Published, Timeouts, TooLarge};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::oneshot;

/// How long a caller may take to say what it wants.
const CALL_TIMEOUT: Duration = Duration::from_secs(5);
/// Less than `app_control` waits for.
const WINDOW_TIMEOUT: Duration = Duration::from_secs(20);
/// For what may need the user's yes: a little more than the window waits for
/// it (`ANSWER_WAIT_MS` in app-control.ts).
const ASK_TIMEOUT: Duration = Duration::from_secs(40);

/// Files outside the projects an agent asked for since Kitsubi started: the user can allow these and
/// no other (`app_file_allow`).
static ASKED_FILES: parking_lot::Mutex<BTreeSet<(PathBuf, FileUse)>> = parking_lot::Mutex::new(BTreeSet::new());

/// One listener for the life of the app, from the first time it is wanted.
static STARTED: AtomicBool = AtomicBool::new(false);

fn is_on() -> bool {
    crate::settings::read_settings().is_ok_and(|settings| settings.app_control == Some(true))
}

/// Reading a page needs the user's yes for its site (`readers.ts`). Who turned
/// the reading off is asked for that first, once.
fn reads_pages(settings: &AppSettings) -> bool {
    settings.app_control == Some(true) && settings.app_read_pages != Some(false)
}

/// Using it too (click, write, press keys): only with the reading on, and with
/// a yes of its own for the site.
fn uses_pages(settings: &AppSettings) -> bool {
    reads_pages(settings) && settings.app_use_pages != Some(false)
}

/// What the user has to turn on before a page is used.
fn off_to_use(settings: &AppSettings) -> Option<&'static str> {
    match (reads_pages(settings), settings.app_use_pages != Some(false)) {
        (true, true) => None,
        (false, true) => Some("read"),
        (true, false) => Some("use"),
        (false, false) => Some("both"),
    }
}

fn may(allows: fn(&AppSettings) -> bool) -> bool {
    crate::settings::read_settings().is_ok_and(|settings| allows(&settings))
}

/// The user's choice, from the question at the first start or from Settings.
/// Desktop only, never in web/dispatch.rs: a remote client must not be able to
/// hand the agents the window of this computer.
#[tauri::command(async)]
pub fn app_control_set(app: tauri::AppHandle, on: bool) -> Result<(), String> {
    save(|settings| {
        settings.app_control = Some(on);
        forget_sites(settings);
    })?;
    start(&app);
    let _ = app.emit("settings://changed", ());
    Ok(())
}

/// Whether the agents may read the pages of the Browser panel, a site at a
/// time. Desktop only, like `app_control_set`.
#[tauri::command(async)]
pub fn app_read_pages_set(app: tauri::AppHandle, on: bool) -> Result<(), String> {
    save(|settings| {
        settings.app_read_pages = Some(on);
        forget_sites(settings);
    })?;
    let _ = app.emit("settings://changed", ());
    Ok(())
}

/// Whether they may use them too. Desktop only, like `app_control_set`.
#[tauri::command(async)]
pub fn app_use_pages_set(app: tauri::AppHandle, on: bool) -> Result<(), String> {
    save(|settings| {
        settings.app_use_pages = Some(on);
        forget_sites(settings);
    })?;
    let _ = app.emit("settings://changed", ());
    Ok(())
}

/// A switch turned off takes back what was allowed for good, as it does with
/// what was allowed until Kitsubi closes.
fn forget_sites(settings: &mut AppSettings) {
    if settings.app_control == Some(false) || settings.app_read_pages == Some(false) {
        settings.app_sites.clear();
    } else if settings.app_use_pages == Some(false) {
        settings.app_sites.values_mut().for_each(|access| *access = SiteAccess::Read);
    }
}

/// The user's "always" for one site, in every project; `None` takes it back.
/// Desktop only, like `app_control_set`.
#[tauri::command(async)]
pub fn app_site_set(origin: String, access: Option<SiteAccess>) -> Result<(), String> {
    let mut written = Ok(());
    save(|settings| written = keep_site(settings, origin, access))?;
    written
}

fn keep_site(settings: &mut AppSettings, origin: String, access: Option<SiteAccess>) -> Result<(), String> {
    let Some(access) = access else {
        settings.app_sites.remove(&origin);
        return Ok(());
    };
    // The site alone, as the window names it: neither a path nor a sign-in.
    let is_origin = tauri::Url::parse(&origin).is_ok_and(|url| matches!(url.scheme(), "https" | "http") && url.origin().ascii_serialization() == origin);
    if !is_origin {
        return Err(format!("{origin} is not a site"));
    }
    // Turned off in Settings while the question was on screen.
    if !(if access == SiteAccess::Use { uses_pages(settings) } else { reads_pages(settings) }) {
        return Err("reading or using pages is turned off in Settings".into());
    }
    settings.app_sites.insert(origin, access);
    Ok(())
}

/// The user's yes to one file an agent asked for, until Kitsubi closes. Desktop only,
/// like `app_control_set`.
#[tauri::command]
pub fn app_file_allow(path: String, publish: bool) -> Result<(), String> {
    let asked = (PathBuf::from(&path), use_of(publish));
    // Two projects can ask for the same file, and one yes is for both.
    if crate::files::is_file_allowed(&asked.0, asked.1) {
        return Ok(());
    }
    if !ASKED_FILES.lock().remove(&asked) {
        return Err(format!("no agent asked for {path}"));
    }
    crate::files::allow_file(asked.0, asked.1);
    Ok(())
}

fn use_of(publish: bool) -> FileUse {
    if publish { FileUse::Publish } else { FileUse::Open }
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
            let (workspace, written) = (Path::new(&call.workspace), call.args["path"].as_str().unwrap_or_default());
            if let Some(file) = file_outside(&db, workspace, written, FileUse::Open) {
                ask_for_file(app, &call.workspace, file, FileUse::Open).await?;
            }
            args["path"] = json!(file_to_show(&db, workspace, written)?);
            args["line"] = call.args["line"].clone();
        }
        "show_panel" => args["panel"] = call.args["panel"].clone(),
        "message_chat" => {
            args["chat"] = call.args["chat"].clone();
            args["message"] = call.args["message"].clone();
        }
        "reload_page" | "status" => {}
        // Turned off: the window asks the user, and it is looked at again after.
        "read_page" | "page_image" => {
            if !may(reads_pages) {
                args["off"] = json!("read");
            }
        }
        // The window shows what is being done, so it is told: never the text.
        "use_page" => {
            args["action"] = call.args["action"].clone();
            if let Some(off) = crate::settings::read_settings().ok().and_then(|settings| off_to_use(&settings)) {
                args["off"] = json!(off);
            }
        }
        other => return Err(format!("unknown tool: {other}")),
    }
    let action = if call.tool == "use_page" { Some(crate::site_act::Action::parse(&call.args)?) } else { None };
    // Before the window is asked: a Stop pressed meanwhile counts.
    let stops = crate::site_act::stops();
    let needed: Option<fn(&AppSettings) -> bool> = match call.tool.as_str() {
        "read_page" | "page_image" => Some(reads_pages),
        "use_page" => Some(uses_pages),
        _ => None,
    };
    let patience = if needed.is_some() { ASK_TIMEOUT } else { WINDOW_TIMEOUT };
    let answer = crate::mcp_server::ask_window(app, "app_control", args, patience).await?;
    if needed.is_some_and(|allows| !may(allows)) {
        return Err(TURNED_OFF.into());
    }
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

const TURNED_OFF: &str = "The user turned these tools off in Kitsubi's settings.";

/// The user's answer in the window; Ok is a yes, already kept.
async fn ask_for_file(app: &tauri::AppHandle, workspace: &str, file: PathBuf, what: FileUse) -> Result<(), String> {
    if !reads_as_written(&file) {
        return Err("The name of that file, or of a folder it is in, has characters that do not show, so Kitsubi does not ask the user for it. Copy it into the project with a plain name.".into());
    }
    let args = json!({ "tool": "ask_file", "workspace": workspace, "path": file, "publish": what == FileUse::Publish });
    ASKED_FILES.lock().insert((file, what));
    crate::mcp_server::ask_window(app, "app_control", args, ASK_TIMEOUT).await.map(|_| ())
}

/// The user decides by the path they read: nothing in it may hide or turn round
/// a part of it.
fn reads_as_written(file: &Path) -> bool {
    let hides = |c: char| {
        c.is_control()
            || matches!(c, '\u{00AD}' | '\u{034F}' | '\u{061C}' | '\u{115F}' | '\u{1160}' | '\u{17B4}' | '\u{17B5}' | '\u{180B}'..='\u{180F}' | '\u{200B}'..='\u{200F}' | '\u{2028}'..='\u{202E}' | '\u{2060}'..='\u{206F}' | '\u{3164}' | '\u{FE00}'..='\u{FE0F}' | '\u{FEFF}' | '\u{FFA0}' | '\u{FFF9}'..='\u{FFFB}' | '\u{E0000}'..='\u{E0FFF}')
    };
    file.to_str().is_some_and(|path| !path.chars().any(hides))
}

/// Before the user's yes, no more than that it cannot be done: its size and
/// what is in it are of a file the agent may not see.
fn why_not_asked(error: &PublishError) -> String {
    let limit = match error {
        PublishError::FileTooLarge(Some(size)) | PublishError::FileTooLargeToRead(size) => size.limit,
        other => return why_not_published(other),
    };
    format!("Not published: the file is larger than the limit of {} KB. Copy it into the project and publish the copy to learn what weighs the most.", limit / 1024)
}

async fn publish(app: &tauri::AppHandle, call: &Call, gone: oneshot::Receiver<()>) -> Result<String, String> {
    let began = std::time::Instant::now();
    let db = app.state::<std::sync::Arc<crate::db::Db>>();
    let (workspace, written) = (Path::new(&call.workspace), call.args["path"].as_str().unwrap_or_default());
    let file = || open_file_of(&db, workspace, written, FileUse::Publish).map(|(_, real)| real);
    if let Some(outside) = file_outside(&db, workspace, written, FileUse::Publish) {
        // Nobody is asked for a page that could not be published.
        thock_terminal::artifact::check_outside(&outside).map_err(|error| why_not_asked(&error))?;
        ask_for_file(app, &call.workspace, outside, FileUse::Publish).await?;
    }
    file()?;
    // Again when its turn comes: the wait is long enough to change them.
    let still = || if is_on() { file().map_err(PublishError::Failed) } else { Err(PublishError::Failed(TURNED_OFF.into())) };
    let job = uuid::Uuid::new_v4().to_string();
    let as_new = call.args["as_new"].as_bool().unwrap_or(false);
    let publisher = app.state::<crate::artifact::ArtifactState>();
    let ticket = publisher.0.enter(&job, time_left(began.elapsed()));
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

/// The agent waits for the user and for the page together.
fn time_left(waited: Duration) -> Timeouts {
    let limits = Timeouts::default();
    Timeouts { whole: limits.whole.saturating_sub(waited), ..limits }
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
        answer["note"] = json!("Kitsubi could not remember this link: publishing the file again will make another page.");
    }
    answer.to_string()
}

/// For the agent, which tells the user in their language.
fn why_not_published(error: &PublishError) -> String {
    let reason = match error {
        PublishError::ClaudeNotFound => "Claude Code is not installed on this computer, and Kitsubi publishes through it.".into(),
        PublishError::CliTooOld => "this version of Claude Code is too old: the user has to update it.".into(),
        PublishError::UnknownCli => "Claude Code did something Kitsubi does not recognise, probably after an update. Updating Kitsubi may fix it.".into(),
        PublishError::NotLoggedIn => "Claude Code is not signed in with a claude.ai account. The user can sign in with `claude auth login`.".into(),
        PublishError::ArtifactsDisabled => "artifacts are turned off in the settings of Claude Code or by the user's organization.".into(),
        PublishError::InvalidFile(kind) => match kind.as_str() {
            "type" => "only .html, .htm and .md files can be published.".into(),
            "empty" => "the file is empty.".into(),
            "encoding" => "the file is not UTF-8 text.".into(),
            other => format!("the file cannot be read: {other}"),
        },
        PublishError::FileTooLarge(size) => format!("the file is larger than claude.ai accepts.{}", size.as_ref().map(what_to_cut).unwrap_or_default()),
        PublishError::FileTooLargeToRead(size) => format!("the file is too large for Claude Code, which has to read all of it.{}", what_to_cut(size)),
        PublishError::PermissionDenied(what) => format!("Claude Code asked for or refused a permission: {what}"),
        PublishError::Timeout => "it took too long. The page may be there all the same: the user can look on claude.ai before trying again.".into(),
        PublishError::UrlNotFound => "Claude Code finished without giving the link. The page may be there all the same: the user can look on claude.ai.".into(),
        PublishError::Cancelled => "it was stopped.".into(),
        PublishError::Busy => "Kitsubi is publishing another page. Try again when it has finished.".into(),
        PublishError::Declined(words) => format!("the Claude session that publishes ended without doing it. It said: {words}"),
        PublishError::UnexpectedAction(what) => format!("the Claude session that publishes tried to do something else, so Kitsubi stopped it: {what}. Trying again rarely helps: tell the user."),
        PublishError::Failed(detail) => detail.clone(),
    };
    format!("Not published: {reason}")
}

/// Numbers to act on, not "make it smaller".
fn what_to_cut(size: &TooLarge) -> String {
    let kb = |bytes: u64| bytes.div_ceil(1024);
    let mut said = format!(" It is {} KB and the limit is {} KB.", kb(size.bytes), kb(size.limit));
    if size.embedded.is_empty() {
        said += " Nothing heavy is embedded in it: shorten the text or the data, or split the page.";
    } else {
        let heaviest: Vec<String> = size.embedded.iter().map(|e| format!("{} on line {}, {} KB", e.mime, e.line, kb(e.bytes))).collect();
        said += &format!(
            " The heaviest things embedded in it: {}. Make those smaller (images: fewer pixels, WebP or JPEG; drawings: SVG) in a copy next to it, and publish the copy.",
            heaviest.join("; ")
        );
    }
    said
}

fn allowed(answer: Value) -> Result<crate::site_read::Allowed, String> {
    serde_json::from_value(answer).map_err(|error| format!("Kitsubi did not say which page: {error}"))
}

/// The file as the window opens it.
fn file_to_show(db: &crate::db::Db, workspace: &Path, written: &str) -> Result<PathBuf, String> {
    let (path, real) = open_file_of(db, workspace, written, FileUse::Open)?;
    // Allowed alone: that file, not a link to it that can move.
    if crate::files::is_file_allowed(&real, FileUse::Open) {
        return Ok(real);
    }
    // As the project's tree names it, unless ".." has to be walked.
    let walks = path.components().any(|part| matches!(part, std::path::Component::ParentDir | std::path::Component::CurDir));
    Ok(if walks { real } else { path })
}

/// A file the user has to allow first, with links resolved: outside the projects
/// and the allowed folders. None also when there is no such file.
fn file_outside(db: &crate::db::Db, workspace: &Path, written: &str, what: FileUse) -> Option<PathBuf> {
    if written.trim().is_empty() || open_file_of(db, workspace, written, what).is_ok() {
        return None;
    }
    let path = workspace.join(written);
    if crate::files::ensure_registered(&path.to_string_lossy(), db).is_ok() {
        return None;
    }
    thock_core::paths::canonicalize_lenient(&path).ok().filter(|real| real.is_file())
}

/// A file the app may read already, or one allowed alone for this: its path as
/// written, and with links resolved.
fn open_file_of(db: &crate::db::Db, workspace: &Path, written: &str, what: FileUse) -> Result<(PathBuf, PathBuf), String> {
    if written.trim().is_empty() {
        return Err("path is empty".into());
    }
    let path = workspace.join(written);
    let alone = || thock_core::paths::canonicalize_lenient(&path).ok().filter(|real| crate::files::is_file_allowed(real, what));
    let real = crate::files::ensure_registered(&path.to_string_lossy(), db)
        .or_else(|error| alone().ok_or(error))
        .map_err(|_| format!("{written} is not a file in the projects and folders open in Kitsubi"))?;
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
            assert_eq!(off_to_use(&all).is_none(), uses);
        }
    }

    #[test]
    fn the_question_names_what_is_off_and_nothing_else() {
        for (read, using, off) in [(None, Some(false), "use"), (Some(false), None, "read"), (Some(false), Some(false), "both")] {
            let mut all = AppSettings::default();
            (all.app_control, all.app_read_pages, all.app_use_pages) = (Some(true), read, using);
            assert_eq!(off_to_use(&all), Some(off));
        }
    }

    #[test]
    fn a_site_is_allowed_for_good_until_it_is_taken_back_or_a_switch_is_turned_off() {
        let site = || "https://example.com".to_string();
        let local = || "http://shop.localhost:5173".to_string();
        let mut all = AppSettings::default();
        assert!(keep_site(&mut all, site(), Some(SiteAccess::Read)).is_err(), "no tools, no site");
        all.app_control = Some(true);
        for bad in ["https://example.com/", "https://example.com/a", "https://me@example.com", "file:///etc/passwd", "null", "data:text/html,x", "example.com", ""] {
            assert!(keep_site(&mut all, bad.into(), Some(SiteAccess::Use)).is_err(), "{bad}");
        }
        keep_site(&mut all, site(), Some(SiteAccess::Use)).unwrap();
        keep_site(&mut all, local(), Some(SiteAccess::Read)).unwrap();
        forget_sites(&mut all);
        assert_eq!(all.app_sites.len(), 2, "every switch is on");

        all.app_use_pages = Some(false);
        forget_sites(&mut all);
        assert_eq!(all.app_sites.get(&site()), Some(&SiteAccess::Read));
        assert!(keep_site(&mut all, site(), Some(SiteAccess::Use)).is_err());
        keep_site(&mut all, site(), None).unwrap();
        assert_eq!(all.app_sites.keys().collect::<Vec<_>>(), [&local()]);
        all.app_read_pages = Some(false);
        forget_sites(&mut all);
        assert!(all.app_sites.is_empty());
    }

    #[test]
    fn a_path_that_does_not_read_as_written_is_not_asked_for() {
        for plain in ["/home/me/Città/page 1.html", "/tmp/日本.html", "/tmp/عربي.md"] {
            assert!(reads_as_written(Path::new(plain)), "{plain}");
        }
        for hidden in ["/tmp/a\nb.html", "/tmp/\u{202E}lmth.a", "/tmp/a\u{200B}.html", "/tmp/a\u{2028}b.md", "/tmp/a\u{2067}b.md", "/tmp/a\u{E0041}.md"] {
            assert!(!reads_as_written(Path::new(hidden)), "{hidden:?}");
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
    fn a_page_too_heavy_says_what_to_cut() {
        let size = TooLarge {
            bytes: 900 * 1024,
            limit: 400 * 1024,
            embedded: vec![thock_terminal::artifact::Embedded { mime: "image/png".into(), line: 12, bytes: 700 * 1024 }],
        };
        let said = why_not_published(&PublishError::FileTooLargeToRead(size.clone()));
        for part in ["900 KB", "400 KB", "image/png on line 12, 700 KB"] {
            assert!(said.contains(part), "{said}");
        }
        let said = why_not_published(&PublishError::FileTooLarge(Some(TooLarge { embedded: vec![], ..size })));
        assert!(said.contains("split the page"), "{said}");
        assert!(why_not_published(&PublishError::FileTooLarge(None)).contains("claude.ai accepts"));
    }

    #[test]
    fn before_the_yes_a_heavy_file_outside_tells_only_the_limit() {
        let size = TooLarge { bytes: 900 * 1024, limit: 400 * 1024, embedded: vec![] };
        for error in [PublishError::FileTooLargeToRead(size.clone()), PublishError::FileTooLarge(Some(size))] {
            let said = why_not_asked(&error);
            assert!(said.contains("400 KB") && !said.contains("900"), "{said}");
        }
        assert!(why_not_asked(&PublishError::InvalidFile("type".into())).contains(".html"));
    }

    #[test]
    fn the_wait_for_the_user_is_taken_from_the_publishing() {
        let whole = Timeouts::default().whole;
        assert_eq!(time_left(ASK_TIMEOUT).whole, whole - ASK_TIMEOUT);
        assert_eq!(time_left(whole * 2).whole, Duration::ZERO);
    }

    /// The window is told a path; only one an agent asked for can be allowed.
    #[test]
    fn a_file_outside_opens_after_a_yes_for_it_and_for_nothing_else() {
        let root = thock_core::paths::canonicalize_lenient(&std::env::temp_dir()).unwrap().join(format!("kitsubi-app-link-{}", uuid::Uuid::new_v4()));
        let project = root.join("project");
        std::fs::create_dir_all(&project).unwrap();
        for name in ["a.html", "b.html", "project/in.html"] {
            std::fs::write(root.join(name), "<p>").unwrap();
        }
        let db = crate::db::Db::open_at(&root.join("test.db")).unwrap();
        crate::files::grant_root_in(&db, &project.to_string_lossy()).unwrap();
        let file = root.join("a.html");
        let text = file.to_string_lossy().into_owned();

        assert_eq!(file_outside(&db, &project, "../a.html", FileUse::Publish), Some(file.clone()));
        for never in ["in.html", "missing.html", "../missing.html", "..", ""] {
            assert_eq!(file_outside(&db, &project, never, FileUse::Publish), None, "{never}");
        }
        assert!(app_file_allow(text.clone(), true).is_err());
        ASKED_FILES.lock().insert((file.clone(), FileUse::Publish));
        assert!(app_file_allow(text.clone(), false).is_err());
        assert!(app_file_allow(root.join("b.html").to_string_lossy().into_owned(), true).is_err());
        app_file_allow(text.clone(), true).unwrap();
        // The card of another project for the same file.
        app_file_allow(text, true).unwrap();
        assert_eq!(open_file_of(&db, &project, "../a.html", FileUse::Publish).unwrap().1, file);
        assert!(file_to_show(&db, &project, "../a.html").is_err());
        assert_eq!(file_outside(&db, &project, "../a.html", FileUse::Publish), None);
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn a_file_is_shown_only_from_an_open_project() {
        let root = std::env::temp_dir().join(format!("kitsubi-app-link-{}", uuid::Uuid::new_v4()));
        let project = root.join("project");
        std::fs::create_dir_all(project.join("src")).unwrap();
        std::fs::write(project.join("src/a.ts"), "a").unwrap();
        std::fs::write(root.join("secret.txt"), "s").unwrap();
        let db = crate::db::Db::open_at(&root.join("test.db")).unwrap();
        crate::files::grant_root_in(&db, &project.to_string_lossy()).unwrap();

        assert_eq!(file_to_show(&db, &project, "src/a.ts").unwrap(), project.join("src/a.ts"));
        assert!(file_to_show(&db, &project, "src/../src/a.ts").unwrap().ends_with("src/a.ts"));
        // What is published is the file itself, not a link that can move.
        assert!(open_file_of(&db, &project, "src/a.ts", FileUse::Open).unwrap().1.ends_with("project/src/a.ts"));
        assert!(file_to_show(&db, &project, "src").unwrap_err().contains("not a file"));
        for outside in ["../secret.txt".to_string(), root.join("secret.txt").to_string_lossy().into_owned()] {
            assert!(file_to_show(&db, &project, &outside).unwrap_err().contains("not a file in the projects"), "{outside}");
        }
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(root.join("secret.txt"), project.join("link.txt")).unwrap();
            assert!(file_to_show(&db, &project, "link.txt").is_err());
            assert!(open_file_of(&db, &project, "link.txt", FileUse::Open).is_err());
        }
        let _ = std::fs::remove_dir_all(root);
    }
}
