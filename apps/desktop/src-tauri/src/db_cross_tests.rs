//! Test del db che coinvolgono altri moduli dell'app (history, git): stanno
//! qui perché thock-db non dipende da loro.
use crate::db::Db;

struct Scratch(std::path::PathBuf);
impl Scratch {
    fn new() -> Self {
        let dir = std::env::temp_dir().join(format!("thock-db-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }
    fn path(&self, name: &str) -> std::path::PathBuf {
        self.0.join(name)
    }
}
impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[test]
fn session_model_survives_reopen_per_engine_and_session_in_any_write_order() {
    let scratch = Scratch::new();
    let path = scratch.path("app.db");
    let db = Db::open_at(&path).unwrap();
    // Three engines share one session id. OMP changes models, Claude
    // picks one explicitly, and Codex has no request-side model record.
    let writes = [
        ("omp", "old", 10),
        ("omp", "mint", 30),
        ("claude", "flash-code", 20),
    ];
    let orders = [
        [0, 1, 2],
        [0, 2, 1],
        [1, 0, 2],
        [1, 2, 0],
        [2, 0, 1],
        [2, 1, 0],
    ];
    for (i, order) in orders.iter().enumerate() {
        let id = format!("s{i}");
        for engine in ["omp", "claude", "codex"] {
            db.0.lock()
                .execute(
                    "INSERT INTO sessions(engine, session_id, workspace_path, file_path, file_size, file_mtime_ms)
                     VALUES(?1, ?2, '/ws', 'f.jsonl', 1, 1)",
                    [engine, &id],
                )
                .unwrap();
        }
        for &index in order {
            let (engine, model, stamp) = writes[index];
            db.remember_session_model(engine, &id, &format!("relay{i}/{model}"), stamp)
                .unwrap();
        }
    }
    drop(db);

    let db = Db::open_at(&path).unwrap();
    for (i, order) in orders.iter().enumerate() {
        let id = format!("s{i}");
        for (engine, expected) in [
            ("omp", Some(format!("relay{i}/mint"))),
            ("claude", Some(format!("relay{i}/flash-code"))),
            ("codex", None),
        ] {
            let session = crate::history::reader::session_meta_by_id(&db, engine, &id)
                .unwrap()
                .unwrap();
            assert_eq!(session.model, expected, "{engine}/{id}, order {order:?}");
        }
    }
}

#[test]
fn workspace_metadata_includes_repository_facts_only_for_repositories() {
    let scratch = Scratch::new();
    let db = Db::open_at(&scratch.path("app.db")).unwrap();
    let repo_path = scratch.path("repo");
    let repo = git2::Repository::init(&repo_path).unwrap();
    std::fs::write(repo_path.join("tracked.txt"), "clean\n").unwrap();
    let mut index = repo.index().unwrap();
    index.add_path(std::path::Path::new("tracked.txt")).unwrap();
    index.write().unwrap();
    let tree_id = index.write_tree().unwrap();
    let tree = repo.find_tree(tree_id).unwrap();
    let signature = git2::Signature::now("test", "test@example.com").unwrap();
    let head = repo
        .commit(Some("HEAD"), &signature, &signature, "init", &tree, &[])
        .unwrap();
    let plain_path = scratch.path("plain");
    std::fs::create_dir(&plain_path).unwrap();
    {
        let conn = db.0.lock();
        conn.execute(
            "INSERT INTO workspaces(id, path, name) VALUES(?1, ?2, ?3)",
            rusqlite::params!["repo-id", repo_path.to_string_lossy(), "repo"],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO workspaces(id, path, name) VALUES(?1, ?2, ?3)",
            rusqlite::params!["plain-id", plain_path.to_string_lossy(), "plain"],
        )
        .unwrap();
    }

    let repository = serde_json::to_value(
        crate::git::workspace_metadata(&db, &repo_path.to_string_lossy())
            .unwrap()
            .unwrap(),
    )
    .unwrap();
    assert_eq!(repository["gitBranch"], repo.head().unwrap().shorthand().unwrap());
    assert_eq!(repository["gitHead"], head.to_string());
    assert_eq!(repository["dirty"], false);

    let plain = serde_json::to_value(
        crate::git::workspace_metadata(&db, &plain_path.to_string_lossy())
            .unwrap()
            .unwrap(),
    )
    .unwrap();
    assert!(plain.get("gitBranch").is_none());
    assert!(plain.get("gitHead").is_none());
    assert!(plain.get("dirty").is_none());
}
