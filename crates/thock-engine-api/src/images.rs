//! Immagini nel prompt dei motori: risoluzione di un riferimento (data URL,
//! percorso del workspace, immagine incollata, riferimento `thock-image:` della
//! cronologia) in base64 + mime con confinamento, e formati per ogni CLI.
use base64::Engine as _;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

/// Tetto delle immagini incollate e lette nel prompt (8MB).
pub const MAX_PASTED_IMAGE_BYTES: usize = 8 * 1024 * 1024;

/// Reject obviously-oversized base64 before spending CPU on the decode:
/// 8MB of binary is ~11.2MB of base64.
pub fn base64_fits_limit(clean_len: usize) -> bool {
    clean_len <= MAX_PASTED_IMAGE_BYTES / 3 * 4 + 8
}

/// Data URLs from transcripts are not always emitted by the same encoder:
/// browsers accept whitespace and omitted trailing padding, so accept both and
/// hand downstream consumers a canonical padded payload.
pub fn normalize_base64(payload: &str) -> Option<String> {
    let mut clean: String = payload.chars().filter(|c| !c.is_whitespace()).collect();
    let remainder = clean.len() % 4;
    if remainder == 1 {
        return None;
    }
    if remainder != 0 {
        clean.extend(std::iter::repeat('=').take(4 - remainder));
    }
    Some(clean)
}

/// Normalize an image reference to an absolute local path: trims, skips
/// `data:` URLs and empty refs (no file to reference), resolves externalized
/// history images to their stored original, strips a `file://` prefix, and
/// joins relative paths onto the workspace.
pub fn absolutize_image_path(raw: &str, workspace: &Path) -> Option<PathBuf> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.starts_with("data:") {
        return None;
    }
    if crate::session_images::is_ref(trimmed) {
        return crate::session_images::original_path(trimmed).ok();
    }
    let path = PathBuf::from(trimmed.trim_start_matches("file://"));
    Some(if path.is_absolute() {
        path
    } else {
        workspace.join(path)
    })
}

/// Resolve an image reference (data URL, absolute path, or workspace-relative
/// path) to a local file path plus its base64 payload and mime type.
pub fn load_image(
    raw: &str,
    workspace: &Path,
) -> Result<(String /*mime*/, String /*base64*/), String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("empty image reference".to_string());
    }
    if crate::session_images::is_ref(trimmed) {
        return crate::session_images::load_original(trimmed);
    }
    if let Some(rest) = trimmed.strip_prefix("data:") {
        let (meta, payload) = rest
            .split_once(',')
            .ok_or_else(|| "malformed data url".to_string())?;
        let mime = meta.strip_suffix(";base64").unwrap_or("image/png");
        let clean =
            normalize_base64(payload).ok_or_else(|| "invalid base64 payload".to_string())?;
        if clean.is_empty() {
            return Err("empty data url payload".to_string());
        }
        // Cheap gate before a multi-MB decode: validity only (the payload is
        // forwarded, not stored).
        if !base64_fits_limit(clean.len()) {
            return Err("image data url exceeds 8MB".to_string());
        }
        base64::engine::general_purpose::STANDARD
            .decode(clean.as_bytes())
            .map_err(|_| "invalid base64 payload".to_string())?;
        return Ok((mime.to_string(), clean));
    }
    let Some(path) = absolutize_image_path(trimmed, workspace) else {
        return Err("empty image reference".to_string());
    };
    // Confinement: only workspace files and sandboxed pasted images may be
    // read into a prompt — the refs arrive over IPC.
    let resolved = thock_core::paths::canonicalize_lenient(&path)?;
    let workspace_ok = thock_core::paths::canonicalize_lenient(workspace)
        .map(|root| resolved.starts_with(root))
        .unwrap_or(false);
    let pasted_ok = thock_core::paths::canonicalize_lenient(&thock_core::paths::pasted_images_dir())
        .map(|root| resolved.starts_with(root))
        .unwrap_or(false);
    if !workspace_ok && !pasted_ok {
        return Err(format!(
            "image is outside the workspace and pasted-images sandbox: {}",
            path.display()
        ));
    }
    let meta = std::fs::metadata(&resolved)
        .map_err(|e| format!("stat image {}: {e}", resolved.display()))?;
    if meta.len() > 8 * 1024 * 1024 {
        return Err(format!("image {} exceeds 8MB", resolved.display()));
    }
    let bytes =
        std::fs::read(&resolved).map_err(|e| format!("read image {}: {e}", resolved.display()))?;
    let mime = match resolved
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        _ => "image/png",
    };
    Ok((
        mime.to_string(),
        base64::engine::general_purpose::STANDARD.encode(bytes),
    ))
}

/// Claude stream-json stdin user message with image + text content blocks.
pub fn claude_stdin_message(
    prompt: &str,
    images: &[String],
    workspace: &Path,
) -> Result<String, String> {
    let mut content: Vec<Value> = Vec::new();
    for raw in images {
        let (mime, data) = load_image(raw, workspace)?;
        content.push(json!({
            "type": "image",
            "source": { "type": "base64", "media_type": mime, "data": data }
        }));
    }
    if !prompt.trim().is_empty() {
        content.push(json!({ "type": "text", "text": prompt }));
    }
    let message = json!({
        "type": "user",
        "message": { "role": "user", "content": content }
    });
    serde_json::to_string(&message).map_err(|e| e.to_string())
}

/// Kimi image injection: absolute path tags the CLI reads via ReadMediaFile.
/// Marker lets history parsing strip the instruction block.
pub const KIMI_IMAGE_MARKER: &str = "\n\n<!-- thock:kimi-image-attachments -->\n";

pub fn kimi_prompt_with_images(prompt: &str, images: &[String], workspace: &Path) -> String {
    let paths: Vec<PathBuf> = images
        .iter()
        .filter_map(|raw| absolutize_image_path(raw, workspace))
        .collect();
    if paths.is_empty() {
        return prompt.to_string();
    }
    let mut out = prompt.trim_end().to_string();
    out.push_str(KIMI_IMAGE_MARKER);
    out.push_str("The user attached the following image file(s). ");
    out.push_str("You MUST call ReadMediaFile on each path below before answering any question about visual content.\n");
    for (index, path) in paths.iter().enumerate() {
        out.push_str(&format!("{}. {}\n", index + 1, path.display()));
        out.push_str(&format!("<image path=\"{}\"></image>\n", path.display()));
    }
    out
}

/// MiniMax image injection: mcode's ACP advertises `promptCapabilities
/// .image: false` (live 0.5.1), so pictures travel as absolute paths the
/// agent reads with its own file tools. Marker lets history parsing strip
/// the instruction block.
pub const MINIMAX_IMAGE_MARKER: &str = "\n\n<!-- thock:minimax-image-attachments -->\n";

pub fn minimax_prompt_with_images(prompt: &str, images: &[String], workspace: &Path) -> String {
    let paths: Vec<PathBuf> = images
        .iter()
        .filter_map(|raw| absolutize_image_path(raw, workspace))
        .collect();
    if paths.is_empty() {
        return prompt.to_string();
    }
    let mut out = prompt.trim_end().to_string();
    out.push_str(MINIMAX_IMAGE_MARKER);
    out.push_str("The user attached the following image file(s). ");
    out.push_str("Read each path below with your file tools before answering any question about visual content.\n");
    for (index, path) in paths.iter().enumerate() {
        out.push_str(&format!("{}. {}\n", index + 1, path.display()));
        out.push_str(&format!("<image path=\"{}\"></image>\n", path.display()));
    }
    out
}

/// Antigravity image injection: absolute path tags the agent reads with its file tools.
/// Marker lets history parsing strip the instruction block.
pub const AGY_IMAGE_MARKER: &str = "\n\n<!-- thock:agy-image-attachments -->\n";

pub fn agy_prompt_with_images(prompt: &str, images: &[String], workspace: &Path) -> String {
    let paths: Vec<PathBuf> = images
        .iter()
        .filter_map(|raw| absolutize_image_path(raw, workspace))
        .collect();
    if paths.is_empty() {
        return prompt.to_string();
    }
    let mut out = prompt.trim_end().to_string();
    out.push_str(AGY_IMAGE_MARKER);
    out.push_str("The user attached the following image file(s). ");
    out.push_str("Read each path below with your read_file tool before answering any question about visual content.\n");
    for (index, path) in paths.iter().enumerate() {
        out.push_str(&format!("{}. {}\n", index + 1, path.display()));
        out.push_str(&format!("<image path=\"{}\"></image>\n", path.display()));
    }
    out
}

/// Grok ACP content blocks for `--prompt-file`; None when no images.
pub fn grok_prompt_json(
    prompt: &str,
    images: &[String],
    workspace: &Path,
) -> Result<Option<String>, String> {
    if images.iter().all(|i| i.trim().is_empty()) {
        return Ok(None);
    }
    let mut blocks: Vec<Value> = Vec::new();
    if !prompt.trim().is_empty() {
        blocks.push(json!({ "type": "text", "text": prompt }));
    }
    for raw in images {
        if raw.trim().is_empty() {
            continue;
        }
        let (mime, data) = load_image(raw, workspace)?;
        blocks.push(json!({ "type": "image", "mimeType": mime, "data": data }));
    }
    if blocks
        .iter()
        .all(|b| b.get("type").and_then(Value::as_str) != Some("text"))
    {
        blocks.insert(
            0,
            json!({ "type": "text", "text": "Please analyze the attached image(s)." }),
        );
    }
    serde_json::to_string(&blocks)
        .map(Some)
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    // 1x1 red PNG.
    const PNG_B64: &str = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

    #[test]
    fn data_url_accepts_wrapped_and_unpadded_base64() {
        let unpadded = PNG_B64.trim_end_matches('=');
        let wrapped = format!("{}\n  {}", &unpadded[..16], &unpadded[16..]);
        let url = format!("data:image/png;base64,{wrapped}");

        let (mime, payload) = load_image(&url, Path::new("/workspace")).unwrap();

        assert_eq!(mime, "image/png");
        assert_eq!(payload.len() % 4, 0);
        assert_eq!(
            base64::engine::general_purpose::STANDARD
                .decode(payload)
                .unwrap(),
            base64::engine::general_purpose::STANDARD
                .decode(PNG_B64)
                .unwrap()
        );
    }

    #[test]
    fn agy_prompt_with_images_injects_marker_and_paths() {
        let empty = agy_prompt_with_images("plain prompt", &[], Path::new("/workspace"));
        assert_eq!(empty, "plain prompt");

        let prompt = agy_prompt_with_images(
            "describe this",
            &["/tmp/test.png".to_string(), "img.jpg".to_string()],
            Path::new("/workspace"),
        );
        assert!(prompt.starts_with("describe this\n\n<!-- thock:agy-image-attachments -->\n"));
        assert!(prompt.contains("<image path=\"/tmp/test.png\"></image>"));
        let joined = Path::new("/workspace").join("img.jpg");
        assert!(prompt.contains(&format!("<image path=\"{}\"></image>", joined.display())));
    }
}
