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
//! Which package this copy came from decides both the manifest key it reads
//! and how it is installed ([`Package`]).
//!
//! Desktop-only: none of these commands are in web/dispatch.rs, and the
//! plugin's own JS commands are not granted in capabilities/default.json.

use std::path::Path;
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
    "https://github.com/kitsubi-dev/kitsubi/releases/download/updater/latest-stable.json";
/// Manifest of the pre-release channel: replaced by every release.
pub const PRERELEASE_MANIFEST_URL: &str =
    "https://github.com/kitsubi-dev/kitsubi/releases/download/updater/latest-prerelease.json";
/// Release page of a version, for "Notes" and for installs that cannot
/// update themselves.
const RELEASE_PAGE_PREFIX: &str = "https://github.com/kitsubi-dev/kitsubi/releases/tag/v";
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

/// Written by the Arch package (scripts/release/arch/PKGBUILD) with the name of
/// its package manager: its program is the one of the .deb, so the bundle type
/// inside it says "deb".
const PACKAGE_MARKER: &str = "/usr/share/kitsubi/package";
/// Where the Arch package puts the program. A copy running from elsewhere is
/// not the packaged one, whatever is installed next to it.
const PACKAGED_PROGRAM: &str = "/usr/bin/kitsubi";
/// There when the system is replaced as a whole (Silverblue and the like).
const IMAGE_BASED_SYSTEM: &str = "/run/ostree-booted";

/// The packages that can replace themselves. Anything else (a development
/// build, macOS, msi) can still see that a version exists but is pointed at
/// the release page instead of being offered an install.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Package {
    AppImage,
    Deb,
    Nsis,
    Rpm,
    Pacman,
}

impl Package {
    /// From the bundle type written in the program and the text of
    /// [`PACKAGE_MARKER`], when this copy has one.
    pub fn of(bundle: Option<tauri::utils::config::BundleType>, marker: Option<&str>) -> Option<Self> {
        use tauri::utils::config::BundleType;
        match bundle? {
            BundleType::Deb if marker.map(str::trim) == Some("pacman") => Some(Self::Pacman),
            BundleType::Deb => Some(Self::Deb),
            BundleType::AppImage => Some(Self::AppImage),
            BundleType::Nsis => Some(Self::Nsis),
            BundleType::Rpm => Some(Self::Rpm),
            _ => None,
        }
    }

    fn of_this_copy() -> Option<Self> {
        // The path at startup: after an upgrade from outside the app, the
        // system calls this same program "/usr/bin/kitsubi (deleted)".
        let packaged = tauri::utils::platform::current_exe().is_ok_and(|exe| exe == Path::new(PACKAGED_PROGRAM));
        let marker = if packaged { std::fs::read_to_string(PACKAGE_MARKER).ok() } else { None };
        Self::of(tauri::utils::platform::bundle_type(), marker.as_deref())
            .filter(|package| package.can_replace_itself(Path::new(IMAGE_BASED_SYSTEM).exists()))
    }

    /// On an image-based system (Silverblue) /usr is read-only: rpm would fail
    /// after asking for the password.
    pub fn can_replace_itself(self, image_based: bool) -> bool {
        !(image_based && self == Self::Rpm)
    }

    /// The manifest this copy reads. A pre-release has no .rpm and no Arch
    /// package: on that channel they would never hear of a stable version.
    pub fn manifest_url(self, channel: UpdateChannel) -> &'static str {
        match self {
            Self::Rpm | Self::Pacman => STABLE_MANIFEST_URL,
            Self::AppImage | Self::Deb | Self::Nsis => manifest_url(channel),
        }
    }

    /// The manifest key to ask for, where the plugin would not find it alone:
    /// it does not know pacman, and for an rpm missing from the manifest it
    /// would fall back to the AppImage and fail to install it.
    pub fn manifest_target(self) -> Option<String> {
        let kind = match self {
            Self::Rpm => "rpm",
            Self::Pacman => "pacman",
            Self::AppImage | Self::Deb | Self::Nsis => return None,
        };
        Some(format!("linux-{}-{kind}", std::env::consts::ARCH))
    }

    /// The command that installs a downloaded package as administrator, for
    /// the kinds the plugin does not install: program, arguments and the
    /// extension the file must have.
    pub fn install_command(self) -> Option<(&'static [&'static str], &'static str)> {
        match self {
            // The package carries no OpenPGP signature, which rpm 6 (Fedora 45)
            // asks for. Its minisign signature was checked before this.
            Self::Rpm => Some((&["rpm", "-U", "--nosignature"], "rpm")),
            Self::Pacman => Some((&["pacman", "-U", "--noconfirm"], "pkg.tar.zst")),
            Self::AppImage | Self::Deb | Self::Nsis => None,
        }
    }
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
        supported: Package::of_this_copy().is_some(),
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
    let package = Package::of_this_copy();
    let url: tauri::Url = package
        .map_or(manifest_url(info.channel), |package| package.manifest_url(info.channel))
        .parse()
        .map_err(|error| format!("{ERR_CHECK}: {error}"))?;
    let mut builder = app.updater_builder();
    if let Some(target) = package.and_then(Package::manifest_target) {
        builder = builder.target(target);
    }
    let updater = builder
        .endpoints(vec![url])
        .map_err(|error| format!("{ERR_CHECK}: {error}"))?
        .version_comparator(|current, release| is_newer(&current, &release.version))
        .timeout(CHECK_TIMEOUT)
        .build()
        .map_err(|error| format!("{ERR_CHECK}: {error}"))?;
    let update = match updater.check().await {
        // The release has no package of this kind: nothing to offer here.
        Err(tauri_plugin_updater::Error::TargetNotFound(_)) => None,
        other => other.map_err(|error| format!("{ERR_CHECK}: {error}"))?,
    };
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
    let Some(package) = Package::of_this_copy() else {
        return Err(ERR_UNSUPPORTED.into());
    };
    let Some(update) = state.pending.lock().clone() else {
        return Err(ERR_NOTHING_PENDING.into());
    };
    if state.installing.swap(true, Ordering::SeqCst) {
        return Err(ERR_BUSY.into());
    }
    let result = download_and_install(&app, package, &update, &on_event).await;
    state.installing.store(false, Ordering::SeqCst);
    if let Err(error) = &result {
        eprintln!("[updater] install of {} failed: {error}", update.version);
        return result;
    }
    // Linux: the package is in place (AppImage rewritten, or the package
    // manager done).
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
    package: Package,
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
    // The package manager through pkexec waits for the admin password: off the async workers.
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
        #[cfg(target_os = "linux")]
        if let Some((command, extension)) = package.install_command() {
            return install_as_admin(command, extension, &bytes);
        }
        #[cfg(not(target_os = "linux"))]
        let _ = package;
        update.install(bytes).map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| format!("{ERR_INSTALL}: {error}"))?
    .map_err(|error| format!("{ERR_INSTALL}: {error}"))
}

/// Writes the package in a folder only this user can open and gives it to the
/// package manager through pkexec, which asks for the password.
#[cfg(target_os = "linux")]
fn install_as_admin(command: &[&str], extension: &str, package: &[u8]) -> Result<(), String> {
    use std::os::unix::fs::DirBuilderExt;
    let folder = std::env::temp_dir().join(format!("kitsubi-update-{}", uuid::Uuid::new_v4()));
    // Fails if the name is taken: never somebody else's folder.
    std::fs::DirBuilder::new()
        .mode(0o700)
        .create(&folder)
        .map_err(|error| error.to_string())?;
    let result = (|| {
        let file = folder.join(format!("kitsubi.{extension}"));
        std::fs::write(&file, package).map_err(|error| error.to_string())?;
        let mut pkexec = std::process::Command::new("pkexec");
        pkexec.args(command).arg(&file).stdin(std::process::Stdio::null());
        thock_core::process::appimage::clean_std(&mut pkexec);
        let output = pkexec.output().map_err(|error| format!("pkexec: {error}"))?;
        install_outcome(command[0], output.status.code(), &String::from_utf8_lossy(&output.stderr))
    })();
    if let Err(error) = std::fs::remove_dir_all(&folder) {
        eprintln!("[updater] could not remove the downloaded package: {error}");
    }
    result
}

/// pkexec answers 126 when the password was refused or the dialog closed, 127
/// when it could not ask; any other code is the package manager's.
#[cfg(target_os = "linux")]
fn install_outcome(manager: &str, code: Option<i32>, stderr: &str) -> Result<(), String> {
    let details = stderr.trim();
    match code {
        Some(0) => Ok(()),
        Some(126) => Err("the administrator password was not given".into()),
        _ if details.is_empty() => Err(format!("{manager} did not install the package")),
        _ => Err(format!("{manager}: {details}")),
    }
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
    fn every_published_package_updates_itself() {
        assert_eq!(Package::of(Some(BundleType::AppImage), None), Some(Package::AppImage));
        assert_eq!(Package::of(Some(BundleType::Deb), None), Some(Package::Deb));
        assert_eq!(Package::of(Some(BundleType::Nsis), None), Some(Package::Nsis));
        assert_eq!(Package::of(Some(BundleType::Rpm), None), Some(Package::Rpm));
        assert_eq!(Package::of(Some(BundleType::Msi), None), None);
        assert_eq!(Package::of(Some(BundleType::App), None), None);
        assert_eq!(Package::of(None, None), None, "development builds never replace themselves");
    }

    #[test]
    fn the_arch_package_is_told_apart_from_the_deb_it_is_made_of() {
        assert_eq!(Package::of(Some(BundleType::Deb), Some("pacman\n")), Some(Package::Pacman));
        assert_eq!(Package::of(Some(BundleType::Deb), Some("something else")), Some(Package::Deb));
        // An AppImage opened on a system that also has the package.
        assert_eq!(Package::of(Some(BundleType::AppImage), Some("pacman")), Some(Package::AppImage));
        assert_eq!(Package::of(None, Some("pacman")), None);
    }

    #[test]
    fn rpm_and_pacman_read_the_stable_manifest_on_every_channel() {
        for package in [Package::Rpm, Package::Pacman] {
            assert_eq!(package.manifest_url(UpdateChannel::Prerelease), STABLE_MANIFEST_URL);
        }
        for package in [Package::AppImage, Package::Deb, Package::Nsis] {
            assert_eq!(package.manifest_url(UpdateChannel::Prerelease), PRERELEASE_MANIFEST_URL);
        }
    }

    #[test]
    fn an_rpm_does_not_replace_itself_on_an_image_based_system() {
        assert!(!Package::Rpm.can_replace_itself(true));
        assert!(Package::Rpm.can_replace_itself(false));
        assert!(Package::AppImage.can_replace_itself(true));
    }

    #[test]
    fn rpm_and_pacman_ask_for_their_own_package_and_never_the_appimage() {
        let arch = std::env::consts::ARCH;
        assert_eq!(Package::Rpm.manifest_target(), Some(format!("linux-{arch}-rpm")));
        assert_eq!(Package::Pacman.manifest_target(), Some(format!("linux-{arch}-pacman")));
        // The plugin finds these alone, and installs them.
        for package in [Package::AppImage, Package::Deb, Package::Nsis] {
            assert_eq!(package.manifest_target(), None);
            assert!(package.install_command().is_none());
        }
        for package in [Package::Rpm, Package::Pacman] {
            assert!(package.install_command().is_some(), "{package:?} is not installed by the plugin");
        }
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn a_failed_install_says_why() {
        assert_eq!(install_outcome("rpm", Some(0), "warning: something"), Ok(()));
        assert!(install_outcome("rpm", Some(126), "Request dismissed").unwrap_err().contains("password"));
        assert_eq!(install_outcome("pacman", Some(1), "error: no space\n").unwrap_err(), "pacman: error: no space");
        assert_eq!(install_outcome("rpm", None, "").unwrap_err(), "rpm did not install the package");
    }

    #[test]
    fn release_page_points_at_the_tag() {
        assert_eq!(
            release_page("0.2.0-rc.5"),
            "https://github.com/kitsubi-dev/kitsubi/releases/tag/v0.2.0-rc.5"
        );
        assert_eq!(release_page("v0.2.0"), "https://github.com/kitsubi-dev/kitsubi/releases/tag/v0.2.0");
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
