//! Pending writes (the "require approval for writes" switch): writes from the
//! model tool and the background review are first turned into pending writes
//! and only persisted once the user approves them in the memory panel. Manual
//! panel writes always persist directly - approval is about the model, not
//! the user themselves.
//!
//! Deterministic errors are caught at staging time (empty content / security
//! scan / old_text matching nothing or several entries), so the model gets the
//! reason in the same turn and can rewrite; only "entry changed by approval
//! time" and "over the limit at approval time" are checked when approving,
//! because both can still happen after staging. Approval uses the same
//! add/update/remove_by_id in store, so the capacity gate and the scan run
//! again before persisting.

use rusqlite::OptionalExtension;
use serde::Serialize;

use super::store;
use super::{add, remove_by_id, update, MemoryEntry, MemoryError, Target};
use crate::db::Db;

pub const OP_ADD: &str = "add";
pub const OP_REPLACE: &str = "replace";
pub const OP_REMOVE: &str = "remove";

/// A write awaiting user approval. The required `content`/`old_text`
/// combinations match the memory tool: add needs content, replace needs both,
/// remove needs only old_text.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PendingWrite {
    pub id: String,
    /// `add` | `replace` | `remove`
    pub op: String,
    pub target: String,
    pub bot_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub content: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub old_text: Option<String>,
    /// Entry id pinned at staging time (replace/remove).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub target_entry_id: Option<String>,
    /// The target entry's text at staging time; if it changed by approval
    /// time the write is refused, so the user's edit is not overwritten.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub target_snapshot: Option<String>,
    /// `agent` (memory tool) | `review` (background review).
    pub origin: String,
    pub created_at: i64,
}

/// Result of one write: persisted directly, or turned into a pending write.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum WriteOutcome {
    Applied {
        /// No entry when a remove succeeds.
        entry: Option<MemoryEntry>,
        created: bool,
    },
    Staged {
        pending: PendingWrite,
    },
}

fn row_to_pending(row: &rusqlite::Row<'_>) -> rusqlite::Result<PendingWrite> {
    Ok(PendingWrite {
        id: row.get(0)?,
        op: row.get(1)?,
        target: row.get(2)?,
        bot_id: row.get(3)?,
        content: row.get(4)?,
        old_text: row.get(5)?,
        target_entry_id: row.get(6)?,
        target_snapshot: row.get(7)?,
        origin: row.get(8)?,
        created_at: row.get(9)?,
    })
}

const SELECT_COLUMNS: &str =
    "id, op, target, bot_id, content, old_text, target_entry_id, target_snapshot, origin, created_at";

/// Return an identical pending write if one exists: a model retrying the same
/// write should not pile up a row of identical items to approve one by one.
fn find_same(
    db: &Db,
    target: &str,
    bot_id: &str,
    op: &str,
    content: Option<&str>,
    old_text: Option<&str>,
) -> Result<Option<PendingWrite>, MemoryError> {
    let conn = db.read();
    conn.query_row(
        &format!(
            "SELECT {SELECT_COLUMNS} FROM pending_memory_writes
             WHERE target=?1 AND bot_id=?2 AND op=?3
               AND content IS ?4 AND old_text IS ?5"
        ),
        rusqlite::params![target, bot_id, op, content, old_text],
        row_to_pending,
    )
    .optional()
    .map_err(|e| MemoryError::new("db", e.to_string()))
}

/// Turn a write into a pending write. Deterministic problems (empty / scan /
/// no match) are reported here, so the queue never holds an item bound to
/// fail on approval.
pub fn stage(
    db: &Db,
    target: Target,
    bot_id: Option<&str>,
    op: &str,
    content: Option<&str>,
    old_text: Option<&str>,
    origin: &str,
) -> Result<PendingWrite, MemoryError> {
    let (db_target, db_bot) = store::scope(target, bot_id)?;
    let (content, old_text) = match op {
        OP_ADD => (
            Some(store::clean(content.ok_or_else(|| {
                MemoryError::new("empty", "add requires content")
            })?)?),
            None,
        ),
        OP_REPLACE => {
            let content = store::clean(content.ok_or_else(|| {
                MemoryError::new("empty", "replace requires content (the full new entry)")
            })?)?;
            let old_text = old_text.ok_or_else(|| {
                MemoryError::new("no_match", "replace requires old_text")
            })?;
            (Some(content), Some(old_text.trim().to_string()))
        }
        OP_REMOVE => (
            None,
            Some(
                old_text
                    .ok_or_else(|| MemoryError::new("no_match", "remove requires old_text"))?
                    .trim()
                    .to_string(),
            ),
        ),
        other => {
            return Err(MemoryError::new(
                "bad_op",
                format!("unknown memory op: {other}"),
            ))
        }
    };

    // replace / remove: pin the target entry and record its text right now.
    // If the entry is changed later, approval is refused because the
    // snapshot no longer matches (see approve).
    let (target_entry_id, target_snapshot) = match op {
        OP_ADD => (None, None),
        _ => {
            let needle = old_text.as_deref().unwrap_or_default();
            let (entry, _) = store::match_one(db, target, bot_id, needle)?;
            (Some(entry.id), Some(entry.content))
        }
    };

    if let Some(existing) = find_same(
        db,
        &db_target,
        &db_bot,
        op,
        content.as_deref(),
        old_text.as_deref(),
    )? {
        return Ok(existing);
    }

    let pending = PendingWrite {
        id: uuid::Uuid::new_v4().to_string(),
        op: op.to_string(),
        target: db_target.clone(),
        bot_id: db_bot.clone(),
        content,
        old_text,
        target_entry_id,
        target_snapshot,
        origin: origin.to_string(),
        created_at: store::now_ms(),
    };
    let conn = db.0.lock();
    conn.execute(
        "INSERT INTO pending_memory_writes
             (id, op, target, bot_id, content, old_text, target_entry_id, target_snapshot, origin, created_at)
         VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
        rusqlite::params![
            pending.id,
            pending.op,
            pending.target,
            pending.bot_id,
            pending.content,
            pending.old_text,
            pending.target_entry_id,
            pending.target_snapshot,
            pending.origin,
            pending.created_at
        ],
    )
    .map_err(|e| MemoryError::new("db", e.to_string()))?;
    Ok(pending)
}

/// Pending list shown in the panel: this Bot's MEMORY writes + global USER
/// writes (USER has no owner, so any Bot's panel can approve it). With an
/// empty `bot_id`, only USER.
pub fn list(db: &Db, bot_id: Option<&str>) -> Result<Vec<PendingWrite>, MemoryError> {
    let conn = db.read();
    let rows = match bot_id.map(str::trim).filter(|id| !id.is_empty()) {
        Some(id) => {
            let mut stmt = conn
                .prepare(&format!(
                    "SELECT {SELECT_COLUMNS} FROM pending_memory_writes
                     WHERE (target='memory' AND bot_id=?1) OR target='user'
                     ORDER BY created_at ASC, rowid ASC"
                ))
                .map_err(|e| MemoryError::new("db", e.to_string()))?;
            let rows = stmt
                .query_map([id], row_to_pending)
                .map_err(|e| MemoryError::new("db", e.to_string()))?;
            rows.collect::<rusqlite::Result<Vec<_>>>()
        }
        None => {
            let mut stmt = conn
                .prepare(&format!(
                    "SELECT {SELECT_COLUMNS} FROM pending_memory_writes
                     WHERE target='user' ORDER BY created_at ASC, rowid ASC"
                ))
                .map_err(|e| MemoryError::new("db", e.to_string()))?;
            let rows = stmt
                .query_map([], row_to_pending)
                .map_err(|e| MemoryError::new("db", e.to_string()))?;
            rows.collect::<rusqlite::Result<Vec<_>>>()
        }
    };
    rows.map_err(|e| MemoryError::new("db", e.to_string()))
}

fn find_by_id(db: &Db, id: &str) -> Result<PendingWrite, MemoryError> {
    let conn = db.read();
    conn.query_row(
        &format!("SELECT {SELECT_COLUMNS} FROM pending_memory_writes WHERE id=?1"),
        [id],
        row_to_pending,
    )
    .map_err(|e| match e {
        rusqlite::Error::QueryReturnedNoRows => {
            MemoryError::new("not_found", format!("pending write not found: {id}"))
        }
        other => MemoryError::new("db", other.to_string()),
    })
}

fn delete(db: &Db, id: &str) -> Result<(), MemoryError> {
    let conn = db.0.lock();
    let changed = conn
        .execute("DELETE FROM pending_memory_writes WHERE id=?1", [id])
        .map_err(|e| MemoryError::new("db", e.to_string()))?;
    if changed == 0 {
        return Err(MemoryError::new(
            "not_found",
            format!("pending write not found: {id}"),
        ));
    }
    Ok(())
}

/// Execute on approval only if the target entry still exists and its text is
/// unchanged. Return `stale` instead of overwriting: the user may have edited
/// the entry by hand after staging, making the model's old plan outdated.
fn ensure_unchanged(db: &Db, pending: &PendingWrite) -> Result<(), MemoryError> {
    let Some(expected) = pending.target_snapshot.as_deref() else {
        return Ok(());
    };
    let Some(entry_id) = pending.target_entry_id.as_deref() else {
        return Ok(());
    };
    let conn = db.read();
    let current: Option<String> = conn
        .query_row(
            "SELECT content FROM memory_entries WHERE id=?1",
            [entry_id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| MemoryError::new("db", e.to_string()))?;
    match current {
        Some(content) if content == expected => Ok(()),
        Some(_) => Err(MemoryError::new(
            "stale",
            "the target entry changed after this write was queued; reject and ask the model again",
        )),
        None => Err(MemoryError::new(
            "stale",
            "the target entry no longer exists; reject this write",
        )),
    }
}

/// Execute a pending write. Only on success is it removed from the queue; on
/// failure (over the limit / text changed / scan) the item stays, the panel
/// shows the reason in place, and the user can reject it or edit and retry.
pub fn approve(db: &Db, id: &str) -> Result<WriteOutcome, MemoryError> {
    let pending = find_by_id(db, id)?;
    let target = Target::parse(&pending.target)?;
    // A USER write belongs to no Bot, but the switch belongs to the Bot that
    // originally issued the write.
    let bot_id = (!pending.bot_id.is_empty()).then_some(pending.bot_id.as_str());
    let outcome = match pending.op.as_str() {
        OP_ADD => {
            let content = pending.content.as_deref().ok_or_else(|| {
                MemoryError::new("empty", "queued add is missing content")
            })?;
            let (entry, created) = add(db, target, bot_id, content, &pending.origin)?;
            WriteOutcome::Applied {
                entry: Some(entry),
                created,
            }
        }
        OP_REPLACE => {
            let content = pending.content.as_deref().ok_or_else(|| {
                MemoryError::new("empty", "queued replace is missing content")
            })?;
            ensure_unchanged(db, &pending)?;
            let entry_id = pending.target_entry_id.as_deref().ok_or_else(|| {
                MemoryError::new("stale", "queued replace has no target entry")
            })?;
            let entry = update(db, entry_id, content)?;
            WriteOutcome::Applied {
                entry: Some(entry),
                created: false,
            }
        }
        OP_REMOVE => {
            ensure_unchanged(db, &pending)?;
            let entry_id = pending.target_entry_id.as_deref().ok_or_else(|| {
                MemoryError::new("stale", "queued remove has no target entry")
            })?;
            remove_by_id(db, entry_id)?;
            WriteOutcome::Applied {
                entry: None,
                created: false,
            }
        }
        other => {
            return Err(MemoryError::new(
                "bad_op",
                format!("unknown queued memory op: {other}"),
            ))
        }
    };
    delete(db, id)?;
    Ok(outcome)
}

/// Reject a pending write, returning the discarded content (the panel can
/// use it in its notice).
pub fn reject(db: &Db, id: &str) -> Result<PendingWrite, MemoryError> {
    let pending = find_by_id(db, id)?;
    delete(db, id)?;
    Ok(pending)
}

/// When a Bot is deleted, clear its pending MEMORY writes (USER is global and kept).
pub fn forget_bot(db: &Db, bot_id: &str) -> Result<usize, MemoryError> {
    let conn = db.0.lock();
    conn.execute(
        "DELETE FROM pending_memory_writes WHERE target='memory' AND bot_id=?1",
        [bot_id],
    )
    .map_err(|e| MemoryError::new("db", e.to_string()))
}

/// One write action from the model / review (manual panel writes bypass the
/// gate and never enter through this enum).
pub enum WriteOp<'a> {
    Add { content: &'a str },
    Replace { old_text: &'a str, content: &'a str },
    Remove { old_text: &'a str },
}

/// Single implementation of the write gate: `approval` is read once from the
/// Bot config by the caller and passed in (the tool process restarts on every
/// send, so a settings change applies next turn; a review run keeps the same
/// switch throughout). Manual panel writes (source=user) do not go through here.
pub fn gated(
    db: &Db,
    target: Target,
    bot_id: Option<&str>,
    approval: bool,
    op: WriteOp<'_>,
    source: &str,
) -> Result<WriteOutcome, MemoryError> {
    if approval {
        let pending = match op {
            WriteOp::Add { content } => {
                stage(db, target, bot_id, OP_ADD, Some(content), None, source)?
            }
            WriteOp::Replace { old_text, content } => {
                stage(db, target, bot_id, OP_REPLACE, Some(content), Some(old_text), source)?
            }
            WriteOp::Remove { old_text } => {
                stage(db, target, bot_id, OP_REMOVE, None, Some(old_text), source)?
            }
        };
        return Ok(WriteOutcome::Staged { pending });
    }
    match op {
        WriteOp::Add { content } => {
            let (entry, created) = add(db, target, bot_id, content, source)?;
            Ok(WriteOutcome::Applied {
                entry: Some(entry),
                created,
            })
        }
        WriteOp::Replace { old_text, content } => {
            let entry = super::replace(db, target, bot_id, old_text, content)?;
            Ok(WriteOutcome::Applied {
                entry: Some(entry),
                created: false,
            })
        }
        WriteOp::Remove { old_text } => {
            super::remove(db, target, bot_id, old_text)?;
            Ok(WriteOutcome::Applied {
                entry: None,
                created: false,
            })
        }
    }
}

#[cfg(test)]
mod tests;
