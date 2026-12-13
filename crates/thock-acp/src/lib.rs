//! Trasporto ACP (Agent Client Protocol: JSON-RPC su stdio) condiviso dai
//! motori che lo parlano: qoder, minimax, kimi, grok, omp, e il client
//! app-server di codex per le parti JSON-RPC. Livello: usa solo
//! thock-engine-api (e thock-core).
//!
//! `qoder_session` è il modulo storico (nato per qoder, poi riusato da tutti):
//! dentro usa `super::…` per i simboli che stavano in engine/mod.rs dell'app;
//! gli alias nascosti qui sotto li fanno risolvere senza riscrivere il file.

pub mod dialect;
pub mod qoder_session;

#[doc(hidden)]
pub(crate) use thock_core::process::io::{read_line_capped, spawn_stderr_capture, LineRead, MAX_LINE_BYTES};
#[cfg(windows)]
#[doc(hidden)]
pub(crate) use thock_core::process::{hide_console, job};
#[doc(hidden)]
pub(crate) use thock_core::process::{command_for_binary, kill_process_group};
#[doc(hidden)]
pub(crate) use thock_engine_api::events::{tool_call_message_with_id, tool_result_patch_with_id, EngineEvent};
#[doc(hidden)]
pub(crate) use thock_engine_api::images;
#[doc(hidden)]
pub(crate) use thock_engine_api::request::SendRequest;
#[doc(hidden)]
pub(crate) use thock_engine_api::turn::{TurnCore, TurnState, VirtualRunGuard};

/// `super::qoder::is_qoder_ide_launcher_bin` dentro qoder_session.
#[doc(hidden)]
pub(crate) mod qoder {
    pub(crate) use super::is_qoder_ide_launcher_bin;
}

/// File stem of a bin path, lowercased (`/usr/local/bin/qodercli` → `qodercli`).
pub fn binary_file_stem(bin: &str) -> String {
    std::path::Path::new(bin.trim())
        .file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or(bin.trim())
        .to_ascii_lowercase()
}

/// The Qoder IDE launcher is also called `qoder` but speaks no ACP; only
/// the CLI (`qodercli`) works as an engine bin.
pub fn is_qoder_ide_launcher_bin(bin: &str) -> bool {
    binary_file_stem(bin) == "qoder"
}
