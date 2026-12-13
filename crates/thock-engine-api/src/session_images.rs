//! Riferimenti alle immagini delle sessioni (`thock-image:<sha256>.<ext>`):
//! l'archivio è indirizzato per contenuto sotto `<app home>/session-images`.
//! La scrittura e le miniature stanno nella cronologia dell'app
//! (history/images.rs); qui la sola lettura, che serve anche ai motori quando
//! rimandano un messaggio con immagini.

use base64::Engine as _;
use std::path::PathBuf;

pub const PREFIX: &str = "thock-image:";
/// A data URL we could not turn into a reference. Keeping this marker lets the
/// UI show its usual unavailable-image chip instead of silently dropping a
/// message's only attachment.
pub const UNAVAILABLE: &str = "thock-image:unavailable";

pub const MAX_IMAGE_BYTES: usize = 8 * 1024 * 1024;
const MAX_EXT_LEN: usize = 8;
pub fn store_root() -> PathBuf {
    #[cfg(any(test, feature = "test-env"))]
    {
        std::env::temp_dir().join("thock-session-images-test")
    }
    #[cfg(not(any(test, feature = "test-env")))]
    {
        thock_core::paths::app_home().join("session-images")
    }
}

pub fn extension_mime(ext: &str) -> &'static str {
    match ext {
        "png" => "image/png",
        "jpg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "ico" => "image/x-icon",
        "svg" => "image/svg+xml",
        "avif" => "image/avif",
        "apng" => "image/apng",
        _ => "application/octet-stream",
    }
}

pub fn valid_hash(hash: &str) -> bool {
    hash.len() == 64
        && hash
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

pub fn valid_ext(ext: &str) -> bool {
    !ext.is_empty()
        && ext.len() <= MAX_EXT_LEN
        && ext.bytes().all(|byte| byte.is_ascii_alphanumeric())
}

/// Split a reference into its digest and extension without trusting either.
pub fn parse_ref(reference: &str) -> Option<(&str, &str)> {
    let rest = reference.strip_prefix(PREFIX)?;
    let (hash, ext) = rest.split_once('.')?;
    (valid_hash(hash) && valid_ext(ext)).then_some((hash, ext))
}

pub fn is_ref(value: &str) -> bool {
    value.starts_with(PREFIX)
}

pub fn resolve_path(reference: &str) -> Result<(PathBuf, &str), String> {
    if reference == UNAVAILABLE {
        return Err("session image is unavailable".to_string());
    }
    let (hash, ext) =
        parse_ref(reference).ok_or_else(|| "invalid session image reference".to_string())?;
    let path = store_root().join(format!("{hash}.{ext}"));
    let metadata =
        std::fs::metadata(&path).map_err(|_| "session image is unavailable".to_string())?;
    if !metadata.is_file() || metadata.len() == 0 || metadata.len() > MAX_IMAGE_BYTES as u64 {
        return Err("session image is unavailable".to_string());
    }
    Ok((path, ext))
}

/// Absolute path of the original image, for engines that accept image files
/// instead of base64 content blocks.
pub fn original_path(reference: &str) -> Result<PathBuf, String> {
    resolve_path(reference).map(|(path, _)| path)
}

/// Read the original bytes of a stored image for prompt delivery. A queued or
/// history message holds only the short reference after a restart, so resending
/// it must resolve the reference back into the bytes every engine expects.
pub fn load_original(reference: &str) -> Result<(String, String), String> {
    let (path, ext) = resolve_path(reference)?;
    let bytes = std::fs::read(&path).map_err(|_| "session image is unavailable".to_string())?;
    Ok((
        extension_mime(ext).to_string(),
        base64::engine::general_purpose::STANDARD.encode(bytes),
    ))
}

