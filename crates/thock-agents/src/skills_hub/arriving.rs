//! Claude Code's side of the Skills page: the skills nobody installed by hand
//! (bundled with the CLI, synced from the claude.ai account, shipped by
//! plugins), how often each skill was used, and what is switched off.
//!
//! Switching writes the keys Claude Code documents for the user's
//! `settings.json` (code.claude.com/docs/en/settings-reference, read
//! 2026-12-26): `skillOverrides`, `disableBundledSkills`, `syncClaudeAiSkills`,
//! `enabledPlugins`. One key at a time, the rest of the file stays as it is; a
//! file that is not valid JSON is never written. Nothing of the file but these
//! keys leaves this module.
//!
//! Read when the page is open, never at start or in the background.

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::{BTreeSet, HashMap, HashSet};
use std::fs;
use std::path::{Component, Path, PathBuf};

use super::core::*;
use super::fsutil::*;
use super::scan::*;
use super::target_sync::content_of;

/// Skills the CLI ships, as its command reference marks them. A session says
/// which of them it really has, mixed with commands that are not skills.
const BUNDLED: [&str; 26] = [
    "artifact-capabilities",
    "artifact-diagramming",
    "batch",
    "claude-api",
    "claude-approvals",
    "claude-in-chrome",
    "code-review",
    "dataviz",
    "debug",
    "design",
    "design-sync",
    "doctor",
    "eval-builder",
    "fewer-permission-prompts",
    "loop",
    "motion",
    "run",
    "run-skill-generator",
    "ship",
    "simplify",
    "slides",
    "steward",
    "update-config",
    "verify",
    "whiteboard",
    "workflow-authoring",
];

/// Folder under `~/.claude/skills` that belongs to the claude.ai sync.
pub(super) const SYNCED_DIR: &str = "synced";

/// One writer at a time, for the settings and for the list of bundled skills.
static WRITING: parking_lot::Mutex<()> = parking_lot::Mutex::new(());

fn claude_home() -> PathBuf {
    crate::engine::engine_home(Some("CLAUDE_CONFIG_DIR"), ".claude")
}

fn settings_path() -> PathBuf {
    claude_home().join("settings.json")
}

/// The CLI's own state file: beside the home by default, inside a custom one.
fn state_path() -> PathBuf {
    match std::env::var_os("CLAUDE_CONFIG_DIR").filter(|dir| !dir.is_empty()) {
        Some(dir) => PathBuf::from(dir).join(".claude.json"),
        None => claude_home().with_extension("json"),
    }
}

// ---- settings.json

fn read_settings(path: &Path) -> SkillResult<(Option<String>, Map<String, Value>)> {
    let raw = match fs::read_to_string(path) {
        Ok(raw) => raw,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok((None, Map::new())),
        Err(error) => return Err(error.into()),
    };
    if raw.trim().is_empty() {
        return Ok((Some(raw), Map::new()));
    }
    match serde_json::from_str(&raw) {
        Ok(Value::Object(settings)) => Ok((Some(raw), settings)),
        _ => Err(SkillError::coded(
            "invalid_config",
            format!("{} is not valid JSON; nothing was changed", path.display()),
        )),
    }
}

/// Same indentation and same last line as the file had.
fn written_like(raw: Option<&str>, settings: &Map<String, Value>) -> SkillResult<String> {
    let indent: String = raw
        .and_then(|raw| raw.lines().find(|line| line.trim_start().starts_with('"')))
        .map(|line| line.chars().take_while(|c| *c == ' ' || *c == '\t').collect())
        .filter(|indent: &String| !indent.is_empty())
        .unwrap_or_else(|| "  ".to_string());
    let mut out = Vec::new();
    let format = serde_json::ser::PrettyFormatter::with_indent(indent.as_bytes());
    settings
        .serialize(&mut serde_json::Serializer::with_formatter(&mut out, format))
        .map_err(|error| SkillError::other(error.to_string()))?;
    let mut text = String::from_utf8(out).map_err(|error| SkillError::other(error.to_string()))?;
    if raw.is_none_or(|raw| raw.trim().is_empty() || raw.ends_with('\n')) {
        text.push('\n');
    }
    Ok(text)
}

fn edit_settings(change: impl FnOnce(&mut Map<String, Value>) -> SkillResult<()>) -> SkillResult<()> {
    if !is_dir(&claude_home()) {
        return Err(SkillError::coded("not_found", "Claude Code is not set up on this computer"));
    }
    let _writing = WRITING.lock();
    let path = settings_path();
    let (raw, before) = read_settings(&path)?;
    let mut settings = before.clone();
    change(&mut settings)?;
    if settings == before {
        return Ok(());
    }
    let text = written_like(raw.as_deref(), &settings)?;
    // The CLI writes this file too: what it just wrote is not thrown away.
    if read_settings(&path)?.0 != raw {
        return Err(SkillError::coded(
            "conflict",
            "Claude Code changed its settings in the meantime; try again",
        ));
    }
    crate::settings::atomic_write(&path, &text).map_err(SkillError::other)
}

/// Changes one map of the settings; an emptied one goes away.
fn edit_map(
    settings: &mut Map<String, Value>,
    key: &str,
    change: impl FnOnce(&mut Map<String, Value>),
) -> SkillResult<()> {
    let mut entries = match settings.get(key) {
        None | Some(Value::Null) => Map::new(),
        Some(Value::Object(entries)) => entries.clone(),
        Some(_) => {
            return Err(SkillError::coded(
                "invalid_config",
                format!("{key} is not what Claude Code expects; nothing was changed"),
            ))
        }
    };
    let had_any = !entries.is_empty();
    change(&mut entries);
    if !entries.is_empty() {
        settings.insert(key.to_string(), Value::Object(entries));
    } else if had_any {
        settings.shift_remove(key);
    }
    Ok(())
}

fn valid_name(name: &str) -> bool {
    !name.is_empty() && name.len() <= 200 && !name.chars().any(char::is_control)
}

/// `kind`: `skill` (with every name it answers to), `bundled`, `account`,
/// `plugin` (with its id).
pub(super) fn set_claude(payload: &Value) -> SkillResult<Value> {
    let Some(enabled) = payload.get("enabled").and_then(Value::as_bool) else {
        return Err(SkillError::coded("invalid_input", "Missing the new state"));
    };
    match js_string(payload.get("kind")).as_str() {
        "skill" => {
            let names: Vec<String> = payload
                .get("names")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .map(str::to_string)
                .collect();
            if names.is_empty() || !names.iter().all(|name| valid_name(name)) {
                return Err(SkillError::coded("invalid_input", "Invalid skill name"));
            }
            edit_settings(|settings| {
                edit_map(settings, "skillOverrides", |overrides| {
                    for name in &names {
                        if !enabled {
                            overrides.insert(name.clone(), json!("off"));
                        } else if overrides.get(name) == Some(&json!("off")) {
                            // The other states are the user's own choice.
                            overrides.shift_remove(name);
                        }
                    }
                })
            })?;
        }
        "bundled" => edit_settings(|settings| {
            if enabled {
                settings.shift_remove("disableBundledSkills");
            } else {
                settings.insert("disableBundledSkills".to_string(), json!(true));
            }
            Ok(())
        })?,
        "account" => edit_settings(|settings| {
            if enabled {
                settings.shift_remove("syncClaudeAiSkills");
            } else {
                settings.insert("syncClaudeAiSkills".to_string(), json!(false));
            }
            Ok(())
        })?,
        "plugin" => {
            let id = js_string(payload.get("id"));
            if !plugins().iter().any(|plugin| plugin.id == id) {
                return Err(SkillError::coded("not_found", "Plugin not found"));
            }
            edit_settings(|settings| {
                edit_map(settings, "enabledPlugins", |plugins| {
                    plugins.insert(id, json!(enabled));
                })
            })?;
        }
        _ => return Err(SkillError::coded("invalid_input", "Unknown kind of skill")),
    }
    Ok(json!({"ok": true}))
}

// ---- bundled with the CLI

fn bundled_path() -> PathBuf {
    skills_root().join("claude-bundled.json")
}

fn seen_bundled() -> BTreeSet<String> {
    let known = read_json(&bundled_path()).unwrap_or(Value::Null);
    known
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .filter(|name| BUNDLED.contains(name))
        .map(str::to_string)
        .collect()
}

/// Keeps which bundled skills this computer's CLI has. The list only grows:
/// one that is switched off is no longer advertised, and must stay on the page
/// to be switched on again.
pub(crate) fn remember_bundled(commands: &[String]) {
    let _writing = WRITING.lock();
    let mut seen = seen_bundled();
    let before = seen.len();
    seen.extend(commands.iter().filter(|name| BUNDLED.contains(&name.as_str())).cloned());
    if seen.len() > before {
        if let Err(error) = write_json(&bundled_path(), &json!(seen)) {
            eprintln!("[skills] cannot keep the list of bundled skills: {error}");
        }
    }
}

// ---- use

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct SkillUse {
    #[serde(default, rename(serialize = "count"))]
    usage_count: u64,
    last_used_at: Option<f64>,
}

/// What the CLI itself counted, by skill name. The rest of its state file is
/// skipped while parsing.
fn skill_usage() -> Option<HashMap<String, SkillUse>> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct State {
        skill_usage: Option<HashMap<String, SkillUse>>,
    }
    let file = fs::File::open(state_path()).ok()?;
    serde_json::from_reader::<_, State>(std::io::BufReader::new(file)).ok()?.skill_usage
}

// ---- from the account and from plugins

#[derive(Serialize)]
struct ArrivingSkill {
    name: String,
    description: String,
    /// Where its text is; empty for a bundled one, which has no file.
    directory: String,
}

/// The skill in a folder. `shown` is the path the page asks its text with.
fn skill_in(dir: &Path, shown: String) -> Option<ArrivingSkill> {
    let marker = find_skill_marker(dir)?;
    let leaf = dir.file_name()?.to_string_lossy().into_owned();
    let metadata = read_skill_metadata(&read_text(&marker)?, &leaf);
    Some(ArrivingSkill {
        name: metadata.name,
        description: metadata.description,
        directory: shown,
    })
}

fn folders_in(dir: &Path) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|entry| !entry.file_name().to_string_lossy().starts_with('.'))
        .map(|entry| entry.path())
        .filter(|path| is_dir(path))
        .collect();
    out.sort();
    out
}

/// The sync keeps one folder per account: the one written last counts.
fn account_skills() -> Vec<ArrivingSkill> {
    let base = claude_home().join("skills").join(SYNCED_DIR);
    let written = |bucket: &PathBuf| {
        fs::metadata(bucket.join("manifest.json"))
            .or_else(|_| fs::metadata(bucket))
            .and_then(|meta| meta.modified())
            .ok()
    };
    let Some(bucket) = folders_in(&base).into_iter().max_by_key(written) else {
        return Vec::new();
    };
    let Some(bucket_name) = bucket.file_name().map(|name| name.to_string_lossy().into_owned()) else {
        return Vec::new();
    };
    folders_in(&bucket)
        .iter()
        .filter_map(|dir| {
            let leaf = dir.file_name()?.to_string_lossy();
            skill_in(dir, format!("{SYNCED_DIR}/{bucket_name}/{leaf}"))
        })
        .collect()
}

struct Plugin {
    id: String,
    name: String,
    skills: Vec<ArrivingSkill>,
}

/// Skills of a plugin folder: `skills/`, plus what its manifest names. A path
/// that leaves the folder is ignored.
fn plugin_skills(root: &Path, entry: &Value) -> Vec<ArrivingSkill> {
    let Ok(root) = root.canonicalize() else {
        return Vec::new();
    };
    let manifest = read_json(&root.join(".claude-plugin/plugin.json")).unwrap_or(Value::Null);
    let paths = |value: &Value| -> Vec<String> {
        match value {
            Value::String(path) => vec![path.clone()],
            Value::Array(paths) => paths.iter().filter_map(Value::as_str).map(str::to_string).collect(),
            _ => Vec::new(),
        }
    };
    let listed = paths(&entry["skills"]);
    // A marketplace that is the plugin itself names the only ones to load.
    let only_listed = !listed.is_empty() && entry["relativeSource"] == "./";
    let mut places = if only_listed { Vec::new() } else { vec!["skills".to_string()] };
    places.extend(paths(&manifest["skills"]));
    places.extend(listed);
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for place in places {
        let Ok(dir) = root.join(&place).canonicalize() else { continue };
        let dirs = if find_skill_marker(&dir).is_some() { vec![dir] } else { folders_in(&dir) };
        for dir in dirs {
            let Ok(dir) = dir.canonicalize() else { continue };
            let Ok(relative) = dir.strip_prefix(&root) else { continue };
            let shown = relative.to_string_lossy().replace('\\', "/");
            if seen.insert(shown.clone()) {
                out.extend(skill_in(&dir, shown));
            }
        }
    }
    out.sort_by(|a, b| a.name.cmp(&b.name));
    out
}

/// Plugins installed for every project and that bring skills.
fn plugins() -> Vec<Plugin> {
    let installed = read_json(&claude_home().join("plugins/installed_plugins.json"));
    let mut out = Vec::new();
    for (id, installs) in installed
        .as_ref()
        .and_then(|value| value.get("plugins")?.as_object())
        .into_iter()
        .flatten()
    {
        let install = installs
            .as_array()
            .and_then(|installs| installs.iter().find(|install| install["scope"] == "user"));
        let Some(path) = install.and_then(|install| install["installPath"].as_str()) else {
            continue;
        };
        let skills = plugin_skills(Path::new(path), &install.unwrap_or(&Value::Null)["entryDeclarations"]);
        if !skills.is_empty() {
            let name = id.rsplit_once('@').map_or(id.as_str(), |(name, _)| name);
            out.push(Plugin { id: id.clone(), name: name.to_string(), skills });
        }
    }
    out
}

/// SKILL.md of a plugin's skill. Only a folder the page was given is read.
pub(super) fn plugin_skill_content(id: &str, directory: &str) -> SkillResult<Value> {
    let missing = || SkillError::coded("not_found", "SKILL.md not found for this skill");
    let inside = Path::new(directory).components().all(|part| matches!(part, Component::Normal(_)));
    let known = plugins()
        .iter()
        .any(|plugin| plugin.id == id && plugin.skills.iter().any(|skill| skill.directory == directory));
    if !inside || !known {
        return Err(missing());
    }
    let installed = read_json(&claude_home().join("plugins/installed_plugins.json")).ok_or_else(missing)?;
    let root = installed["plugins"][id]
        .as_array()
        .and_then(|installs| installs.iter().find(|install| install["scope"] == "user"))
        .and_then(|install| install["installPath"].as_str())
        .ok_or_else(missing)?;
    let marker = find_skill_marker(&Path::new(root).join(directory)).ok_or_else(missing)?;
    content_of(&marker, directory)
}

/// Everything the page needs to know from Claude Code.
pub(super) fn arriving() -> Value {
    let available = is_dir(&claude_home());
    if !available {
        return json!({ "available": false, "error": null, "usage": null, "off": [], "bundled": null, "account": null, "plugins": [] });
    }
    let (settings, error) = match read_settings(&settings_path()) {
        Ok((_, settings)) => (settings, None),
        Err(error) => (Map::new(), Some(error.to_string())),
    };
    let off: Vec<&String> = settings
        .get("skillOverrides")
        .and_then(Value::as_object)
        .into_iter()
        .flatten()
        .filter(|(_, state)| *state == "off")
        .map(|(name, _)| name)
        .collect();
    let usage = skill_usage();

    // One of the user's own with the same name takes its place in the CLI.
    let own: HashSet<String> = folders_in(&claude_home().join("skills"))
        .iter()
        .filter_map(|dir| Some((dir.file_name()?.to_string_lossy().into_owned(), skill_in(dir, String::new())?.name)))
        .flat_map(|(folder, name)| [folder, name])
        .collect();
    let mut bundled = seen_bundled();
    let told = off.iter().map(|name| name.as_str());
    let used = usage.iter().flat_map(|usage| usage.keys()).map(String::as_str);
    bundled.extend(told.chain(used).filter(|name| BUNDLED.contains(name)).map(str::to_string));
    bundled.retain(|name| !own.contains(name));
    let bundled_on = settings.get("disableBundledSkills") != Some(&json!(true));

    let account = account_skills();
    let account_on = settings.get("syncClaudeAiSkills") != Some(&json!(false));
    let enabled = settings.get("enabledPlugins");
    let plugins: Vec<Value> = plugins()
        .into_iter()
        .map(|plugin| {
            let state = enabled.and_then(|plugins| plugins.get(&plugin.id)).unwrap_or(&Value::Null);
            let on = !state.is_null() && *state != json!(false);
            json!({ "id": plugin.id, "name": plugin.name, "on": on, "skills": plugin.skills })
        })
        .collect();
    json!({
        "available": true,
        "error": error,
        "usage": usage,
        "off": off,
        // Off, a group stays: this is where it is switched on again.
        "bundled": (!bundled.is_empty() || !bundled_on).then(|| json!({
            "on": bundled_on,
            "skills": bundled.iter().map(|name| json!({ "name": name, "description": "", "directory": "" })).collect::<Vec<_>>(),
        })),
        "account": (!account.is_empty() || !account_on).then(|| json!({ "on": account_on, "skills": account })),
        "plugins": plugins,
    })
}
