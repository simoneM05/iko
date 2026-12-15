//! Optional GitHub sign-in for the Tracker, so private repositories work
//! (issue #66): GitHub App + device flow, read-only access to the issues of
//! the repositories the user picks when installing the app.
//!
//! - Starts only from the Connect button; nothing here runs on a timer of its
//!   own, and polling ends on approval, refusal, expiry, cancel or a new start.
//! - This is Thock's own token. No credential of `gh`, git or the system
//!   keychain is read.
//! - The token stays in the backend: commands return the login name only,
//!   errors are fixed codes and never carry a response body.

use std::future::Future;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use tokio::sync::Notify;
use tokio::time::Instant;

/// Public identifier of the Thock GitHub App. Not a secret.
const CLIENT_ID: &str = "Iv23liY7fAro9xYKQH4R";
const DEVICE_CODE_URL: &str = "https://github.com/login/device/code";
const TOKEN_URL: &str = "https://github.com/login/oauth/access_token";
const VERIFICATION_URL: &str = "https://github.com/login/device";
/// Renew a little early, so a token does not expire in mid-request.
const EXPIRY_MARGIN: u64 = 60;

/// On-disk account. No `Debug`: it must not end up in a log by accident.
#[derive(Clone, Serialize, Deserialize)]
struct Account {
    login: String,
    access_token: String,
    /// Unix seconds; absent when the app has token expiry turned off.
    expires_at: Option<u64>,
    refresh_token: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GithubAccount {
    pub login: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GithubSignIn {
    pub id: String,
    pub user_code: String,
    pub verification_url: String,
}

struct Pending {
    id: String,
    device_code: String,
    interval: Duration,
    deadline: Instant,
    cancel: Arc<Notify>,
}

static PENDING: Mutex<Option<Pending>> = Mutex::new(None);
/// Serialises every change of the account file: refresh tokens are single use,
/// so two concurrent renewals would sign the user out.
static ACCOUNT_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

fn account_path() -> PathBuf {
    thock_core::paths::app_home().join("github-account.json")
}

fn load(path: &Path) -> Option<Account> {
    serde_json::from_str(&std::fs::read_to_string(path).ok()?).ok()
}

/// Same-directory temporary file, created 0600, then renamed.
fn save(path: &Path, account: &Account) -> Result<(), String> {
    use std::io::Write;
    let fail = |_| "github.err.storage".to_string();
    let text = serde_json::to_string(account).map_err(|_| "github.err.storage".to_string())?;
    let tmp = path.with_extension(format!("tmp-{}", uuid::Uuid::new_v4()));
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let written = options
        .open(&tmp)
        .and_then(|mut file| {
            file.write_all(text.as_bytes())
                .and_then(|_| file.sync_all())
        })
        .and_then(|_| std::fs::rename(&tmp, path));
    if written.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    written.map_err(fail)
}

fn remove(path: &Path) -> Result<(), String> {
    match std::fs::remove_file(path) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err("github.err.storage".to_string()),
        _ => Ok(()),
    }
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

#[derive(Deserialize)]
struct DeviceCodeReply {
    device_code: Option<String>,
    user_code: Option<String>,
    expires_in: Option<u64>,
    interval: Option<u64>,
    error: Option<String>,
}

#[derive(Clone, Default, Deserialize)]
struct TokenReply {
    access_token: Option<String>,
    expires_in: Option<u64>,
    refresh_token: Option<String>,
    error: Option<String>,
}

enum Step {
    Done(TokenReply),
    Wait,
    SlowDown,
    Failed(&'static str),
}

fn step(reply: TokenReply) -> Step {
    if reply.access_token.is_some() {
        return Step::Done(reply);
    }
    match reply.error.as_deref() {
        Some("authorization_pending") => Step::Wait,
        Some("slow_down") => Step::SlowDown,
        Some("expired_token") => Step::Failed("github.err.sign_in_expired"),
        Some("access_denied") => Step::Failed("github.err.sign_in_denied"),
        _ => Step::Failed("github.err.sign_in_failed"),
    }
}

/// Ask at GitHub's interval until there is an outcome. A network failure is
/// retried: the user may be offline for a moment while the code is valid.
async fn poll<F, Fut>(
    mut interval: Duration,
    deadline: Instant,
    cancel: Arc<Notify>,
    mut ask: F,
) -> Result<TokenReply, String>
where
    F: FnMut() -> Fut,
    Fut: Future<Output = Result<TokenReply, String>>,
{
    let attempts = async {
        loop {
            tokio::time::sleep(interval).await;
            match ask().await.map(step) {
                Ok(Step::Done(reply)) => return Ok(reply),
                Ok(Step::SlowDown) => interval += Duration::from_secs(5),
                Ok(Step::Failed(code)) => return Err(code.to_string()),
                Ok(Step::Wait) | Err(_) => {}
            }
        }
    };
    tokio::select! {
        biased;
        _ = cancel.notified() => Err("github.err.sign_in_cancelled".to_string()),
        _ = tokio::time::sleep_until(deadline) => Err("github.err.sign_in_expired".to_string()),
        done = attempts => done,
    }
}

pub(crate) fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .user_agent("thock")
        .build()
        .map_err(|_| "github.err.network".to_string())
}

async fn post<T: serde::de::DeserializeOwned>(
    client: &reqwest::Client,
    url: &str,
    form: &[(&str, &str)],
) -> Result<T, String> {
    let network = |_| "github.err.network".to_string();
    let reply = client
        .post(url)
        .header("Accept", "application/json")
        .form(form)
        .send()
        .await
        .map_err(network)?;
    reply.json().await.map_err(network)
}

async fn fetch_login(client: &reqwest::Client, token: &str) -> Result<String, String> {
    #[derive(Deserialize)]
    struct User {
        login: String,
    }
    let network = |_| "github.err.network".to_string();
    let reply = client
        .get("https://api.github.com/user")
        .bearer_auth(token)
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(network)?;
    Ok(reply.json::<User>().await.map_err(network)?.login)
}

fn account_of(login: String, reply: TokenReply) -> Option<Account> {
    Some(Account {
        login,
        access_token: reply.access_token?,
        expires_at: reply.expires_in.map(|s| now() + s),
        refresh_token: reply.refresh_token,
    })
}

/// Who is connected, if anyone. Reads Thock's own file, no network.
#[cfg_attr(feature = "tauri", tauri::command)]
pub async fn github_account() -> Result<GithubAccount, String> {
    let _guard = ACCOUNT_LOCK.lock().await;
    Ok(GithubAccount {
        login: load(&account_path()).map(|a| a.login),
    })
}

/// Get a code for the user to type on GitHub. Replaces a sign-in in progress.
#[cfg_attr(feature = "tauri", tauri::command)]
pub async fn github_sign_in_start() -> Result<GithubSignIn, String> {
    let reply: DeviceCodeReply =
        post(&client()?, DEVICE_CODE_URL, &[("client_id", CLIENT_ID)]).await?;
    let (Some(device_code), Some(user_code)) = (reply.device_code, reply.user_code) else {
        return Err(match reply.error.as_deref() {
            Some("device_flow_disabled") => "github.err.device_flow_disabled",
            _ => "github.err.sign_in_failed",
        }
        .to_string());
    };
    let pending = Pending {
        id: uuid::Uuid::new_v4().to_string(),
        device_code,
        interval: Duration::from_secs(reply.interval.unwrap_or(5).max(1)),
        deadline: Instant::now() + Duration::from_secs(reply.expires_in.unwrap_or(900)),
        cancel: Arc::new(Notify::new()),
    };
    let id = pending.id.clone();
    if let Some(old) = PENDING.lock().replace(pending) {
        old.cancel.notify_one();
    }
    Ok(GithubSignIn {
        id,
        user_code,
        verification_url: VERIFICATION_URL.to_string(),
    })
}

/// Wait for the user to approve the code, then store the account.
#[cfg_attr(feature = "tauri", tauri::command)]
pub async fn github_sign_in_wait(id: String) -> Result<GithubAccount, String> {
    let (device_code, interval, deadline, cancel) = {
        let pending = PENDING.lock();
        let p = pending
            .as_ref()
            .filter(|p| p.id == id)
            .ok_or("github.err.sign_in_cancelled")?;
        (
            p.device_code.clone(),
            p.interval,
            p.deadline,
            p.cancel.clone(),
        )
    };
    let client = client()?;
    let outcome = poll(interval, deadline, cancel, || {
        let (client, device_code) = (client.clone(), device_code.clone());
        async move {
            post::<TokenReply>(
                &client,
                TOKEN_URL,
                &[
                    ("client_id", CLIENT_ID),
                    ("device_code", &device_code),
                    ("grant_type", "urn:ietf:params:oauth:grant-type:device_code"),
                ],
            )
            .await
        }
    })
    .await;
    let finished = match outcome {
        Ok(reply) => {
            match fetch_login(&client, reply.access_token.as_deref().unwrap_or_default()).await {
                Ok(login) => {
                    account_of(login, reply).ok_or_else(|| "github.err.sign_in_failed".to_string())
                }
                Err(e) => Err(e),
            }
        }
        Err(e) => Err(e),
    };
    let _guard = ACCOUNT_LOCK.lock().await;
    // Taking our own entry decides the race with a late cancel: whoever
    // removes it first wins, so a cancelled sign-in never stores a token.
    let still_ours = {
        let mut pending = PENDING.lock();
        pending.as_ref().is_some_and(|p| p.id == id) && pending.take().is_some()
    };
    let account = finished?;
    if !still_ours {
        return Err("github.err.sign_in_cancelled".to_string());
    }
    save(&account_path(), &account)?;
    Ok(GithubAccount {
        login: Some(account.login),
    })
}

/// Stop waiting. Ignored when that sign-in is already over.
#[cfg_attr(feature = "tauri", tauri::command)]
pub async fn github_sign_in_cancel(id: String) -> Result<(), String> {
    let mut pending = PENDING.lock();
    if pending.as_ref().is_some_and(|p| p.id == id) {
        if let Some(p) = pending.take() {
            p.cancel.notify_one();
        }
    }
    Ok(())
}

/// Forget the account on this computer. Revoking the authorization on GitHub
/// needs the app's client secret, which a desktop app cannot hold, so the UI
/// points to GitHub's page for that.
#[cfg_attr(feature = "tauri", tauri::command)]
pub async fn github_sign_out() -> Result<(), String> {
    let _guard = ACCOUNT_LOCK.lock().await;
    remove(&account_path())
}

/// A usable token, renewed when needed; `None` when not connected. A refused
/// renewal signs out, a network failure keeps the account.
pub(crate) async fn access_token(client: &reqwest::Client) -> Result<Option<String>, String> {
    let _guard = ACCOUNT_LOCK.lock().await;
    let path = account_path();
    let Some(account) = load(&path) else {
        return Ok(None);
    };
    if account
        .expires_at
        .is_none_or(|at| now() + EXPIRY_MARGIN < at)
    {
        return Ok(Some(account.access_token));
    }
    let Some(refresh) = account.refresh_token.as_deref() else {
        remove(&path)?;
        return Ok(None);
    };
    let reply: TokenReply = post(
        client,
        TOKEN_URL,
        &[
            ("client_id", CLIENT_ID),
            ("grant_type", "refresh_token"),
            ("refresh_token", refresh),
        ],
    )
    .await?;
    match account_of(account.login, reply) {
        Some(renewed) => {
            save(&path, &renewed)?;
            Ok(Some(renewed.access_token))
        }
        None => {
            remove(&path)?;
            Ok(None)
        }
    }
}

/// GitHub answered 401: forget this token, unless it was replaced meanwhile.
pub(crate) async fn discard(token: &str) {
    let _guard = ACCOUNT_LOCK.lock().await;
    let path = account_path();
    if load(&path).is_some_and(|a| a.access_token == token) {
        let _ = remove(&path);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    fn err(code: &str) -> TokenReply {
        TokenReply {
            error: Some(code.into()),
            ..Default::default()
        }
    }

    async fn run(
        replies: Vec<Result<TokenReply, String>>,
        life: u64,
        cancel: Arc<Notify>,
    ) -> (Result<String, String>, usize, u64) {
        let asked = AtomicUsize::new(0);
        let start = Instant::now();
        let out = poll(
            Duration::from_secs(5),
            start + Duration::from_secs(life),
            cancel,
            || {
                let n = asked.fetch_add(1, Ordering::SeqCst);
                let reply = replies
                    .get(n)
                    .cloned()
                    .unwrap_or_else(|| Ok(err("authorization_pending")));
                async move { reply }
            },
        )
        .await;
        (
            out.map(|r| r.access_token.unwrap()),
            asked.into_inner(),
            start.elapsed().as_secs(),
        )
    }

    #[tokio::test(start_paused = true)]
    async fn waits_slows_down_survives_network_errors_and_finishes() {
        let ok = TokenReply {
            access_token: Some("t".into()),
            ..Default::default()
        };
        let replies = vec![
            Ok(err("authorization_pending")),
            Err("net".into()),
            Ok(err("slow_down")),
            Ok(ok),
        ];
        let (out, asked, secs) = run(replies, 900, Arc::new(Notify::new())).await;
        assert_eq!((out, asked, secs), (Ok("t".into()), 4, 25));
    }

    #[tokio::test(start_paused = true)]
    async fn stops_on_refusal_expiry_and_cancel() {
        let (out, asked, _) =
            run(vec![Ok(err("access_denied"))], 900, Arc::new(Notify::new())).await;
        assert_eq!((out, asked), (Err("github.err.sign_in_denied".into()), 1));

        let (out, _, secs) = run(vec![], 12, Arc::new(Notify::new())).await;
        assert_eq!((out, secs), (Err("github.err.sign_in_expired".into()), 12));

        // Cancelled before the wait begins: not even one request goes out.
        let cancel = Arc::new(Notify::new());
        cancel.notify_one();
        let (out, asked, _) = run(vec![], 900, cancel).await;
        assert_eq!(
            (out, asked),
            (Err("github.err.sign_in_cancelled".into()), 0)
        );
    }

    #[test]
    fn account_file_is_private_and_removable() {
        let dir = std::env::temp_dir().join(format!("thock-gh-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("github-account.json");
        let account = Account {
            login: "me".into(),
            access_token: "a".into(),
            expires_at: Some(1),
            refresh_token: None,
        };
        save(&path, &account).unwrap();
        save(&path, &account).unwrap();
        assert_eq!(load(&path).unwrap().login, "me");
        assert_eq!(
            std::fs::read_dir(&dir).unwrap().count(),
            1,
            "no temporary file left"
        );
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                std::fs::metadata(&path).unwrap().permissions().mode() & 0o777,
                0o600
            );
        }
        remove(&path).unwrap();
        remove(&path).unwrap();
        assert!(load(&path).is_none());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn what_the_frontend_receives_has_no_token() {
        let sent = serde_json::to_string(&GithubAccount {
            login: Some("me".into()),
        })
        .unwrap();
        assert_eq!(sent, r#"{"login":"me"}"#);
    }
}
