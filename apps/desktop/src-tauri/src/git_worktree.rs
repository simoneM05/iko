//! Facciata di thock-git: i worktree stanno nel crate; qui restano gli
//! involucri Tauri dei due comandi che usano lo stato dell'app.

pub use thock_git::git_worktree::*;

use thock_git::GitState;

use crate::AppState;

impl AppState {
    /// I campi di `AppState` che i comandi dei worktree usano.
    pub fn git(&self) -> GitState {
        GitState {
            db: std::sync::Arc::clone(&self.db),
            sink: std::sync::Arc::clone(&self.sink),
            worktree_creations: self.worktree_creations.clone(),
        }
    }
}

#[tauri::command]
pub async fn git_worktree_create(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    creation_id: String,
    args: WorktreeCreateArgs,
) -> Result<(), String> {
    thock_git::git_worktree::git_worktree_create(app, &state.git(), creation_id, args).await
}

#[tauri::command]
pub fn git_worktree_create_cancel(state: tauri::State<'_, AppState>, creation_id: String) -> bool {
    thock_git::git_worktree::git_worktree_create_cancel(&state.git(), creation_id)
}
