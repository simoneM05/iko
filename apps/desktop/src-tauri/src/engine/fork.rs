//! Facciata di thock-fork: la logica dei fork sta nel crate; qui resta il
//! comando Tauri, che passa i campi di `AppState` (vedi `AppState::history`).

use tauri::State;

use crate::AppState;
pub use thock_fork::*;

#[tauri::command]
pub async fn fork_session(
    state: State<'_, AppState>,
    engine: String,
    session_id: String,
    at: Option<ForkAnchor>,
) -> Result<ForkPlan, String> {
    thock_fork::fork_session(&state.history(), engine, session_id, at).await
}
