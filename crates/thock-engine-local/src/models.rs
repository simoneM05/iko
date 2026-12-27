//! The catalogue: the `.gguf` files of the folder the user chose.

use std::path::{Path, PathBuf};

use thock_engine_api::models::EngineModel;

const MAX_DEPTH: usize = 4;
const MAX_MODELS: usize = 200;

/// One model on disk. A model split in several files is one entry, named after
/// its first part (the one `llama-server` wants).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ModelFile {
    /// Path relative to the models folder, with `/`: the id in the picker.
    pub id: String,
    pub name: String,
    pub path: PathBuf,
    /// All the parts together.
    pub bytes: u64,
}

/// `name-00001-of-00003` → (`name`, 1).
fn split_part(stem: &str) -> Option<(&str, u32)> {
    let (head, total) = stem.rsplit_once("-of-")?;
    let (name, part) = head.rsplit_once('-')?;
    let digits = |s: &str| s.len() == 5 && s.bytes().all(|b| b.is_ascii_digit());
    (digits(total) && digits(part)).then(|| (name, part.parse().unwrap_or(0)))
}

/// Files that go with a model but are not one (the eyes of a vision model).
fn is_companion(stem: &str) -> bool {
    stem.to_ascii_lowercase().starts_with("mmproj")
}

pub fn list_models(folder: &Path) -> Result<Vec<ModelFile>, String> {
    let mut files = Vec::new();
    walk(folder, 0, &mut files)
        .map_err(|e| format!("The models folder {} cannot be read: {e}", folder.display()))?;
    let mut models: Vec<ModelFile> = Vec::new();
    for (path, bytes) in &files {
        let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
            continue;
        };
        if is_companion(stem) {
            continue;
        }
        let (name, bytes) = match split_part(stem) {
            Some((name, 1)) => {
                let all = files
                    .iter()
                    .filter(|(other, _)| {
                        other.parent() == path.parent()
                            && other
                                .file_stem()
                                .and_then(|s| s.to_str())
                                .and_then(split_part)
                                .is_some_and(|(other, _)| other == name)
                    })
                    .map(|(_, bytes)| bytes)
                    .sum();
                (name, all)
            }
            Some(_) => continue,
            None => (stem, *bytes),
        };
        let Ok(relative) = path.strip_prefix(folder) else {
            continue;
        };
        let Some(parts) = relative
            .iter()
            .map(|part| part.to_str())
            .collect::<Option<Vec<_>>>()
        else {
            continue;
        };
        models.push(ModelFile {
            id: parts.join("/"),
            name: name.to_string(),
            path: path.clone(),
            bytes,
        });
    }
    models.sort_by_cached_key(|model| (model.name.to_lowercase(), model.id.clone()));
    models.truncate(MAX_MODELS);
    Ok(models)
}

fn walk(dir: &Path, depth: usize, out: &mut Vec<(PathBuf, u64)>) -> std::io::Result<()> {
    for entry in std::fs::read_dir(dir)?.flatten() {
        let path = entry.path();
        let Ok(kind) = entry.file_type() else { continue };
        if kind.is_dir() {
            if depth < MAX_DEPTH {
                // One unreadable subfolder must not hide the others.
                let _ = walk(&path, depth + 1, out);
            }
            continue;
        }
        let gguf = path
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|e| e.eq_ignore_ascii_case("gguf"));
        if !gguf {
            continue;
        }
        // Follows a link to a file: download tools keep models that way.
        if let Ok(meta) = std::fs::metadata(&path) {
            if meta.is_file() {
                out.push((path, meta.len()));
            }
        }
    }
    Ok(())
}

/// The model a turn runs on: only one the folder really holds, so an id can
/// never point somewhere else. No pick means the first of the list.
pub fn find_model(folder: &Path, id: Option<&str>) -> Result<ModelFile, String> {
    let models = list_models(folder)?;
    let found = match id.map(str::trim).filter(|id| !id.is_empty()) {
        Some(id) => models.into_iter().find(|model| model.id == id),
        None => models.into_iter().next(),
    };
    found.ok_or_else(|| match id {
        Some(id) => format!("The model {id} is no longer in {}", folder.display()),
        None => format!("There is no .gguf model in {}", folder.display()),
    })
}

pub fn catalog(folder: &Path) -> Result<Vec<EngineModel>, String> {
    let models = list_models(folder)?;
    if models.is_empty() {
        return Err(format!("There is no .gguf model in {}", folder.display()));
    }
    Ok(models
        .into_iter()
        .map(|model| EngineModel {
            description: Some(format!("{:.1} GB", model.bytes as f64 / 1e9)),
            id: model.id,
            name: Some(model.name),
            provider: crate::local::ENGINE_ID.to_string(),
            context_window: Some(crate::server::CONTEXT_TOKENS),
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(files: &[(&str, usize)]) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("local-models-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        for (name, size) in files {
            let path = dir.join(name);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, vec![0u8; *size]).unwrap();
        }
        dir
    }

    #[test]
    fn a_split_model_is_one_entry_and_companions_are_none() {
        let dir = folder(&[
            ("big/Q-00001-of-00002.gguf", 10),
            ("big/Q-00002-of-00002.gguf", 5),
            ("big/mmproj-Q.gguf", 3),
            ("small.GGUF", 2),
            ("notes.txt", 1),
        ]);
        let models = list_models(&dir).unwrap();
        let seen: Vec<_> = models.iter().map(|m| (m.id.as_str(), m.name.as_str(), m.bytes)).collect();
        assert_eq!(
            seen,
            [("big/Q-00001-of-00002.gguf", "Q", 15), ("small.GGUF", "small", 2)]
        );
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn an_id_outside_the_folder_is_never_a_model() {
        let dir = folder(&[("in/a.gguf", 1), ("b.gguf", 1)]);
        let inside = dir.join("in");
        assert!(find_model(&inside, Some("../b.gguf")).is_err());
        assert!(find_model(&inside, Some(dir.join("b.gguf").to_str().unwrap())).is_err());
        assert_eq!(find_model(&inside, None).unwrap().id, "a.gguf");
        std::fs::remove_dir_all(dir).unwrap();
    }
}
