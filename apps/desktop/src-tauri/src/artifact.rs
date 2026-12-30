//! Tauri commands of the artifacts: the list with its versions (logic in
//! `thock_files::artifacts`) and "Publish as artifact" (`thock_terminal::artifact`),
//! for the user's click and for an agent (`app_link.rs`). The commands are
//! desktop only, never in web/dispatch.rs: a remote client cannot send the
//! host's files to the host's claude.ai account by itself. An agent it writes
//! to can, as on this computer (SECURITY.md).

use std::path::Path;
use std::sync::Arc;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};
use thock_files::artifacts::{Artifact, Found, Store};
use thock_terminal::artifact::{
    self, FileInfo, Home, PublishError, PublishRequest, Published, Publisher, Stage, Ticket, Timeouts,
};

pub struct ArtifactState(pub Publisher);

/// Plain text is the folder refusal of `ensure_allowed`, which the frontend
/// turns into the "allow access" prompt like for every file command.
#[derive(Serialize)]
#[serde(untagged)]
pub enum CommandError {
    Access(String),
    Publish(PublishError),
}

impl From<PublishError> for CommandError {
    fn from(error: PublishError) -> Self {
        Self::Publish(error)
    }
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Progress {
    job_id: String,
    stage: Stage,
}

fn home() -> Home {
    Home(crate::paths::app_home())
}

#[tauri::command]
pub async fn artifact_inspect(
    db: State<'_, Arc<crate::db::Db>>,
    path: String,
) -> Result<FileInfo, CommandError> {
    let file = crate::files::ensure_allowed(&path, &db).map_err(CommandError::Access)?;
    Ok(artifact::inspect(&home(), &file)?)
}

/// `path` is the one `artifact_inspect` returned and the user confirmed: if it
/// now leads somewhere else (a swapped symlink) nothing is published.
#[tauri::command]
pub async fn artifact_publish(
    app: AppHandle,
    db: State<'_, Arc<crate::db::Db>>,
    job_id: String,
    path: String,
    as_new: bool,
    sync: Option<SyncPage>,
) -> Result<Published, CommandError> {
    let publisher = app.state::<ArtifactState>();
    let ticket = publisher.0.enter(&job_id, Timeouts::default());
    crate::files::ensure_allowed(&path, &db).map_err(CommandError::Access)?;
    let confirmed = || match crate::files::ensure_allowed(&path, &db) {
        Ok(file) if file.to_string_lossy() == path => Ok(file),
        _ => Err(PublishError::InvalidFile("moved".into())),
    };
    Ok(publish_file(&app, ticket, as_new, confirmed, sync).await?)
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncPage {
    id: String,
    session: String,
    version: u32,
    destination: Option<String>,
    confirm: bool,
}

#[tauri::command]
pub async fn artifact_stop_sync(path: String, id: String) -> Result<(), String> {
    with_store(move |store| store.stop_sync(&path, &id)).await
}

/// Tells the window that a file has a page on claude.ai.
const PUBLISHED_EVENT: &str = "artifact://published";

/// `file` runs when the turn has come, so what it allows is true then: the
/// canonical path, in a folder the app may read.
pub async fn publish_file(
    app: &AppHandle,
    mut ticket: Ticket<'_>,
    as_new: bool,
    file: impl FnOnce() -> Result<std::path::PathBuf, PublishError>,
    sync: Option<SyncPage>,
) -> Result<Published, PublishError> {
    let (emitter, job_id) = (app.clone(), ticket.id().to_string());
    let on_stage = move |stage| {
        let _ = emitter.emit(artifact::PROGRESS_EVENT, Progress { job_id: job_id.clone(), stage });
    };
    ticket.turn(&on_stage).await?;
    let file = file()?;
    let bin = tauri::async_runtime::spawn_blocking(|| {
        let settings = crate::settings::read_settings().unwrap_or_default();
        crate::engine::engine_bin(&settings, "claude")
    })
    .await
    .map_err(|e| PublishError::Failed(e.to_string()))?;
    let request = PublishRequest {
        bin,
        path: file.clone(),
        as_new,
    };
    let store = Store::new(&crate::paths::app_home());
    let path = file.to_string_lossy();
    let mut page = ticket.publish_checked(&home(), request, on_stage, |bytes, destination| {
        if let Some(spec) = &sync {
            if as_new || destination != spec.destination.as_deref() {
                return Err(PublishError::InvalidFile("moved".into()));
            }
            store.check_sync(&path, &spec.id, &spec.session, spec.version, bytes, destination, spec.confirm)
                .map_err(PublishError::Failed)?;
        }
        Ok(())
    }).await?;
    if let Some(spec) = sync {
        if page.remembered {
            page.remembered = store.record_sync(&path, &spec.id, spec.version, &page.url, spec.confirm).is_ok();
        }
    }
    let _ = app.emit(PUBLISHED_EVENT, file.to_string_lossy());
    Ok(page)
}

#[tauri::command]
pub fn artifact_cancel(state: State<'_, ArtifactState>, job_id: String) {
    state.0.cancel(&job_id);
}

type Db = Arc<crate::db::Db>;

/// File work of the artifact list, off the async threads.
async fn with_store<T: Send + 'static>(
    work: impl FnOnce(&Store) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || work(&Store::new(&crate::paths::app_home())))
        .await
        .map_err(|e| e.to_string())?
}

fn with_link(mut item: Artifact) -> Artifact {
    item.published_url = artifact::published_url(&home(), Path::new(&item.path));
    item
}

#[tauri::command]
pub async fn artifact_list() -> Result<Vec<Artifact>, String> {
    with_store(|store| Ok(store.list()?.into_iter().map(with_link).collect())).await
}

#[tauri::command]
pub async fn artifact_track(
    db: State<'_, Db>,
    path: String,
    session: Option<String>,
    workspace: Option<String>,
    made: Option<bool>,
) -> Result<Artifact, String> {
    let db = Arc::clone(db.inner());
    with_store(move |store| {
        let file = crate::files::ensure_allowed(&path, &db)?;
        store.track(&file, session, workspace, made.unwrap_or(false)).map(with_link)
    })
    .await
}

/// How long the end-of-turn search of a conversation's folder may take.
/// Without hidden folders a project is a few ms; a home folder used as a
/// project stops here instead of stalling the turn's end.
const SCAN_BUDGET: std::time::Duration = std::time::Duration::from_millis(300);

/// Pages changed since `since` in the conversation's folder `root`: right
/// after a command (`deep == false`: only the pages directly in `folders`)
/// or once at the end of a turn (`deep == true`). Never outside `root`,
/// which must be a folder the app may read; no watcher and no timer: the
/// frontend asks when a command or a turn ends (#102).
#[tauri::command]
pub async fn artifact_scan(
    db: State<'_, Db>,
    root: String,
    folders: Vec<String>,
    since: u64,
    deep: bool,
) -> Result<Vec<Found>, String> {
    let db = Arc::clone(db.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let root = crate::files::ensure_allowed(&root, &db)?;
        if !root.is_dir() {
            return Err("artifact scan: not a folder".to_string());
        }
        Ok(thock_files::artifacts::scan(&root, &folders, since, deep, SCAN_BUDGET))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn artifact_restore(
    db: State<'_, Db>,
    path: String,
    version: u32,
) -> Result<Artifact, String> {
    let db = Arc::clone(db.inner());
    with_store(move |store| {
        let file = crate::files::ensure_allowed(&path, &db)?;
        store.restore(&file, version).map(with_link)
    })
    .await
}

/// Where to look at a saved version without putting it back in the file.
#[tauri::command]
pub async fn artifact_version_open(
    path: String,
    version: u32,
) -> Result<thock_files::preview_protocol::PreviewTarget, String> {
    with_store(move |store| thock_files::preview_protocol::open_copy(&store.copy_of(&path, version)?)).await
}

#[tauri::command]
pub async fn artifact_forget(path: String) -> Result<(), String> {
    with_store(move |store| store.forget(&path)).await
}
