//! Files of the desktop companion: one small JSON per companion in
//! `companions/` under the app home. A companion is data only, names and
//! numbers; the frontend checks every field (`packages/pet`, format.ts). Here
//! the file itself is guarded: its name, its size, that it is a plain file,
//! that it holds a JSON object.
//!
//! A file named like a built-in model is the user's edited copy of it.

use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::settings::{atomic_write, valid_companion_id};

/// Same cap as `MAX_COMPANION_BYTES` in format.ts: a real file is under 1 KB.
const MAX_BYTES: u64 = 64 * 1024;
const MAX_FILES: usize = 40;

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct CompanionFile {
    pub id: String,
    pub text: String,
}

fn folder() -> PathBuf {
    crate::paths::app_home().join("companions")
}

fn file_in(dir: &Path, id: &str) -> Result<PathBuf, String> {
    if !valid_companion_id(id) {
        return Err("invalid companion id".to_string());
    }
    Ok(dir.join(format!("{id}.json")))
}

fn check_text(text: &str) -> Result<(), String> {
    if text.len() as u64 > MAX_BYTES {
        return Err(format!("companion file exceeds {MAX_BYTES} bytes"));
    }
    let value: serde_json::Value =
        serde_json::from_str(text).map_err(|e| format!("companion file is not JSON: {e}"))?;
    if !value.is_object() {
        return Err("companion file is not a JSON object".to_string());
    }
    Ok(())
}

/// Reads at most the cap: the size is not trusted from the metadata alone, the
/// file may grow in between.
fn read_capped(path: &Path) -> Result<String, String> {
    let mut text = String::new();
    fs::File::open(path)
        .map_err(|e| format!("open {}: {e}", path.display()))?
        .take(MAX_BYTES + 1)
        .read_to_string(&mut text)
        .map_err(|e| format!("read {}: {e}", path.display()))?;
    if text.len() as u64 > MAX_BYTES {
        return Err(format!("{} exceeds {MAX_BYTES} bytes", path.display()));
    }
    Ok(text)
}

/// A link could point anywhere: only plain files are read or replaced.
fn is_plain_file(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|meta| meta.file_type().is_file())
}

fn list_in(dir: &Path) -> Result<Vec<CompanionFile>, String> {
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(format!("read {}: {error}", dir.display())),
    };
    let mut ids: Vec<String> = entries
        .flatten()
        .filter(|entry| is_plain_file(&entry.path()))
        .filter_map(|entry| entry.file_name().to_str()?.strip_suffix(".json").map(str::to_string))
        .filter(|id| valid_companion_id(id))
        .collect();
    ids.sort();
    ids.truncate(MAX_FILES);
    let mut files = Vec::with_capacity(ids.len());
    for id in ids {
        // One broken file must not hide the others.
        match read_capped(&file_in(dir, &id)?).and_then(|text| check_text(&text).map(|()| text)) {
            Ok(text) => files.push(CompanionFile { id, text }),
            Err(error) => eprintln!("[companion] skipped {id}: {error}"),
        }
    }
    Ok(files)
}

fn save_in(dir: &Path, id: &str, text: &str) -> Result<(), String> {
    let path = file_in(dir, id)?;
    check_text(text)?;
    fs::create_dir_all(dir).map_err(|e| format!("create {}: {e}", dir.display()))?;
    if fs::symlink_metadata(&path).is_ok() {
        if !is_plain_file(&path) {
            return Err(format!("{} is not a plain file", path.display()));
        }
    } else {
        let count = fs::read_dir(dir).map(|entries| entries.count()).unwrap_or(0);
        if count >= MAX_FILES {
            return Err(format!("no more than {MAX_FILES} companions"));
        }
    }
    atomic_write(&path, text)
}

fn delete_in(dir: &Path, id: &str) -> Result<(), String> {
    let path = file_in(dir, id)?;
    match fs::remove_file(&path) {
        Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
            Err(format!("delete {}: {error}", path.display()))
        }
        _ => Ok(()),
    }
}

fn is_json(path: &Path) -> bool {
    path.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("json"))
}

fn import_from(path: &Path) -> Result<String, String> {
    if !path.is_absolute() || !is_json(path) || !path.is_file() {
        return Err("not a .json file".to_string());
    }
    read_capped(path)
}

fn export_to(path: &Path, text: &str) -> Result<(), String> {
    if !path.is_absolute() {
        return Err("not an absolute path".to_string());
    }
    check_text(text)?;
    if is_json(path) {
        return atomic_write(path, text);
    }
    // The dialog asked about the name as typed, not about the one with the
    // extension: never replace that file silently.
    let mut name = path.file_name().ok_or("no file name")?.to_os_string();
    name.push(".json");
    let path = path.with_file_name(name);
    if fs::symlink_metadata(&path).is_ok() {
        return Err(format!("{} already exists", path.display()));
    }
    atomic_write(&path, text)
}

#[tauri::command(async)]
pub fn companion_list() -> Result<Vec<CompanionFile>, String> {
    list_in(&folder())
}

#[tauri::command(async)]
pub fn companion_save(id: String, text: String) -> Result<(), String> {
    save_in(&folder(), &id, &text)
}

#[tauri::command(async)]
pub fn companion_delete(id: String) -> Result<(), String> {
    delete_in(&folder(), &id)
}

/// Reads the file the user picked in the native dialog. Its text goes to the
/// frontend, which says in words what is wrong with it.
#[tauri::command(async)]
pub fn companion_import(path: String) -> Result<String, String> {
    import_from(Path::new(&path))
}

/// Writes a companion where the user chose in the native save dialog.
#[tauri::command(async)]
pub fn companion_export(path: String, text: String) -> Result<(), String> {
    export_to(Path::new(&path), &text)
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Scratch(PathBuf);

    impl Scratch {
        fn new() -> Self {
            let dir = std::env::temp_dir().join(format!("thock-companion-{}", uuid::Uuid::new_v4()));
            fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }
    }

    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    const TEXT: &str = r#"{"shape":{"body":"robot"}}"#;

    #[test]
    fn files_round_trip_and_a_second_delete_is_fine() {
        let scratch = Scratch::new();
        let dir = scratch.0.join("companions");
        assert_eq!(list_in(&dir).unwrap(), Vec::new());
        save_in(&dir, "c-1", TEXT).unwrap();
        save_in(&dir, "c-1", r#"{"name":"b"}"#).unwrap();
        assert_eq!(
            list_in(&dir).unwrap(),
            vec![CompanionFile { id: "c-1".into(), text: r#"{"name":"b"}"#.into() }]
        );
        delete_in(&dir, "c-1").unwrap();
        delete_in(&dir, "c-1").unwrap();
        assert!(list_in(&dir).unwrap().is_empty());
    }

    #[test]
    fn a_name_never_leaves_the_folder() {
        let scratch = Scratch::new();
        for id in ["../settings", "a/b", "a\\b", "c.d", "..", "", "x", "-ab", "Ab", "é1"] {
            assert!(save_in(&scratch.0, id, TEXT).is_err(), "{id:?}");
            assert!(delete_in(&scratch.0, id).is_err(), "{id:?}");
        }
        assert_eq!(fs::read_dir(&scratch.0).unwrap().count(), 0);
    }

    #[test]
    fn only_small_json_objects_are_kept() {
        let scratch = Scratch::new();
        let large = format!(r#"{{"name":"{}"}}"#, "a".repeat(MAX_BYTES as usize));
        for text in ["", "[]", "\"a\"", "{", large.as_str()] {
            assert!(save_in(&scratch.0, "c-1", text).is_err());
        }
        // Files that arrived some other way are skipped, not fatal.
        fs::write(scratch.0.join("c-2.json"), "{").unwrap();
        fs::write(scratch.0.join("c-3.json"), &large).unwrap();
        fs::write(scratch.0.join("Not An Id.json"), TEXT).unwrap();
        save_in(&scratch.0, "c-4", TEXT).unwrap();
        let ids: Vec<String> = list_in(&scratch.0).unwrap().into_iter().map(|file| file.id).collect();
        assert_eq!(ids, ["c-4"]);
    }

    #[test]
    fn the_folder_has_a_limit_but_existing_files_can_still_change() {
        let scratch = Scratch::new();
        for n in 0..MAX_FILES {
            save_in(&scratch.0, &format!("c-{n}"), TEXT).unwrap();
        }
        assert!(save_in(&scratch.0, "one-more", TEXT).is_err());
        save_in(&scratch.0, "c-0", r#"{"name":"b"}"#).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn links_are_neither_read_nor_written_through() {
        let scratch = Scratch::new();
        let secret = scratch.0.join("secret");
        fs::write(&secret, TEXT).unwrap();
        let dir = scratch.0.join("companions");
        fs::create_dir_all(&dir).unwrap();
        std::os::unix::fs::symlink(&secret, dir.join("c-1.json")).unwrap();
        assert!(list_in(&dir).unwrap().is_empty());
        assert!(save_in(&dir, "c-1", r#"{"name":"b"}"#).is_err());
        assert_eq!(fs::read_to_string(&secret).unwrap(), TEXT);
    }

    #[test]
    fn import_and_export_only_touch_json_files() {
        let scratch = Scratch::new();
        let other = scratch.0.join("notes.txt");
        fs::write(&other, TEXT).unwrap();
        assert!(import_from(&other).is_err());
        assert!(import_from(Path::new("robot.json")).is_err());
        assert!(import_from(&scratch.0.join("missing.json")).is_err());

        let target = scratch.0.join("robot.json");
        export_to(&target, TEXT).unwrap();
        assert_eq!(import_from(&target).unwrap(), TEXT);
        assert!(export_to(&target, "not json").is_err());
        // Typed without the extension: added, but never over another file.
        assert!(export_to(&scratch.0.join("robot"), r#"{"name":"b"}"#).is_err());
        export_to(&scratch.0.join("other"), TEXT).unwrap();
        assert_eq!(fs::read_to_string(scratch.0.join("other.json")).unwrap(), TEXT);
        assert_eq!(import_from(&target).unwrap(), TEXT);
    }
}
