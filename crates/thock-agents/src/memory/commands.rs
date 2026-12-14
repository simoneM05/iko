//! Tauri command entry points (Settings -> Agents -> Memory tab). They share
//! the same `add` / `update` / `remove` / `clear` in mod.rs with the MCP tool:
//! the command layer adds no rules, it only turns IPC arguments into types
//! (the target string) and passes structured errors through.

use std::future::Future;
use std::sync::Arc;
use tauri::State;

use super::pending::{self, PendingWrite, WriteOutcome};
use super::review::{self, ReviewOutcome};
use super::{add, clear, remove_by_id, update, view, MemoryEntry, MemoryError, MemoryView, Target};
use crate::db::Db;

fn spawn_memory<T, F>(f: F) -> impl Future<Output = Result<T, MemoryError>>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, MemoryError> + Send + 'static,
{
    async move {
        thock_core::process::runtime_handle().spawn_blocking(f)
            .await
            .map_err(|e| MemoryError::new("db", e.to_string()))?
    }
}

#[cfg(feature = "tauri")]
#[tauri::command]
pub async fn memory_list(
    db: State<'_, Arc<Db>>,
    bot_id: Option<String>,
) -> Result<MemoryView, MemoryError> {
    let db = Arc::clone(db.inner());
    spawn_memory(move || view(&db, bot_id.as_deref())).await
}

/// Manual add from the panel. `source` is always `user`: it separates
/// "written by a human" from "written by the model" so the panel can label the
/// origin; review and tool writes use `agent`.
#[cfg(feature = "tauri")]
#[tauri::command]
pub async fn memory_add(
    db: State<'_, Arc<Db>>,
    bot_id: Option<String>,
    target: String,
    content: String,
) -> Result<MemoryEntry, MemoryError> {
    let db = Arc::clone(db.inner());
    spawn_memory(move || {
        let target = Target::parse(&target)?;
        let (entry, _created) = add(&db, target, bot_id.as_deref(), &content, "user")?;
        Ok(entry)
    })
    .await
}

#[cfg(feature = "tauri")]
#[tauri::command]
pub async fn memory_update(
    db: State<'_, Arc<Db>>,
    id: String,
    content: String,
) -> Result<MemoryEntry, MemoryError> {
    let db = Arc::clone(db.inner());
    spawn_memory(move || update(&db, &id, &content)).await
}

#[cfg(feature = "tauri")]
#[tauri::command]
pub async fn memory_remove(db: State<'_, Arc<Db>>, id: String) -> Result<(), MemoryError> {
    let db = Arc::clone(db.inner());
    spawn_memory(move || remove_by_id(&db, &id)).await
}

#[cfg(feature = "tauri")]
#[tauri::command]
pub async fn memory_clear(
    db: State<'_, Arc<Db>>,
    bot_id: Option<String>,
    target: String,
) -> Result<usize, MemoryError> {
    let db = Arc::clone(db.inner());
    spawn_memory(move || {
        let target = Target::parse(&target)?;
        clear(&db, target, bot_id.as_deref())
    })
    .await
}

/// Approve a pending write and persist it. On failure (over the limit /
/// original text changed since staging / scan) the entry stays in the queue
/// and the error is shown in place by the panel - approval is an explicit
/// action taken after the user has read the content, so it must not be
/// silently dropped.
#[cfg(feature = "tauri")]
#[tauri::command]
pub async fn memory_pending_approve(
    db: State<'_, Arc<Db>>,
    id: String,
) -> Result<WriteOutcome, MemoryError> {
    let db = Arc::clone(db.inner());
    spawn_memory(move || pending::approve(&db, &id)).await
}

/// Reject a pending write; its content is never persisted.
#[cfg(feature = "tauri")]
#[tauri::command]
pub async fn memory_pending_reject(
    db: State<'_, Arc<Db>>,
    id: String,
) -> Result<PendingWrite, MemoryError> {
    let db = Arc::clone(db.inner());
    spawn_memory(move || pending::reject(&db, &id)).await
}

/// Background review: at session end (or every N turns) run one model call
/// through the provider to distill this conversation. Review failure details
/// are returned inside `ReviewOutcome` (not as a command error) so the UI can
/// explain why it was "skipped / failed"; Err is reserved for real
/// system-level errors.
#[cfg(feature = "tauri")]
#[tauri::command]
pub async fn memory_review(
    db: State<'_, Arc<Db>>,
    bot_id: String,
    engine: String,
    provider_id: Option<String>,
    model: Option<String>,
    transcript: String,
) -> Result<ReviewOutcome, String> {
    Ok(review::review(
        &db,
        &bot_id,
        &engine,
        provider_id.as_deref(),
        model.as_deref(),
        &transcript,
    )
    .await)
}
