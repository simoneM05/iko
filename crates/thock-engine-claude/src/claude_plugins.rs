//! One skill of a plugin left out of a conversation. The CLI has no setting
//! for it (`skillOverrides` skips plugins), but `--plugin-dir` wins over the
//! installed plugin of the same name: the launch loads a private copy where
//! that skill is hidden from the model, as `user-invocable-only` does for the
//! others. The user's plugin is only read.
//!
//! Only a plugin the CLI would load by itself is ever copied, or its hooks
//! would come back; and only one that behaves the same as a copy.

use crate::launch_signature::read_signature_config;
use serde_json::Value;
use std::collections::{BTreeMap, HashSet};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

const MAX_FILES: usize = 5000;
const MAX_BYTES: u64 = 64 * 1024 * 1024;
const MAX_DEPTH: usize = 32;
/// History and locks of the CLI: never part of what a plugin does.
const SKIPPED: [&str; 2] = [".git", ".in_use"];
/// A copy nobody launched with for this long goes away.
const KEEP: Duration = Duration::from_secs(3 * 24 * 3600);
const HIDDEN: &str = "disable-model-invocation";

struct Plugin {
    id: String,
    root: PathBuf,
}

struct Entry {
    path: PathBuf,
    /// Set for a link that stays inside the plugin.
    link: Option<PathBuf>,
    len: u64,
    modified: Option<SystemTime>,
}

fn config_home() -> PathBuf {
    super::engine_home(Some("CLAUDE_CONFIG_DIR"), ".claude")
}

fn json(path: &Path) -> Value {
    read_signature_config(path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or(Value::Null)
}

/// The last file that names the plugin decides, as in the CLI.
fn enabled_in(id: &str, files: &[PathBuf]) -> bool {
    let stated = files.iter().rev().find_map(|file| {
        json(file).get("enabledPlugins")?.get(id).filter(|value| !value.is_null()).cloned()
    });
    stated.is_some_and(|value| value != Value::Bool(false))
}

fn shared_settings(home: &Path, workspace: &Path) -> Vec<PathBuf> {
    vec![home.join("settings.json"), workspace.join(".claude/settings.json")]
}

/// Whether a plugin is on before the project's private settings have a say.
pub fn enabled_without_local(id: &str, workspace: &Path) -> bool {
    enabled_in(id, &shared_settings(&config_home(), workspace))
}

/// The installed plugin `name` the CLI loads in `workspace`. Two that could
/// be meant are none.
fn loaded(home: &Path, name: &str, workspace: &Path) -> Option<Plugin> {
    let installed = json(&home.join("plugins/installed_plugins.json"));
    let mut settings = shared_settings(home, workspace);
    settings.push(workspace.join(".claude/settings.local.json"));
    let here = workspace.canonicalize().ok()?;
    let mut found: Option<Plugin> = None;
    for (id, installs) in installed.get("plugins")?.as_object()? {
        if id.rsplit_once('@').map(|(plugin, _)| plugin) != Some(name) || !enabled_in(id, &settings)
        {
            continue;
        }
        for install in installs.as_array()? {
            if let Some(project) = install["projectPath"].as_str() {
                if Path::new(project).canonicalize().ok().as_ref() != Some(&here) {
                    continue;
                }
            }
            // Declared outside the plugin's own folder: a copy would lose it.
            let own = install["entryDeclarations"].as_object().is_none_or(|entry| {
                entry.iter().all(|(key, value)| match key.as_str() {
                    "strict" => *value == Value::Bool(true),
                    "relativeSource" | "sourceIsExternal" => true,
                    _ => false,
                })
            });
            let root = Path::new(install["installPath"].as_str()?).canonicalize().ok()?;
            if !own || found.as_ref().is_some_and(|other| other.root != root) {
                return None;
            }
            found = Some(Plugin { id: id.clone(), root });
        }
    }
    let plugin = found?;
    let manifest = json(&plugin.root.join(".claude-plugin/plugin.json"));
    // Answers and data are kept under the id of the installed plugin.
    let asks = manifest["userConfig"].as_object().is_some_and(|fields| !fields.is_empty());
    let folder: String = plugin
        .id
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '-' })
        .collect();
    let stores = std::fs::read_dir(home.join("plugins/data").join(folder))
        .is_ok_and(|mut entries| entries.next().is_some());
    (manifest["name"] == name && !asks && !stores).then_some(plugin)
}

/// Every file of the plugin, or nothing when it is too large to copy.
fn walk(root: &Path) -> Option<Vec<Entry>> {
    let mut out = Vec::new();
    let mut bytes = 0;
    let mut pending = vec![(PathBuf::new(), 0)];
    while let Some((dir, depth)) = pending.pop() {
        for entry in std::fs::read_dir(root.join(&dir)).ok()? {
            let entry = entry.ok()?;
            let path = dir.join(entry.file_name());
            if SKIPPED.iter().any(|name| entry.file_name() == *name) {
                continue;
            }
            let meta = std::fs::symlink_metadata(entry.path()).ok()?;
            let mut link = None;
            if meta.is_dir() {
                if depth == MAX_DEPTH {
                    return None;
                }
                pending.push((path, depth + 1));
                continue;
            } else if meta.is_symlink() {
                // Copied as a link, never followed; one that leaves is left out.
                let inside = entry.path().canonicalize().is_ok_and(|to| to.starts_with(root));
                link = std::fs::read_link(entry.path())
                    .ok()
                    .filter(|target| cfg!(unix) && inside && target.is_relative());
                if link.is_none() {
                    continue;
                }
            } else if !meta.is_file() {
                continue;
            }
            bytes += meta.len();
            if out.len() == MAX_FILES || bytes > MAX_BYTES {
                return None;
            }
            out.push(Entry { path, link, len: meta.len(), modified: meta.modified().ok() });
        }
    }
    out.sort_by(|a, b| a.path.cmp(&b.path));
    Some(out)
}

/// Name of the skill or command in a file, without the plugin's prefix.
fn skill_name(root: &Path, path: &Path) -> Option<String> {
    if let Ok(command) = path.strip_prefix("commands") {
        let parts: Vec<_> = command.iter().map(|part| part.to_str()).collect::<Option<_>>()?;
        return Some(parts.join(":").strip_suffix(".md")?.to_string());
    }
    if path.file_name()? != "SKILL.md" {
        return None;
    }
    let text = String::from_utf8(read_signature_config(&root.join(path)).ok()?).ok()?;
    let mut lines = text.trim_start_matches('\u{feff}').lines();
    let stated = (lines.next().map(str::trim_end) == Some("---"))
        .then(|| {
            lines
                .take_while(|line| line.trim_end() != "---")
                .find_map(|line| line.strip_prefix("name:"))
                .map(|name| name.trim().trim_matches(['"', '\'']).to_string())
        })
        .flatten()
        .filter(|name| !name.is_empty());
    stated.or_else(|| Some(path.parent()?.file_name()?.to_str()?.to_string()))
}

/// Files of the wanted skills.
fn files_of(root: &Path, entries: &[Entry], skills: &HashSet<&str>) -> Vec<(PathBuf, String)> {
    entries
        .iter()
        .filter(|entry| entry.link.is_none())
        .filter_map(|entry| Some((entry.path.clone(), skill_name(root, &entry.path)?)))
        .filter(|(_, name)| skills.contains(name.as_str()))
        .collect()
}

/// `pack:skill` names, by pack.
fn by_plugin(names: &[String]) -> BTreeMap<&str, HashSet<&str>> {
    let mut packs: BTreeMap<&str, HashSet<&str>> = BTreeMap::new();
    for (pack, skill) in names.iter().filter_map(|name| name.split_once(':')) {
        packs.entry(pack).or_default().insert(skill);
    }
    packs
}

/// Which of these plugin skills one conversation can leave out.
pub fn removable(names: &[String], workspace: &Path) -> HashSet<String> {
    let home = config_home();
    let mut out = HashSet::new();
    for (pack, skills) in by_plugin(names) {
        let Some(plugin) = loaded(&home, pack, workspace) else { continue };
        let Some(entries) = walk(&plugin.root) else { continue };
        let files = files_of(&plugin.root, &entries, &skills);
        out.extend(files.into_iter().map(|(_, skill)| format!("{pack}:{skill}")));
    }
    out
}

/// The skill as only the user can start it.
fn hidden_from_model(text: &str) -> String {
    let text = text.trim_start_matches('\u{feff}');
    let eol = if text.contains("\r\n") { "\r\n" } else { "\n" };
    let mut lines = text.split_inclusive('\n');
    let opening = lines.next().filter(|line| line.trim_end() == "---");
    let Some(opening) = opening else {
        return format!("---{eol}{HIDDEN}: true{eol}---{eol}{text}");
    };
    let mut out = format!("{opening}{HIDDEN}: true{eol}");
    let mut heading = true;
    for line in lines {
        heading = heading && line.trim_end() != "---";
        if !(heading && line.starts_with(HIDDEN)) {
            out.push_str(line);
        }
    }
    out
}

fn copy(root: &Path, entries: &[Entry], hidden: &[(PathBuf, String)], to: &Path) -> std::io::Result<()> {
    for entry in entries {
        let target = to.join(&entry.path);
        if let Some(dir) = target.parent() {
            std::fs::create_dir_all(dir)?;
        }
        if let Some(link) = &entry.link {
            #[cfg(unix)]
            std::os::unix::fs::symlink(link, &target)?;
            #[cfg(not(unix))]
            let _ = link;
        } else if hidden.iter().any(|(path, _)| *path == entry.path) {
            let text = std::fs::read_to_string(root.join(&entry.path))?;
            std::fs::write(&target, hidden_from_model(&text))?;
        } else {
            std::fs::copy(root.join(&entry.path), &target)?;
        }
    }
    Ok(())
}

/// The copy for this plugin and these skills, made once and shared by every
/// launch that asks for the same: the path is part of what lets a kept
/// process take the next turn.
fn staged(
    plugin: &Plugin,
    entries: &[Entry],
    hidden: &[(PathBuf, String)],
    base: &Path,
) -> std::io::Result<PathBuf> {
    use sha2::{Digest, Sha256};
    let mut digest = Sha256::new();
    digest.update(plugin.root.as_os_str().as_encoded_bytes());
    for entry in entries {
        digest.update(entry.path.as_os_str().as_encoded_bytes());
        digest.update(format!("\0{}\0{:?}\0", entry.len, entry.modified));
    }
    for (path, _) in hidden {
        digest.update(b"\0off\0");
        digest.update(path.as_os_str().as_encoded_bytes());
    }
    let key: String = digest.finalize().iter().take(12).map(|byte| format!("{byte:02x}")).collect();
    let kept = base.join(key);
    if !kept.join("used").is_file() {
        let making = base.join(format!(".{}", uuid::Uuid::new_v4()));
        let made = copy(&plugin.root, entries, hidden, &making.join("plugin"))
            .and_then(|()| std::fs::write(making.join("used"), ""))
            .and_then(|()| std::fs::rename(&making, &kept));
        if let Err(error) = made {
            let _ = std::fs::remove_dir_all(&making);
            // Another launch may have made it first.
            if !kept.join("used").is_file() {
                return Err(error);
            }
        }
    }
    std::fs::write(kept.join("used"), "")?;
    Ok(kept.join("plugin"))
}

fn prune(base: &Path, now: SystemTime) {
    let Ok(entries) = std::fs::read_dir(base) else { return };
    for entry in entries.flatten() {
        if !entry.file_type().is_ok_and(|kind| kind.is_dir()) {
            continue;
        }
        let used = std::fs::metadata(entry.path().join("used")).or_else(|_| entry.metadata());
        let age = used.and_then(|meta| meta.modified()).map(|at| now.duration_since(at));
        if matches!(age, Ok(Ok(age)) if age > KEEP) {
            let _ = std::fs::remove_dir_all(entry.path());
        }
    }
}

/// Folders to load in place of the installed plugins, so that the plugin
/// skills in `off` stay out. A plugin that is gone, off or no longer fit for
/// a copy is skipped: the context map shows its skills as they are.
pub(crate) fn replacements(
    skills_off: &[String],
    plugins_off: &[String],
    workspace: &Path,
) -> Result<Vec<PathBuf>, String> {
    let base = thock_core::paths::app_home().join("claude-plugins");
    replacements_in(&config_home(), &base, skills_off, plugins_off, workspace)
}

fn replacements_in(
    home: &Path,
    base: &Path,
    skills_off: &[String],
    plugins_off: &[String],
    workspace: &Path,
) -> Result<Vec<PathBuf>, String> {
    prune(base, SystemTime::now());
    let mut out = Vec::new();
    for (pack, skills) in by_plugin(skills_off) {
        let Some(plugin) = loaded(home, pack, workspace) else { continue };
        if plugins_off.contains(&plugin.id) {
            continue;
        }
        let Some(entries) = walk(&plugin.root) else { continue };
        let hidden = files_of(&plugin.root, &entries, &skills);
        if hidden.is_empty() {
            continue;
        }
        let copy = staged(&plugin, &entries, &hidden, base)
            .map_err(|e| format!("cannot leave out the skills of {pack}: {e}"))?;
        out.push(copy);
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    struct Fixture {
        dir: PathBuf,
        home: PathBuf,
        workspace: PathBuf,
        plugin: PathBuf,
        base: PathBuf,
    }

    impl Fixture {
        fn new() -> Self {
            let dir = std::env::temp_dir().join(format!("thock-plugins-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir_all(&dir).unwrap();
            let dir = dir.canonicalize().unwrap();
            let fixture = Self {
                home: dir.join("home"),
                workspace: dir.join("ws"),
                plugin: dir.join("home/plugins/cache/mkt/pack/1.0.0"),
                base: dir.join("copies"),
                dir,
            };
            std::fs::create_dir_all(&fixture.workspace).unwrap();
            fixture.write(".claude-plugin/plugin.json", r#"{"name":"pack"}"#);
            fixture.write("skills/tdd/SKILL.md", "---\nname: tdd\ndescription: tests\n---\nbody\n");
            fixture.write("skills/odd/SKILL.md", "---\nname: other\n---\nsee ../tdd/SKILL.md\n");
            fixture.write("commands/git/go.md", "Go\n");
            fixture.write("hooks/run.sh", "echo\n");
            fixture.write(".in_use/123", "");
            fixture.install(json!({}));
            fixture.enable("home/settings.json", json!(true));
            fixture
        }
        fn write(&self, path: &str, text: &str) {
            let path = self.plugin.join(path);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, text).unwrap();
        }
        fn install(&self, extra: Value) {
            let mut entry = json!({ "scope": "user", "installPath": self.plugin });
            entry.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
            let file = json!({ "version": 2, "plugins": { "pack@mkt": [entry] } });
            let path = self.home.join("plugins/installed_plugins.json");
            std::fs::write(path, file.to_string()).unwrap();
        }
        fn enable(&self, file: &str, value: Value) {
            let path = self.dir.join(file);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, json!({ "enabledPlugins": { "pack@mkt": value } }).to_string())
                .unwrap();
        }
        fn stage(&self, skills: &[&str]) -> Vec<PathBuf> {
            let skills: Vec<_> = skills.iter().map(|name| name.to_string()).collect();
            replacements_in(&self.home, &self.base, &skills, &[], &self.workspace).unwrap()
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    #[test]
    fn the_copy_hides_only_the_skill_and_the_plugin_is_not_touched() {
        let fixture = Fixture::new();
        let read = |root: &Path, path: &str| std::fs::read_to_string(root.join(path)).unwrap();
        let before = read(&fixture.plugin, "skills/tdd/SKILL.md");
        let copies = fixture.stage(&["pack:tdd", "pdf", "missing:x"]);
        assert_eq!(copies.len(), 1);
        assert_eq!(
            read(&copies[0], "skills/tdd/SKILL.md"),
            "---\ndisable-model-invocation: true\nname: tdd\ndescription: tests\n---\nbody\n"
        );
        for same in ["skills/odd/SKILL.md", "hooks/run.sh", ".claude-plugin/plugin.json"] {
            assert_eq!(read(&copies[0], same), read(&fixture.plugin, same));
        }
        assert!(!copies[0].join(".in_use").exists());
        assert_eq!(read(&fixture.plugin, "skills/tdd/SKILL.md"), before);
        // The same choice is the same folder, another one is not.
        assert_eq!(fixture.stage(&["pack:tdd"]), copies);
        assert_ne!(fixture.stage(&["pack:other"]), copies);
        // A skill goes by its own name, a command by its folders.
        assert!(fixture.stage(&["pack:odd"]).is_empty());
        assert_eq!(fixture.stage(&["pack:git:go"]).len(), 1);
    }

    #[test]
    fn a_plugin_the_cli_would_not_load_is_never_staged() {
        let fixture = Fixture::new();
        fixture.enable("ws/.claude/settings.local.json", json!(false));
        assert!(fixture.stage(&["pack:tdd"]).is_empty());
        fixture.enable("ws/.claude/settings.local.json", json!(true));
        assert_eq!(fixture.stage(&["pack:tdd"]).len(), 1);
        let off = ["pack@mkt".to_string()];
        let skills = ["pack:tdd".to_string()];
        let whole =
            replacements_in(&fixture.home, &fixture.base, &skills, &off, &fixture.workspace);
        assert!(whole.unwrap().is_empty());
        fixture.install(json!({ "projectPath": fixture.home }));
        assert!(fixture.stage(&["pack:tdd"]).is_empty());
    }

    #[test]
    fn a_plugin_that_a_copy_would_change_is_left_alone() {
        let fixture = Fixture::new();
        fixture.install(json!({ "entryDeclarations": { "strict": false, "lspServers": {} } }));
        assert!(fixture.stage(&["pack:tdd"]).is_empty());
        fixture.install(json!({ "entryDeclarations": { "strict": true, "relativeSource": "./" } }));
        assert_eq!(fixture.stage(&["pack:tdd"]).len(), 1);
        let data = fixture.home.join("plugins/data/pack-mkt");
        std::fs::create_dir_all(&data).unwrap();
        assert_eq!(fixture.stage(&["pack:tdd"]).len(), 1);
        std::fs::write(data.join("state.json"), "{}").unwrap();
        assert!(fixture.stage(&["pack:tdd"]).is_empty());
        std::fs::remove_dir_all(&data).unwrap();
        fixture.write(".claude-plugin/plugin.json", r#"{"name":"pack","userConfig":{"key":{}}}"#);
        assert!(fixture.stage(&["pack:tdd"]).is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn links_out_of_the_plugin_are_not_followed() {
        let fixture = Fixture::new();
        let secret = fixture.dir.join("secret");
        std::fs::write(&secret, "secret").unwrap();
        std::os::unix::fs::symlink(&secret, fixture.plugin.join("leak")).unwrap();
        std::os::unix::fs::symlink("hooks", fixture.plugin.join("inner")).unwrap();
        let copy = fixture.stage(&["pack:tdd"]).remove(0);
        assert!(std::fs::symlink_metadata(copy.join("leak")).is_err());
        assert_eq!(std::fs::read_link(copy.join("inner")).unwrap(), Path::new("hooks"));
    }

    #[test]
    fn a_plugin_too_large_is_not_copied() {
        let fixture = Fixture::new();
        let file = std::fs::File::create(fixture.plugin.join("big.bin")).unwrap();
        file.set_len(MAX_BYTES + 1).unwrap();
        assert!(fixture.stage(&["pack:tdd"]).is_empty());
        assert!(!fixture.base.exists());
    }

    #[test]
    fn copies_nobody_uses_go_away() {
        let fixture = Fixture::new();
        let copy = fixture.stage(&["pack:tdd"]).remove(0);
        prune(&fixture.base, SystemTime::now());
        assert!(copy.exists());
        prune(&fixture.base, SystemTime::now() + KEEP * 2);
        assert!(!copy.exists());
        // Made again when it is needed again.
        assert_eq!(fixture.stage(&["pack:tdd"]), [copy]);
    }

    #[test]
    fn the_heading_keeps_everything_else() {
        assert_eq!(hidden_from_model("Do it\n"), "---\ndisable-model-invocation: true\n---\nDo it\n");
        assert_eq!(
            hidden_from_model("---\r\nname: a\r\ndisable-model-invocation: false\r\n---\r\ndisable-model-invocation\r\n"),
            "---\r\ndisable-model-invocation: true\r\nname: a\r\n---\r\ndisable-model-invocation\r\n"
        );
    }
}
