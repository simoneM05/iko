//! Saves a text where the user says: a blank sheet, an exported file.
//!
//! The save dialog is opened here and not in the page: a path that comes from
//! the page is refused outside the projects, one the user has just picked in
//! the system's own dialog is their yes for that file. Desktop only, never on
//! the web dispatch.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use tauri_plugin_dialog::DialogExt;
use thock_core::paths::canonicalize_lenient;

use crate::files::{self, FileUse};

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedText {
    path: String,
    version: Option<String>,
}

/// None when the dialog was closed without choosing.
#[tauri::command]
pub async fn save_text_as(
    window: tauri::WebviewWindow,
    db: tauri::State<'_, Arc<crate::db::Db>>,
    content: String,
    title: String,
    name: String,
    folder: Option<String>,
) -> Result<Option<SavedText>, String> {
    let db = Arc::clone(db.inner());
    let mut dialog = window.dialog().file().set_parent(&window).set_title(title).set_file_name(name);
    if let Some(folder) = folder.map(PathBuf::from).filter(|folder| folder.is_dir()) {
        dialog = dialog.set_directory(folder);
    }
    let (sender, receiver) = tokio::sync::oneshot::channel();
    dialog.save_file(move |chosen| {
        let _ = sender.send(chosen);
    });
    let Some(chosen) = receiver.await.map_err(|_| "the save dialog was dropped".to_string())? else {
        return Ok(None);
    };
    let file = chosen.into_path().map_err(|e| e.to_string())?;
    thock_core::process::runtime_handle()
        .spawn_blocking(move || write_chosen(&file, &content, &db).map(Some))
        .await
        .map_err(|e| e.to_string())?
}

/// Outside the projects the window may go on reading and writing this one
/// file, until Kitsubi closes.
fn write_chosen(file: &Path, content: &str, db: &crate::db::Db) -> Result<SavedText, String> {
    let version = files::write_checked(file, content.as_bytes(), None)?;
    let path = file.to_string_lossy().into_owned();
    if files::ensure_registered(&path, db).is_err() {
        files::allow_file(canonicalize_lenient(file)?, FileUse::Saved);
    }
    Ok(SavedText { path, version })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_sheet_saved_outside_the_projects_opens_that_file_only() {
        let root = canonicalize_lenient(&std::env::temp_dir()).unwrap().join(format!("kitsubi-save-text-{}", uuid::Uuid::new_v4()));
        let project = root.join("project");
        std::fs::create_dir_all(&project).unwrap();
        let db = crate::db::Db::open_at(&root.join("test.db")).unwrap();
        files::grant_root_in(&db, &project.to_string_lossy()).unwrap();

        let inside = project.join("values.txt");
        let saved = write_chosen(&inside, "1\n2\n", &db).unwrap();
        assert_eq!(saved.path, inside.to_string_lossy());
        assert!(saved.version.is_some());
        assert_eq!(std::fs::read_to_string(&inside).unwrap(), "1\n2\n");
        assert!(!files::is_file_allowed(&inside, FileUse::Saved));

        let outside = root.join("values.txt");
        let beside = root.join("other.txt");
        std::fs::write(&beside, "x").unwrap();
        assert!(files::ensure_allowed(&outside.to_string_lossy(), &db).is_err());
        write_chosen(&outside, "3", &db).unwrap();
        assert!(files::ensure_allowed(&outside.to_string_lossy(), &db).is_ok());
        assert!(!files::is_file_allowed(&outside, FileUse::Open), "an agent still asks to show it");
        assert!(files::ensure_registered(&outside.to_string_lossy(), &db).is_err());
        assert!(files::only_looked_at(&outside.to_string_lossy(), &db), "the web is refused");
        assert!(files::ensure_allowed(&beside.to_string_lossy(), &db).is_err());
        let _ = std::fs::remove_dir_all(root);
    }
}
