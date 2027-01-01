//! "Open Kitsubi when the computer starts" (Settings › General). Written only by
//! that switch, for the current user: on Linux an XDG autostart entry, on
//! Windows a value under HKCU's Run key. Nothing runs to read or write it.
//! Not routed to the web client: it is about this computer.

/// None where the app cannot do it: Settings then hides the row.
#[tauri::command]
pub fn autostart_get() -> Option<bool> {
    platform::get()
}

#[tauri::command(async)]
pub fn autostart_set(enabled: bool) -> Result<(), String> {
    platform::set(enabled)
}

#[cfg(target_os = "linux")]
mod platform {
    use std::path::{Path, PathBuf};

    const ENTRY: &str = "kitsubi.desktop";

    fn entry_path() -> Option<PathBuf> {
        Some(dirs::config_dir()?.join("autostart").join(ENTRY))
    }

    /// An AppImage runs from a mount that changes at every launch: the file
    /// the user keeps is in `APPIMAGE`.
    fn program() -> Result<PathBuf, String> {
        match std::env::var_os("APPIMAGE").map(PathBuf::from) {
            Some(path) if path.is_absolute() => Ok(path),
            _ => std::env::current_exe().map_err(|e| e.to_string()),
        }
    }

    /// Quoting of the Desktop Entry spec: the argument between double quotes,
    /// with `\`, `"`, `` ` `` and `$` escaped, then the backslashes again for
    /// the string value itself, and `%` doubled.
    pub(super) fn exec_line(program: &Path) -> Result<String, String> {
        let text = program
            .to_str()
            .filter(|text| !text.contains(['\n', '\r']))
            .ok_or_else(|| "the path of Kitsubi cannot be written in a desktop entry".to_string())?;
        let mut out = String::from("\"");
        for c in text.chars() {
            match c {
                '\\' => out.push_str("\\\\\\\\"),
                '"' | '`' | '$' => {
                    out.push_str("\\\\");
                    out.push(c);
                }
                '%' => out.push_str("%%"),
                _ => out.push(c),
            }
        }
        out.push('"');
        Ok(out)
    }

    /// The desktop's own settings turn an entry off by marking it.
    pub(super) fn is_on(entry: &str) -> bool {
        !entry.lines().map(str::trim).any(|line| {
            matches!(line, "Hidden=true" | "X-GNOME-Autostart-enabled=false")
        })
    }

    pub fn get() -> Option<bool> {
        let path = entry_path()?;
        Some(std::fs::read_to_string(path).is_ok_and(|entry| is_on(&entry)))
    }

    pub fn set(enabled: bool) -> Result<(), String> {
        let path = entry_path().ok_or("no configuration folder")?;
        if !enabled {
            return match std::fs::remove_file(&path) {
                Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
                _ => Ok(()),
            };
        }
        let entry = format!(
            "[Desktop Entry]\nType=Application\nName=Kitsubi\nExec={}\nTerminal=false\n",
            exec_line(&program()?)?
        );
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        std::fs::write(&path, entry).map_err(|e| e.to_string())
    }
}

#[cfg(windows)]
mod platform {
    use winreg::enums::{HKEY_CURRENT_USER, KEY_READ, KEY_WRITE};
    use winreg::RegKey;

    const RUN: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
    const NAME: &str = "Kitsubi";

    pub fn get() -> Option<bool> {
        let run = RegKey::predef(HKEY_CURRENT_USER).open_subkey_with_flags(RUN, KEY_READ);
        Some(run.is_ok_and(|key| key.get_value::<String, _>(NAME).is_ok()))
    }

    pub fn set(enabled: bool) -> Result<(), String> {
        let (run, _) = RegKey::predef(HKEY_CURRENT_USER)
            .create_subkey_with_flags(RUN, KEY_READ | KEY_WRITE)
            .map_err(|e| e.to_string())?;
        if enabled {
            let program = std::env::current_exe().map_err(|e| e.to_string())?;
            return run
                .set_value(NAME, &format!("\"{}\"", program.display()))
                .map_err(|e| e.to_string());
        }
        match run.delete_value(NAME) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
            _ => Ok(()),
        }
    }
}

#[cfg(not(any(target_os = "linux", windows)))]
mod platform {
    pub fn get() -> Option<bool> {
        None
    }

    pub fn set(_enabled: bool) -> Result<(), String> {
        Err("not available on this system".to_string())
    }
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::platform::{exec_line, is_on};
    use std::path::Path;

    #[test]
    fn exec_line_quotes_what_the_desktop_would_read_as_syntax() {
        assert_eq!(exec_line(Path::new("/usr/bin/kitsubi")).unwrap(), "\"/usr/bin/kitsubi\"");
        assert_eq!(
            exec_line(Path::new("/home/a b/50%/$x\"/kitsubi")).unwrap(),
            "\"/home/a b/50%%/\\\\$x\\\\\"/kitsubi\""
        );
        assert!(exec_line(Path::new("/tmp/a\nExec=evil")).is_err());
    }

    #[test]
    fn an_entry_turned_off_by_the_desktop_is_off() {
        assert!(is_on("[Desktop Entry]\nExec=kitsubi\n"));
        assert!(!is_on("[Desktop Entry]\nHidden=true\n"));
        assert!(!is_on("[Desktop Entry]\nX-GNOME-Autostart-enabled=false\n"));
    }
}
