//! Immagini incollate o scelte dall'utente (comandi Tauri, cartella
//! pasted-images). Le funzioni che i motori usano per mettere le immagini nel
//! prompt (`load_image`, `absolutize_image_path`, `*_prompt_with_images`…)
//! stanno in thock-engine-api::images e sono riesportate qui.
use base64::Engine as _;
use std::path::PathBuf;
#[cfg(test)]
use std::path::Path;
pub use thock_engine_api::images::*;
use thock_engine_api::images::{base64_fits_limit, MAX_PASTED_IMAGE_BYTES};
/// Pasted clipboard images arrive as bytes with no path; every engine consumes
/// real files (codex `-i`, kimi path injection, pi/omp `@file`), so persist
/// them under app home and hand back the absolute path. Mirrors the 8MB cap
/// `load_image` enforces on read.
const PASTED_IMAGE_EXTENSIONS: [&str; 5] = ["png", "jpg", "jpeg", "gif", "webp"];

pub(crate) use thock_core::paths::pasted_images_dir;

/// Persist validated image bytes under pasted-images with a UUID name.
fn store_image_bytes(bytes: &[u8], ext: &str) -> Result<String, String> {
    if bytes.is_empty() {
        return Err("empty image payload".to_string());
    }
    if bytes.len() > MAX_PASTED_IMAGE_BYTES {
        return Err("pasted image exceeds 8MB".to_string());
    }
    let dir = pasted_images_dir();
    std::fs::create_dir_all(&dir).map_err(|e| format!("create pasted image dir: {e}"))?;
    let path = dir.join(format!("paste-{}.{}", uuid::Uuid::new_v4(), ext));
    std::fs::write(&path, bytes).map_err(|e| format!("write pasted image: {e}"))?;
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
pub fn save_pasted_image(data_base64: String, extension: String) -> Result<String, String> {
    let ext = extension.trim().to_ascii_lowercase();
    if !PASTED_IMAGE_EXTENSIONS.contains(&ext.as_str()) {
        return Err(format!("unsupported image extension: {ext}"));
    }
    let clean: String = data_base64.chars().filter(|c| !c.is_whitespace()).collect();
    if !base64_fits_limit(clean.len()) {
        return Err("pasted image exceeds 8MB".to_string());
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(clean.as_bytes())
        .map_err(|_| "invalid base64 payload".to_string())?;
    store_image_bytes(&bytes, &ext)
}

/// Images the user picked via the system open dialog arrive as arbitrary
/// absolute paths; that explicit choice IS the authorization, so the source
/// needs no workspace confinement — but only a copy inside the sandbox is
/// handed back, keeping every downstream consumer confined.
#[tauri::command]
pub fn import_attachments(paths: Vec<String>) -> Result<Vec<String>, String> {
    let mut out = Vec::new();
    for raw in paths {
        let path = PathBuf::from(raw.trim());
        let ext = path
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if !PASTED_IMAGE_EXTENSIONS.contains(&ext.as_str()) {
            eprintln!(
                "[images] import skipped (bad extension): {}",
                path.display()
            );
            continue;
        }
        let result = std::fs::metadata(&path)
            .map_err(|e| format!("stat {}: {e}", path.display()))
            .and_then(|meta| {
                if meta.len() > MAX_PASTED_IMAGE_BYTES as u64 {
                    return Err(format!("{} exceeds 8MB", path.display()));
                }
                std::fs::read(&path).map_err(|e| format!("read {}: {e}", path.display()))
            })
            .and_then(|bytes| store_image_bytes(&bytes, &ext));
        match result {
            Ok(stored) => out.push(stored),
            Err(error) => eprintln!("[images] import skipped: {error}"),
        }
    }
    Ok(out)
}

/// Queued messages hold pasted-image paths, but the queue lives in memory
/// only, so nothing references these files after a restart: sweep the dir at
/// startup to keep app home from growing without bound.
pub fn sweep_pasted_images() {
    let dir = pasted_images_dir();
    if let Ok(entries) = std::fs::read_dir(&dir) {
        for entry in entries.flatten() {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;

    // 1x1 red PNG.
    const PNG_B64: &str = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

    #[test]
    fn round_trips_png_to_pasted_images_dir() {
        let path = save_pasted_image(PNG_B64.to_string(), "png".to_string()).unwrap();
        let written = std::fs::read(&path).unwrap();
        assert_eq!(
            written,
            base64::engine::general_purpose::STANDARD
                .decode(PNG_B64)
                .unwrap()
        );
        assert!(path.contains("pasted-images"));
        assert!(path.ends_with(".png"));
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn rejects_unknown_extension() {
        assert!(save_pasted_image(PNG_B64.to_string(), "exe".to_string()).is_err());
    }

    #[test]
    fn rejects_garbage_base64_and_empty_payload() {
        assert!(save_pasted_image("!!!not-base64!!!".to_string(), "png".to_string()).is_err());
        assert!(save_pasted_image(String::new(), "png".to_string()).is_err());
    }

    #[test]
    fn history_image_reference_is_resolved_for_resend() {
        let reference =
            crate::history::images::externalize(&format!("data:image/png;base64,{PNG_B64}"))
                .unwrap();
        assert!(crate::history::images::is_ref(&reference));

        let (mime, payload) = load_image(&reference, Path::new("/workspace")).unwrap();

        assert_eq!(mime, "image/png");
        assert_eq!(
            base64::engine::general_purpose::STANDARD
                .decode(payload)
                .unwrap(),
            base64::engine::general_purpose::STANDARD
                .decode(PNG_B64)
                .unwrap()
        );
        let path = absolutize_image_path(&reference, Path::new("/workspace"))
            .expect("path-based engines must receive the stored original");
        assert_eq!(
            std::fs::read(path).unwrap(),
            base64::engine::general_purpose::STANDARD
                .decode(PNG_B64)
                .unwrap()
        );
    }

    #[test]
    fn unavailable_history_image_reports_a_clear_error() {
        let error =
            load_image(crate::history::images::UNAVAILABLE, Path::new("/workspace")).unwrap_err();
        assert!(error.contains("unavailable"), "{error}");
        assert!(absolutize_image_path(
            crate::history::images::UNAVAILABLE,
            Path::new("/workspace")
        )
        .is_none());
    }

}

