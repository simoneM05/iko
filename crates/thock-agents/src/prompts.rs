use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
#[cfg(feature = "tauri")]
use std::sync::Arc;

/// Custom prompts for the composer `!` picker (ported from
/// desktop-cc-gui's prompts.rs, re-rooted: workspace scope now lives at
/// `<workspace>/.kitsubi/prompts/*.md` and global scope at
/// `~/.kitsubi/prompts/*.md`, next to the rest of this app's state).
/// Each prompt is a markdown file whose optional `---` frontmatter carries
/// `description` / `argument-hint`; the file stem is the prompt name and the
/// absolute path round-trips through the frontend as the update/delete key.

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CustomPromptEntry {
    /// File stem (`plan.md` → `plan`).
    pub name: String,
    /// Absolute file path; the frontend sends it back as `promptPath`.
    pub path: String,
    pub description: Option<String>,
    pub argument_hint: Option<String>,
    /// Markdown body without the frontmatter block.
    pub content: String,
    /// "workspace" or "global".
    pub scope: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PromptsDirs {
    pub workspace: String,
    pub global: String,
}

/// Partial edits for prompts_update: absent keys keep the stored value,
/// `Some("")` on description/argumentHint clears it.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PromptUpdates {
    pub name: Option<String>,
    pub description: Option<String>,
    pub argument_hint: Option<String>,
    pub content: Option<String>,
}

fn workspace_prompts_dir(root: &Path) -> PathBuf {
    root.join(".kitsubi").join("prompts")
}

fn global_prompts_dir() -> PathBuf {
    crate::paths::app_home().join("prompts")
}

/// Both scopes' directories for a workspace root, workspace first. The
/// workspace root itself must pass the same workspace/grant check the
/// file commands use, so a web client cannot point `path` at an arbitrary
/// directory.
fn prompt_roots(path: &str, db: &crate::db::Db) -> Result<Vec<(PathBuf, &'static str)>, String> {
    let root = crate::files::ensure_allowed(path, db)?;
    Ok(vec![
        (workspace_prompts_dir(&root), "workspace"),
        (global_prompts_dir(), "global"),
    ])
}

/// Every prompt_path mutation must resolve to a file inside one of the two
/// scope directories — canonicalized on both sides so `..` segments and
/// symlinked parents cannot escape.
fn ensure_within_roots(path: &Path, roots: &[(PathBuf, &'static str)]) -> Result<(), String> {
    let canonical = path
        .canonicalize()
        .map_err(|_| "Invalid prompt path.".to_string())?;
    for (root, _) in roots {
        if let Ok(canonical_root) = root.canonicalize() {
            if canonical.starts_with(&canonical_root) {
                return Ok(());
            }
        }
    }
    Err("Prompt path is not within allowed directories.".to_string())
}

fn scope_of(path: &Path, roots: &[(PathBuf, &'static str)]) -> Option<&'static str> {
    for (root, scope) in roots {
        if path.starts_with(root) {
            return Some(scope);
        }
    }
    None
}

#[cfg(unix)]
fn is_cross_device_error(err: &std::io::Error) -> bool {
    err.raw_os_error() == Some(libc::EXDEV)
}

#[cfg(not(unix))]
fn is_cross_device_error(_err: &std::io::Error) -> bool {
    false
}

fn move_file(src: &Path, dest: &Path) -> Result<(), String> {
    match fs::rename(src, dest) {
        Ok(()) => Ok(()),
        Err(err) if is_cross_device_error(&err) => {
            fs::copy(src, dest).map_err(|err| err.to_string())?;
            fs::remove_file(src).map_err(|err| err.to_string())
        }
        Err(err) => Err(err.to_string()),
    }
}

/// The lines between the `---` fences and the body after them. Unterminated
/// frontmatter means the file has none and everything is body.
fn split_frontmatter(content: &str) -> Option<(Vec<&str>, &str)> {
    let mut segments = content.split_inclusive('\n');
    let first = segments.next()?;
    if first.trim() != "---" {
        return None;
    }
    let mut lines = Vec::new();
    let mut consumed = first.len();
    for segment in segments {
        consumed += segment.len();
        if segment.trim() == "---" {
            return Some((lines, &content[consumed..]));
        }
        lines.push(segment.trim_end_matches(['\r', '\n']));
    }
    None
}

#[derive(Clone, Copy, PartialEq)]
enum Meta {
    Description,
    ArgumentHint,
}

/// Same keys and quote stripping as the `/` picker, plus the `\"` that
/// `meta_line` writes: without undoing it, every save would add a backslash.
fn read_meta(line: &str) -> Option<(Meta, Option<String>)> {
    let trimmed = line.trim();
    if trimmed.starts_with('#') {
        return None;
    }
    let (key, raw) = trimmed.split_once(':')?;
    let key = match key.trim().to_ascii_lowercase().as_str() {
        "description" => Meta::Description,
        "argument-hint" | "argument_hint" | "argumenthint" => Meta::ArgumentHint,
        _ => return None,
    };
    let value = crate::slash_commands::sanitize_meta_value(raw);
    let quoted = raw.trim().starts_with('"');
    Some((key, value.map(|value| if quoted { value.replace("\\\"", "\"") } else { value })))
}

fn meta_line(key: Meta, value: &str) -> String {
    let name = match key {
        Meta::Description => "description",
        Meta::ArgumentHint => "argument-hint",
    };
    format!("{name}: \"{}\"", value.replace('"', "\\\""))
}

/// The last non-empty value of a key wins, as in the `/` picker.
fn meta_value(lines: &[&str], wanted: Meta) -> Option<String> {
    lines
        .iter()
        .filter_map(|line| read_meta(line))
        .filter(|(key, _)| *key == wanted)
        .filter_map(|(_, value)| value)
        .next_back()
}

fn parse_frontmatter(content: &str) -> (Option<String>, Option<String>, String) {
    match split_frontmatter(content) {
        Some((lines, body)) => (
            meta_value(&lines, Meta::Description),
            meta_value(&lines, Meta::ArgumentHint),
            body.to_string(),
        ),
        None => (None, None, content.to_string()),
    }
}

/// One line, trimmed; empty means absent.
fn clean_meta(value: Option<&str>) -> Option<String> {
    let value = value?.split_whitespace().collect::<Vec<_>>().join(" ");
    (!value.is_empty()).then_some(value)
}

/// The file's text. `existing` are the frontmatter lines already there: a line
/// is touched only when its value changed, so keys and comments this app does
/// not know stay in the file.
fn build_prompt_contents(
    existing: &[&str],
    description: Option<&str>,
    argument_hint: Option<&str>,
    content: &str,
) -> String {
    let mut lines: Vec<String> = existing.iter().map(|line| line.to_string()).collect();
    for (key, value) in [(Meta::Description, description), (Meta::ArgumentHint, argument_hint)] {
        let value = clean_meta(value);
        if meta_value(existing, key) == value {
            continue;
        }
        let is_key = |line: &String| read_meta(line).is_some_and(|(found, _)| found == key);
        let at = lines.iter().position(is_key).unwrap_or(match key {
            Meta::Description => 0,
            Meta::ArgumentHint => lines
                .iter()
                .position(|line| read_meta(line).is_some_and(|(found, _)| found == Meta::Description))
                .map_or(0, |index| index + 1),
        });
        lines.retain(|line| !is_key(line));
        if let Some(value) = value {
            lines.insert(at.min(lines.len()), meta_line(key, &value));
        }
    }
    // A body that opens with its own `---` block would be read back as
    // frontmatter and lost: it gets an empty one in front.
    if lines.is_empty() && split_frontmatter(content).is_none() {
        return content.to_string();
    }
    let mut output = String::from("---\n");
    for line in &lines {
        output.push_str(line);
        output.push('\n');
    }
    output.push_str("---\n");
    output.push_str(content);
    output
}

/// Write-then-rename, so a crash or a full disk never leaves half a prompt.
/// The file keeps its permissions: a project's prompts may be shared.
fn write_prompt(target: &Path, text: &str) -> Result<(), String> {
    let dir = target.parent().ok_or("Unable to resolve prompt directory.".to_string())?;
    let staged = dir.join(format!(".{}.tmp", uuid::Uuid::new_v4().simple()));
    let result = fs::write(&staged, text)
        .and_then(|()| match fs::metadata(target) {
            Ok(meta) => fs::set_permissions(&staged, meta.permissions()),
            Err(_) => Ok(()),
        })
        .and_then(|()| fs::rename(&staged, target));
    if result.is_err() {
        let _ = fs::remove_file(&staged);
    }
    result.map_err(|err| err.to_string())
}

/// Prompt names become file stems, so whitespace and path separators are
/// rejected up front.
fn sanitize_prompt_name(name: &str) -> Result<String, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("Prompt name is required.".to_string());
    }
    if trimmed.chars().any(|ch| ch.is_whitespace()) {
        return Err("Prompt name cannot include whitespace.".to_string());
    }
    if trimmed.contains('/') || trimmed.contains('\\') {
        return Err("Prompt name cannot include path separators.".to_string());
    }
    // Windows would refuse them, or hide the text in an alternate stream.
    if cfg!(windows) && trimmed.contains([':', '*', '?', '"', '<', '>', '|']) {
        return Err("Prompt name has characters a file cannot have.".to_string());
    }
    Ok(trimmed.to_string())
}

fn read_prompt_entry(path: &Path, scope: &str) -> Option<CustomPromptEntry> {
    let name = path.file_stem()?.to_str()?.to_string();
    let raw = fs::read_to_string(path).ok()?;
    let (description, argument_hint, body) = parse_frontmatter(&raw);
    Some(CustomPromptEntry {
        name,
        path: path.to_string_lossy().to_string(),
        description,
        argument_hint,
        content: body,
        scope: scope.to_string(),
    })
}

fn discover_prompts_in(dir: &Path, scope: &str) -> Vec<CustomPromptEntry> {
    let mut out: Vec<CustomPromptEntry> = Vec::new();
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(_) => return out,
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let is_file = fs::metadata(&path).map(|m| m.is_file()).unwrap_or(false);
        let is_md = path
            .extension()
            .and_then(|s| s.to_str())
            .map(|ext| ext.eq_ignore_ascii_case("md"))
            .unwrap_or(false);
        if !is_file || !is_md {
            continue;
        }
        if let Some(entry) = read_prompt_entry(&path, scope) {
            out.push(entry);
        }
    }
    out.sort_by(|a, b| a.name.cmp(&b.name));
    out
}

pub fn prompts_list_blocking(db: &crate::db::Db, path: &str) -> Result<Vec<CustomPromptEntry>, String> {
    let roots = prompt_roots(path, db)?;
    let mut out = Vec::new();
    for (dir, scope) in &roots {
        // Reading never creates the folder: Settings lists every project.
        // Workspace entries come first; both lists are name-sorted.
        out.extend(discover_prompts_in(dir, scope));
    }
    Ok(out)
}

pub fn prompts_dirs_blocking(db: &crate::db::Db, path: &str) -> Result<PromptsDirs, String> {
    let roots = prompt_roots(path, db)?;
    for (dir, _) in &roots {
        fs::create_dir_all(dir).map_err(|err| err.to_string())?;
    }
    Ok(PromptsDirs {
        workspace: roots[0].0.to_string_lossy().to_string(),
        global: roots[1].0.to_string_lossy().to_string(),
    })
}

#[allow(clippy::too_many_arguments)]
pub fn prompts_create_blocking(
    db: &crate::db::Db,
    path: &str,
    scope: &str,
    name: &str,
    description: Option<String>,
    argument_hint: Option<String>,
    content: String,
) -> Result<CustomPromptEntry, String> {
    let name = sanitize_prompt_name(name)?;
    let roots = prompt_roots(path, db)?;
    let Some((dir, scope)) = roots.iter().find(|(_, s)| *s == scope) else {
        return Err("Invalid scope.".to_string());
    };
    fs::create_dir_all(dir).map_err(|err| err.to_string())?;
    let target = dir.join(format!("{name}.md"));
    if target.exists() {
        return Err("Prompt already exists.".to_string());
    }
    let body = build_prompt_contents(&[], description.as_deref(), argument_hint.as_deref(), &content);
    write_prompt(&target, &body)?;
    Ok(CustomPromptEntry {
        name,
        path: target.to_string_lossy().to_string(),
        description: clean_meta(description.as_deref()),
        argument_hint: clean_meta(argument_hint.as_deref()),
        content,
        scope: scope.to_string(),
    })
}

pub fn prompts_update_blocking(
    db: &crate::db::Db,
    path: &str,
    prompt_path: &str,
    updates: PromptUpdates,
) -> Result<CustomPromptEntry, String> {
    let roots = prompt_roots(path, db)?;
    let target = PathBuf::from(prompt_path);
    if !target.exists() {
        return Err("Prompt not found.".to_string());
    }
    ensure_within_roots(&target, &roots)?;
    let scope = scope_of(&target, &roots)
        .ok_or("Prompt path is not within allowed directories.".to_string())?;
    update_prompt_file(&target, scope, updates)
}

/// Absent keys keep the stored value; `Some("")` clears a meta field. The text
/// is saved under the old name first and only then renamed, so a rename that
/// fails never costs an edit and never leaves two files.
fn update_prompt_file(
    target: &Path,
    scope: &str,
    updates: PromptUpdates,
) -> Result<CustomPromptEntry, String> {
    let raw = fs::read_to_string(target).map_err(|err| err.to_string())?;
    let (lines, old_body) = split_frontmatter(&raw).unwrap_or((Vec::new(), raw.as_str()));
    let old_name = target
        .file_stem()
        .and_then(|value| value.to_str())
        .ok_or("Invalid prompt path.".to_string())?
        .to_string();
    let name = match updates.name {
        Some(name) => sanitize_prompt_name(&name)?,
        None => old_name.clone(),
    };
    let description = match updates.description {
        Some(value) => clean_meta(Some(&value)),
        None => meta_value(&lines, Meta::Description),
    };
    let argument_hint = match updates.argument_hint {
        Some(value) => clean_meta(Some(&value)),
        None => meta_value(&lines, Meta::ArgumentHint),
    };
    let content = updates.content.unwrap_or_else(|| old_body.to_string());

    let next_path = if name == old_name {
        target.to_path_buf()
    } else {
        target.with_file_name(format!("{name}.md"))
    };
    if next_path != target && next_path.exists() {
        // Where case does not count, "Plan" -> "plan" finds the file itself.
        let same = next_path.canonicalize().ok() == target.canonicalize().ok();
        if !same {
            return Err("Prompt with that name already exists.".to_string());
        }
    }
    let text = build_prompt_contents(&lines, description.as_deref(), argument_hint.as_deref(), &content);
    if text != raw {
        write_prompt(target, &text)?;
    }
    if next_path != target {
        fs::rename(target, &next_path).map_err(|err| err.to_string())?;
    }
    Ok(CustomPromptEntry {
        name,
        path: next_path.to_string_lossy().to_string(),
        description,
        argument_hint,
        content,
        scope: scope.to_string(),
    })
}

pub fn prompts_delete_blocking(
    db: &crate::db::Db,
    path: &str,
    prompt_path: &str,
) -> Result<bool, String> {
    let roots = prompt_roots(path, db)?;
    let target = PathBuf::from(prompt_path);
    if !target.exists() {
        return Ok(false);
    }
    ensure_within_roots(&target, &roots)?;
    fs::remove_file(&target).map_err(|err| err.to_string())?;
    Ok(true)
}

pub fn prompts_move_blocking(
    db: &crate::db::Db,
    path: &str,
    prompt_path: &str,
    scope: &str,
) -> Result<CustomPromptEntry, String> {
    let roots = prompt_roots(path, db)?;
    let target = PathBuf::from(prompt_path);
    if !target.exists() {
        return Err("Prompt not found.".to_string());
    }
    ensure_within_roots(&target, &roots)?;
    let file_name = target
        .file_name()
        .and_then(|value| value.to_str())
        .ok_or("Invalid prompt path.".to_string())?;
    let Some((dest_dir, dest_scope)) = roots.iter().find(|(_, s)| *s == scope) else {
        return Err("Invalid scope.".to_string());
    };
    let next_path = dest_dir.join(file_name);
    if next_path == target {
        return Err("Prompt is already in that scope.".to_string());
    }
    if next_path.exists() {
        return Err("Prompt with that name already exists.".to_string());
    }
    fs::create_dir_all(dest_dir).map_err(|err| err.to_string())?;
    move_file(&target, &next_path)?;
    read_prompt_entry(&next_path, dest_scope).ok_or("Moved prompt could not be read.".to_string())
}

#[cfg(feature = "tauri")]
#[tauri::command]
pub async fn prompts_list(
    db: tauri::State<'_, Arc<crate::db::Db>>,
    path: String,
) -> Result<Vec<CustomPromptEntry>, String> {
    let db = Arc::clone(db.inner());
    thock_core::process::runtime_handle().spawn_blocking(move || prompts_list_blocking(&db, &path))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(feature = "tauri")]
#[tauri::command]
pub async fn prompts_dirs(
    db: tauri::State<'_, Arc<crate::db::Db>>,
    path: String,
) -> Result<PromptsDirs, String> {
    let db = Arc::clone(db.inner());
    thock_core::process::runtime_handle().spawn_blocking(move || prompts_dirs_blocking(&db, &path))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(feature = "tauri")]
#[tauri::command]
pub async fn prompts_create(
    db: tauri::State<'_, Arc<crate::db::Db>>,
    path: String,
    scope: String,
    name: String,
    description: Option<String>,
    argument_hint: Option<String>,
    content: String,
) -> Result<CustomPromptEntry, String> {
    let db = Arc::clone(db.inner());
    thock_core::process::runtime_handle().spawn_blocking(move || {
        prompts_create_blocking(
            &db,
            &path,
            &scope,
            &name,
            description,
            argument_hint,
            content,
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(feature = "tauri")]
#[tauri::command]
pub async fn prompts_update(
    db: tauri::State<'_, Arc<crate::db::Db>>,
    path: String,
    prompt_path: String,
    updates: PromptUpdates,
) -> Result<CustomPromptEntry, String> {
    let db = Arc::clone(db.inner());
    thock_core::process::runtime_handle().spawn_blocking(move || {
        prompts_update_blocking(&db, &path, &prompt_path, updates)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(feature = "tauri")]
#[tauri::command]
pub async fn prompts_delete(
    db: tauri::State<'_, Arc<crate::db::Db>>,
    path: String,
    prompt_path: String,
) -> Result<bool, String> {
    let db = Arc::clone(db.inner());
    thock_core::process::runtime_handle().spawn_blocking(move || prompts_delete_blocking(&db, &path, &prompt_path))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(feature = "tauri")]
#[tauri::command]
pub async fn prompts_move(
    db: tauri::State<'_, Arc<crate::db::Db>>,
    path: String,
    prompt_path: String,
    scope: String,
) -> Result<CustomPromptEntry, String> {
    let db = Arc::clone(db.inner());
    thock_core::process::runtime_handle().spawn_blocking(move || {
        prompts_move_blocking(&db, &path, &prompt_path, &scope)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    // The workspace/global split is exercised through the raw helpers with
    // scratch dirs; prompt_roots' ensure_allowed check needs a live Db and
    // is covered by the desktop smoke path instead.

    fn scratch_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("thock-prompts-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn scratch_roots(name: &str) -> (PathBuf, Vec<(PathBuf, &'static str)>) {
        let root = scratch_dir(name);
        let roots = vec![
            (workspace_prompts_dir(&root), "workspace"),
            (root.join("global"), "global"),
        ];
        for (dir, _) in &roots {
            fs::create_dir_all(dir).unwrap();
        }
        (root, roots)
    }

    #[test]
    fn frontmatter_parsing() {
        let (description, hint, body) = parse_frontmatter(
            "---\ndescription: \"Planning workflow\"\nargument-hint: [target]\n---\nBody\n",
        );
        assert_eq!(description.as_deref(), Some("Planning workflow"));
        assert_eq!(hint.as_deref(), Some("[target]"));
        assert_eq!(body, "Body\n");

        // No fence → whole file is body.
        let (description, hint, body) = parse_frontmatter("plain body\n");
        assert_eq!(description, None);
        assert_eq!(hint, None);
        assert_eq!(body, "plain body\n");

        // Unterminated fence → treated as body, meta discarded.
        let (description, _, body) = parse_frontmatter("---\ndescription: x\nnever closed\n");
        assert_eq!(description, None);
        assert_eq!(body, "---\ndescription: x\nnever closed\n");
    }

    #[test]
    fn prompt_name_validation() {
        assert!(sanitize_prompt_name("  ").is_err());
        assert!(sanitize_prompt_name("has space").is_err());
        assert!(sanitize_prompt_name("a/b").is_err());
        assert!(sanitize_prompt_name("a\\b").is_err());
        assert_eq!(sanitize_prompt_name(" plan ").unwrap(), "plan");
    }

    #[test]
    fn create_list_update_delete_move_round_trip() {
        let (_root, roots) = scratch_roots("roundtrip");
        let workspace_dir = roots[0].0.clone();
        let global_dir = roots[1].0.clone();

        // create (through the same helpers the command uses)
        let name = sanitize_prompt_name("plan").unwrap();
        let target = workspace_dir.join(format!("{name}.md"));
        let body = build_prompt_contents(&[], Some("Plan"), Some("[t]"), "Body\n");
        fs::write(&target, body).unwrap();

        let entries = discover_prompts_in(&workspace_dir, "workspace");
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].name, "plan");
        assert_eq!(entries[0].description.as_deref(), Some("Plan"));
        assert_eq!(entries[0].argument_hint.as_deref(), Some("[t]"));
        assert_eq!(entries[0].content, "Body\n");

        let entry = update_prompt_file(
            &target,
            "workspace",
            PromptUpdates {
                name: Some("plan-v2".into()),
                description: Some(String::new()),
                argument_hint: Some(String::new()),
                content: Some("New body\n".into()),
            },
        )
        .unwrap();
        assert!(!target.exists());
        let renamed = workspace_dir.join("plan-v2.md");
        assert_eq!(PathBuf::from(&entry.path), renamed);
        let entry = read_prompt_entry(&renamed, "workspace").unwrap();
        assert_eq!(entry.name, "plan-v2");
        assert_eq!(entry.description, None);
        assert_eq!(entry.content, "New body\n");

        // move to global
        let dest = global_dir.join("plan-v2.md");
        move_file(&renamed, &dest).unwrap();
        assert!(!renamed.exists());
        let entry = read_prompt_entry(&dest, "global").unwrap();
        assert_eq!(entry.scope, "global");
        assert_eq!(entry.content, "New body\n");

        // delete
        fs::remove_file(&dest).unwrap();
        assert!(discover_prompts_in(&global_dir, "global").is_empty());
    }

    fn updates() -> PromptUpdates {
        PromptUpdates { name: None, description: None, argument_hint: None, content: None }
    }

    #[test]
    fn what_is_written_is_what_is_read_back() {
        let dir = scratch_dir("roundtrip-text");
        let file = dir.join("p.md");
        let metas = [None, Some("plain"), Some("say \"hi\""), Some("\"all quoted\""), Some("ends with \\"), Some("a: b # c")];
        let bodies = ["", "Body\n", "no newline", "---\nnot: ours\n---\nrest", "---\nnever closed", "\r\nwin\r\n"];
        for description in metas {
            for hint in metas {
                for body in bodies {
                    fs::write(&file, build_prompt_contents(&[], description, hint, body)).unwrap();
                    // Twice: a save of what was read must not change it.
                    for _ in 0..2 {
                        let entry = read_prompt_entry(&file, "global").unwrap();
                        assert_eq!(entry.description.as_deref(), description);
                        assert_eq!(entry.argument_hint.as_deref(), hint);
                        assert_eq!(entry.content, body);
                        update_prompt_file(
                            &file,
                            "global",
                            PromptUpdates {
                                description: Some(entry.description.unwrap_or_default()),
                                argument_hint: Some(entry.argument_hint.unwrap_or_default()),
                                content: Some(entry.content),
                                name: None,
                            },
                        )
                        .unwrap();
                    }
                }
            }
        }
    }

    #[test]
    fn unknown_frontmatter_and_the_text_survive_edits_and_renames() {
        let dir = scratch_dir("keep");
        let file = dir.join("old.md");
        let raw = "---\n# mine\nmodel: opus\ndescription: Old\ntags:\n  - a\n---\nBody\n";
        fs::write(&file, raw).unwrap();
        let entry = update_prompt_file(&file, "global", PromptUpdates { name: Some("new".into()), ..updates() }).unwrap();
        assert_eq!(fs::read_to_string(&entry.path).unwrap(), raw);
        assert!(!file.exists());

        let file = PathBuf::from(entry.path);
        update_prompt_file(
            &file,
            "global",
            PromptUpdates { description: Some("New".into()), argument_hint: Some("[x]".into()), ..updates() },
        )
        .unwrap();
        assert_eq!(
            fs::read_to_string(&file).unwrap(),
            "---\n# mine\nmodel: opus\ndescription: \"New\"\nargument-hint: \"[x]\"\ntags:\n  - a\n---\nBody\n"
        );
    }

    #[test]
    fn a_taken_name_changes_neither_file() {
        let dir = scratch_dir("taken");
        fs::write(dir.join("a.md"), "A").unwrap();
        fs::write(dir.join("b.md"), "B").unwrap();
        let taken = update_prompt_file(
            &dir.join("a.md"),
            "global",
            PromptUpdates { name: Some("b".into()), content: Some("A2".into()), ..updates() },
        );
        assert!(taken.is_err_and(|err| err.contains("already exists")));
        assert_eq!(fs::read_to_string(dir.join("a.md")).unwrap(), "A");
        assert_eq!(fs::read_to_string(dir.join("b.md")).unwrap(), "B");
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 2);
    }

    #[cfg(unix)]
    #[test]
    fn a_save_keeps_the_permissions_and_a_failed_one_keeps_the_file() {
        use std::os::unix::fs::PermissionsExt;
        let dir = scratch_dir("perms");
        let file = dir.join("p.md");
        fs::write(&file, "one").unwrap();
        fs::set_permissions(&file, fs::Permissions::from_mode(0o664)).unwrap();
        update_prompt_file(&file, "global", PromptUpdates { content: Some("two".into()), ..updates() }).unwrap();
        assert_eq!(fs::metadata(&file).unwrap().permissions().mode() & 0o777, 0o664);

        // The name is too long for the file system: the text is saved anyway.
        let long = "x".repeat(300);
        assert!(update_prompt_file(
            &file,
            "global",
            PromptUpdates { name: Some(long), content: Some("three".into()), ..updates() },
        )
        .is_err());
        assert_eq!(fs::read_to_string(&file).unwrap(), "three");
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
    }

    #[test]
    fn rejects_paths_outside_prompt_roots() {
        let (root, roots) = scratch_roots("escape");
        let outside = root.join("outside.md");
        fs::write(&outside, "not a prompt").unwrap();
        assert!(ensure_within_roots(&outside, &roots).is_err());

        // `..` escaping the prompts dir is rejected after canonicalization.
        let escape = roots[0].0.join("..").join("outside.md");
        assert!(ensure_within_roots(&escape, &roots).is_err());

        // A real prompt inside the workspace dir passes.
        let inside = roots[0].0.join("ok.md");
        fs::write(&inside, "body").unwrap();
        assert!(ensure_within_roots(&inside, &roots).is_ok());
    }
}
