//! Facciata di thock-fork: la logica dei fork sta nel crate; qui resta il
//! comando Tauri, che passa lo stato della cronologia.

use tauri::State;

use crate::history::HistoryState;
pub use thock_fork::*;

#[tauri::command]
pub async fn fork_session(
    state: State<'_, HistoryState>,
    engine: String,
    session_id: String,
    at: Option<ForkAnchor>,
) -> Result<ForkPlan, String> {
    thock_fork::fork_session(&state, engine, session_id, at).await
}
