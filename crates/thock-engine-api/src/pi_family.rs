//! Pezzi della famiglia pi/omp che servono anche alla cronologia
//! (thock-history): etichetta degli strumenti e cartella `<agent>`.

use std::path::PathBuf;

use thock_core::homes::engine_home;

/// Display label for a tool call: the human-readable intent when the CLI
/// provides one, prefixed with the tool name so the frontend's type
/// classification still sees the raw name token.
pub fn tool_label(name: &str, intent: Option<&str>) -> String {
    match intent {
        Some(intent) if !intent.trim().is_empty() && intent.trim() != name => {
            format!("{} · {}", name, intent.trim())
                .chars()
                .take(120)
                .collect()
        }
        _ => name.to_string(),
    }
}

fn home_dir_name(engine: &str) -> Result<&'static str, String> {
    match engine {
        "pi" => Ok(".pi"),
        "omp" => Ok(".omp"),
        _ => Err(format!(
            "[PI_FAMILY_AUTH_ENGINE] unsupported engine: {engine}"
        )),
    }
}

/// `<agent>` dir: `$PI_CODING_AGENT_DIR` when set (both CLIs honor it; omp kept
/// it from the pi fork), else `~/.pi/agent` / `~/.omp/agent`. Also the root of
/// the CLI's blob store, which history resolves `blob:sha256:` image refs
/// against (see `history::extract::pi_image_part`).
pub fn agent_dir(engine: &str) -> Result<PathBuf, String> {
    if let Some(dir) = std::env::var_os("PI_CODING_AGENT_DIR").filter(|v| !v.is_empty()) {
        return Ok(PathBuf::from(dir));
    }
    Ok(engine_home(None, home_dir_name(engine)?).join("agent"))
}
