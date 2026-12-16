//! Tauri commands of "Publish as artifact" (logic in `thock_terminal::artifact`).
//! Desktop only, never in web/dispatch.rs: a remote client must not be able
//! to send the host's files to the host's claude.ai account.

use std::sync::Arc;

use serde::Serialize;
use tauri::{AppHandle, Emitter, State};
use thock_terminal::artifact::{
    self, FileInfo, Home, PublishError, PublishRequest, Published, Publisher, Stage, Timeouts,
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
    state: State<'_, ArtifactState>,
    job_id: String,
    path: String,
    as_new: bool,
) -> Result<Published, CommandError> {
    let file = crate::files::ensure_allowed(&path, &db).map_err(CommandError::Access)?;
    if file.to_string_lossy() != path {
        return Err(PublishError::InvalidFile("moved".into()).into());
    }
    let bin = tauri::async_runtime::spawn_blocking(|| {
        let settings = crate::settings::read_settings().unwrap_or_default();
        crate::engine::engine_bin(&settings, "claude")
    })
    .await
    .map_err(|e| PublishError::Failed(e.to_string()))?;
    let request = PublishRequest {
        job_id: job_id.clone(),
        bin,
        path: file,
        as_new,
        timeouts: Timeouts::default(),
    };
    let on_stage = move |stage| {
        let _ = app.emit(artifact::PROGRESS_EVENT, Progress { job_id: job_id.clone(), stage });
    };
    Ok(state.0.publish(&home(), request, on_stage).await?)
}

#[tauri::command]
pub fn artifact_cancel(state: State<'_, ArtifactState>, job_id: String) {
    state.0.cancel(&job_id);
}
