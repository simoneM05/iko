//! Database SQLite dell'app (~/.kitsubi/app.db). Livello 1: usa solo thock-core.
use parking_lot::Mutex;
use rusqlite::{Connection, OptionalExtension};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicI64, Ordering};

pub mod tasks;
pub mod usage;

static WRITE_STAMP: AtomicI64 = AtomicI64::new(0);

/// Monotonic write stamp sampled synchronously at the command entry point
/// before `spawn_blocking`. Even when two calls land in the same millisecond
/// or their blocking tasks acquire the writer mutex out of call order,
/// `next_write_stamp()` strictly increases with call order.
pub fn next_write_stamp() -> i64 {
    let wall = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
        .saturating_mul(1_000);
    let mut prev = WRITE_STAMP.load(Ordering::Relaxed);
    loop {
        let next = wall.max(prev + 1);
        match WRITE_STAMP.compare_exchange_weak(prev, next, Ordering::SeqCst, Ordering::Relaxed) {
            Ok(_) => return next,
            Err(actual) => prev = actual,
        }
    }
}

/// Raise the stamp counter past every stamp already on disk. The counter
/// restarts with the process, so a row stamped while the wall clock ran ahead
/// would otherwise make every later choice look stale (and be dropped by the
/// `updated_at` guard) until real time caught up.
fn seed_write_stamp(conn: &Connection) -> rusqlite::Result<()> {
    let stored: Option<i64> = conn.query_row(
        "SELECT MAX(updated_at) FROM (
             SELECT MAX(updated_at) AS updated_at FROM session_models
             UNION ALL SELECT MAX(updated_at) FROM session_efforts
             UNION ALL SELECT MAX(updated_at) FROM session_providers
         )",
        [],
        |r| r.get(0),
    )?;
    if let Some(stored) = stored {
        WRITE_STAMP.fetch_max(stored, Ordering::SeqCst);
    }
    Ok(())
}

/// Folded into the scanner's stat signature so a schema/derivation change
/// still invalidates cached parse results. Version 3 also revalidates the
/// workspace attribution of unchanged Qoder transcripts.
pub const CACHE_VERSION: &str = "3";

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceMetadata {
    pub id: String,
    pub path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub git_branch: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub git_head: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dirty: Option<bool>,
}
/// Writer plus a dedicated read-only connection. WAL lets the reader run on
/// its own snapshot while the writer holds an index transaction; sharing one
/// connection made every `list_sessions`/`search` wait for a full FTS rebuild.
pub struct Db(pub Mutex<Connection>, Mutex<Connection>, PendingSessionModels);

type PendingSessionModels = Mutex<HashMap<(String, String), (i64, String)>>;

/// A completed turn's choice can be read by the next send before SQLite's
/// writer is available. Drop retires only this write, never a newer choice.
pub struct SessionModelWrite {
    db: std::sync::Arc<Db>,
    key: (String, String),
    model: String,
    stamp: i64,
}

impl SessionModelWrite {
    pub fn persist(self) -> Result<(), String> {
        self.db.remember_session_model(&self.key.0, &self.key.1, &self.model, self.stamp)
    }
}

impl Drop for SessionModelWrite {
    fn drop(&mut self) {
        let mut pending = self.db.2.lock();
        if pending.get(&self.key).is_some_and(|(stamp, _)| *stamp == self.stamp) {
            pending.remove(&self.key);
        }
    }
}

impl Db {
    /// Reader for hot query paths. Never use it for INSERT/UPDATE/DELETE:
    /// the connection runs with `query_only`, which rejects writes.
    pub fn read(&self) -> parking_lot::MutexGuard<'_, Connection> {
        self.1.lock()
    }

    /// Non-blocking passive WAL checkpoint so long-lived reader/writer
    /// connections do not let `app.db-wal` grow without bound after background
    /// index passes settle.
    pub fn wal_checkpoint_passive(&self) -> Result<(i64, i64), String> {
        let conn = self.0.lock();
        conn.query_row("PRAGMA wal_checkpoint(PASSIVE)", [], |r| {
            Ok((r.get(1)?, r.get(2)?))
        })
        .map_err(|e| e.to_string())
    }

    pub fn open() -> rusqlite::Result<Self> {
        Self::open_at(&thock_core::paths::db_path())
    }
    pub fn open_at(path: &std::path::Path) -> rusqlite::Result<Self> {
        // The db sits next to config.json (provider API keys): owner-only.
        // Touch the file first so the permission lands before sqlite's own
        // lazy creation can pick a looser umask default.
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::OpenOptions::new()
                .create(true)
                .write(true)
                .open(path);
            if let Err(e) = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600)) {
                eprintln!("[db] chmod 0600 {}: {e}", path.display());
            }
        }
        let conn = Connection::open(path)?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "synchronous", "NORMAL")?;
        // Cap retained WAL size after checkpoints so a multi-hundred-MB
        // first-time FTS index does not keep `app.db-wal` bloated forever.
        conn.pragma_update(None, "journal_size_limit", 16_i64 * 1024 * 1024)?;
        // The memory MCP child (a separate process the CLI spawns) writes
        // through its own connection while the app holds one: a busy writer
        // must wait for the short write lock, not fail the tool call.
        conn.busy_timeout(std::time::Duration::from_secs(5))?;
        // ON DELETE CASCADE keeps session_messages/messages_fts and
        // fts_state in step with every sessions-row delete path (session
        // delete, stale pruning, workspace removal) without each site
        // remembering the index tables. No pre-existing table declares an
        // FK, so enabling enforcement changes nothing else.
        conn.pragma_update(None, "foreign_keys", "ON")?;
        migrate(&conn)?;
        seed_write_stamp(&conn)?;
        // A separate connection takes its own WAL snapshot. `query_only`
        // turns an accidental write here into an immediate SQLITE_READONLY
        // instead of a second writer racing the indexer.
        let reader = Connection::open(path)?;
        reader.busy_timeout(std::time::Duration::from_secs(5))?;
        reader.pragma_update(None, "query_only", true)?;
        // Fold any WAL left by a previous unclean exit into the main file so
        // the next write restarts the log and trims it to `journal_size_limit`.
        // PASSIVE never waits on other connections; failure only skips it.
        let _ = conn.query_row("PRAGMA wal_checkpoint(PASSIVE)", [], |_| Ok(()));
        Ok(Self(Mutex::new(conn), Mutex::new(reader), Mutex::default()))
    }

    /// All registered workspace roots (session attribution + path confinement).
    pub fn workspace_paths(&self) -> Result<Vec<String>, String> {
        let conn = self.read();
        let mut stmt = conn
            .prepare("SELECT path FROM workspaces")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| r.get::<_, String>(0))
            .map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        for row in rows {
            match row {
                Ok(path) => out.push(path),
                Err(e) => eprintln!("[db] skipping undecodable workspace row: {e}"),
            }
        }
        Ok(out)
    }

    /// Return the persistent registration identity for an exact workspace path.
    pub fn workspace_metadata(&self, path: &str) -> Result<Option<WorkspaceMetadata>, String> {
        let conn = self.read();
        let metadata = conn
            .query_row(
                "SELECT id, path, name FROM workspaces WHERE path=?1",
                [path],
                |row| {
                    Ok(WorkspaceMetadata {
                        id: row.get(0)?,
                        path: row.get(1)?,
                        name: row.get(2)?,
                        git_branch: None,
                        git_head: None,
                        dirty: None,
                    })
                },
            )
            .optional()
            .map_err(|error| error.to_string())?;
        drop(conn);
        // I dati del repository (ramo, HEAD, dirty) li aggiunge
        // git::workspace_metadata: thock-db non conosce git.
        Ok(metadata)
    }
    /// Directories the user explicitly granted file access to on top of the
    /// registered workspaces (the on-demand grant flow, files::grant_root).
    pub fn granted_roots(&self) -> Result<Vec<String>, String> {
        let conn = self.read();
        let mut stmt = conn
            .prepare("SELECT path FROM granted_roots ORDER BY granted_at")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| r.get::<_, String>(0))
            .map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        for row in rows {
            match row {
                Ok(path) => out.push(path),
                Err(e) => eprintln!("[db] skipping undecodable granted_roots row: {e}"),
            }
        }
        Ok(out)
    }

    pub fn add_granted_root(&self, path: &str) -> Result<(), String> {
        let conn = self.0.lock();
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);
        conn.execute(
            "INSERT OR IGNORE INTO granted_roots(path, granted_at) VALUES(?1, ?2)",
            rusqlite::params![path, now],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn remove_granted_root(&self, path: &str) -> Result<(), String> {
        let conn = self.0.lock();
        conn.execute("DELETE FROM granted_roots WHERE path=?1", [path])
            .map_err(|e| e.to_string())?;
        Ok(())
    }
    /// The latest request selector, not the model reported by the provider.
    pub fn session_model(&self, engine: &str, session_id: &str) -> Result<Option<String>, String> {
        // Sample before reading SQLite. If the job drops its in-memory entry
        // after that sample, either we saw it or its newer row is now on disk.
        let pending = self.2.lock().get(&(engine.to_owned(), session_id.to_owned())).cloned();
        let saved: Option<(i64, String)> = self.read()
            .query_row(
                "SELECT updated_at, model FROM session_models WHERE engine=?1 AND session_id=?2",
                rusqlite::params![engine, session_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()
            .map_err(|error| error.to_string())?;
        Ok(match (pending, saved) {
            (Some((stamp, model)), Some((saved_at, _))) if stamp > saved_at => Some(model),
            (pending, saved) => saved.or(pending).map(|(_, model)| model),
        })
    }

    /// Publish a completed turn's selector, then persist the returned write on
    /// a blocking thread. Stamps are assigned when turns are sent, not when
    /// different engines happen to report completion.
    pub fn stage_session_model(
        self: &std::sync::Arc<Self>,
        engine: String,
        session_id: String,
        model: String,
        stamp: i64,
    ) -> SessionModelWrite {
        let key = (engine, session_id);
        let mut pending = self.2.lock();
        if pending.get(&key).is_none_or(|(current, _)| stamp > *current) {
            pending.insert(key.clone(), (stamp, model.clone()));
        }
        SessionModelWrite { db: std::sync::Arc::clone(self), key, model, stamp }
    }

    pub fn remember_session_model(
        &self,
        engine: &str,
        session_id: &str,
        model: &str,
        now: i64,
    ) -> Result<(), String> {
        let conn = self.0.lock();
        conn.execute(
            "INSERT INTO session_models(engine, session_id, model, updated_at)
             VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(engine, session_id) DO UPDATE
                SET model=excluded.model, updated_at=excluded.updated_at
              WHERE excluded.updated_at >= session_models.updated_at",
            rusqlite::params![engine, session_id, model, now],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    /// Remember the reasoning effort a session ran, beside its model. The
    /// picker follows the session, so a session reopened after a restart — or
    /// on the phone — keeps running the level it used instead of the engine
    /// default.
    pub fn remember_session_effort(
        &self,
        engine: &str,
        session_id: &str,
        effort: &str,
        now: i64,
    ) -> Result<(), String> {
        let conn = self.0.lock();
        conn.execute(
            "INSERT INTO session_efforts(engine, session_id, effort, updated_at)
             VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(engine, session_id) DO UPDATE
                SET effort=excluded.effort, updated_at=excluded.updated_at
              WHERE excluded.updated_at >= session_efforts.updated_at",
            rusqlite::params![engine, session_id, effort, now],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    /// Remember the in-app channel a session ran. Spawn injects that channel's
    /// env onto the child and never rewrites the CLI's own files, so this row
    /// is what keeps two concurrent sessions of the same engine on different
    /// channels across restarts and other clients.
    pub fn remember_session_provider(
        &self,
        engine: &str,
        session_id: &str,
        provider_id: &str,
        now: i64,
    ) -> Result<(), String> {
        let conn = self.0.lock();
        conn.execute(
            "INSERT INTO session_providers(engine, session_id, provider_id, updated_at)
             VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(engine, session_id) DO UPDATE
                SET provider_id=excluded.provider_id, updated_at=excluded.updated_at
              WHERE excluded.updated_at >= session_providers.updated_at",
            rusqlite::params![engine, session_id, provider_id, now],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    /// Approve (or re-approve) a device. Unknown ids are ignored: the row is
    /// created by the device's own request, never by the UI.
    pub fn record_accepted_internal_frame_hash(
        &self,
        engine: &str,
        session_id: &str,
        frame_hash: &str,
        workspace_path: &str,
    ) -> Result<bool, String> {
        let conn = self.0.lock();
        let changed = conn
            .execute(
                "INSERT OR IGNORE INTO accepted_internal_frames(engine, session_id, frame_hash, workspace_path)
                 VALUES(?1, ?2, ?3, ?4)",
                rusqlite::params![engine, session_id, frame_hash, workspace_path],
            )
            .map_err(|error| error.to_string())?;
        if changed == 0 {
            return Ok(false);
        }
        // The FTS stamp only tracks file stat + INDEX_VERSION, so a frame the
        // engine already wrote (and the indexer may already have ingested)
        // would stay searchable forever. Drop the stamp under the same lock:
        // PENDING_FROM treats a missing row as pending and the next pass
        // re-indexes with this identity hidden. Stale session_messages rows
        // are replaced by that re-index.
        conn.execute(
            "DELETE FROM fts_state WHERE engine=?1 AND session_id=?2",
            rusqlite::params![engine, session_id],
        )
        .map_err(|error| error.to_string())?;
        Ok(true)
    }

    pub fn accepted_internal_frames(
        &self,
        engine: &str,
        session_id: &str,
    ) -> Result<(HashSet<String>, String), String> {
        let conn = self.read();
        accepted_internal_frames_from(&conn, engine, session_id)
    }

    /// Every recorded identity, grouped `engine -> session -> set`, plus a
    /// signature over the whole table. The scanner folds the table signature
    /// into its global stat signature so newly recorded identities re-open a
    /// scan that no file change would otherwise justify, and compares each
    /// row's stored per-session signature to decide which files to re-derive.
    pub fn accepted_internal_frame_index(&self) -> Result<(AcceptedFrameIndex, String), String> {
        let conn = self.read();
        let mut stmt = conn
            .prepare(
                "SELECT engine, session_id, frame_hash FROM accepted_internal_frames
                 ORDER BY engine, session_id, frame_hash",
            )
            .map_err(|error| error.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                ))
            })
            .map_err(|error| error.to_string())?;
        let mut index: HashMap<String, HashMap<String, HashSet<String>>> = HashMap::new();
        let mut hasher = Sha256::new();
        let mut any = false;
        for row in rows {
            let (engine, session_id, frame_hash) = row.map_err(|error| error.to_string())?;
            hasher.update(engine.as_bytes());
            hasher.update(b"/");
            hasher.update(session_id.as_bytes());
            hasher.update(b"/");
            hasher.update(frame_hash.as_bytes());
            any = true;
            index
                .entry(engine)
                .or_default()
                .entry(session_id)
                .or_default()
                .insert(frame_hash);
        }
        // Per-session signatures are derived once here: the scanner asks for
        // them per candidate file, and re-hashing a set per candidate would
        // make a cold scan quadratic in recorded frames.
        let index = index
            .into_iter()
            .map(|(engine, sessions)| {
                let sessions = sessions
                    .into_iter()
                    .map(|(session_id, hashes)| {
                        let signature = accepted_frame_set_signature(&hashes);
                        (session_id, AcceptedFrameSet { hashes, signature })
                    })
                    .collect();
                (engine, sessions)
            })
            .collect();
        let signature = if any {
            format!("{:x}", hasher.finalize())
        } else {
            String::new()
        };
        Ok((index, signature))
    }
}

/// One session's recorded frame identities plus the signature that identifies
/// the set. An empty set signs as `""`, matching the stored column default so
/// sessions that never carried an internal frame are never re-derived.
#[derive(Debug, Default)]
pub struct AcceptedFrameSet {
    pub hashes: HashSet<String>,
    pub signature: String,
}

/// Recorded frame identities grouped by engine, then native session id.
pub type AcceptedFrameIndex = HashMap<String, HashMap<String, AcceptedFrameSet>>;

/// Identity set plus its signature, readable through a caller-owned connection.
/// The indexer re-checks the signature under its write lock (same connection),
/// so a frame recorded while a file was being parsed cannot be published.
pub fn accepted_internal_frames_from(
    conn: &rusqlite::Connection,
    engine: &str,
    session_id: &str,
) -> Result<(HashSet<String>, String), String> {
    let mut stmt = conn
        .prepare(
            "SELECT frame_hash FROM accepted_internal_frames WHERE engine=?1 AND session_id=?2 ORDER BY frame_hash",
        )
        .map_err(|error| error.to_string())?;
    let rows = stmt
        .query_map(rusqlite::params![engine, session_id], |row| {
            row.get::<_, String>(0)
        })
        .map_err(|error| error.to_string())?;
    let mut hashes = HashSet::new();
    for row in rows {
        hashes.insert(row.map_err(|error| error.to_string())?);
    }
    let signature = accepted_frame_set_signature(&hashes);
    Ok((hashes, signature))
}

/// Identity of one session's accepted-frame set: two sets with the same
/// members produce the same signature regardless of insertion order.
pub fn accepted_frame_set_signature(hashes: &HashSet<String>) -> String {
    if hashes.is_empty() {
        return String::new();
    }
    let mut ordered: Vec<&str> = hashes.iter().map(String::as_str).collect();
    ordered.sort_unstable();
    let mut hasher = Sha256::new();
    for hash in ordered {
        hasher.update(hash.as_bytes());
    }
    format!("{:x}", hasher.finalize())
}

fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS workspaces(
            id TEXT PRIMARY KEY,
            path TEXT UNIQUE NOT NULL,
            name TEXT NOT NULL,
            last_opened_at INTEGER
        );
        CREATE TABLE IF NOT EXISTS sessions(
            engine TEXT NOT NULL,
            session_id TEXT NOT NULL,
            workspace_path TEXT NOT NULL,
            file_path TEXT NOT NULL,
            file_size INTEGER NOT NULL,
            file_mtime_ms INTEGER NOT NULL,
            title TEXT NOT NULL DEFAULT '',
            preview TEXT NOT NULL DEFAULT '',
            created_at INTEGER,
            updated_at INTEGER,
            message_count INTEGER NOT NULL DEFAULT 0,
            pinned INTEGER NOT NULL DEFAULT 0,
            custom_title TEXT,
            PRIMARY KEY(engine, session_id)
        );
        CREATE INDEX IF NOT EXISTS idx_sessions_workspace ON sessions(workspace_path);
        -- App-owned archive markers. CLI transcripts remain untouched; the
        -- independent marker survives scanner upserts and workspace re-adds.
        -- The snapshot also covers plugin-fed remote sessions, which have no
        -- local row in `sessions`.
        CREATE TABLE IF NOT EXISTS session_archives(
            engine TEXT NOT NULL,
            session_id TEXT NOT NULL,
            workspace_path TEXT NOT NULL,
            snapshot_json TEXT NOT NULL,
            archived_at INTEGER NOT NULL,
            PRIMARY KEY(engine, session_id)
        );
        CREATE INDEX IF NOT EXISTS idx_session_archives_workspace
            ON session_archives(workspace_path);
        CREATE TABLE IF NOT EXISTS meta(
            key TEXT PRIMARY KEY,
            value TEXT
        );
        CREATE TABLE IF NOT EXISTS granted_roots(
            path TEXT PRIMARY KEY,
            granted_at INTEGER NOT NULL
        );
        -- `workspace_path` is the workspace the frame was accepted in. A
        -- remote session has no `sessions` row, so a purge that joins through
        -- it can never reach these identities; the column is what lets
        -- removing a workspace reclaim them.
        CREATE TABLE IF NOT EXISTS accepted_internal_frames(
            engine TEXT NOT NULL,
            session_id TEXT NOT NULL,
            frame_hash TEXT NOT NULL,
            workspace_path TEXT NOT NULL DEFAULT '',
            PRIMARY KEY(engine, session_id, frame_hash)
        );
        CREATE TABLE IF NOT EXISTS session_models(
            engine TEXT NOT NULL,
            session_id TEXT NOT NULL,
            model TEXT NOT NULL,
            updated_at INTEGER NOT NULL,
            PRIMARY KEY(engine, session_id)
        );
        -- Reasoning effort the session last ran, same shape and same reason as
        -- the model row above: the transcript is not a reliable carrier, and a
        -- session reopened here must keep running the level it used.
        CREATE TABLE IF NOT EXISTS session_efforts(
            engine TEXT NOT NULL,
            session_id TEXT NOT NULL,
            effort TEXT NOT NULL,
            updated_at INTEGER NOT NULL,
            PRIMARY KEY(engine, session_id)
        );
        -- Channel the session last ran. Spawn injects env from this id; the
        -- CLI's own files stay official so concurrent sessions can differ.
        CREATE TABLE IF NOT EXISTS session_providers(
            engine TEXT NOT NULL,
            session_id TEXT NOT NULL,
            provider_id TEXT NOT NULL,
            updated_at INTEGER NOT NULL,
            PRIMARY KEY(engine, session_id)
        );
        -- Message bodies for full-text search. The transcript files stay
        -- the source of truth; this table is a derived index rebuilt by
        -- history::search::index_pending whenever a file's stat moves.
        CREATE TABLE IF NOT EXISTS session_messages(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            engine TEXT NOT NULL,
            session_id TEXT NOT NULL,
            seq INTEGER NOT NULL,
            role TEXT NOT NULL,
            text TEXT NOT NULL,
            ts_ms INTEGER,
            UNIQUE(engine, session_id, seq),
            FOREIGN KEY(engine, session_id)
                REFERENCES sessions(engine, session_id) ON DELETE CASCADE
        );
        -- External-content FTS5: text lives once in session_messages, the
        -- FTS table is index-only and the triggers sync both in the same
        -- transaction. trigram because unicode61 (agentsview's choice) has
        -- no CJK substring capability: a run of Chinese is one token there,
        -- while trigram gives substring match for Chinese and English alike.
        CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
            text,
            content='session_messages',
            content_rowid='id',
            tokenize='trigram'
        );
        CREATE TRIGGER IF NOT EXISTS session_messages_ai AFTER INSERT ON session_messages BEGIN
            INSERT INTO messages_fts(rowid, text) VALUES(new.id, new.text);
        END;
        CREATE TRIGGER IF NOT EXISTS session_messages_ad AFTER DELETE ON session_messages BEGIN
            INSERT INTO messages_fts(messages_fts, rowid, text) VALUES('delete', old.id, old.text);
        END;
        CREATE TRIGGER IF NOT EXISTS session_messages_au AFTER UPDATE ON session_messages BEGIN
            INSERT INTO messages_fts(messages_fts, rowid, text) VALUES('delete', old.id, old.text);
            INSERT INTO messages_fts(rowid, text) VALUES(new.id, new.text);
        END;
        -- Per-session index stamp: a session re-parses only when its file
        -- stat or the index derivation version moved. Cascade-kept with the
        -- sessions row like session_messages.
        CREATE TABLE IF NOT EXISTS fts_state(
            engine TEXT NOT NULL,
            session_id TEXT NOT NULL,
            file_size INTEGER NOT NULL,
            file_mtime_ms INTEGER NOT NULL,
            version TEXT NOT NULL,
            indexed_at INTEGER NOT NULL,
            PRIMARY KEY(engine, session_id),
            FOREIGN KEY(engine, session_id)
                REFERENCES sessions(engine, session_id) ON DELETE CASCADE
        );
        -- Source of truth for plan previews and manual approval (engine/plan_review.rs). Independent of the
        -- session_messages search index, no FK declared: sessions rows are built by the scanner from the
        -- transcript and may arrive after the plan record; deletion is cascaded explicitly by the sessions cleanup
        -- path (delete_reviews_for_session/_workspace).
        CREATE TABLE IF NOT EXISTS plan_reviews(
            plan_id TEXT NOT NULL,
            engine TEXT NOT NULL,
            session_id TEXT NOT NULL,
            workspace_path TEXT NOT NULL,
            run_id TEXT,
            revision INTEGER NOT NULL,
            title TEXT NOT NULL DEFAULT '',
            content TEXT NOT NULL,
            content_hash TEXT NOT NULL,
            complete INTEGER NOT NULL DEFAULT 0,
            review_kind TEXT NOT NULL,
            native_plan_id TEXT,
            exec_permission TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL,
            execution TEXT NOT NULL DEFAULT 'not_started',
            decision TEXT,
            decision_intent_at INTEGER,
            applied_at INTEGER,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            superseded_by INTEGER,
            PRIMARY KEY(plan_id, revision)
        );
        CREATE INDEX IF NOT EXISTS idx_plan_reviews_session
            ON plan_reviews(engine, session_id);
        -- Persistent memory entries (memory.rs): one MEMORY per Bot (target='memory',
        -- bot_id=Bot id), one global shared USER (target='user', bot_id='').
        -- The limit is a gate at write time, not a storage constraint: over-limit writes are rejected, not truncated.
        CREATE TABLE IF NOT EXISTS memory_entries(
            id TEXT PRIMARY KEY,
            target TEXT NOT NULL,
            bot_id TEXT NOT NULL DEFAULT '',
            content TEXT NOT NULL,
            source TEXT NOT NULL DEFAULT 'user',
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_memory_scope
            ON memory_entries(target, bot_id);
        -- Pending writes (memory/pending.rs): with 'writes need approval' on, writes from the model/review
        -- land here first and run only after user approval. target_snapshot is the target entry's original text
        -- at staging time; if it changed by approval time the write is refused (rather than overwriting the user's edit).
        CREATE TABLE IF NOT EXISTS pending_memory_writes(
            id TEXT PRIMARY KEY,
            target TEXT NOT NULL,
            bot_id TEXT NOT NULL DEFAULT '',
            op TEXT NOT NULL,
            content TEXT,
            old_text TEXT,
            target_entry_id TEXT,
            target_snapshot TEXT,
            origin TEXT NOT NULL DEFAULT 'agent',
            created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_pending_memory_scope
            ON pending_memory_writes(target, bot_id);
        ",
    )?;
    // Usage and cost of every finished turn (usage.rs, ticket #7). New table,
    // unrelated to the retired usage_ledger below.
    conn.execute_batch(usage::SCHEMA)?;
    usage::migrate(conn)?;
    // Tasks and reminders (tasks.rs), also written by the `--tasks` command line.
    conn.execute_batch(tasks::SCHEMA)?;
    tasks::migrate(conn)?;
    // NB: no `cache_version` meta row — it was written but never read; cache
    // freshness is carried by the scanner's stat signature (see CACHE_VERSION).
    retire_usage_ledger(conn)?;
    // The internet relay and its device pairing are gone: the approved-device
    // list has nothing left to gate.
    conn.execute("DROP TABLE IF EXISTS web_devices", [])?;

    // Additive migration: user-defined workspace order (drag reorder).
    let has_sort_order = conn
        .prepare("PRAGMA table_info(workspaces)")?
        .query_map([], |row| row.get::<_, String>(1))?
        .flatten()
        .any(|name| name == "sort_order");
    if !has_sort_order {
        conn.execute("ALTER TABLE workspaces ADD COLUMN sort_order INTEGER", [])?;
    }
    let has_pinned = conn
        .prepare("PRAGMA table_info(workspaces)")?
        .query_map([], |row| row.get::<_, String>(1))?
        .flatten()
        .any(|name| name == "pinned");
    if !has_pinned {
        conn.execute("ALTER TABLE workspaces ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0", [])?;
    }
    // Additive migration: icon chosen for the project (a name from the app's
    // icon list); NULL = the default folder.
    let has_icon = conn
        .prepare("PRAGMA table_info(workspaces)")?
        .query_map([], |row| row.get::<_, String>(1))?
        .flatten()
        .any(|name| name == "icon");
    if !has_icon {
        conn.execute("ALTER TABLE workspaces ADD COLUMN icon TEXT", [])?;
    }

    // Additive migration: sidebar group assignment (workspace groups), matching the
    // legacy app's per-workspace `settings.groupId` in workspaces.json.
    let has_group_id = conn
        .prepare("PRAGMA table_info(workspaces)")?
        .query_map([], |row| row.get::<_, String>(1))?
        .flatten()
        .any(|name| name == "group_id");
    if !has_group_id {
        conn.execute("ALTER TABLE workspaces ADD COLUMN group_id TEXT", [])?;
    }
    // Additive migration: history hides only internal frames accepted by a
    // live validator. The signature participates in scanner reuse decisions.
    let has_accepted_frames_signature = conn
        .prepare("PRAGMA table_info(sessions)")?
        .query_map([], |row| row.get::<_, String>(1))?
        .flatten()
        .any(|name| name == "accepted_frames_signature");
    if !has_accepted_frames_signature {
        conn.execute(
            "ALTER TABLE sessions ADD COLUMN accepted_frames_signature TEXT NOT NULL DEFAULT ''",
            [],
        )?;
    }

    // The native title's last observed value and sidecar signature are stored separately, not mixed into message frame identity.
    let mut added_native_title_columns = false;
    for (name, definition) in [
        ("native_title", "TEXT"),
        ("native_title_signature", "TEXT NOT NULL DEFAULT ''"),
    ] {
        let exists = conn.prepare("PRAGMA table_info(sessions)")?
            .query_map([], |row| row.get::<_, String>(1))?
            .flatten().any(|column| column == name);
        if !exists {
            conn.execute(&format!("ALTER TABLE sessions ADD COLUMN {name} {definition}"), [])?;
            added_native_title_columns = true;
        }
    }
    if added_native_title_columns {
        // The new column has no observed value yet, so the previous global scan cache cannot be reused.
        conn.execute("DELETE FROM meta WHERE key='stat_signature'", [])?;
    }

    // Additive migration: the GitHub issue a conversation is about and the pull
    // request it opened, as the scanner reads them in its transcript.
    for name in ["issue_url", "pull_url"] {
        let exists = conn.prepare("PRAGMA table_info(sessions)")?
            .query_map([], |row| row.get::<_, String>(1))?
            .flatten().any(|column| column == name);
        if !exists {
            conn.execute(&format!("ALTER TABLE sessions ADD COLUMN {name} TEXT"), [])?;
        }
    }

    // Additive migration: opaque per-workspace metadata from host-capability
    // callers (originally plugin `workspaces.add`).
    let has_meta = conn
        .prepare("PRAGMA table_info(workspaces)")?
        .query_map([], |row| row.get::<_, String>(1))?
        .flatten()
        .any(|name| name == "meta");
    if !has_meta {
        conn.execute("ALTER TABLE workspaces ADD COLUMN meta TEXT", [])?;
    }

    // Additive migration: recorded frame identities carry the workspace they
    // were accepted in. Remote sessions never get a `sessions` row, so without
    // this the workspace purge cannot reach their rows and the table grows
    // until the global cap rejects every later recording.
    let has_frame_workspace = conn
        .prepare("PRAGMA table_info(accepted_internal_frames)")?
        .query_map([], |row| row.get::<_, String>(1))?
        .flatten()
        .any(|name| name == "workspace_path");
    if !has_frame_workspace {
        conn.execute(
            "ALTER TABLE accepted_internal_frames ADD COLUMN workspace_path TEXT NOT NULL DEFAULT ''",
            [],
        )?;
    }

    // Additive migration: git worktree children hang under their parent
    // workspace row in the sidebar (kind="worktree"). Matches the legacy
    // app's per-workspace `kind` in workspaces.json.
    let has_kind = conn
        .prepare("PRAGMA table_info(workspaces)")?
        .query_map([], |row| row.get::<_, String>(1))?
        .flatten()
        .any(|name| name == "kind");
    if !has_kind {
        conn.execute("ALTER TABLE workspaces ADD COLUMN kind TEXT", [])?;
    }

    // Additive migration: worktree child's parent workspace row
    // (parent_id → workspaces.id; only set when kind="worktree").
    let has_parent_id = conn
        .prepare("PRAGMA table_info(workspaces)")?
        .query_map([], |row| row.get::<_, String>(1))?
        .flatten()
        .any(|name| name == "parent_id");
    if !has_parent_id {
        conn.execute("ALTER TABLE workspaces ADD COLUMN parent_id TEXT", [])?;
    }
    Ok(())
}

/// The old in-app usage ledger (settings usage) is retired. Nothing writes or
/// reads the table any more, but it is renamed rather than dropped: it holds
/// history whose CLI logs were cleaned up, so the data stays recoverable. A
/// later release can drop the legacy table.
fn retire_usage_ledger(conn: &rusqlite::Connection) -> rusqlite::Result<()> {
    let table_exists = |name: &str| -> rusqlite::Result<bool> {
        conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1)",
            [name],
            |row| row.get(0),
        )
    };
    if table_exists("usage_ledger")? && !table_exists("usage_ledger_legacy")? {
        conn.execute_batch(
            "ALTER TABLE usage_ledger RENAME TO usage_ledger_legacy;
             DROP INDEX IF EXISTS idx_usage_ledger_ts;",
        )?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn workspace_pin_migration_defaults_to_unpinned() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE workspaces(id TEXT PRIMARY KEY, path TEXT UNIQUE NOT NULL, name TEXT NOT NULL, last_opened_at INTEGER);
             INSERT INTO workspaces(id, path, name) VALUES('w1', '/ws', 'ws');",
        )
        .unwrap();
        migrate(&conn).unwrap();
        let pinned: i64 = conn
            .query_row("SELECT pinned FROM workspaces WHERE id='w1'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(pinned, 0);
        conn.execute("UPDATE workspaces SET pinned=1 WHERE id='w1'", [])
            .unwrap();
        migrate(&conn).unwrap();
        let pinned: i64 = conn
            .query_row("SELECT pinned FROM workspaces WHERE id='w1'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(pinned, 1);
    }

    #[test]
    fn workspace_icon_migration_is_additive() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE workspaces(id TEXT PRIMARY KEY, path TEXT UNIQUE NOT NULL, name TEXT NOT NULL, last_opened_at INTEGER);
             INSERT INTO workspaces(id, path, name) VALUES('w1', '/ws', 'ws');",
        )
        .unwrap();
        migrate(&conn).unwrap();
        let icon: Option<String> = conn
            .query_row("SELECT icon FROM workspaces WHERE id='w1'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(icon, None);
        conn.execute("UPDATE workspaces SET icon='rocket' WHERE id='w1'", []).unwrap();
        migrate(&conn).unwrap();
        let icon: Option<String> = conn
            .query_row("SELECT icon FROM workspaces WHERE id='w1'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(icon.as_deref(), Some("rocket"));
    }

    struct Scratch(std::path::PathBuf);
    impl Scratch {
        fn new() -> Self {
            let dir =
                std::env::temp_dir().join(format!("thock-db-test-{}", uuid::Uuid::new_v4()));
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
    fn session_effort_record_round_trips_and_takes_the_newest() {
        let scratch = Scratch::new();
        let db = Db::open_at(&scratch.path("app.db")).unwrap();
        db.0.lock()
            .execute(
                "INSERT INTO sessions(engine, session_id, workspace_path, file_path, file_size, file_mtime_ms, title)
                 VALUES('omp', 's1', '/ws', 'f.jsonl', 1, 1, 'first message')",
                [],
            )
            .unwrap();
        // The join list_sessions runs: a session with no record has no effort.
        let read = || -> Option<String> {
            let conn = db.0.lock();
            conn.query_row(
                "SELECT e.effort FROM sessions s
                 LEFT JOIN session_efforts e ON e.engine = s.engine AND e.session_id = s.session_id
                 WHERE s.engine='omp' AND s.session_id='s1'",
                [],
                |r| r.get(0),
            )
            .unwrap()
        };
        assert_eq!(read(), None, "no record yet");

        db.remember_session_effort("omp", "s1", "xhigh", 10)
            .unwrap();
        assert_eq!(read().as_deref(), Some("xhigh"), "the level survives");

        db.remember_session_effort("omp", "s1", "low", 20).unwrap();
        assert_eq!(read().as_deref(), Some("low"), "newest wins");

        // Out-of-order older write (e.g. a slower blocking task from an earlier
        // plugin/IPC call) must not clobber the newer choice.
        db.remember_session_effort("omp", "s1", "high", 15).unwrap();
        assert_eq!(read().as_deref(), Some("low"), "stale stamp is ignored");
    }

    #[test]
    fn session_provider_record_round_trips_and_takes_the_newest() {
        let scratch = Scratch::new();
        let db = Db::open_at(&scratch.path("app.db")).unwrap();
        db.0.lock()
            .execute(
                "INSERT INTO sessions(engine, session_id, workspace_path, file_path, file_size, file_mtime_ms, title)
                 VALUES('claude', 's1', '/ws', 'f.jsonl', 1, 1, 'first message')",
                [],
            )
            .unwrap();
        let read = || -> Option<String> {
            let conn = db.0.lock();
            conn.query_row(
                "SELECT p.provider_id FROM sessions s
                 LEFT JOIN session_providers p ON p.engine = s.engine AND p.session_id = s.session_id
                 WHERE s.engine='claude' AND s.session_id='s1'",
                [],
                |r| r.get(0),
            )
            .unwrap()
        };
        assert_eq!(read(), None, "no record yet");

        db.remember_session_provider("claude", "s1", "chan-a", 10)
            .unwrap();
        assert_eq!(read().as_deref(), Some("chan-a"), "the channel survives");

        db.remember_session_provider("claude", "s1", "__local_settings_json__", 20)
            .unwrap();
        assert_eq!(
            read().as_deref(),
            Some("__local_settings_json__"),
            "newest wins"
        );

        db.remember_session_provider("claude", "s1", "stale-chan", 12)
            .unwrap();
        assert_eq!(
            read().as_deref(),
            Some("__local_settings_json__"),
            "stale stamp is ignored"
        );
    }

    #[test]
    fn session_model_record_round_trips_and_takes_the_newest() {
        let scratch = Scratch::new();
        let db = Db::open_at(&scratch.path("app.db")).unwrap();
        db.0.lock()
            .execute(
                "INSERT INTO sessions(engine, session_id, workspace_path, file_path, file_size, file_mtime_ms, title)
                 VALUES('omp', 's1', '/ws', 'f.jsonl', 1, 1, 'first message')",
                [],
            )
            .unwrap();
        // The join list_sessions runs: a session with no record has no model.
        let read = || -> Option<String> {
            let conn = db.0.lock();
            conn.query_row(
                "SELECT m.model FROM sessions s
                 LEFT JOIN session_models m ON m.engine = s.engine AND m.session_id = s.session_id
                 WHERE s.engine='omp' AND s.session_id='s1'",
                [],
                |r| r.get(0),
            )
            .unwrap()
        };
        assert_eq!(read(), None, "no record yet");

        db.remember_session_model("omp", "s1", "agentrouter qunyou/deepseek-v4-flash", 10)
            .unwrap();
        assert_eq!(
            read().as_deref(),
            Some("agentrouter qunyou/deepseek-v4-flash"),
            "the provider-qualified id is what survives"
        );

        db.remember_session_model("omp", "s1", "mint/claude-opus-5", 20)
            .unwrap();
        assert_eq!(read().as_deref(), Some("mint/claude-opus-5"), "newest wins");

        db.remember_session_model("omp", "s1", "stale/model", 15)
            .unwrap();
        assert_eq!(
            read().as_deref(),
            Some("mint/claude-opus-5"),
            "stale stamp is ignored"
        );
    }


    #[test]
    fn pending_session_model_is_visible_and_cannot_override_a_newer_pick() {
        let scratch = Scratch::new();
        let db = std::sync::Arc::new(Db::open_at(&scratch.path("app.db")).unwrap());
        let read = || db.session_model("omp", "resume").unwrap();
        db.remember_session_model("omp", "resume", "original", 5).unwrap();
        let stage = |model: &str, stamp| {
            db.stage_session_model("omp".into(), "resume".into(), model.into(), stamp)
        };
        let next = stage("new-turn", 20);
        stage("older-turn", 10).persist().unwrap();
        assert_eq!(read().as_deref(), Some("new-turn"));
        db.remember_session_model("omp", "resume", "explicit-pick", 30).unwrap();
        assert_eq!(read().as_deref(), Some("explicit-pick"));
        next.persist().unwrap();
        assert_eq!(read().as_deref(), Some("explicit-pick"));

        let newest = stage("latest-turn", 40);
        let abandoned = stage("abandoned-write", 50);
        drop(newest);
        assert_eq!(read().as_deref(), Some("abandoned-write"));
        drop(abandoned);
        assert_eq!(read().as_deref(), Some("explicit-pick"));
    }

    /// The stamp counter restarts with the process. A row stamped while the
    /// wall clock ran ahead must not make every later choice look stale once
    /// the clock is corrected and the app reopens the database.
    #[test]
    fn write_stamps_resume_above_stamps_already_on_disk() {
        let scratch = Scratch::new();
        let path = scratch.path("app.db");
        let read = |db: &Db| -> Option<String> {
            db.read()
                .query_row(
                    "SELECT model FROM session_models WHERE engine='omp' AND session_id='s1'",
                    [],
                    |r| r.get(0),
                )
                .optional()
                .unwrap()
        };
        {
            let db = Db::open_at(&path).unwrap();
            let clock_ran_an_hour_ahead = next_write_stamp() + 3_600_000_000;
            db.remember_session_model("omp", "s1", "fast-clock/model", clock_ran_an_hour_ahead)
                .unwrap();
            assert_eq!(read(&db).as_deref(), Some("fast-clock/model"));
        }

        let db = Db::open_at(&path).unwrap();
        db.remember_session_model("omp", "s1", "after-restart/model", next_write_stamp())
            .unwrap();
        assert_eq!(
            read(&db).as_deref(),
            Some("after-restart/model"),
            "a choice made after reopening wins over the fast-clock row"
        );
    }

    #[test]
    fn record_accepted_internal_frame_hash_invalidates_fts_stamp() {
        // The FTS stamp tracks only file stat + INDEX_VERSION; a newly
        // recorded identity must re-pend the session so frame text ingested
        // before the record is re-indexed hidden.
        let scratch = Scratch::new();
        let db = Db::open_at(&scratch.path("app.db")).unwrap();
        db.0.lock()
            .execute(
                "INSERT INTO sessions(engine, session_id, workspace_path, file_path, file_size, file_mtime_ms, title)
                 VALUES('claude', 's1', '/ws', 'f.jsonl', 10, 20, 'first message')",
                [],
            )
            .unwrap();
        db.0.lock()
            .execute(
                "INSERT INTO fts_state(engine, session_id, file_size, file_mtime_ms, version, indexed_at)
                 VALUES('claude', 's1', 10, 20, '1', 30)",
                [],
            )
            .unwrap();
        assert!(db
            .record_accepted_internal_frame_hash("claude", "s1", &"a".repeat(64), "C:/repo")
            .unwrap());
        let remaining: i64 = db
            .0
            .lock()
            .query_row(
                "SELECT COUNT(*) FROM fts_state WHERE engine='claude' AND session_id='s1'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(remaining, 0);
        // A duplicate record changes nothing and must leave stamps alone.
        db.0.lock()
            .execute(
                "INSERT INTO fts_state(engine, session_id, file_size, file_mtime_ms, version, indexed_at)
                 VALUES('claude', 's1', 10, 20, '1', 30)",
                [],
            )
            .unwrap();
        assert!(!db
            .record_accepted_internal_frame_hash("claude", "s1", &"a".repeat(64), "C:/repo")
            .unwrap());
        let remaining: i64 = db
            .0
            .lock()
            .query_row(
                "SELECT COUNT(*) FROM fts_state WHERE engine='claude' AND session_id='s1'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(remaining, 1);
    }

    #[test]
    fn accepted_internal_frames_are_deduplicated_and_signed_per_session() {
        let scratch = Scratch::new();
        let db = Db::open_at(&scratch.path("app.db")).unwrap();
        let first = "a".repeat(64);
        let second = "b".repeat(64);

        assert!(db
            .record_accepted_internal_frame_hash("claude", "s1", &first, "C:/repo")
            .unwrap());
        assert!(!db
            .record_accepted_internal_frame_hash("claude", "s1", &first, "C:/repo")
            .unwrap());
        assert!(db
            .record_accepted_internal_frame_hash("claude", "s1", &second, "C:/repo")
            .unwrap());

        let (hashes, signature) = db.accepted_internal_frames("claude", "s1").unwrap();
        assert_eq!(hashes, HashSet::from([first, second]));
        assert_eq!(signature, accepted_frame_set_signature(&hashes));

        // The scanner-facing index carries the same members and the same
        // per-session signature, so a reuse decision and a parse agree.
        let (index, table_signature) = db.accepted_internal_frame_index().unwrap();
        let indexed = index
            .get("claude")
            .and_then(|sessions| sessions.get("s1"))
            .expect("indexed session");
        assert_eq!(indexed.hashes, hashes);
        assert_eq!(indexed.signature, signature);
        assert!(!table_signature.is_empty());
        assert!(index.get("codex").is_none());
    }

    #[test]
    fn workspace_metadata_reuses_registered_uuid() {
        let scratch = Scratch::new();
        let db = Db::open_at(&scratch.path("app.db")).unwrap();
        {
            let conn = db.0.lock();
            conn.execute(
                "INSERT INTO workspaces(id, path, name) VALUES('persistent-id', '/ws/project', 'project')",
                [],
            )
            .unwrap();
        }
        assert_eq!(
            db.workspace_metadata("/ws/project").unwrap(),
            Some(WorkspaceMetadata {
                id: "persistent-id".into(),
                path: "/ws/project".into(),
                name: Some("project".into()),
                git_branch: None,
                git_head: None,
                dirty: None,
            })
        );
        assert_eq!(db.workspace_metadata("/ws/missing").unwrap(), None);
    }


    #[test]
    fn next_write_stamp_is_strictly_monotonic_and_wal_checkpoint_succeeds() {
        let s1 = next_write_stamp();
        let s2 = next_write_stamp();
        let s3 = next_write_stamp();
        assert!(s1 < s2 && s2 < s3, "stamps must strictly increase: {s1}, {s2}, {s3}");

        let scratch = Scratch::new();
        let db = Db::open_at(&scratch.path("app.db")).unwrap();
        db.0.lock()
            .execute_batch("CREATE TABLE wal_probe(x INTEGER); INSERT INTO wal_probe VALUES (1);")
            .unwrap();
        let (_log, _checkpointed) = db.wal_checkpoint_passive().unwrap();
    }
    #[test]
    fn retired_usage_ledger_is_renamed_not_dropped() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE usage_ledger(id INTEGER PRIMARY KEY, ts INTEGER NOT NULL);
             CREATE INDEX idx_usage_ledger_ts ON usage_ledger(ts);
             INSERT INTO usage_ledger(ts) VALUES (1), (2);",
        )
        .unwrap();
        super::retire_usage_ledger(&conn).unwrap();
        super::retire_usage_ledger(&conn).unwrap(); // idempotent
        let kept: i64 = conn
            .query_row("SELECT COUNT(*) FROM usage_ledger_legacy", [], |r| r.get(0))
            .unwrap();
        assert_eq!(kept, 2, "legacy rows stay recoverable");
        let old: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE name IN ('usage_ledger', 'idx_usage_ledger_ts')",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(old, 0);
    }
}
