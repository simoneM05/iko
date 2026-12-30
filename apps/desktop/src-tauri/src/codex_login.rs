//! Tauri commands of the sign-in to Codex with the ChatGPT subscription (logic
//! in `thock_engine_codex::codex_login`). Desktop only, never in
//! web/dispatch.rs: Codex listens for the browser's answer on this computer,
//! and a remote client must not change whose account it works with.

use serde::Serialize;
use tauri::{Emitter, State, WebviewWindow};
use thock_engine_codex::codex_login::{self, LoginError, SignIns};

pub struct CodexLoginState(pub SignIns);

const PROMPT_EVENT: &str = "codex://login";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    kind: Option<&'static str>,
    plan: Option<String>,
    needs_openai: bool,
}

impl From<codex_login::Account> for Account {
    fn from(account: codex_login::Account) -> Self {
        Self { kind: account.kind, plan: account.plan, needs_openai: account.needs_openai }
    }
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Prompt {
    job_id: String,
    url: String,
    code: Option<String>,
}

async fn codex_bin() -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let settings = crate::settings::read_settings().unwrap_or_default();
        crate::engine::engine_bin(&settings, "codex")
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn codex_account() -> Result<Account, String> {
    codex_login::account(&codex_bin().await?, &crate::paths::app_home()).await.map(Into::into)
}

/// None: the user, or a newer sign-in, called it off.
#[tauri::command]
pub async fn codex_login(
    window: WebviewWindow,
    state: State<'_, CodexLoginState>,
    job_id: String,
    device_code: bool,
) -> Result<Option<Account>, String> {
    let bin = codex_bin().await?;
    // To the window that asked and no other: the address holds the state of
    // the authorization.
    let on_prompt = |prompt: codex_login::Prompt| {
        let prompt = Prompt { job_id: job_id.clone(), url: prompt.url, code: prompt.code };
        if let Err(error) = window.emit_to(window.label(), PROMPT_EVENT, prompt) {
            eprintln!("[codex login] the window did not get the page to open: {error}");
        }
    };
    match state.0.sign_in(&job_id, &bin, &crate::paths::app_home(), device_code, on_prompt).await {
        Ok(account) => Ok(Some(account.into())),
        Err(LoginError::Cancelled) => Ok(None),
        Err(LoginError::Failed(reason)) => Err(reason),
    }
}

#[tauri::command]
pub fn codex_login_cancel(state: State<'_, CodexLoginState>, job_id: String) {
    state.0.cancel(&job_id);
}
