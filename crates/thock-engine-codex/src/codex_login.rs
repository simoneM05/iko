//! Sign-in to Codex with the ChatGPT subscription, through the CLI's own
//! app-server (`account/read`, `account/login/start`). Codex does the OAuth,
//! listens for the browser's answer and keeps the credentials; this app only
//! learns the address to open and how it ended.
//!
//! The address holds the state and challenge of the authorization: it goes to
//! the window that asked and is never logged. E-mail and user id, which
//! `account/read` also answers with, are dropped here.
//!
//! The child runs in the environment of the turns, so it signs in the same
//! `CODEX_HOME` they read. It has a time limit and never outlives the app.

use std::future::Future;
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use serde_json::{json, Value};
use tokio::time::Instant;

use super::codex_app::{
    initialize_params, spawn_app_server, terminal_message, Expect, Handled, SpawnedCodex, CANCELLED,
};
use super::command_for_binary;
use super::qoder_session::teardown;

const RPC_TIMEOUT: Duration = Duration::from_secs(20);
/// A device code is good for 15 minutes; the browser way ends sooner by itself.
const SIGN_IN_TIMEOUT: Duration = Duration::from_secs(15 * 60);

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Account {
    /// chatgpt | apiKey | other; None when nobody is signed in.
    pub kind: Option<&'static str>,
    /// ChatGPT plan as Codex names it ("plus", "pro", …).
    pub plan: Option<String>,
    /// False when Codex's own config points to a provider that takes no
    /// OpenAI sign-in.
    pub needs_openai: bool,
}

/// Where the user completes the sign-in.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Prompt {
    pub url: String,
    /// To type on that page; only with a device code.
    pub code: Option<String>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum LoginError {
    Cancelled,
    Failed(String),
}

#[derive(Clone)]
struct Job {
    id: String,
    cancelled: Arc<AtomicBool>,
    pid: Arc<AtomicU32>,
}

/// The sign-in under way: one, since Codex listens on a fixed port.
#[derive(Default)]
pub struct SignIns(Mutex<Option<Job>>);

impl SignIns {
    fn current(&self) -> std::sync::MutexGuard<'_, Option<Job>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// A new sign-in takes the place of one left open.
    fn begin(&self, id: &str) -> Job {
        let job = Job { id: id.to_string(), cancelled: Default::default(), pid: Default::default() };
        if let Some(old) = self.current().replace(job.clone()) {
            old.cancelled.store(true, Ordering::SeqCst);
        }
        job
    }

    fn end(&self, id: &str) {
        let mut current = self.current();
        if current.as_ref().is_some_and(|job| job.id == id) {
            *current = None;
        }
    }

    pub fn cancel(&self, id: &str) {
        if let Some(job) = self.current().as_ref().filter(|job| job.id == id) {
            job.cancelled.store(true, Ordering::SeqCst);
        }
    }

    /// The app is leaving: nobody would poll the flag any more.
    pub fn kill_all(&self) {
        if let Some(job) = self.current().take() {
            job.cancelled.store(true, Ordering::SeqCst);
            let pid = job.pid.load(Ordering::SeqCst);
            if pid != 0 {
                thock_core::process::kill_process_group(pid);
            }
        }
    }

    /// Signs in and says with what. `on_prompt` runs once, when the page to
    /// open is known. `bin` is looked for once the sign-in can be cancelled.
    pub async fn sign_in(
        &self,
        id: &str,
        bin: impl Future<Output = Result<String, String>>,
        cwd: &Path,
        device_code: bool,
        on_prompt: impl FnOnce(Prompt),
    ) -> Result<Account, LoginError> {
        let job = self.begin(id);
        let result = async {
            let bin = bin.await?;
            if job.cancelled.load(Ordering::SeqCst) {
                return Err(CANCELLED.to_string());
            }
            with_server(&bin, cwd, &job, async |codex| {
                sign_in(codex, &job.cancelled, device_code, on_prompt).await
            })
            .await
        }
        .await;
        self.end(id);
        result.map_err(|error| {
            if job.cancelled.load(Ordering::SeqCst) { LoginError::Cancelled } else { LoginError::Failed(error) }
        })
    }
}

/// What Codex is signed in with. Asked to the CLI: its files are not read.
pub async fn account(bin: &str, cwd: &Path) -> Result<Account, String> {
    let job = Job { id: String::new(), cancelled: Default::default(), pid: Default::default() };
    with_server(bin, cwd, &job, async |codex| read_account(codex, &job.cancelled).await).await
}

async fn with_server<T>(
    bin: &str,
    cwd: &Path,
    job: &Job,
    work: impl AsyncFnOnce(&mut SpawnedCodex) -> Result<T, String>,
) -> Result<T, String> {
    let mut command = command_for_binary(bin);
    command.arg("app-server");
    let mut codex = spawn_app_server(&mut command, cwd)?;
    job.pid.store(codex.child.id().unwrap_or(0), Ordering::SeqCst);
    let result = async {
        call(&mut codex, &job.cancelled, "initialize", initialize_params(false)).await?;
        work(&mut codex).await
    }
    .await;
    // Zero first: the pid may belong to someone else once the child is reaped.
    job.pid.store(0, Ordering::SeqCst);
    teardown(&mut codex.child).await;
    result.map_err(|error| {
        thock_engine_api::redact::redact_secrets(&terminal_message(error, &codex.stderr_buf))
    })
}

async fn call(codex: &mut SpawnedCodex, cancelled: &AtomicBool, method: &str, params: Value) -> Result<Value, String> {
    let key = codex.server.request(method, params).await?;
    codex
        .server
        .pump(method, Expect::Reply(&key), Instant::now() + RPC_TIMEOUT, cancelled, None, &mut |_| Handled::Ignore)
        .await?
        .ok_or_else(|| CANCELLED.to_string())
}

async fn read_account(codex: &mut SpawnedCodex, cancelled: &AtomicBool) -> Result<Account, String> {
    let reply = call(codex, cancelled, "account/read", json!({})).await?;
    let account = &reply["account"];
    Ok(Account {
        kind: account["type"].as_str().map(|kind| match kind {
            "chatgpt" => "chatgpt",
            "apiKey" => "apiKey",
            _ => "other",
        }),
        plan: account["planType"].as_str().filter(|plan| *plan != "unknown").map(str::to_string),
        needs_openai: reply["requiresOpenaiAuth"].as_bool().unwrap_or(true),
    })
}

async fn sign_in(
    codex: &mut SpawnedCodex,
    cancelled: &AtomicBool,
    device_code: bool,
    on_prompt: impl FnOnce(Prompt),
) -> Result<Account, String> {
    let kind = if device_code { "chatgptDeviceCode" } else { "chatgpt" };
    let started = call(codex, cancelled, "account/login/start", json!({ "type": kind })).await?;
    let text = |name: &str| started[name].as_str().map(str::to_string);
    let url = text(if device_code { "verificationUrl" } else { "authUrl" })
        .filter(|url| url.starts_with("https://"))
        .ok_or("Codex gave no page to sign in on")?;
    let login_id = text("loginId");
    on_prompt(Prompt { url, code: text("userCode") });

    let mut outcome = Err("Codex ended the sign-in without a reason".to_string());
    let mut on_message = |value: &Value| {
        let params = &value["params"];
        if value["method"].as_str() != Some("account/login/completed")
            || params["loginId"].as_str().is_some_and(|id| Some(id) != login_id.as_deref())
        {
            return Handled::Ignore;
        }
        if params["success"].as_bool() == Some(true) {
            outcome = Ok(());
        } else if let Some(error) = params["error"].as_str() {
            outcome = Err(error.to_string());
        }
        Handled::Ended
    };
    codex
        .server
        .pump("Codex sign-in", Expect::Turn, Instant::now() + SIGN_IN_TIMEOUT, cancelled, None, &mut on_message)
        .await?;
    outcome?;
    read_account(codex, cancelled).await
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    /// A `codex` that answers with the shapes of the 0.180.0 schema. `login`
    /// is what it prints after the reply to `account/login/start`.
    struct Fake(std::path::PathBuf);

    impl Fake {
        fn new(account: &str, start: &str, login: &str) -> Self {
            let dir = std::env::temp_dir().join(format!("kitsubi-codex-login-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir_all(&dir).unwrap();
            let script = format!(
                r#"#!/bin/sh
[ "$1" = app-server ] || exit 9
echo $$ > '{dir}/pid'
while read -r line; do
  printf '%s\n' "$line" >> '{dir}/asked'
  id=$(printf '%s' "$line" | sed -E 's/.*"id":([0-9]+).*/\1/')
  case "$line" in
    *'"initialize"'*) echo "{{\"id\":$id,\"result\":{{}}}}" ;;
    *'"account/login/start"'*) echo "{{\"id\":$id,{start}}}"
{login}
      ;;
    *'"account/read"'*) echo "{{\"id\":$id,\"result\":{account}}}" ;;
  esac
done
"#,
                dir = dir.display(),
                start = start.replace('"', "\\\""),
                account = account.replace('"', "\\\""),
            );
            let bin = dir.join("codex");
            std::fs::write(dir.join("script"), script).unwrap();
            // Written by another process: a test that forks while this one
            // still held the file open would make it "Text file busy".
            let made = std::process::Command::new("sh")
                .args(["-c", "cat \"$1\" > \"$2\" && chmod 755 \"$2\"", "sh"])
                .args([dir.join("script"), bin])
                .status()
                .unwrap();
            assert!(made.success());
            Self(dir)
        }
        fn bin(&self) -> String {
            self.0.join("codex").to_string_lossy().into_owned()
        }
        fn asked(&self) -> String {
            std::fs::read_to_string(self.0.join("asked")).unwrap()
        }
        fn is_alive(&self) -> bool {
            let pid: i32 = std::fs::read_to_string(self.0.join("pid")).unwrap().trim().parse().unwrap();
            unsafe { libc::kill(pid, 0) == 0 }
        }
    }

    impl Drop for Fake {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    const PLUS: &str = r#"{"account":{"type":"chatgpt","email":"a@example.com","planType":"plus"},"requiresOpenaiAuth":true}"#;
    const BROWSER: &str = r#""result":{"type":"chatgpt","loginId":"l1","authUrl":"https://auth.openai.com/x"}"#;
    const DONE: &str = r#"echo '{"method":"account/login/completed","params":{"loginId":"l1","success":true,"error":null}}'"#;

    async fn run(fake: &Fake, device: bool) -> (Result<Account, LoginError>, Vec<Prompt>) {
        let mut prompts = Vec::new();
        let result = SignIns::default().sign_in("j", async { Ok(fake.bin()) }, &fake.0, device, |p| prompts.push(p)).await;
        (result, prompts)
    }

    #[tokio::test]
    async fn signs_in_with_the_subscription_and_says_the_plan() {
        let fake = Fake::new(PLUS, BROWSER, DONE);
        let (result, prompts) = run(&fake, false).await;
        let plus = Account { kind: Some("chatgpt"), plan: Some("plus".into()), needs_openai: true };
        assert_eq!(result, Ok(plus));
        assert_eq!(prompts, [Prompt { url: "https://auth.openai.com/x".into(), code: None }]);
        assert!(fake.asked().contains(r#""type":"chatgpt""#), "{}", fake.asked());
        assert!(!fake.is_alive());
    }

    #[tokio::test]
    async fn a_device_code_comes_with_its_page() {
        let start = r#""result":{"type":"chatgptDeviceCode","loginId":"l1","userCode":"AB-12","verificationUrl":"https://auth.openai.com/device"}"#;
        let (result, prompts) = run(&Fake::new(PLUS, start, DONE), true).await;
        assert!(result.is_ok(), "{result:?}");
        assert_eq!(prompts, [Prompt { url: "https://auth.openai.com/device".into(), code: Some("AB-12".into()) }]);
    }

    #[tokio::test]
    async fn a_failure_keeps_the_words_of_codex() {
        let failed = r#"echo '{"method":"account/login/completed","params":{"loginId":"other","success":true}}'
echo '{"method":"account/login/completed","params":{"loginId":"l1","success":false,"error":"Access denied"}}'"#;
        assert_eq!(run(&Fake::new(PLUS, BROWSER, failed), false).await.0, Err(LoginError::Failed("Access denied".into())));
        let refused = r#""error":{"code":-32600,"message":"ChatGPT login is disabled. Use API key login instead."}"#;
        let (result, prompts) = run(&Fake::new(PLUS, refused, ""), false).await;
        assert_eq!(result, Err(LoginError::Failed("ChatGPT login is disabled. Use API key login instead.".into())));
        assert!(prompts.is_empty());
    }

    #[tokio::test]
    async fn a_cancelled_or_replaced_sign_in_leaves_no_process() {
        for replace in [false, true] {
            let fake = Fake::new(PLUS, BROWSER, "");
            let jobs = SignIns::default();
            let result = jobs
                .sign_in("j", async { Ok(fake.bin()) }, &fake.0, false, |_| {
                    if replace {
                        jobs.begin("k");
                    } else {
                        jobs.cancel("other");
                        jobs.cancel("j");
                    }
                })
                .await;
            assert_eq!(result, Err(LoginError::Cancelled));
            assert!(!fake.is_alive());
            assert_eq!(jobs.current().is_some(), replace, "the newer one stays");
        }
    }

    #[tokio::test]
    async fn a_sign_in_cancelled_while_codex_is_looked_for_never_starts() {
        let fake = Fake::new(PLUS, BROWSER, DONE);
        let jobs = SignIns::default();
        let bin = async {
            jobs.cancel("j");
            Ok(fake.bin())
        };
        let result = jobs.sign_in("j", bin, &fake.0, false, |_| panic!("a page was given")).await;
        assert_eq!(result, Err(LoginError::Cancelled));
    }

    #[tokio::test]
    async fn leaving_the_app_kills_the_process() {
        let fake = Fake::new(PLUS, BROWSER, "");
        let jobs = SignIns::default();
        let result = jobs.sign_in("j", async { Ok(fake.bin()) }, &fake.0, false, |_| jobs.kill_all()).await;
        assert_eq!(result, Err(LoginError::Cancelled));
        assert!(!fake.is_alive());
    }

    #[tokio::test]
    async fn the_account_never_carries_who_it_is() {
        let read = |json: &'static str| async move {
            let fake = Fake::new(json, BROWSER, "");
            account(&fake.bin(), &fake.0).await.unwrap()
        };
        assert!(!format!("{:?}", read(PLUS).await).contains("example.com"));
        let none = read(r#"{"account":null,"requiresOpenaiAuth":true}"#).await;
        assert_eq!(none, Account { kind: None, plan: None, needs_openai: true });
        let own = read(r#"{"account":{"type":"apiKey"},"requiresOpenaiAuth":false}"#).await;
        assert_eq!(own, Account { kind: Some("apiKey"), plan: None, needs_openai: false });
    }
}
