//! Comandi Tauri del terminale integrato: la logica sta in thock-terminal;
//! qui solo il passaggio del registro delle sessioni e del sink dell'output
//! che vivono in `AppState`.

use tauri::State;

use crate::AppState;
pub use thock_terminal::{
    kill_all, resolve_shell_path, TerminalHostInfo, TerminalRegistry, TERMINAL_OUTPUT_EVENT,
};

#[tauri::command]
pub fn terminal_host_info() -> TerminalHostInfo {
    thock_terminal::terminal_host_info()
}

#[tauri::command]
pub async fn terminal_open(
    id: String,
    cwd: String,
    cols: u16,
    rows: u16,
    state: State<'_, AppState>,
) -> Result<(), String> {
    thock_terminal::terminal_open(&state.terminals, &state.terminal_sink, id, cwd, cols, rows).await
}

#[tauri::command]
pub async fn terminal_write(
    id: String,
    data: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    thock_terminal::terminal_write(&state.terminals, id, data).await
}

#[tauri::command]
pub async fn terminal_resize(
    id: String,
    cols: u16,
    rows: u16,
    state: State<'_, AppState>,
) -> Result<(), String> {
    thock_terminal::terminal_resize(&state.terminals, id, cols, rows).await
}

#[tauri::command]
pub async fn terminal_close(id: String, state: State<'_, AppState>) -> Result<(), String> {
    thock_terminal::terminal_close(&state.terminals, id).await
}
