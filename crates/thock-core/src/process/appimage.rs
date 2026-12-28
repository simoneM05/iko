//! The environment for a program that is not part of the AppImage.
//!
//! An AppImage starts the app with its own libraries, modules and data in front
//! (`LD_LIBRARY_PATH`, `GIO_MODULE_DIR`, `XDG_DATA_DIRS`…). A program of the
//! system that inherits them may load the wrong library and fail, and so may
//! what it starts in turn, the browser first of all.

use std::ffi::{OsStr, OsString};
use std::path::Path;

/// Names that only mean something inside the AppImage.
const OWN: [&str; 4] = ["APPDIR", "APPIMAGE", "ARGV0", "OWD"];

/// What to change for such a program: the new value, or None to leave the
/// variable out. Empty when the app does not run from an AppImage.
pub fn outside_env() -> Vec<(OsString, Option<OsString>)> {
    match std::env::var_os("APPDIR").filter(|dir| Path::new(dir).is_absolute() && std::env::var_os("APPIMAGE").is_some()) {
        Some(dir) => changes(std::env::vars_os(), &dir),
        None => Vec::new(),
    }
}

fn changes(env: impl Iterator<Item = (OsString, OsString)>, app_dir: &OsStr) -> Vec<(OsString, Option<OsString>)> {
    let app_dir = Path::new(app_dir);
    env.filter_map(|(name, value)| {
        if OWN.iter().any(|own| name == *own) {
            return Some((name, None));
        }
        let parts: Vec<_> = std::env::split_paths(&value).collect();
        let kept: Vec<_> = parts.iter().filter(|part| !part.starts_with(app_dir)).collect();
        if kept.len() == parts.len() {
            return None;
        }
        // Nothing but empty pieces left: an empty entry means "this folder".
        let value = kept.iter().any(|part| !part.as_os_str().is_empty()).then(|| std::env::join_paths(kept).ok()).flatten();
        Some((name, value))
    })
    .collect()
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    #[test]
    fn only_what_the_appimage_added_goes() {
        let env = [
            ("LD_LIBRARY_PATH", "/tmp/.mount_Iko/usr/lib:/tmp/.mount_Iko/usr/lib64:"),
            ("XDG_DATA_DIRS", "/tmp/.mount_Iko/usr/share:/usr/local/share:/usr/share"),
            ("GIO_MODULE_DIR", "/tmp/.mount_Iko/usr/lib/gio/modules"),
            ("APPDIR", "/tmp/.mount_Iko"),
            ("APPIMAGE", "/home/me/Iko.AppImage"),
            ("PATH", "/usr/bin:/bin"),
            ("OTHER", "/tmp/.mount_Iko2/lib"),
            ("LANG", "it_IT.UTF-8"),
        ];
        let env = env.iter().map(|(name, value)| (OsString::from(name), OsString::from(value)));
        let changed: Vec<_> = changes(env, OsStr::new("/tmp/.mount_Iko"))
            .into_iter()
            .map(|(name, value)| (name.into_string().unwrap(), value.map(|value| value.into_string().unwrap())))
            .collect();
        let expected = [
            ("LD_LIBRARY_PATH", None),
            ("XDG_DATA_DIRS", Some("/usr/local/share:/usr/share")),
            ("GIO_MODULE_DIR", None),
            ("APPDIR", None),
            ("APPIMAGE", None),
        ];
        assert_eq!(changed, expected.map(|(name, value)| (name.to_string(), value.map(str::to_string))));
    }
}
