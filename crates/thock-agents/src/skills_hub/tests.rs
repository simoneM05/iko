//! Skills hub regression tests.
//!
//! Directory and environment injection strategy: the SSOT points to a temp directory via `THOCK_SKILLS_HUB_HOME`;
//! engine homes are injected via HOME (`engine::fallback_home` reads HOME under test), holding
//! `paths::HOME_ENV_LOCK` (the crate-wide HOME serialization lock). All writes happen in
//! temp directories and never touch the real HOME.

use super::*;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};

/// Env changes are process-wide shared state, so every test that changes env must run serially; reuse paths'
/// crate-wide HOME lock to avoid stepping on other modules' HOME tests.
struct EnvGuard {
    saved: Vec<(&'static str, Option<std::ffi::OsString>)>,
    _lock: parking_lot::MutexGuard<'static, ()>,
}

static TEMP_COUNTER: AtomicUsize = AtomicUsize::new(0);

impl EnvGuard {
    fn new(vars: &[(&'static str, &Path)]) -> Self {
        let lock = crate::paths::HOME_ENV_LOCK.lock();
        let mut saved = Vec::new();
        // The SSOT root defaults to this app's app_home (~/.kitsubi); tests override it
        // explicitly, so tests that do not (e.g. engine directory tests that only change HOME) never touch
        // real user data.
        for (key, value) in vars {
            saved.push((*key, std::env::var_os(key)));
            std::env::set_var(key, value);
        }
        Self { saved, _lock: lock }
    }
}

impl Drop for EnvGuard {
    fn drop(&mut self) {
        for (key, value) in self.saved.drain(..) {
            match value {
                Some(v) => std::env::set_var(key, v),
                None => std::env::remove_var(key),
            }
        }
    }
}

/// Temp directory, cleaned up on Drop.
struct TestDir(PathBuf);

impl TestDir {
    fn new(tag: &str) -> Self {
        let unique = format!(
            "thock-skills-hub-test-{}-{}-{}",
            std::process::id(),
            TEMP_COUNTER.fetch_add(1, Ordering::Relaxed),
            tag
        );
        let path = std::env::temp_dir().join(unique);
        fs::create_dir_all(&path).unwrap();
        Self(path)
    }
    fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for TestDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// Test environment isolating both the SSOT and HOME.
struct Sandbox {
    home: TestDir,
    _store: TestDir,
    _env: EnvGuard,
}

impl Sandbox {
    fn new(tag: &str) -> Self {
        let home = TestDir::new(&format!("{tag}-home"));
        let store = TestDir::new(&format!("{tag}-store"));
        let env = EnvGuard::new(&[
            ("HOME", home.path()),
            ("THOCK_SKILLS_HUB_HOME", store.path()),
            // Clear all engine home / skills root env vars: CLAUDE_CONFIG_DIR, GROK_HOME etc. really set on a dev
            // machine must not lead test writes outside the sandbox.
            ("CLAUDE_CONFIG_DIR", &PathBuf::new()),
            ("CODEX_HOME", &PathBuf::new()),
            ("KIMI_CODE_HOME", &PathBuf::new()),
            ("GROK_HOME", &PathBuf::new()),
            ("PI_CODING_AGENT_DIR", &PathBuf::new()),
            ("OMP_CODING_AGENT_DIR", &PathBuf::new()),
            ("DSH_HOME", &PathBuf::new()),
            ("ANTIGRAVITY_HOME", &PathBuf::new()),
            ("GEMINI_DIR", &PathBuf::new()),
            ("XDG_CONFIG_HOME", &PathBuf::new()),
            ("HERMES_HOME", &PathBuf::new()),
        ]);
        Self {
            home,
            _store: store,
            _env: env,
        }
    }
}

/// Write a skill under one engine's skills root in the sandbox.
fn write_skill(root: &Path, directory: &str, name: &str) -> PathBuf {
    let dir = root.join(directory);
    fs::create_dir_all(&dir).unwrap();
    fs::write(
        dir.join("SKILL.md"),
        format!("---\nname: {name}\ndescription: test skill\n---\nbody\n"),
    )
    .unwrap();
    dir
}

#[test]
fn sanitize_path_segment_boundaries() {
    assert_eq!(sanitize_path_segment("pdf"), Some("pdf".to_string()));
    assert_eq!(sanitize_path_segment("  pdf  "), Some("pdf".to_string()));
    assert_eq!(
        sanitize_path_segment(".hidden"),
        Some(".hidden".to_string())
    );
    assert_eq!(sanitize_path_segment(""), None);
    assert_eq!(sanitize_path_segment("."), None);
    assert_eq!(sanitize_path_segment(".."), None);
    assert_eq!(sanitize_path_segment("a/b"), None);
    assert_eq!(sanitize_path_segment("a\\b"), None);
    assert_eq!(sanitize_path_segment("a\0b"), None);
}

#[test]
fn sanitize_relative_path_boundaries() {
    assert_eq!(sanitize_relative_path("a/b").as_deref(), Some("a/b"));
    assert_eq!(sanitize_relative_path("a\\b").as_deref(), Some("a/b"));
    assert_eq!(sanitize_relative_path("a//b").as_deref(), Some("a/b"));
    assert_eq!(sanitize_relative_path("  a/b  ").as_deref(), Some("a/b"));
    assert_eq!(sanitize_relative_path("~").as_deref(), Some("~"));
    assert_eq!(sanitize_relative_path(""), None);
    assert_eq!(sanitize_relative_path("/a/b"), None);
    assert_eq!(sanitize_relative_path("a/../b"), None);
    assert_eq!(sanitize_relative_path("a/./b"), None);
    assert_eq!(sanitize_relative_path("a:b"), None);
    assert_eq!(sanitize_relative_path("C:/x"), None);
    assert_eq!(sanitize_relative_path("C:\\x"), None);
    assert_eq!(sanitize_relative_path("\\\\server\\share"), None);
    assert_eq!(sanitize_relative_path("\\tmp"), None);
    assert_eq!(sanitize_relative_path("a\0b"), None);
    assert_eq!(sanitize_relative_path("C:foo"), None);
}

#[test]
fn sanitize_local_skill_path_rejects_dot_segments() {
    assert_eq!(sanitize_local_skill_path("a/b").as_deref(), Some("a/b"));
    assert_eq!(sanitize_local_skill_path(".hidden/x"), None);
    assert_eq!(sanitize_local_skill_path("a/.hidden"), None);
    assert_eq!(sanitize_local_skill_path("a/bad:seg"), None);
}

#[test]
fn install_name_from_directory_semantics() {
    assert_eq!(install_name_from_directory("a/b").as_deref(), Some("b"));
    assert_eq!(
        install_name_from_directory("single").as_deref(),
        Some("single")
    );
    assert_eq!(install_name_from_directory(".."), None);
    assert_eq!(install_name_from_directory("/abs"), None);
}

#[test]
fn read_yaml_field_variants() {
    assert_eq!(read_yaml_field("name: pdf-tools\n", "name"), "pdf-tools");
    assert_eq!(
        read_yaml_field("name: \"quoted name\"\n", "name"),
        "quoted name"
    );
    assert_eq!(read_yaml_field("name: 'single'\n", "name"), "single");
    assert_eq!(read_yaml_field("other: 1\n", "name"), "");
    assert_eq!(read_yaml_field("names: nope\n", "name"), "");
    assert_eq!(read_yaml_field("  name: nested\n", "name"), "nested");
    let block = "description: |\n  line one\n  line two\nname: x\n";
    assert_eq!(read_yaml_field(block, "description"), "line one line two");
    let folded = "description: >-\n  first\n\n  second\ntail: 1\n";
    assert_eq!(read_yaml_field(folded, "description"), "first  second");
}

#[test]
fn read_skill_metadata_frontmatter_and_fallback() {
    let md = "---\nname: pdf\ndescription: Extracts text from PDFs\n---\nbody\n";
    let meta = read_skill_metadata(md, "fallback");
    assert_eq!(meta.name, "pdf");
    assert_eq!(meta.description, "Extracts text from PDFs");
    let no_fm = read_skill_metadata("just body", "fallback-name");
    assert_eq!(no_fm.name, "fallback-name");
    assert_eq!(no_fm.description, "");
    let empty = read_skill_metadata("", "");
    assert_eq!(empty.name, "Skill");
    let spaced = read_skill_metadata("description: a   b\n\tc\n", "x");
    assert_eq!(spaced.description, "a b");
}

#[test]
fn skill_md_path_detection() {
    assert!(is_skill_md_path("SKILL.md"));
    assert!(is_skill_md_path("dir/SKILL.md"));
    assert!(is_skill_md_path("dir/sub/skill.md"));
    assert!(is_skill_md_path("dir/SkIlL.Md"));
    assert!(!is_skill_md_path("dir/SKILL.md.bak"));
    assert!(!is_skill_md_path("xskill.md"));
    assert_eq!(strip_skill_md_suffix("SKILL.md"), "");
    assert_eq!(strip_skill_md_suffix("dir/SKILL.md"), "dir");
    assert_eq!(strip_skill_md_suffix("dir/sub/skill.md"), "dir/sub");
    assert_eq!(strip_skill_md_suffix("dir/other.md"), "dir/other.md");
}

#[test]
fn hash_directory_stable_and_sensitive() {
    let temp = TestDir::new("hash");
    let skill = temp.path().join("skill");
    fs::create_dir_all(skill.join("sub")).unwrap();
    fs::write(skill.join("SKILL.md"), b"hello").unwrap();
    fs::write(skill.join("sub").join("a.txt"), b"aaa").unwrap();
    fs::write(skill.join(".DS_Store"), b"junk").unwrap();
    let first = hash_directory(&skill);
    assert_eq!(first, hash_directory(&skill));
    fs::write(skill.join(".DS_Store"), b"other junk").unwrap();
    assert_eq!(first, hash_directory(&skill));
    fs::write(skill.join("sub").join("a.txt"), b"aab").unwrap();
    assert_ne!(first, hash_directory(&skill));
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let before = hash_directory(&skill);
        fs::set_permissions(
            skill.join("sub").join("a.txt"),
            fs::Permissions::from_mode(0o755),
        )
        .unwrap();
        assert_ne!(before, hash_directory(&skill));
    }
}

/// When removing a copy synced to an engine, a directory symlink must be deleted together with the link itself.
/// On Windows `remove_file` reports Access denied for a directory symlink, which would only leave
/// "copy still present" and make the next copy write through the link into the SSOT.
#[test]
fn remove_path_deletes_directory_and_dangling_symlinks() {
    let temp = TestDir::new("remove-link");
    let source = temp.path().join("source");
    fs::create_dir_all(&source).unwrap();
    fs::write(source.join("SKILL.md"), b"body").unwrap();

    let link = temp.path().join("linked");
    if symlink_dir(&source, &link).is_ok() {
        remove_path(&link);
        assert!(!is_symlink(&link), "link still present: {link:?}");
        assert!(source.join("SKILL.md").is_file(), "target was deleted");
    }

    let dangling = temp.path().join("dangling");
    if symlink_dir(&temp.path().join("missing"), &dangling).is_ok() {
        remove_path(&dangling);
        assert!(!is_symlink(&dangling), "dangling link still present");
    }
}

#[test]
fn source_signature_from_tree_semantics() {
    let tree = json!([
        {"type": "blob", "path": "skill/a.txt", "sha": "aaa"},
        {"type": "blob", "path": "skill/sub/b.txt", "sha": "bbb"},
        {"type": "blob", "path": "other/c.txt", "sha": "ccc"},
        {"type": "tree", "path": "skill/sub", "sha": "ddd"},
        {"type": "blob", "path": "skill/nosha"},
    ]);
    let tree = tree.as_array().unwrap();
    let signature = source_signature_from_tree(tree, "skill").unwrap();
    let mut hasher = Sha256::new();
    hasher.update("skill/a.txt:aaa\nskill/sub/b.txt:bbb");
    assert_eq!(signature, format!("{:x}", hasher.finalize()));
    assert!(source_signature_from_tree(tree, "missing").is_none());
    assert!(source_signature_from_tree(&[], "skill").is_none());
    assert!(source_signature_from_tree(tree, "").is_none());
}

#[test]
fn target_skill_path_guards() {
    let temp = TestDir::new("tsp");
    let root = temp.path().join("skills");
    assert_eq!(
        target_skill_path(&root, "a/b"),
        Some(resolve_lexical(&root.join("a").join("b")))
    );
    fs::create_dir_all(&root).unwrap();
    assert_eq!(target_skill_path(&root, "../x"), None);
    assert_eq!(target_skill_path(&root, "/etc/x"), None);
    let outside = temp.path().join("outside");
    fs::create_dir_all(&outside).unwrap();
    symlink_dir(&outside, &root.join("link")).unwrap();
    assert_eq!(target_skill_path(&root, "link/x"), None);
    fs::create_dir_all(root.join("group")).unwrap();
    assert!(target_skill_path(&root, "group/x").is_some());
    let file_root = temp.path().join("file-root");
    fs::write(&file_root, b"x").unwrap();
    assert_eq!(target_skill_path(&file_root, "a"), None);
}

#[test]
fn assert_not_nested_semantics() {
    let base = Path::new("/tmp/thock-nest-check");
    assert!(assert_not_nested(base, base).is_ok());
    assert!(assert_not_nested(base, &base.join("child")).is_err());
    assert!(assert_not_nested(&base.join("child"), base).is_err());
    assert!(assert_not_nested(&base.join("a"), &base.join("b")).is_ok());
}

#[test]
fn classify_in_dirs_three_states() {
    let temp = TestDir::new("classify");
    let base = temp.path().join("skills");
    fs::create_dir_all(&base).unwrap();
    assert_eq!(classify_in_dirs("demo", std::slice::from_ref(&base)), "off");
    fs::create_dir_all(base.join("demo")).unwrap();
    assert_eq!(
        classify_in_dirs("demo", std::slice::from_ref(&base)),
        "synced"
    );
    fs::remove_dir_all(base.join("demo")).unwrap();
    symlink_dir(
        Path::new("/nonexistent-thock-test-target"),
        &base.join("demo"),
    )
    .unwrap();
    assert_eq!(
        classify_in_dirs("demo", std::slice::from_ref(&base)),
        "orphan"
    );
}

#[test]
fn classify_target_skill_with_home_env() {
    let sandbox = Sandbox::new("home");
    let claude_skills = sandbox.home.path().join(".claude").join("skills");
    fs::create_dir_all(&claude_skills).unwrap();
    assert_eq!(classify_target_skill("demo", "claude"), "off");
    fs::create_dir_all(claude_skills.join("demo")).unwrap();
    assert_eq!(classify_target_skill("demo", "claude"), "synced");
    fs::remove_dir_all(claude_skills.join("demo")).unwrap();
    symlink_dir(
        Path::new("/nonexistent-thock-test-target"),
        &claude_skills.join("demo"),
    )
    .unwrap();
    assert_eq!(classify_target_skill("demo", "claude"), "orphan");
    assert_eq!(classify_target_skill("demo", "bogus-target"), "off");
}

#[test]
fn registry_roundtrip_and_defaults() {
    let temp = TestDir::new("registry");
    let store = TestDir::new("registry-store");
    let _env = EnvGuard::new(&[("THOCK_SKILLS_HUB_HOME", store.path())]);
    let registry = Registry {
        repos: default_repos(),
        skills: vec![json!({"id": "o/n:dir", "directory": "dir", "targets": ["claude"]})],
    };
    save_registry(&registry).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = fs::metadata(registry_path()).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600);
    }
    let loaded = read_registry();
    assert_eq!(loaded.repos.len(), 4);
    assert_eq!(loaded.skills.len(), 1);
    assert_eq!(
        loaded.skills[0].get("id").and_then(Value::as_str),
        Some("o/n:dir")
    );
    fs::write(registry_path(), b"not json").unwrap();
    let loaded = read_registry();
    assert!(loaded.skills.is_empty());
    assert_eq!(loaded.repos.len(), 4);
    fs::write(registry_path(), br#"{"repos":123,"skills":{}}"#).unwrap();
    let loaded = read_registry();
    assert_eq!(loaded.repos.len(), 4);
    assert_eq!(
        loaded.repos[0].get("owner").and_then(Value::as_str),
        Some("anthropics")
    );
    assert!(loaded.skills.is_empty());
    let _ = fs::remove_file(registry_path());
    let loaded = read_registry();
    assert_eq!(loaded.repos.len(), 4);
    assert!(loaded.skills.is_empty());
    let _ = &temp;
}

#[test]
fn purge_expired_trash_ttl() {
    let store = TestDir::new("trash");
    let _env = EnvGuard::new(&[("THOCK_SKILLS_HUB_HOME", store.path())]);
    let old_stamp = now_ms() - (TRASH_TTL_MS + 60_000);
    let new_stamp = now_ms();
    let old_trash = trash_dir().join("b2xk-1");
    fs::create_dir_all(&old_trash).unwrap();
    let registry = Registry {
        repos: default_repos(),
        skills: vec![
            json!({"id": "o/n:old", "directory": "old", "trashedAt": old_stamp, "trashedDirectory": "b2xk-1"}),
            json!({"id": "o/n:new", "directory": "new", "trashedAt": new_stamp, "trashedDirectory": "bmv3-2"}),
            json!({"id": "o/n:live", "directory": "live"}),
        ],
    };
    save_registry(&registry).unwrap();
    purge_expired_trash();
    let after = read_registry();
    assert_eq!(after.skills.len(), 2);
    assert!(after
        .skills
        .iter()
        .all(|s| s.get("directory").and_then(Value::as_str) != Some("old")));
    assert!(!old_trash.exists());
}

// ===== Read-only sources and delete protection (semantics added in this repo) =====

#[test]
fn bundled_creator_skill_is_readonly_everywhere() {
    let sandbox = Sandbox::new("bundled");
    let claude_skills = sandbox.home.path().join(".claude").join("skills");
    let codex_skills = sandbox.home.path().join(".codex").join("skills");
    write_skill(
        &claude_skills,
        crate::creator_skill::SKILL_ID,
        crate::creator_skill::SKILL_ID,
    );
    write_skill(
        &codex_skills,
        crate::creator_skill::SKILL_ID,
        crate::creator_skill::SKILL_ID,
    );

    assert_eq!(
        readonly_kind_for_dir(crate::creator_skill::SKILL_ID),
        Some(ReadonlyKind::Builtin)
    );
    // Deletion is refused, and the files on disk stay as they were.
    let error = delete_local_skill(crate::creator_skill::SKILL_ID, &[]).expect_err("must refuse");
    assert!(
        matches!(error, SkillError::Coded("readonly", _)),
        "got {error:?}"
    );
    assert!(claude_skills.join(crate::creator_skill::SKILL_ID).is_dir());
    assert!(codex_skills.join(crate::creator_skill::SKILL_ID).is_dir());
    // Import is refused too (copying into the SSOT would overwrite the original with the same name in the engine directory).
    let error = import_local_skill(crate::creator_skill::SKILL_ID, &[]).expect_err("must refuse");
    assert!(
        matches!(error, SkillError::Coded("readonly", _)),
        "got {error:?}"
    );
}

#[test]
fn system_and_plugin_sources_are_listed_readonly() {
    let sandbox = Sandbox::new("readonly-scan");
    let codex_home = sandbox.home.path().join(".codex");
    write_skill(
        &codex_home.join("skills").join(".system"),
        "sys-skill",
        "sys-skill",
    );
    let plugin_dir = codex_home
        .join("plugins")
        .join("cache")
        .join("market")
        .join("p1")
        .join("1.0.0")
        .join("skills");
    write_skill(&plugin_dir, "plugin-skill", "plugin-skill");

    let skills = list_installed_skills();
    let sys = skills
        .iter()
        .find(|s| js_string(s.get("directory")) == "sys-skill")
        .expect("system skill listed");
    assert_eq!(js_string(sys.get("sourceKind")), "system");
    assert_eq!(sys.get("readonly"), Some(&json!(true)));
    let plugin = skills
        .iter()
        .find(|s| js_string(s.get("directory")) == "plugin-skill")
        .expect("plugin skill listed");
    assert_eq!(js_string(plugin.get("sourceKind")), "plugin");
    assert_eq!(plugin.get("readonly"), Some(&json!(true)));

    for directory in ["sys-skill", "plugin-skill"] {
        let error = delete_local_skill(directory, &[]).expect_err("readonly source must refuse");
        assert!(
            matches!(error, SkillError::Coded("readonly", _)),
            "got {error:?}"
        );
        let error = import_local_skill(directory, &[]).expect_err("readonly source must refuse");
        assert!(
            matches!(error, SkillError::Coded("readonly", _)),
            "got {error:?}"
        );
    }
}

#[test]
fn local_skills_are_deletable_and_managed_ones_need_uninstall() {
    let sandbox = Sandbox::new("local-delete");
    let claude_skills = sandbox.home.path().join(".claude").join("skills");
    write_skill(&claude_skills, "plain", "plain");
    write_skill(
        &sandbox.home.path().join(".codex").join("skills"),
        "plain",
        "plain",
    );

    let skills = list_installed_skills();
    let plain = skills
        .iter()
        .find(|s| js_string(s.get("directory")) == "plain")
        .expect("local skill listed");
    assert_eq!(js_string(plain.get("sourceKind")), "local");
    assert_eq!(plain.get("readonly"), Some(&json!(false)));
    assert!(scan_target_skill("plain", "codex"));

    let result = delete_local_skill("plain", &["codex".to_string()]).expect("delete");
    let results = result.get("targetResults").unwrap().as_array().unwrap();
    assert_eq!(results[0].get("ok"), Some(&json!(true)));
    assert!(!scan_target_skill("plain", "codex"));
    assert!(
        scan_target_skill("plain", "claude"),
        "claude copy untouched"
    );

    // Managed entries go through uninstall, not delete_local.
    let store_managed = managed_skill_path("plain").unwrap();
    fs::create_dir_all(&store_managed).unwrap();
    fs::write(store_managed.join("SKILL.md"), "---\nname: plain\n---\n").unwrap();
    let mut registry = read_registry();
    registry.skills.push(json!({
        "id": "local:plain",
        "key": "local:plain",
        "directory": "plain",
        "name": "plain",
        "targets": ["claude"],
    }));
    save_registry(&registry).unwrap();
    let error = delete_local_skill("plain", &[]).expect_err("managed refuses");
    assert!(
        matches!(error, SkillError::Coded("conflict", _)),
        "got {error:?}"
    );
}

#[test]
fn unknown_targets_are_rejected_not_silently_filtered() {
    let sandbox = Sandbox::new("targets");
    let dest = managed_skill_path("demo").unwrap();
    write_skill(dest.parent().unwrap(), "demo", "demo");
    let mut registry = read_registry();
    registry.skills.push(json!({
        "id": "local:demo",
        "key": "local:demo",
        "directory": "demo",
        "name": "demo",
        "targets": [],
    }));
    save_registry(&registry).unwrap();
    let error =
        set_skill_targets("local:demo", &["bogus".to_string()]).expect_err("unknown target");
    assert!(
        matches!(error, SkillError::Coded("invalid_input", _)),
        "got {error:?}"
    );
    // Every id of the full target set is valid input (writing each to disk is not the point; this checks the gate).
    for target in TARGETS.iter().filter(|t| t.visible) {
        validate_targets(&[target.id.to_string()]).expect(target.id);
    }
    let _ = &sandbox;
}

#[test]
fn target_list_covers_every_cli_and_reports_availability() {
    let sandbox = Sandbox::new("target-list");
    let home = sandbox.home.path();
    let list = target_list();
    let ids: Vec<&str> = list
        .iter()
        .map(|t| t.get("id").and_then(Value::as_str).unwrap())
        .collect();
    assert_eq!(
        ids,
        vec![
            "claude",
            "codex",
            "kimi",
            "grok",
            "pi",
            "omp",
            "dsh",
            "agy",
            "gemini",
            "opencode",
            "qoder",
            "qoder-cn",
            "hermes",
        ]
    );
    // The hidden agents target is not in the UI list.
    assert!(!ids.contains(&"agents"));
    // Empty sandbox: no engine installed.
    assert!(list
        .iter()
        .all(|t| t.get("available") == Some(&json!(false))));
    // Only targets whose home exists are available; any Antigravity home counts as installed.
    for dir in [".claude", ".grok", ".gemini/antigravity", ".qoder-cn"] {
        fs::create_dir_all(home.join(dir)).unwrap();
    }
    let available = |id: &str| {
        target_list()
            .iter()
            .find(|t| t.get("id").and_then(Value::as_str) == Some(id))
            .and_then(|t| t.get("available"))
            .and_then(Value::as_bool)
            .unwrap()
    };
    assert!(available("claude"), "claude home exists");
    assert!(available("grok"), "grok home exists");
    assert!(available("qoder-cn"), "qoder-cn home exists");
    assert!(available("agy"), "antigravity app home exists");
    assert!(!available("codex"), "no codex home");
    assert!(!available("hermes"), "no hermes home");
}

/// Every installed engine gets the managed copy written into its own skills root, and removal cleans each target too:
/// "supporting every CLI" is not a few more rows in a list, but sync/remove actually landing in each directory.
#[test]
fn sync_and_remove_reach_every_engine_root() {
    let sandbox = Sandbox::new("all-engines");
    let home = sandbox.home.path();
    // Every visible target's home exists -> each is an available target.
    for target in TARGETS.iter().filter(|t| t.visible) {
        for home_dir in target_home_dirs(target) {
            fs::create_dir_all(&home_dir).unwrap();
        }
    }
    let dest = managed_skill_path("demo").unwrap();
    write_skill(dest.parent().unwrap(), "demo", "demo");
    let ids: Vec<String> = TARGETS
        .iter()
        .filter(|t| t.visible)
        .map(|t| t.id.to_string())
        .collect();
    let (all_ok, results) = sync_targets_with_results("demo", &ids);
    assert!(all_ok, "every target syncs: {results:?}");
    for target in TARGETS.iter().filter(|t| t.visible) {
        assert_eq!(classify_target_skill("demo", target.id), "synced");
        for dir in target_dirs(target) {
            assert!(
                dir.join("demo").join("SKILL.md").is_file(),
                "{} missing",
                dir.display()
            );
            assert!(dir.starts_with(home), "{} escaped the sandbox", dir.display());
        }
    }
    // The hidden agents target takes part too (`visible=false` only affects the list).
    let (agents_ok, _) = sync_targets_with_results("demo", &["agents".to_string()]);
    assert!(agents_ok);
    assert_eq!(classify_target_skill("demo", "agents"), "synced");
    let mut all_ids = ids.clone();
    all_ids.push("agents".to_string());
    let results = remove_targets_with_results("demo", &all_ids);
    assert!(results.iter().all(|r| r.get("ok") == Some(&json!(true))), "{results:?}");
    for target in TARGETS.iter() {
        assert_eq!(classify_target_skill("demo", target.id), "off");
    }
}

/// The built-in skill lands in every installed engine's skills root (not just Claude / Codex).
#[test]
fn creator_skill_roots_cover_every_installed_cli() {
    let sandbox = Sandbox::new("builtin-roots");
    let home = sandbox.home.path();
    for dir in [
        ".claude",
        ".grok",
        ".pi/agent",
        ".dsh",
        ".config/opencode",
        ".hermes",
        ".agents",
    ] {
        fs::create_dir_all(home.join(dir)).unwrap();
    }
    let roots = crate::creator_skill::engine_skill_roots();
    for expected in [
        ".claude/skills",
        ".grok/skills",
        ".pi/agent/skills",
        ".dsh/skills",
        ".config/opencode/skills",
        ".hermes/skills",
        ".agents/skills",
    ] {
        assert!(
            roots.contains(&home.join(expected)),
            "{expected} missing from {roots:?}"
        );
    }
    // Engines that are not installed are not written to (`.codex` does not exist).
    assert!(!roots.contains(&home.join(".codex/skills")), "{roots:?}");
}

#[test]
fn sync_target_results_report_partial_failure() {
    let store = TestDir::new("syr");
    let _env = EnvGuard::new(&[("THOCK_SKILLS_HUB_HOME", store.path())]);
    // Source missing: both targets fail, but results are reported per target.
    let (all_ok, results) =
        sync_targets_with_results("missing-skill", &["claude".into(), "codex".into()]);
    assert!(!all_ok);
    assert_eq!(results.len(), 2);
    assert!(results.iter().all(|r| r.get("ok") == Some(&json!(false))));
    assert!(results
        .iter()
        .all(|r| r.get("error").and_then(Value::as_str).is_some()));
}

/// On removal the user's own source copy is kept: the result must be marked `kept`, otherwise the UI can only say "removed"
/// and the icon is still there after a refresh, contradicting itself.
#[test]
fn remove_reports_a_kept_user_copy_instead_of_claiming_removal() {
    let sandbox = Sandbox::new("kept");
    let claude_skills = sandbox.home.path().join(".claude").join("skills");
    let codex_skills = sandbox.home.path().join(".codex").join("skills");
    write_skill(&claude_skills, "demo", "demo");
    let skill = import_local_skill("demo", &["claude".to_string(), "codex".to_string()])
        .expect("import");
    let id = js_string(skill.get("skill").and_then(|s| s.get("id")));
    assert_eq!(classify_target_skill("demo", "codex"), "synced");

    // All targets turned off: the codex copy is deleted, claude is the user's own directory and is kept.
    let removed = set_skill_targets(&id, &[]).expect("remove all");
    let results = removed
        .get("targetResults")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let entry = |target: &str| {
        results
            .iter()
            .find(|r| r.get("target").and_then(Value::as_str) == Some(target))
            .cloned()
            .unwrap_or(Value::Null)
    };
    assert_eq!(entry("codex").get("kept"), Some(&json!(false)));
    assert_eq!(entry("codex").get("ok"), Some(&json!(true)));
    assert_eq!(entry("claude").get("kept"), Some(&json!(true)));
    assert_eq!(entry("claude").get("ok"), Some(&json!(true)));
    assert!(!codex_skills.join("demo").exists());
    assert!(claude_skills.join("demo").join("SKILL.md").is_file());
}

// ===== skill content =====

#[test]
fn read_skill_content_reads_engine_copy_and_rejects_traversal() {
    let sandbox = Sandbox::new("content");
    let claude_skills = sandbox.home.path().join(".claude").join("skills");
    write_skill(&claude_skills, "plain", "plain");
    let payload = read_skill_content("plain").expect("content");
    assert!(js_string(payload.get("markdown")).contains("name: plain"));
    assert_eq!(payload.get("truncated"), Some(&json!(false)));
    // Absolute paths / traversal are always rejected.
    let error = read_skill_content("../plain").expect_err("traversal");
    assert!(
        matches!(error, SkillError::Coded("invalid_input", _)),
        "got {error:?}"
    );
    let error = read_skill_content("/etc/passwd").expect_err("absolute");
    assert!(
        matches!(error, SkillError::Coded("invalid_input", _)),
        "got {error:?}"
    );
    let error = read_skill_content("missing").expect_err("missing");
    assert!(
        matches!(error, SkillError::Coded("not_found", _)),
        "got {error:?}"
    );
}

/// Equivalent of the phase 2 acceptance case (all in temp directories): import -> sync two engines -> remove one copy
/// -> uninstall -> restore; the user's own local source directory stays intact throughout.
#[test]
fn local_lifecycle_import_sync_remove_uninstall_restore() {
    let sandbox = Sandbox::new("lifecycle");
    let claude_skills = sandbox.home.path().join(".claude").join("skills");
    write_skill(&claude_skills, "demo", "demo");

    // Import and sync to two engines; the claude side keeps the user's own directory (not a managed copy).
    let imported =
        import_local_skill("demo", &["claude".to_string(), "codex".to_string()]).expect("import");
    let id = js_string(imported.get("skill").and_then(|skill| skill.get("id")));
    assert_eq!(id, "local:demo");
    assert_eq!(classify_target_skill("demo", "claude"), "synced");
    assert_eq!(classify_target_skill("demo", "codex"), "synced");
    assert!(managed_skill_path("demo").unwrap().is_dir());
    assert!(!is_symlink(&claude_skills.join("demo")));

    // Remove the codex copy: codex is detached, the claude user directory is unaffected.
    let updated = set_skill_targets(&id, &["claude".to_string()]).expect("set targets");
    let results = updated.get("targetResults").unwrap().as_array().unwrap();
    assert!(
        results
            .iter()
            .all(|result| result.get("ok") == Some(&json!(true))),
        "got {results:?}"
    );
    assert_eq!(classify_target_skill("demo", "codex"), "off");
    assert_eq!(classify_target_skill("demo", "claude"), "synced");

    // Uninstall: the copy created by the app (codex) is removed, the managed original goes to the trash; the user's local copy is kept.
    let uninstalled = uninstall_skill(&id).expect("uninstall");
    assert_eq!(uninstalled.get("trashed"), Some(&json!(true)));
    assert_eq!(classify_target_skill("demo", "codex"), "off");
    assert!(!managed_skill_path("demo").unwrap().exists());
    assert!(claude_skills.join("demo").join("SKILL.md").is_file());
    // Uninstall results are reported per target: the protected user copy does not count as a failure.
    let removal_results = uninstalled
        .get("targetResults")
        .unwrap()
        .as_array()
        .unwrap();
    assert!(
        removal_results
            .iter()
            .all(|result| result.get("ok") == Some(&json!(true))),
        "got {removal_results:?}"
    );

    // Restore: rebuild per the targets recorded before uninstall (claude); it points to the user's own directory and stays as is.
    let restored = restore_skill(&id).expect("restore");
    assert_eq!(
        js_string(restored.get("skill").and_then(|skill| skill.get("managed"))),
        "true"
    );
    assert!(managed_skill_path("demo").unwrap().is_dir());
    assert_eq!(classify_target_skill("demo", "claude"), "synced");
    assert_eq!(classify_target_skill("demo", "codex"), "off");
    assert!(claude_skills.join("demo").join("SKILL.md").is_file());
}

#[test]
fn resolve_skill_dir_in_tree_matches_skills_sh_ids() {
    let tree = vec![
        json!({"type": "blob", "path": "skills/web-design-guidelines/SKILL.md"}),
        json!({"type": "blob", "path": "skills/react-best-practices/SKILL.md"}),
        json!({"type": "blob", "path": "deep/nested/react-best-practices/SKILL.md"}),
        json!({"type": "blob", "path": "plugins/stitch-build/skills/react-components/SKILL.md"}),
        json!({"type": "blob", "path": "skills/react-best-practices/references/notes.md"}),
        json!({"type": "tree", "path": "skills/react-best-practices"}),
        json!({"type": "blob", "path": "README.md"}),
    ];
    let dir_for = |id: &str| resolve_skill_dir_in_tree(&tree, id).unwrap_or_default();

    assert_eq!(
        dir_for("web-design-guidelines"),
        "skills/web-design-guidelines"
    );
    // When a directory name appears in several places, take the shallowest.
    assert_eq!(
        dir_for("react-best-practices"),
        "skills/react-best-practices"
    );
    // skills.sh ids carry the repo prefix (as is actually the case for vercel-labs/agent-skills).
    assert_eq!(
        dir_for("vercel-react-best-practices"),
        "skills/react-best-practices"
    );
    // `react:components` is `react-components` in the repo.
    assert_eq!(
        dir_for("react:components"),
        "plugins/stitch-build/skills/react-components"
    );
    assert_eq!(dir_for("no-such-skill"), "");
    // A root SKILL.md is not the responsibility of directory matching.
    assert_eq!(dir_for("skills"), "");

    // Install path: return the given directory as is when usable, otherwise fall back to the matched result.
    assert_eq!(
        resolve_existing_skill_dir(&tree, "skills/react-best-practices").unwrap_or_default(),
        "skills/react-best-practices"
    );
    assert_eq!(
        resolve_existing_skill_dir(&tree, "vercel-react-best-practices").unwrap_or_default(),
        "skills/react-best-practices"
    );
    assert_eq!(resolve_existing_skill_dir(&tree, "nope"), None);
    assert!(dir_has_skill_md(&tree, "skills/web-design-guidelines"));
    // The directory set is taken by prefix (same as upstream): a directory without SKILL.md is not an installable directory.
    assert!(!dir_has_skill_md(
        &tree,
        "skills/react-best-practices/references"
    ));
}

// ---- Claude Code: what arrives by itself, what is off

fn claude_file(sandbox: &Sandbox, path: &str, text: &str) -> PathBuf {
    let path = sandbox.home.path().join(".claude").join(path);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(&path, text).unwrap();
    path
}

fn plugin_fixture(sandbox: &Sandbox) {
    let root = sandbox.home.path().join(".claude/plugins/cache/mkt/pack/1.0.0");
    write_skill(&root.join("skills"), "pages", "design-page");
    write_skill(&root.join("skills/deep"), "charts", "charts");
    write_skill(&root.join("skills/deep"), "draft", "draft");
    write_skill(sandbox.home.path(), "outside", "outside");
    fs::create_dir_all(root.join(".claude-plugin")).unwrap();
    fs::write(
        root.join(".claude-plugin/plugin.json"),
        r#"{"name":"pack","skills":["./skills/deep/charts","../../../../../../outside"]}"#,
    )
    .unwrap();
    let installed = json!({ "version": 2, "plugins": {
        "pack@mkt": [{ "scope": "user", "installPath": root }],
        "other@mkt": [{ "scope": "project", "installPath": root }],
        "empty@mkt": [{ "scope": "user", "installPath": sandbox.home.path().join("nothing") }],
    } });
    claude_file(sandbox, "plugins/installed_plugins.json", &installed.to_string());
}

#[test]
fn claude_switches_change_one_key_and_keep_the_rest_of_the_file() {
    let sandbox = Sandbox::new("claude-switch");
    let before = "{\n    \"zeta\": 1,\n    \"skillOverrides\": {\n        \"deploy\": \"name-only\"\n    },\n    \"env\": {\n        \"KEY\": \"secret\"\n    },\n    \"alpha\": [\n        true\n    ]\n}";
    let file = claude_file(&sandbox, "settings.json", before);
    let read = || fs::read_to_string(&file).unwrap();
    let skill = |names: Value, enabled: bool| {
        set_claude(&json!({ "kind": "skill", "names": names, "enabled": enabled }))
    };

    skill(json!(["tdd", "test-first"]), false).unwrap();
    assert_eq!(
        read(),
        before.replace("\"name-only\"", "\"name-only\",\n        \"tdd\": \"off\",\n        \"test-first\": \"off\"")
    );
    assert_eq!(arriving()["off"], json!(["tdd", "test-first"]));
    skill(json!(["tdd", "test-first"]), true).unwrap();
    assert_eq!(read(), before);
    // A state the user chose for himself is not "off": switching on keeps it.
    skill(json!(["deploy"]), true).unwrap();
    assert_eq!(read(), before);

    for (kind, line) in [("bundled", "\"disableBundledSkills\": true"), ("account", "\"syncClaudeAiSkills\": false")] {
        set_claude(&json!({ "kind": kind, "enabled": false })).unwrap();
        assert!(read().contains(line), "{kind}");
        assert_eq!(arriving()[kind], json!({ "on": false, "skills": [] }), "still there to switch on");
        set_claude(&json!({ "kind": kind, "enabled": true })).unwrap();
        assert_eq!(read(), before);
        assert_eq!(arriving()[kind], Value::Null);
    }
}

#[test]
fn claude_switches_refuse_what_they_cannot_change_safely() {
    let sandbox = Sandbox::new("claude-refuse");
    let off = json!({ "kind": "bundled", "enabled": false });
    // Claude Code is not here: no folder is made for it.
    assert!(matches!(set_claude(&off), Err(SkillError::Coded("not_found", _))));
    assert!(!sandbox.home.path().join(".claude").exists());
    assert_eq!(arriving()["available"], json!(false));

    for broken in ["{ \"env\": {},, }", "[]", "{ // note\n}"] {
        let file = claude_file(&sandbox, "settings.json", broken);
        assert!(matches!(set_claude(&off), Err(SkillError::Coded("invalid_config", _))), "{broken}");
        assert_eq!(fs::read_to_string(&file).unwrap(), broken);
        assert!(arriving()["error"].is_string());
    }
    let odd = "{\"skillOverrides\":[]}";
    let file = claude_file(&sandbox, "settings.json", odd);
    let skill = json!({ "kind": "skill", "names": ["tdd"], "enabled": false });
    assert!(set_claude(&skill).is_err());
    assert_eq!(fs::read_to_string(&file).unwrap(), odd);
    for bad in [
        json!({ "kind": "skill", "names": [], "enabled": false }),
        json!({ "kind": "skill", "names": ["a\nb"], "enabled": false }),
        json!({ "kind": "skill", "names": ["a"] }),
        json!({ "kind": "plugin", "id": "nobody@mkt", "enabled": true }),
        json!({ "kind": "hooks", "enabled": true }),
    ] {
        assert!(set_claude(&bad).is_err(), "{bad}");
    }
    assert_eq!(fs::read_to_string(&file).unwrap(), odd);
}

#[test]
fn claude_settings_are_made_when_there_are_none() {
    let sandbox = Sandbox::new("claude-first");
    fs::create_dir_all(sandbox.home.path().join(".claude")).unwrap();
    // On is how it starts: nothing to write.
    set_claude(&json!({ "kind": "account", "enabled": true })).unwrap();
    let file = sandbox.home.path().join(".claude/settings.json");
    assert!(!file.exists());
    set_claude(&json!({ "kind": "account", "enabled": false })).unwrap();
    assert_eq!(fs::read_to_string(file).unwrap(), "{\n  \"syncClaudeAiSkills\": false\n}\n");
}

#[test]
fn bundled_skills_are_the_ones_a_session_named() {
    let sandbox = Sandbox::new("claude-bundled");
    write_skill(&sandbox.home.path().join(".claude/skills"), "review-mine", "code-review");
    let names = |value: &Value| -> Vec<String> {
        value["bundled"]["skills"].as_array().into_iter().flatten().map(|s| js_string(s.get("name"))).collect()
    };
    assert_eq!(arriving()["bundled"], Value::Null);
    let told = ["help", "loop", "simplify", "code-review", "pack:loop"].map(str::to_string);
    remember_bundled(&told);
    // Not commands, not one the user's own skill stands in for.
    assert_eq!(names(&arriving()), ["loop", "simplify"]);
    // Off, the next session does not name it any more: it stays.
    set_claude(&json!({ "kind": "skill", "names": ["loop"], "enabled": false })).unwrap();
    remember_bundled(&["simplify".to_string(), "debug".to_string()]);
    assert_eq!(names(&arriving()), ["debug", "loop", "simplify"]);
    assert_eq!(arriving()["off"], json!(["loop"]));
}

#[test]
fn account_skills_are_listed_apart_and_never_deleted() {
    let sandbox = Sandbox::new("claude-account");
    let skills = sandbox.home.path().join(".claude/skills");
    write_skill(&skills.join("synced/one"), "pdf", "pdf");
    let list = arriving();
    assert_eq!(list["account"]["on"], json!(true));
    assert_eq!(list["account"]["skills"][0]["directory"], "synced/one/pdf");
    let row = list_installed_skills().into_iter().find(|s| s["name"] == "pdf").unwrap();
    assert_eq!((&row["sourceKind"], &row["readonly"]), (&json!("account"), &json!(true)));
    for refused in [
        delete_local_skill("synced/one/pdf", &[]),
        delete_local_skill("synced", &[]),
        import_local_skill("synced/one/pdf", &["codex".to_string()]),
    ] {
        assert!(matches!(refused, Err(SkillError::Coded("readonly", _))));
    }
    assert!(skills.join("synced/one/pdf/SKILL.md").is_file());
    assert!(js_string(read_skill_content("synced/one/pdf").unwrap().get("markdown")).contains("body"));
}

#[test]
fn plugin_skills_come_from_the_plugin_folder_only() {
    let sandbox = Sandbox::new("claude-plugin");
    plugin_fixture(&sandbox);
    let plugins = arriving()["plugins"].clone();
    // The one in no list and too deep to be found is not loaded by the CLI.
    assert_eq!(
        plugins,
        json!([{ "id": "pack@mkt", "name": "pack", "on": false, "skills": [
            { "name": "charts", "description": "test skill", "directory": "skills/deep/charts" },
            { "name": "design-page", "description": "test skill", "directory": "skills/pages" },
        ] }])
    );
    set_claude(&json!({ "kind": "plugin", "id": "pack@mkt", "enabled": true })).unwrap();
    assert_eq!(arriving()["plugins"][0]["on"], json!(true));
    set_claude(&json!({ "kind": "plugin", "id": "pack@mkt", "enabled": false })).unwrap();
    assert_eq!(arriving()["plugins"][0]["on"], json!(false));

    let text = plugin_skill_content("pack@mkt", "skills/pages").unwrap();
    assert!(js_string(text.get("markdown")).contains("design-page"));
    for (id, directory) in [("pack@mkt", "../../../../../../outside"), ("pack@mkt", "skills/deep/draft"), ("other@mkt", "skills/pages")] {
        assert!(plugin_skill_content(id, directory).is_err(), "{id} {directory}");
    }
}

#[test]
fn usage_is_read_from_the_cli_count_and_nothing_else_leaves() {
    let sandbox = Sandbox::new("claude-usage");
    fs::create_dir_all(sandbox.home.path().join(".claude")).unwrap();
    assert_eq!(arriving()["usage"], Value::Null);
    let state = json!({
        "oauthAccount": { "emailAddress": "ada@example.com" },
        "skillUsage": { "tdd": { "usageCount": 4, "lastUsedAt": 1787843854660i64 } },
    });
    fs::write(sandbox.home.path().join(".claude.json"), state.to_string()).unwrap();
    let answer = arriving();
    assert_eq!(answer["usage"]["tdd"]["count"], json!(4));
    assert_eq!(answer["usage"]["tdd"]["lastUsedAt"].as_f64(), Some(1787843854660.0));
    assert!(!answer.to_string().contains("ada@"));
}
