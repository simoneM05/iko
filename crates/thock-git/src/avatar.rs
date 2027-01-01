//! GitHub owner avatars for sidebar workspace rows, cached on disk.
//!
//! The webview used to point `<img>` at `https://github.com/<login>.png` on
//! every start, so each launch told GitHub which repositories were open. Now
//! the backend downloads each avatar once into `~/.kitsubi/cache/avatars/` and
//! hands the webview a `data:` URL; GitHub is contacted again only when the
//! cached file is missing (ticket #61).
//!
//! All of it can be turned off (#69): when the user switches off Settings →
//! General → Behavior → "Show GitHub avatars" (`githubAvatars`, on by
//! default), the command answers `None` without touching the network or the
//! cache, so a stale or remote client cannot make the app contact GitHub.

use std::path::{Path, PathBuf};
use std::time::Duration;

use base64::Engine as _;

/// Largest size GitHub's `.png` endpoint accepts.
const MAX_SIZE: u32 = 460;
/// An avatar at 460 px is well under this; anything bigger is not an avatar.
const MAX_BYTES: usize = 1024 * 1024;
const FETCH_TIMEOUT: Duration = Duration::from_secs(10);

/// `~/.kitsubi/cache/avatars/`.
pub fn avatar_cache_dir() -> PathBuf {
    thock_core::paths::app_home().join("cache").join("avatars")
}

/// GitHub logins: ASCII alphanumerics and single inner hyphens, at most 39
/// characters. Anything else is refused before it can shape a URL or a path.
fn valid_login(login: &str) -> bool {
    !login.is_empty()
        && login.len() <= 39
        && !login.starts_with('-')
        && !login.ends_with('-')
        && !login.contains("--")
        && login.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

fn clamp_size(size: u32) -> u32 {
    size.clamp(1, MAX_SIZE)
}

/// Logins are case-insensitive on GitHub: one file per account and size.
fn cache_file(dir: &Path, login: &str, size: u32) -> PathBuf {
    dir.join(format!("{}-{}.img", login.to_ascii_lowercase(), size))
}

fn avatar_url(login: &str, size: u32) -> String {
    format!("https://github.com/{login}.png?size={size}")
}

/// MIME type from the magic bytes; `None` for anything that is not a raster
/// image the webview can show (an HTML error page, an SVG, garbage).
fn image_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        Some("image/jpeg")
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some("image/gif")
    } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some("image/webp")
    } else {
        None
    }
}

fn data_url(bytes: &[u8]) -> Option<String> {
    let mime = image_mime(bytes)?;
    Some(format!(
        "data:{mime};base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    ))
}

/// Write through a temp file and a rename, so a crash or a concurrent reader
/// never sees half an image.
fn write_cache(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let tmp = path.with_extension(format!("tmp-{}", uuid::Uuid::new_v4()));
    std::fs::write(&tmp, bytes)?;
    std::fs::rename(&tmp, path).inspect_err(|_| {
        let _ = std::fs::remove_file(&tmp);
    })
}

/// Cached avatar as a `data:` URL. Reads `dir` first; only a missing (or
/// unreadable / corrupt) file calls `fetch`, whose bytes are validated and
/// stored before being returned. `None` keeps the row's folder glyph.
pub async fn cached_avatar<F, Fut>(dir: &Path, login: &str, size: u32, fetch: F) -> Option<String>
where
    F: FnOnce(String) -> Fut,
    Fut: std::future::Future<Output = Option<Vec<u8>>>,
{
    if !valid_login(login) {
        return None;
    }
    let size = clamp_size(size);
    let path = cache_file(dir, login, size);
    if let Ok(bytes) = tokio::fs::read(&path).await {
        if let Some(url) = data_url(&bytes) {
            return Some(url);
        }
    }
    let bytes = fetch(avatar_url(login, size)).await?;
    if bytes.len() > MAX_BYTES {
        return None;
    }
    let url = data_url(&bytes)?;
    let write_path = path.clone();
    let _ = thock_core::process::runtime_handle()
        .spawn_blocking(move || write_cache(&write_path, &bytes))
        .await;
    Some(url)
}

async fn fetch_avatar(url: String) -> Option<Vec<u8>> {
    let client = reqwest::Client::builder()
        .timeout(FETCH_TIMEOUT)
        .user_agent("thock")
        .build()
        .ok()?;
    let response = client.get(url).send().await.ok()?;
    if !response.status().is_success() {
        return None;
    }
    if response.content_length().is_some_and(|len| len > MAX_BYTES as u64) {
        return None;
    }
    let bytes = response.bytes().await.ok()?;
    Some(bytes.to_vec())
}

/// `cached_avatar` behind the user's switch: switched off, nothing is read
/// and `fetch` is never called, so the row keeps its folder glyph (#69).
pub async fn avatar_if_enabled<F, Fut>(
    enabled: bool,
    dir: &Path,
    login: &str,
    size: u32,
    fetch: F,
) -> Option<String>
where
    F: FnOnce(String) -> Fut,
    Fut: std::future::Future<Output = Option<Vec<u8>>>,
{
    if !enabled {
        return None;
    }
    cached_avatar(dir, login, size, fetch).await
}

/// The persisted switch, read fresh on every call so turning it off takes
/// effect at once. An unreadable settings file counts as off: when in doubt,
/// no request leaves.
async fn github_avatars_enabled() -> bool {
    thock_core::process::runtime_handle()
        .spawn_blocking(|| {
            thock_settings::settings::read_settings()
                .is_ok_and(|settings| settings.github_avatars_enabled())
        })
        .await
        .unwrap_or(false)
}

/// Sidebar avatar for a GitHub owner login, from the local cache when present.
/// `None` while the user has GitHub avatars switched off.
#[cfg_attr(feature = "tauri", tauri::command)]
pub async fn git_workspace_avatar(login: String, size: u32) -> Option<String> {
    let enabled = github_avatars_enabled().await;
    avatar_if_enabled(enabled, &avatar_cache_dir(), &login, size, fetch_avatar).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    const PNG: &[u8] = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR";

    fn temp_dir() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("thock-avatars-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn png_url() -> String {
        format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(PNG))
    }

    #[tokio::test]
    async fn downloads_once_then_serves_from_disk() {
        let dir = temp_dir();
        let calls = AtomicUsize::new(0);
        let fetch = |url: String| {
            calls.fetch_add(1, Ordering::SeqCst);
            assert_eq!(url, "https://github.com/Octo-Cat.png?size=40");
            async { Some(PNG.to_vec()) }
        };
        assert_eq!(cached_avatar(&dir, "Octo-Cat", 40, fetch).await, Some(png_url()));
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        assert_eq!(std::fs::read(dir.join("octo-cat-40.img")).unwrap(), PNG);

        // Second start: the file is there, GitHub is not asked.
        let offline = |_: String| async { panic!("must not fetch a cached avatar") };
        assert_eq!(cached_avatar(&dir, "octo-cat", 40, offline).await, Some(png_url()));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[tokio::test]
    async fn refetches_when_the_cached_file_is_missing_or_corrupt() {
        let dir = temp_dir();
        std::fs::write(dir.join("owner-40.img"), b"<html>rate limited</html>").unwrap();
        let calls = AtomicUsize::new(0);
        let fetch = |_: String| {
            calls.fetch_add(1, Ordering::SeqCst);
            async { Some(PNG.to_vec()) }
        };
        assert_eq!(cached_avatar(&dir, "owner", 40, fetch).await, Some(png_url()));
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        assert_eq!(std::fs::read(dir.join("owner-40.img")).unwrap(), PNG);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[tokio::test]
    async fn a_failed_or_non_image_download_caches_nothing() {
        let dir = temp_dir();
        assert_eq!(cached_avatar(&dir, "owner", 40, |_| async { None }).await, None);
        let html = |_: String| async { Some(b"<!doctype html>".to_vec()) };
        assert_eq!(cached_avatar(&dir, "owner", 40, html).await, None);
        let huge = |_: String| async { Some([PNG, &vec![0u8; MAX_BYTES]].concat()) };
        assert_eq!(cached_avatar(&dir, "owner", 40, huge).await, None);
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[tokio::test]
    async fn refuses_logins_that_could_shape_a_path_or_url() {
        let dir = temp_dir();
        for login in ["", "../etc", "a/b", "-lead", "trail-", "a--b", "x?size=1", &"a".repeat(40)] {
            let fetch = |_: String| async { panic!("invalid login {login:?} reached the network") };
            assert_eq!(cached_avatar(&dir, login, 40, fetch).await, None, "{login:?}");
        }
        let _ = std::fs::remove_dir_all(dir);
    }

    /// #69: with the switch off the command used to download from github.com
    /// anyway. Off now means no fetch and no cache read either, even when the
    /// file is still on disk from when it was on.
    #[tokio::test]
    async fn switched_off_neither_fetches_nor_reads_the_cache() {
        let dir = temp_dir();
        let offline = |_: String| async { panic!("GitHub contacted with avatars switched off") };
        assert_eq!(avatar_if_enabled(false, &dir, "owner", 40, offline).await, None);
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0, "nothing cached");

        std::fs::write(dir.join("owner-40.img"), PNG).unwrap();
        let offline = |_: String| async { panic!("GitHub contacted with avatars switched off") };
        assert_eq!(avatar_if_enabled(false, &dir, "owner", 40, offline).await, None);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[tokio::test]
    async fn switched_on_downloads_once_then_serves_the_cache() {
        let dir = temp_dir();
        let calls = AtomicUsize::new(0);
        let fetch = |_: String| {
            calls.fetch_add(1, Ordering::SeqCst);
            async { Some(PNG.to_vec()) }
        };
        assert_eq!(avatar_if_enabled(true, &dir, "owner", 40, fetch).await, Some(png_url()));
        let offline = |_: String| async { panic!("must not fetch a cached avatar") };
        assert_eq!(avatar_if_enabled(true, &dir, "owner", 40, offline).await, Some(png_url()));
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[tokio::test]
    async fn clamps_the_requested_size() {
        let dir = temp_dir();
        let fetch = |url: String| {
            assert_eq!(url, "https://github.com/owner.png?size=460");
            async { Some(PNG.to_vec()) }
        };
        assert!(cached_avatar(&dir, "owner", 5000, fetch).await.is_some());
        assert!(dir.join("owner-460.img").exists());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn recognises_raster_formats_only() {
        assert_eq!(image_mime(PNG), Some("image/png"));
        assert_eq!(image_mime(&[0xff, 0xd8, 0xff, 0xe0]), Some("image/jpeg"));
        assert_eq!(image_mime(b"GIF89a.."), Some("image/gif"));
        assert_eq!(image_mime(b"RIFF\0\0\0\0WEBPVP8 "), Some("image/webp"));
        assert_eq!(image_mime(b"<svg xmlns=\"http://www.w3.org/2000/svg\"/>"), None);
    }
}
