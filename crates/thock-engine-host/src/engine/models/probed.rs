//! The last model list Claude and Grok gave when asked, kept across launches.
//!
//! Asking starts their CLI, which may use the network, so it happens only when
//! the user opens the model picker or presses refresh, never at
//! startup. In between the picker shows the remembered list.

use super::EngineModel;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

static LOCK: parking_lot::Mutex<()> = parking_lot::Mutex::new(());

fn file() -> PathBuf {
    crate::paths::app_home().join("cli-models.json")
}

pub(super) fn load(engine: &str) -> Vec<EngineModel> {
    let _guard = LOCK.lock();
    read(&file()).remove(engine).unwrap_or_default()
}

pub(super) fn store(engine: &str, models: &[EngineModel]) {
    let _guard = LOCK.lock();
    if let Err(error) = write(&file(), engine, models) {
        // The list just read is still shown; only the next launch misses it.
        eprintln!("[models] could not remember the {engine} model list: {error}");
    }
}

/// Missing or unreadable reads as "never asked": the next answer rewrites it.
fn read(path: &Path) -> BTreeMap<String, Vec<EngineModel>> {
    std::fs::read(path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

fn write(path: &Path, engine: &str, models: &[EngineModel]) -> std::io::Result<()> {
    let mut all = read(path);
    all.insert(engine.to_string(), models.to_vec());
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let staged = path.with_extension("json.tmp");
    std::fs::write(&staged, serde_json::to_vec(&all)?)?;
    std::fs::rename(&staged, path)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn model(id: &str) -> EngineModel {
        EngineModel {
            id: id.to_string(),
            name: Some(id.to_uppercase()),
            description: None,
            provider: "p".to_string(),
            context_window: Some(7),
        }
    }

    #[test]
    fn lists_are_kept_per_engine_and_survive_a_broken_file() {
        let dir = std::env::temp_dir().join(format!("thock-probed-{}", uuid::Uuid::new_v4()));
        let path = dir.join("cli-models.json");
        write(&path, "claude", &[model("a"), model("b")]).unwrap();
        write(&path, "grok", &[model("g")]).unwrap();
        write(&path, "claude", &[model("c")]).unwrap();
        let all = read(&path);
        assert_eq!(all["claude"].len(), 1);
        assert_eq!(all["claude"][0].name.as_deref(), Some("C"));
        assert_eq!(all["grok"][0].context_window, Some(7));
        std::fs::write(&path, "{broken").unwrap();
        assert!(read(&path).is_empty());
        write(&path, "grok", &[model("g")]).unwrap();
        assert_eq!(read(&path).len(), 1);
        std::fs::remove_dir_all(dir).ok();
    }
}
