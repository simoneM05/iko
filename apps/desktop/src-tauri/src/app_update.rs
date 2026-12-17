//! App updates (#121): check the release manifest of the chosen channel and,
//! only after the user clicks "Update and restart", download, verify and
//! install the package this copy was installed from, then restart.
//!
//! Network: one GET of a fixed manifest URL per check (no credentials, no
//! headers beyond the plugin's user agent). At startup that GET runs at most
//! once per process, and only on installs that can update themselves; there is
//! no timer and no check on focus. The download only starts from
//! [`app_update_install`]. The plugin verifies the minisign signature against
//! `plugins.updater.pubkey` (tauri.conf.json) before anything is installed.
//!
//! Desktop-only: none of these commands are in web/dispatch.rs, and the
//! plugin's own JS commands are not granted in capabilities/default.json.

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use parking_lot::Mutex;
use serde::Serialize;
use tauri::ipc::Channel;
use tauri::{AppHandle, State};
use tauri_plugin_updater::{Update, UpdaterExt};
use thock_settings::settings::UpdateChannel;

/// Manifest of the stable channel: asset of the fixed `updater` release,
/// replaced by release.yml only for versions without a pre-release suffix.
pub const STABLE_MANIFEST_URL: &str =
    "https://github.com/simoneM05/thock/releases/download/updater/latest-stable.json";
/// Manifest of the pre-release channel: replaced by every release.
pub const PRERELEASE_MANIFEST_URL: &str =
    "https://github.com/simoneM05/thock/releases/download/updater/latest-prerelease.json";
/// Release page of a version, for "Notes" and for installs that cannot
/// update themselves.
const RELEASE_PAGE_PREFIX: &str = "https://github.com/simoneM05/thock/releases/tag/v";
/// A check that takes longer than this is a failed check, not a stuck startup.
const CHECK_TIMEOUT: Duration = Duration::from_secs(20);

/// Error codes the frontend localizes (packages/ipc/src/app-update.ts).
pub const ERR_UNSUPPORTED: &str = "APP_UPDATE_UNSUPPORTED";
pub const ERR_NOTHING_PENDING: &str = "APP_UPDATE_NOTHING_PENDING";
pub const ERR_BUSY: &str = "APP_UPDATE_BUSY";
pub const ERR_CHECK: &str = "APP_UPDATE_CHECK_FAILED";
pub const ERR_INSTALL: &str = "APP_UPDATE_INSTALL_FAILED";

pub fn manifest_url(channel: UpdateChannel) -> &'static str {
    match channel {
        UpdateChannel::Stable => STABLE_MANIFEST_URL,
        UpdateChannel::Prerelease => PRERELEASE_MANIFEST_URL,
    }
}

/// Whether `candidate` should be offered to a copy running `current`: strictly
/// newer by SemVer precedence, so `0.2.0-rc.4 < 0.2.0-rc.10 < 0.2.0`, and an
/// equal or older manifest (a stable manifest behind a pre-release build)
/// offers nothing.
pub fn is_newer(current: &semver::Version, candidate: &semver::Version) -> bool {
    candidate.cmp_precedence(current).is_gt()
}

/// Package kinds this copy can replace itself with. Anything else (rpm, a
/// development build, macOS, msi) can still see that a version exists but is
/// pointed at the release page instead of being offered an install.
pub fn install_supported(bundle: Option<tauri::utils::config::BundleType>) -> bool {
    use tauri::utils::config::BundleType;
    matches!(bundle, Some(BundleType::AppImage | BundleType::Deb | BundleType::Nsis))
}

fn this_install_supported() -> bool {
    install_supported(tauri::utils::platform::bundle_type())
}

pub fn release_page(version: &str) -> String {
    format!("{RELEASE_PAGE_PREFIX}{}", version.trim_start_matches('v'))
}

#[derive(Default)]
pub struct AppUpdateState {
    /// The update found by the last successful check, kept for the install.
    pending: Mutex<Option<Update>>,
    /// Outcome of the startup check. Held across the check, so a second
    /// startup call (a webview reload, another window) waits for the first
    /// and gets its outcome back instead of asking the network again.
    startup: tokio::sync::Mutex<Option<Result<AppUpdateCheck, String>>>,
    /// One download/install at a time.
    installing: AtomicBool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateInfo {
    pub current_version: String,
    pub channel: UpdateChannel,
    /// Whether "Update and restart" can work on this install.
    pub supported: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AvailableUpdate {
    pub version: String,
    /// The manifest's `notes` (release notes text), when it has any.
    pub notes: Option<String>,
    pub notes_url: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateCheck {
    #[serde(flatten)]
    pub info: AppUpdateInfo,
    /// None: up to date on this channel (or a startup check that was skipped).
    pub available: Option<AvailableUpdate>,
    /// True when a startup call did not ask the network (unsupported install).
    pub skipped: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "event", content = "data", rename_all = "camelCase")]
pub enum UpdateProgress {
    #[serde(rename_all = "camelCase")]
    Started { content_length: Option<u64> },
    #[serde(rename_all = "camelCase")]
    Progress { downloaded: u64, content_length: Option<u64> },
    /// Download verified; installing (on Linux pkexec may ask for a password).
    Installing,
}

fn info(app: &AppHandle) -> AppUpdateInfo {
    let current_version = app.package_info().version.to_string();
    let settings = thock_settings::settings::read_settings().unwrap_or_default();
    AppUpdateInfo {
        channel: settings.update_channel_for(&current_version),
        current_version,
        supported: this_install_supported(),
    }
}

/// Version, channel and whether this install can update itself. Local only.
#[tauri::command]
pub fn app_update_info(app: AppHandle) -> AppUpdateInfo {
    info(&app)
}

/// Ask the channel's manifest whether a newer version exists. `startup`:
/// the one check at launch, which runs at most once per process and never
/// on an install that cannot update itself.
#[tauri::command]
pub async fn app_update_check(
    app: AppHandle,
    state: State<'_, AppUpdateState>,
    startup: bool,
) -> Result<AppUpdateCheck, String> {
    let info = info(&app);
    if !startup {
        return logged(check(&app, &state, info).await);
    }
    if !info.supported {
        return Ok(AppUpdateCheck { info, available: None, skipped: true });
    }
    let mut once = state.startup.lock().await;
    if let Some(previous) = once.as_ref() {
        return previous.clone();
    }
    let result = logged(check(&app, &state, info).await);
    *once = Some(result.clone());
    result
}

fn logged(result: Result<AppUpdateCheck, String>) -> Result<AppUpdateCheck, String> {
    if let Err(error) = &result {
        // The manifest URL is public and carries no credentials; the error
        // text is the plugin's (status, TLS, parse), nothing from the user.
        eprintln!("[updater] check failed: {error}");
    }
    result
}

async fn check(
    app: &AppHandle,
    state: &AppUpdateState,
    info: AppUpdateInfo,
) -> Result<AppUpdateCheck, String> {
    let url: tauri::Url = manifest_url(info.channel)
        .parse()
        .map_err(|error| format!("{ERR_CHECK}: {error}"))?;
    let updater = app
        .updater_builder()
        .endpoints(vec![url])
        .map_err(|error| format!("{ERR_CHECK}: {error}"))?
        .version_comparator(|current, release| is_newer(&current, &release.version))
        .timeout(CHECK_TIMEOUT)
        .build()
        .map_err(|error| format!("{ERR_CHECK}: {error}"))?;
    let update = updater
        .check()
        .await
        .map_err(|error| format!("{ERR_CHECK}: {error}"))?;
    let available = update.as_ref().map(|update| AvailableUpdate {
        version: update.version.clone(),
        notes: update.body.clone(),
        notes_url: release_page(&update.version),
    });
    // A newer check replaces what an older one found; "up to date" clears it.
    *state.pending.lock() = update;
    Ok(AppUpdateCheck { info, available, skipped: false })
}

/// Download, verify and install the update found by the last check, then
/// restart. Runs only from the user's click. On Windows the NSIS installer
/// takes over and the app exits from inside `install`.
#[tauri::command]
pub async fn app_update_install(
    app: AppHandle,
    state: State<'_, AppUpdateState>,
    on_event: Channel<UpdateProgress>,
) -> Result<(), String> {
    if !this_install_supported() {
        return Err(ERR_UNSUPPORTED.into());
    }
    let Some(update) = state.pending.lock().clone() else {
        return Err(ERR_NOTHING_PENDING.into());
    };
    if state.installing.swap(true, Ordering::SeqCst) {
        return Err(ERR_BUSY.into());
    }
    let result = download_and_install(&app, &update, &on_event).await;
    state.installing.store(false, Ordering::SeqCst);
    if let Err(error) = &result {
        eprintln!("[updater] install of {} failed: {error}", update.version);
        return result;
    }
    // Linux: the package is in place (AppImage rewritten, or dpkg done).
    // Stop the runs and terminals this app started, then start the new copy.
    let reaper = app.clone();
    let _ = std::thread::spawn(move || reap_before_exit(&reaper)).join();
    app.restart();
}

/// What the window's X does before the app goes away: stop this app's own
/// processes and save the window geometry. Blocks (terminal teardown), so it
/// never runs on an async worker.
fn reap_before_exit(app: &AppHandle) {
    crate::reap_children(app);
    crate::window_state::flush();
}

async fn download_and_install(
    app: &AppHandle,
    update: &Update,
    on_event: &Channel<UpdateProgress>,
) -> Result<(), String> {
    let mut downloaded: u64 = 0;
    let mut started = false;
    let bytes = update
        .download(
            |chunk, content_length| {
                if !started {
                    started = true;
                    let _ = on_event.send(UpdateProgress::Started { content_length });
                }
                downloaded += chunk as u64;
                let _ = on_event.send(UpdateProgress::Progress { downloaded, content_length });
            },
            || {
                let _ = on_event.send(UpdateProgress::Installing);
            },
        )
        .await
        .map_err(|error| format!("{ERR_INSTALL}: {error}"))?;
    // dpkg through pkexec waits for the admin password: off the async workers.
    let update = update.clone();
    #[cfg(windows)]
    let app = app.clone();
    #[cfg(not(windows))]
    let _ = app;
    tauri::async_runtime::spawn_blocking(move || {
        // Windows exits inside install() once the installer is launched:
        // reap first. (A failed download never gets here.)
        #[cfg(windows)]
        reap_before_exit(&app);
        update.install(bytes)
    })
    .await
    .map_err(|error| format!("{ERR_INSTALL}: {error}"))?
    .map_err(|error| format!("{ERR_INSTALL}: {error}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use tauri::utils::config::BundleType;

    fn v(text: &str) -> semver::Version {
        semver::Version::parse(text).unwrap()
    }

    #[test]
    fn channel_picks_its_fixed_manifest() {
        assert_eq!(manifest_url(UpdateChannel::Stable), STABLE_MANIFEST_URL);
        assert_eq!(manifest_url(UpdateChannel::Prerelease), PRERELEASE_MANIFEST_URL);
        assert!(STABLE_MANIFEST_URL.ends_with("/releases/download/updater/latest-stable.json"));
        assert!(PRERELEASE_MANIFEST_URL.ends_with("/releases/download/updater/latest-prerelease.json"));
        for url in [STABLE_MANIFEST_URL, PRERELEASE_MANIFEST_URL] {
            assert!(url.starts_with("https://"), "release builds refuse plain http");
            assert!(url.parse::<tauri::Url>().is_ok());
        }
    }

    #[test]
    fn rc_numbers_compare_numerically_and_release_beats_its_rcs() {
        assert!(is_newer(&v("0.2.0-rc.4"), &v("0.2.0-rc.10")));
        assert!(is_newer(&v("0.2.0-rc.10"), &v("0.2.0")));
        assert!(is_newer(&v("0.2.0-rc.4"), &v("0.2.0")));
        assert!(is_newer(&v("0.2.0"), &v("0.2.1-rc.1")));
    }

    #[test]
    fn only_a_strictly_newer_version_is_offered() {
        assert!(!is_newer(&v("0.2.0-rc.4"), &v("0.2.0-rc.4")), "same version");
        assert!(!is_newer(&v("0.2.0-rc.10"), &v("0.2.0-rc.4")), "older rc");
        assert!(!is_newer(&v("0.2.0"), &v("0.2.0-rc.10")), "rc of the installed release");
        assert!(!is_newer(&v("0.2.0"), &v("0.1.9")), "older release");
        assert!(!is_newer(&v("0.2.0"), &v("0.2.0+rebuild")), "build metadata is not a version");
    }

    #[test]
    fn only_appimage_deb_and_nsis_update_themselves() {
        assert!(install_supported(Some(BundleType::AppImage)));
        assert!(install_supported(Some(BundleType::Deb)));
        assert!(install_supported(Some(BundleType::Nsis)));
        assert!(!install_supported(Some(BundleType::Rpm)));
        assert!(!install_supported(Some(BundleType::Msi)));
        assert!(!install_supported(Some(BundleType::App)));
        assert!(!install_supported(None), "development builds never replace themselves");
    }

    #[test]
    fn release_page_points_at_the_tag() {
        assert_eq!(
            release_page("0.2.0-rc.5"),
            "https://github.com/simoneM05/thock/releases/tag/v0.2.0-rc.5"
        );
        assert_eq!(release_page("v0.2.0"), "https://github.com/simoneM05/thock/releases/tag/v0.2.0");
    }

    #[test]
    fn progress_events_serialize_for_the_frontend() {
        let started = serde_json::to_value(UpdateProgress::Started { content_length: Some(10) }).unwrap();
        assert_eq!(started, serde_json::json!({"event": "started", "data": {"contentLength": 10}}));
        let progress = serde_json::to_value(UpdateProgress::Progress { downloaded: 4, content_length: None }).unwrap();
        assert_eq!(progress, serde_json::json!({"event": "progress", "data": {"downloaded": 4, "contentLength": null}}));
        let installing = serde_json::to_value(UpdateProgress::Installing).unwrap();
        assert_eq!(installing, serde_json::json!({"event": "installing"}));
    }
}
