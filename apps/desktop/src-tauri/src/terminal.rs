//! Comandi Tauri del terminale integrato: la logica sta in thock-terminal;
//! qui solo il passaggio del registro delle sessioni e del sink dell'output
//! (`TerminalState`, stato Tauri a sé).

use tauri::State;

pub use thock_terminal::{
    kill_all, resolve_shell_path, TerminalHostInfo, TerminalInputMode, TerminalRegistry, TerminalShell, TerminalState,
    TERMINAL_OUTPUT_EVENT,
};

#[tauri::command]
pub fn terminal_host_info() -> TerminalHostInfo {
    thock_terminal::terminal_host_info()
}

/// The shells Settings › General offers for the terminal.
#[tauri::command]
pub fn terminal_shells() -> Vec<TerminalShell> {
    thock_terminal::terminal_shells()
}

#[tauri::command]
pub async fn terminal_open(
    id: String,
    cwd: String,
    cols: u16,
    rows: u16,
    nonce: Option<String>,
    state: State<'_, TerminalState>,
) -> Result<bool, String> {
    thock_terminal::terminal_open(&state.terminals, &state.output, id, cwd, cols, rows, nonce).await
}

/// Whether the running program shows what is typed and reads it by lines.
#[tauri::command]
pub async fn terminal_input_mode(
    id: String,
    state: State<'_, TerminalState>,
) -> Result<TerminalInputMode, String> {
    thock_terminal::terminal_input_mode(&state.terminals, id).await
}

#[tauri::command]
pub async fn terminal_write(
    id: String,
    data: String,
    state: State<'_, TerminalState>,
) -> Result<(), String> {
    thock_terminal::terminal_write(&state.terminals, id, data).await
}

#[tauri::command]
pub async fn terminal_resize(
    id: String,
    cols: u16,
    rows: u16,
    state: State<'_, TerminalState>,
) -> Result<(), String> {
    thock_terminal::terminal_resize(&state.terminals, id, cols, rows).await
}

#[tauri::command]
pub async fn terminal_close(id: String, state: State<'_, TerminalState>) -> Result<(), String> {
    thock_terminal::terminal_close(&state.terminals, id).await
}
