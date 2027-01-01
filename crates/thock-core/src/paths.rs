use std::path::{Path, PathBuf};

fn read_portable_app_home() -> Option<PathBuf> {
    let exe_dir = std::env::current_exe().ok()?.parent()?.to_path_buf();
    let path = exe_dir.join("portable-data.json");
    let text = std::fs::read_to_string(path).ok()?;
    let value: serde_json::Value = serde_json::from_str(&text).ok()?;
    let raw = value.get("appHome")?.as_str()?.trim();
    if raw.is_empty() {
        return None;
    }
    let path = PathBuf::from(raw);
    // A portable home must be absolute: a relative path would resolve against
    // whatever directory the process happened to launch from and scatter app
    // data across machines.
    if path.is_relative() {
        return None;
    }
    // It must also sit OUTSIDE the user's home directory: tauri.conf.json's
    // assetProtocol scope statically denies only `$HOME/.kitsubi`, so an
    // in-home portable dir (e.g. ~/portable-thock/data) would let webview JS
    // read provider API keys and session history through the asset: protocol.
    if path.starts_with(home_dir()) {
        return None;
    }
    Some(path)
}

/// Portable-mode home, resolved once: portable mode is decided at launch (the
/// pointer file sits next to the exe), and app_home() has ~40 callers —
/// several on per-IPC paths — so an uncached disk read + JSON parse on every
/// call is pure waste.
static PORTABLE_HOME: std::sync::LazyLock<Option<PathBuf>> =
    std::sync::LazyLock::new(read_portable_app_home);

/// Home dir without panicking: a headless/odd environment falls back to the
/// current directory so startup degrades instead of crashing.
///
/// Production resolves through `dirs` (Known Folder API on Windows). Tests
/// steer it through HOME / USERPROFILE instead, because `dirs` ignores the
/// environment on Windows and would read the real profile — the same split
/// `engine::fallback_home` uses.
pub fn home_dir() -> PathBuf {
    #[cfg(any(test, feature = "test-env"))]
    {
        if let Some(home) = std::env::var_os("HOME").filter(|v| !v.is_empty()) {
            return PathBuf::from(home);
        }
        #[cfg(windows)]
        if let Some(profile) = std::env::var_os("USERPROFILE").filter(|v| !v.is_empty()) {
            return PathBuf::from(profile);
        }
    }
    dirs::home_dir()
        .unwrap_or_else(|| std::env::current_dir().unwrap_or_else(|_| PathBuf::from(".")))
}

/// Serialize tests that steer process-global HOME / USERPROFILE (read by the
/// cfg(test) branch above): module-private locks would not exclude each other,
/// so every HOME-mutating test across the crates holds this one lock.
#[cfg(any(test, feature = "test-env"))]
pub static HOME_ENV_LOCK: parking_lot::Mutex<()> = parking_lot::Mutex::new(());

/// Application home directory: ~/.kitsubi/
pub fn app_home() -> PathBuf {
    if let Some(path) = PORTABLE_HOME.as_ref() {
        return path.clone();
    }
    home_dir().join(".kitsubi")
}

/// The empty folder where questions aside (`/btw`) run, away from the project.
/// What an engine stores there is in no list of chats.
pub fn aside_dir() -> PathBuf {
    app_home().join("aside")
}

pub fn is_aside(workspace: &std::path::Path) -> bool {
    let dir = aside_dir();
    workspace == dir
        || matches!((canonicalize_lenient(workspace), canonicalize_lenient(&dir)), (Ok(a), Ok(b)) if a == b)
}

pub fn config_path() -> PathBuf {
    app_home().join("config.json")
}

pub fn settings_path() -> PathBuf {
    app_home().join("settings.json")
}

pub fn db_path() -> PathBuf {
    app_home().join("app.db")
}

/// Directory containing the running executable (portable/program storage base).
pub fn program_dir() -> Result<PathBuf, String> {
    std::env::current_exe()
        .map_err(|error| format!("resolve current executable: {error}"))?
        .parent()
        .map(PathBuf::from)
        .ok_or_else(|| "current executable has no parent directory".to_string())
}

pub fn ensure_dirs() -> std::io::Result<()> {
    let home = app_home();
    std::fs::create_dir_all(&home)?;
    restrict_to_owner(&home);
    Ok(())
}

/// The app home holds API keys (config.json), access tokens (settings.json)
/// and session data. Older builds created it 0755 and wrote files 0644, so
/// any local user could read them; an owner-only directory closes that for
/// files written before atomic_write kept modes. Best effort: a directory we
/// do not own (or a filesystem without modes) is left as is.
fn restrict_to_owner(dir: &std::path::Path) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if let Ok(meta) = std::fs::metadata(dir) {
            if meta.permissions().mode() & 0o077 != 0 {
                let _ = std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700));
            }
        }
    }
    #[cfg(not(unix))]
    let _ = dir;
}

#[cfg(all(test, unix))]
mod owner_only_tests {
    use std::os::unix::fs::PermissionsExt;

    #[test]
    fn app_home_is_narrowed_to_its_owner() {
        let dir = std::env::temp_dir().join(format!("thock-home-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o755)).unwrap();
        super::restrict_to_owner(&dir);
        let mode = std::fs::metadata(&dir).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o700);
        let _ = std::fs::remove_dir_all(dir);
    }
}

/// Pasted clipboard images and picked attachments live here (engine/images.rs
/// of the app writes them; the engines read them back with confinement).
pub fn pasted_images_dir() -> PathBuf {
    app_home().join("pasted-images")
}

/// Startup cleanup that must not delay the first window: move `dir` aside with
/// one rename, then delete the detached copy on a background thread.
///
/// The rename is what keeps this race-free. Once it returns the original path
/// is gone, so anything a send or a paste writes afterwards goes into a freshly
/// created directory that the background delete never touches. Copies that an
/// earlier run detached but did not finish deleting (same parent, same prefix)
/// are deleted too. If the rename fails for a reason other than the directory
/// being absent, the directory is removed in place, as before.
///
/// Returns the background thread so tests can wait for it; callers at startup
/// drop it.
pub fn remove_dir_detached(dir: &Path) -> Option<std::thread::JoinHandle<()>> {
    let (Some(parent), Some(name)) = (dir.parent(), dir.file_name()) else {
        return None;
    };
    let prefix = format!(".{}.sweep-", name.to_string_lossy());
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_nanos())
        .unwrap_or_default();
    let detached = parent.join(format!("{prefix}{}-{stamp}", std::process::id()));
    match std::fs::rename(dir, &detached) {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => {
            eprintln!("[paths] could not detach {} ({error}); removing in place", dir.display());
            if let Err(error) = std::fs::remove_dir_all(dir) {
                eprintln!("[paths] failed to remove {}: {error}", dir.display());
            }
        }
    }
    let parent = parent.to_path_buf();
    let sweep = move || {
        let Ok(entries) = std::fs::read_dir(&parent) else {
            return;
        };
        for entry in entries.flatten() {
            if entry.file_name().to_string_lossy().starts_with(&prefix) {
                if let Err(error) = std::fs::remove_dir_all(entry.path()) {
                    eprintln!("[paths] failed to remove {}: {error}", entry.path().display());
                }
            }
        }
    };
    match std::thread::Builder::new()
        .name("thock-dir-sweep".into())
        .spawn(sweep)
    {
        Ok(handle) => Some(handle),
        // No thread: the detached copy stays until the next start sweeps it.
        Err(error) => {
            eprintln!("[paths] could not start the cleanup thread: {error}");
            None
        }
    }
}

#[cfg(test)]
mod remove_dir_detached_tests {
    use super::remove_dir_detached;

    fn scratch(tag: &str) -> std::path::PathBuf {
        let root = std::env::temp_dir().join(format!("thock-detach-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        root
    }

    fn leftovers(root: &std::path::Path, name: &str) -> Vec<String> {
        std::fs::read_dir(root)
            .unwrap()
            .flatten()
            .map(|entry| entry.file_name().to_string_lossy().into_owned())
            .filter(|entry| entry.starts_with(&format!(".{name}.sweep-")))
            .collect()
    }

    #[test]
    fn path_is_free_at_return_and_new_files_survive_the_background_delete() {
        let root = scratch("race");
        let dir = root.join("staging");
        std::fs::create_dir_all(dir.join("nested")).unwrap();
        std::fs::write(dir.join("nested").join("secret.json"), b"{}").unwrap();

        let handle = remove_dir_detached(&dir).expect("cleanup thread");
        // Gone from its path before the background delete has to finish.
        assert!(!dir.exists());
        // A send right after startup recreates the directory and writes into it.
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("fresh.json"), b"{}").unwrap();
        handle.join().unwrap();

        assert!(dir.join("fresh.json").exists(), "a file written after the sweep must survive");
        assert!(leftovers(&root, "staging").is_empty());
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn sweeps_copies_left_by_an_interrupted_run_and_tolerates_a_missing_dir() {
        let root = scratch("leftover");
        let stale = root.join(".pasted.sweep-1-2");
        std::fs::create_dir_all(&stale).unwrap();
        std::fs::write(stale.join("paste.png"), b"x").unwrap();
        // Another directory's detached copy is not ours to delete.
        let other = root.join(".other.sweep-1-2");
        std::fs::create_dir_all(&other).unwrap();

        remove_dir_detached(&root.join("pasted")).expect("cleanup thread").join().unwrap();

        assert!(leftovers(&root, "pasted").is_empty());
        assert!(other.exists());
        let _ = std::fs::remove_dir_all(root);
    }
}

/// Canonicalize a path that may not exist yet: resolve its nearest existing
/// ancestor and re-append the missing names (an agent's write target, and so
/// its grant request, can sit under directories nobody has created yet).
/// Only truly absent components are re-appended: a dangling symlink resolves
/// nowhere, and its lexical tail would escape the root being checked.
pub fn canonicalize_lenient(path: &Path) -> Result<PathBuf, String> {
    match std::fs::canonicalize(path) {
        Ok(resolved) => return Ok(resolved),
        Err(e)
            if e.kind() != std::io::ErrorKind::NotFound
                || std::fs::symlink_metadata(path).is_ok() =>
        {
            return Err(format!("cannot resolve {}: {e}", path.display()));
        }
        Err(_) => {}
    }
    let unresolved = || format!("cannot resolve {}", path.display());
    // `..` outside the verified prefix is not something we may reproduce
    // lexically: whether a hop over a missing directory still resolves
    // depends on the platform's path parser (Unix fails component-wise,
    // Windows' Win32 layer collapses `..` before touching the filesystem),
    // so the result would diverge per OS. Refuse instead of guessing.
    if path.components().any(|c| matches!(c, std::path::Component::ParentDir)) {
        return Err(unresolved());
    }
    // `file_name` is None for a trailing `..`, which cannot be resolved
    // lexically once the directory before it is missing.
    let name = path.file_name().ok_or_else(unresolved)?;
    let parent = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .ok_or_else(unresolved)?;
    Ok(canonicalize_lenient(parent)?.join(name))
}
