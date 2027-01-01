//! A home of its own for tests that read the CLI config and the app settings.

use std::ffi::OsString;
use std::path::{Path, PathBuf};

pub(crate) struct TestHome {
    pub dir: PathBuf,
    previous: Vec<(&'static str, Option<OsString>)>,
    _lock: parking_lot::MutexGuard<'static, ()>,
}

impl TestHome {
    pub fn new() -> Self {
        let lock = crate::paths::HOME_ENV_LOCK.lock();
        let dir = std::env::temp_dir().join(format!("kitsubi-mcp-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(dir.join("ws")).unwrap();
        let dir = dunce::canonicalize(dir).unwrap();
        let previous = ["HOME", "USERPROFILE", "CLAUDE_CONFIG_DIR", "CODEX_HOME"]
            .into_iter()
            .map(|key| (key, std::env::var_os(key)))
            .collect();
        for key in ["HOME", "USERPROFILE", "CLAUDE_CONFIG_DIR", "CODEX_HOME"] {
            std::env::set_var(key, &dir);
        }
        crate::paths::ensure_dirs().unwrap();
        Self { dir, previous, _lock: lock }
    }

    pub fn workspace(&self) -> String {
        self.dir.join("ws").to_string_lossy().into_owned()
    }

    /// The user's `.claude.json`: servers for every folder, and local ones of the workspace.
    pub fn claude(&self, user: serde_json::Value, local: serde_json::Value) {
        let root = serde_json::json!({
            "mcpServers": user,
            "projects": { self.workspace(): { "mcpServers": local } },
        });
        std::fs::write(self.dir.join(".claude.json"), root.to_string()).unwrap();
    }

    /// The workspace's own `.mcp.json`.
    pub fn project(&self, servers: serde_json::Value) {
        let root = serde_json::json!({ "mcpServers": servers });
        std::fs::write(self.dir.join("ws/.mcp.json"), root.to_string()).unwrap();
    }

    pub fn db(&self) -> crate::db::Db {
        let db = crate::db::Db::open_at(&self.dir.join("test.db")).unwrap();
        db.0.lock()
            .execute(
                "INSERT OR IGNORE INTO workspaces(id, path, name) VALUES ('w', ?1, 'test')",
                rusqlite::params![self.workspace()],
            )
            .unwrap();
        db
    }

    #[cfg(unix)]
    pub fn script(&self, name: &str, body: &str) -> String {
        use std::os::unix::fs::PermissionsExt;
        let path = self.dir.join(name);
        write_script(&path, body);
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        path.to_string_lossy().into_owned()
    }
}

fn write_script(path: &Path, body: &str) {
    std::fs::write(path, format!("#!/bin/sh\n{body}\n")).unwrap();
}

impl Drop for TestHome {
    fn drop(&mut self) {
        for (key, value) in &self.previous {
            match value {
                Some(value) => std::env::set_var(key, value),
                None => std::env::remove_var(key),
            }
        }
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}
