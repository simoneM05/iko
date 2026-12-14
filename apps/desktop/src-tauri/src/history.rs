//! Facciata di thock-history: la cronologia sta nel crate; qui restano i
//! comandi Tauri (involucri di una riga nei moduli reader/edit/search qui sotto) e il ponte
//! verso il demone omp, che la cronologia vede solo come [`OmpSessions`].

pub use thock_history::*;

use std::sync::Arc;

use thock_engine_pi::omp_daemon::OmpDaemonState;
use thock_history::host::BoxFuture;

/// `OmpDaemonState` (thock-engine-pi) visto dalla cronologia.
struct OmpDaemonSessions(Arc<OmpDaemonState>);

impl OmpSessions for OmpDaemonSessions {
    fn release_session_for_edit<'a>(&'a self, session_id: &'a str) -> BoxFuture<'a, Result<(), String>> {
        Box::pin(self.0.release_session_for_edit(session_id))
    }
    fn ensure_session_unloaded_for_write<'a>(&'a self, session_id: &'a str) -> BoxFuture<'a, Result<(), String>> {
        Box::pin(self.0.ensure_session_unloaded_for_write(session_id))
    }
    fn finish_session_edit(&self, session_id: &str) {
        self.0.finish_session_edit(session_id)
    }
    fn close_session<'a>(&'a self, session_id: &'a str) -> BoxFuture<'a, ()> {
        Box::pin(self.0.close_session(session_id))
    }
}

impl crate::AppState {
    /// I campi di `AppState` che i comandi della cronologia usano.
    pub fn history(&self) -> HistoryState {
        HistoryState {
            db: Arc::clone(&self.db),
            sink: Arc::clone(&self.sink),
            processes: Arc::clone(&self.processes),
            omp_daemon: Arc::new(OmpDaemonSessions(Arc::clone(&self.omp_daemon))),
        }
    }
}

/// Comandi Tauri di `edit`: la logica sta in `thock_history::edit`.
pub mod edit {
    use tauri::State;

    use crate::AppState;
    #[allow(unused_imports)]
    use thock_history::*;

    pub use thock_history::edit::*;

    #[tauri::command]
    pub async fn read_session_file(state: State<'_, AppState>, engine: String, session_id: String, workspace_path: Option<String>, remote_path: Option<String>) -> Result<SessionFileDocument, String> {
        thock_history::edit::read_session_file(&state.history(), engine, session_id, workspace_path, remote_path).await
    }

    #[tauri::command]
    pub async fn write_session_file(state: State<'_, AppState>, engine: String, session_id: String, content: String, expected_version: String, workspace_path: Option<String>, remote_path: Option<String>) -> Result<SessionFileDocument, String> {
        thock_history::edit::write_session_file(&state.history(), engine, session_id, content, expected_version, workspace_path, remote_path).await
    }

    #[tauri::command]
    pub async fn open_session_file_in_default_editor(state: State<'_, AppState>, engine: String, session_id: String) -> Result<(), String> {
        thock_history::edit::open_session_file_in_default_editor(&state.history(), engine, session_id).await
    }
}

/// Comandi Tauri di `reader`: la logica sta in `thock_history::reader`.
pub mod reader {
    use tauri::State;

    use crate::AppState;
    #[allow(unused_imports)]
    use thock_history::*;

    pub use thock_history::reader::*;

    #[tauri::command]
    pub async fn record_accepted_internal_frame(state: State<'_, AppState>, engine: String, session_id: String, frame: String, workspace_path: String) -> Result<(), String> {
        thock_history::reader::record_accepted_internal_frame(&state.history(), engine, session_id, frame, workspace_path).await
    }

    #[tauri::command]
    pub async fn record_accepted_internal_frames(state: State<'_, AppState>, engine: String, session_id: String, frames: Vec<String>, workspace_path: String) -> Result<(), String> {
        thock_history::reader::record_accepted_internal_frames(&state.history(), engine, session_id, frames, workspace_path).await
    }

    #[tauri::command]
    pub async fn list_sessions(state: State<'_, AppState>) -> Result<Vec<SessionMeta>, String> {
        thock_history::reader::list_sessions(&state.history()).await
    }

    #[tauri::command]
    pub async fn list_archived_sessions(state: State<'_, AppState>) -> Result<Vec<SessionMeta>, String> {
        thock_history::reader::list_archived_sessions(&state.history()).await
    }

    #[tauri::command]
    pub async fn archive_session(state: State<'_, AppState>, session: SessionMeta) -> Result<(), String> {
        thock_history::reader::archive_session(&state.history(), session).await
    }

    #[tauri::command]
    pub async fn restore_session(state: State<'_, AppState>, engine: String, session_id: String) -> Result<(), String> {
        thock_history::reader::restore_session(&state.history(), engine, session_id).await
    }

    #[tauri::command]
    pub async fn load_session_page(state: State<'_, AppState>, engine: String, session_id: String, limit: Option<usize>, before_seq: Option<i64>, force_reload: Option<bool>) -> Result<SessionPage, String> {
        thock_history::reader::load_session_page(&state.history(), engine, session_id, limit, before_seq, force_reload).await
    }

    #[tauri::command]
    pub async fn load_session_image(reference: String, full: Option<bool>) -> Result<String, String> {
        thock_history::reader::load_session_image(reference, full).await
    }

    #[tauri::command]
    pub async fn load_remote_session_page(state: State<'_, AppState>, workspace_path: String, engine: String, session_id: String, remote_path: String, limit: Option<usize>, before_seq: Option<i64>, force_reload: Option<bool>) -> Result<SessionPage, String> {
        thock_history::reader::load_remote_session_page(&state.history(), workspace_path, engine, session_id, remote_path, limit, before_seq, force_reload).await
    }

    #[tauri::command]
    pub async fn delete_session(state: State<'_, AppState>, engine: String, session_id: String) -> Result<(), String> {
        thock_history::reader::delete_session(&state.history(), engine, session_id).await
    }

    #[tauri::command]
    pub async fn delete_remote_session(state: State<'_, AppState>, workspace_path: String, engine: String, session_id: String, remote_path: String) -> Result<(), String> {
        thock_history::reader::delete_remote_session(&state.history(), workspace_path, engine, session_id, remote_path).await
    }

    #[tauri::command]
    pub async fn pin_session(state: State<'_, AppState>, engine: String, session_id: String, pinned: bool) -> Result<(), String> {
        thock_history::reader::pin_session(&state.history(), engine, session_id, pinned).await
    }

    #[tauri::command]
    pub async fn rename_session(state: State<'_, AppState>, engine: String, session_id: String, title: String) -> Result<(), String> {
        thock_history::reader::rename_session(&state.history(), engine, session_id, title).await
    }

    #[tauri::command]
    pub async fn remember_session_model(state: State<'_, AppState>, engine: String, session_id: String, model: String) -> Result<(), String> {
        thock_history::reader::remember_session_model(&state.history(), engine, session_id, model).await
    }

    #[tauri::command]
    pub async fn remember_session_effort(state: State<'_, AppState>, engine: String, session_id: String, effort: String) -> Result<(), String> {
        thock_history::reader::remember_session_effort(&state.history(), engine, session_id, effort).await
    }

    #[tauri::command]
    pub async fn remember_session_provider(state: State<'_, AppState>, engine: String, session_id: String, provider_id: String) -> Result<(), String> {
        thock_history::reader::remember_session_provider(&state.history(), engine, session_id, provider_id).await
    }

    #[tauri::command]
    pub fn rescan_sessions(state: State<'_, AppState>) {
        thock_history::reader::rescan_sessions(&state.history())
    }

    #[tauri::command]
    pub async fn list_workspaces(state: State<'_, AppState>) -> Result<Vec<Workspace>, String> {
        thock_history::reader::list_workspaces(&state.history()).await
    }

    #[tauri::command]
    pub async fn add_workspace(state: State<'_, AppState>, path: String, meta: Option<serde_json::Value>, kind: Option<String>, parent_id: Option<String>) -> Result<Workspace, String> {
        thock_history::reader::add_workspace(&state.history(), path, meta, kind, parent_id).await
    }

    #[tauri::command]
    pub async fn reorder_workspaces(state: State<'_, AppState>, ids: Vec<String>) -> Result<(), String> {
        thock_history::reader::reorder_workspaces(&state.history(), ids).await
    }

    #[tauri::command]
    pub async fn set_workspace_pinned(state: State<'_, AppState>, id: String, pinned: bool) -> Result<(), String> {
        thock_history::reader::set_workspace_pinned(&state.history(), id, pinned).await
    }

    #[tauri::command]
    pub async fn remove_workspace(state: State<'_, AppState>, id: String) -> Result<(), String> {
        thock_history::reader::remove_workspace(&state.history(), id).await
    }

    #[tauri::command]
    pub async fn set_workspace_group(state: State<'_, AppState>, id: String, group_id: Option<String>) -> Result<(), String> {
        thock_history::reader::set_workspace_group(&state.history(), id, group_id).await
    }
}

/// Comandi Tauri di `search`: la logica sta in `thock_history::search`.
pub mod search {
    use tauri::State;

    use crate::AppState;
    #[allow(unused_imports)]
    use thock_history::*;

    pub use thock_history::search::*;

    #[tauri::command]
    pub async fn search_messages(state: State<'_, AppState>, query: String, limit: Option<u32>, offset: Option<u32>) -> Result<MessageSearchPage, String> {
        thock_history::search::search_messages(&state.history(), query, limit, offset).await
    }
}
