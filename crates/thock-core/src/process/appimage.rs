//! The environment for a program that is not part of the AppImage.
//!
//! An AppImage starts the app with its own libraries, modules and data in front
//! (`LD_LIBRARY_PATH`, `GIO_MODULE_DIR`, `XDG_DATA_DIRS`…). A program of the
//! system that inherits them may load the wrong library and fail, and so may
//! what it starts in turn, the browser first of all. `ARGV0` alone breaks every
//! command of a terminal: zsh gives it to them as their own name (#183).
//!
//! Every program Kitsubi starts goes through here: by [`super::login_path::apply`]
//! (so by `command_for_binary`), or by [`clean`] / [`clean_std`]. The app's own
//! binary, started again as a helper, finds its libraries by its RUNPATH.

use std::ffi::{OsStr, OsString};
use std::path::Path;

/// Names that only mean something inside the AppImage, or that its start
/// scripts set over whatever was there.
const OWN: [&str; 8] =
    ["APPDIR", "APPIMAGE", "ARGV0", "OWD", "GTK_THEME", "GTK_DATA_PREFIX", "GST_REGISTRY_REUSE_PLUGIN_SCANNER", "PYTHONDONTWRITEBYTECODE"];

/// The whole environment as [`outside_env`] leaves it, for a caller that hands
/// over a list of its own.
pub fn outside_vars() -> Vec<(OsString, OsString)> {
    let changed = outside_env();
    let same = std::env::vars_os().filter(|(name, _)| !changed.iter().any(|(other, _)| other == name));
    let given = changed.iter().filter_map(|(name, value)| Some((name.clone(), value.clone()?)));
    same.chain(given).collect()
}

/// [`outside_env`] on a child. Call before the caller's own `env`.
pub fn clean(command: &mut tokio::process::Command) {
    clean_std(command.as_std_mut());
}

/// [`clean`] for `std::process::Command`.
pub fn clean_std(command: &mut std::process::Command) {
    for (name, value) in outside_env() {
        match value {
            Some(value) => command.env(name, value),
            None => command.env_remove(name),
        };
    }
}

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
        // The GTK start script writes `<its own>/usr/share:/usr/share:<what was
        // there>`: that second entry is its own too, and would hide the order
        // the user has.
        let data = name == "XDG_DATA_DIRS";
        let added = |i: usize| data && i > 0 && parts[i] == Path::new("/usr/share") && mounted(&parts[i - 1], app_dir);
        let kept: Vec<_> = parts.iter().enumerate().filter(|(i, part)| !mounted(part, app_dir) && !added(*i)).map(|(_, part)| part).collect();
        if kept.len() == parts.len() {
            return None;
        }
        // The start scripts leave empty entries, which mean "this folder".
        let kept: Vec<_> = kept.into_iter().filter(|part| !part.as_os_str().is_empty()).collect();
        let value = (!kept.is_empty()).then(|| std::env::join_paths(kept).ok()).flatten();
        Some((name, value))
    })
    .collect()
}

/// Whether `path` is of this AppImage or of another one. An app that restarted
/// itself, after an update, still has the folder of the time before.
fn mounted(path: &Path, app_dir: &Path) -> bool {
    path.starts_with(app_dir)
        || app_dir
            .parent()
            .and_then(|parent| path.strip_prefix(parent).ok())
            .and_then(|rest| rest.components().next())
            .is_some_and(|first| first.as_os_str().to_string_lossy().starts_with(".mount_"))
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    /// Runs itself again as if from an AppImage, and there starts a program.
    #[test]
    fn a_program_started_from_an_appimage_gets_the_users_environment() {
        const INSIDE: &str = "KITSUBI_TEST_INSIDE_APPIMAGE";
        if std::env::var_os(INSIDE).is_some() {
            let mut command = std::process::Command::new("env");
            clean_std(&mut command);
            let given = command.env("LD_LIBRARY_PATH", "/asked/for").output().unwrap();
            println!("{}", String::from_utf8_lossy(&given.stdout));
            for (name, value) in outside_vars() {
                println!("listed {}={}", name.to_string_lossy(), value.to_string_lossy());
            }
            return;
        }
        let run = |appimage: bool| {
            let mut command = std::process::Command::new(std::env::current_exe().unwrap());
            command
                .args(["--exact", "--nocapture", "process::appimage::tests::a_program_started_from_an_appimage_gets_the_users_environment"])
                .env(INSIDE, "1")
                .env("APPDIR", "/tmp/.mount_Kitsubi")
                .env_remove("APPIMAGE")
                .env("ARGV0", "Kitsubi.AppImage")
                // Unset by the user: only what the start script writes.
                .env("XDG_DATA_DIRS", "/tmp/.mount_Kitsubi/usr/share:/usr/share:");
            if appimage {
                command.env("APPIMAGE", "/home/me/Kitsubi.AppImage");
            }
            String::from_utf8(command.output().unwrap().stdout).unwrap()
        };
        let inside = run(true);
        assert!(inside.contains("\nLD_LIBRARY_PATH=/asked/for"), "{inside}");
        for gone in ["ARGV0=", "APPDIR=", "XDG_DATA_DIRS="] {
            assert!(!inside.contains(gone), "{gone} {inside}");
        }
        // A folder set by someone else, with no AppImage: nothing is touched.
        assert!(run(false).contains("\nARGV0=Kitsubi.AppImage"));
    }

    #[test]
    fn only_what_the_appimage_added_goes() {
        let env = [
            ("LD_LIBRARY_PATH", "/tmp/.mount_Kitsubi/usr/lib:/tmp/.mount_Kitsubi/usr/lib64:/tmp/.mount_Before/usr/lib:"),
            ("XDG_DATA_DIRS", "/tmp/.mount_Kitsubi/usr/share:/usr/share:/tmp/.mount_Before/usr/share:/usr/share:/usr/local/share:/usr/share"),
            ("GIO_MODULE_DIR", "/tmp/.mount_Kitsubi/usr/lib/gio/modules"),
            ("APPDIR", "/tmp/.mount_Kitsubi"),
            ("APPIMAGE", "/home/me/Kitsubi.AppImage"),
            ("ARGV0", "Kitsubi.AppImage"),
            ("GTK_THEME", "Adwaita:dark"),
            ("PATH", "/home/me/bin:/tmp/.mount_Kitsubi/usr/bin:/usr/bin::/bin"),
            ("PYTHONHOME", "/tmp/.mount_Kitsubi/usr/"),
            ("OTHER", "/tmp/.mounted/lib"),
            ("TEXT", "a: b, see /tmp/.mount_Kitsubi"),
            ("LANG", "it_IT.UTF-8"),
        ];
        let env = env.iter().map(|(name, value)| (OsString::from(name), OsString::from(value)));
        let changed: Vec<_> = changes(env, OsStr::new("/tmp/.mount_Kitsubi"))
            .into_iter()
            .map(|(name, value)| (name.into_string().unwrap(), value.map(|value| value.into_string().unwrap())))
            .collect();
        let expected = [
            ("LD_LIBRARY_PATH", None),
            ("XDG_DATA_DIRS", Some("/usr/local/share:/usr/share")),
            ("GIO_MODULE_DIR", None),
            ("APPDIR", None),
            ("APPIMAGE", None),
            ("ARGV0", None),
            ("GTK_THEME", None),
            ("PATH", Some("/home/me/bin:/usr/bin:/bin")),
            ("PYTHONHOME", None),
        ];
        assert_eq!(changed, expected.map(|(name, value)| (name.to_string(), value.map(str::to_string))));
    }
}
