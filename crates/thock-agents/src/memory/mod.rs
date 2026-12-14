//! Persistent memory (plan §8): two ledgers, one gate before every write,
//! injection into the next session.
//!
//! - Ledger one: one MEMORY per Bot (`target='memory'`), capped at that Bot's
//!   `memoryCharLimit` (default 2,200 chars).
//! - Ledger two: a single global USER (`target='user'`), capped at 1,375 chars.
//!   Every Bot faces the same user, who should not have to introduce
//!   themselves again to each Bot.
//!
//! Writes have only three paths - manual edits in the memory panel, the
//! `memory` MCP tool (model calls inside CLI engines), and the background
//! review - and all of them go through the same `add`/`replace`/`remove`
//! here: security scan first, then the capacity check; a duplicate entry
//! simply returns success. Over the limit the write is **rejected** with the
//! current usage attached, so the caller can merge and retry; nothing is ever
//! truncated or silently dropped (plan §8.2).
//!
//! Storage is a dedicated `memory_entries` table rather than files in the Bot
//! directory: USER is global, the MCP subprocess reads and writes outside the
//! main process, and tracing back to the source session later is all more
//! natural with a table than with files.

#[cfg(feature = "tauri")]
pub mod commands;
pub mod mcp;
pub mod pending;
pub mod review;
pub mod scan;
pub mod store;
#[cfg(test)]
mod tests;

use serde::Serialize;

use crate::db::Db;

/// Character cap for the global user profile (plan §8.1).
pub const USER_LIMIT: usize = 1375;
/// Default cap for a Bot's own notes when none is configured.
pub const DEFAULT_MEMORY_LIMIT: usize = 2200;
/// The USER ledger belongs to no Bot; the database represents it with an empty bot_id.
pub const GLOBAL_BOT_ID: &str = "";

/// Which ledger a memory entry belongs to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Target {
    Memory,
    User,
}

impl Target {
    pub fn parse(raw: &str) -> Result<Self, MemoryError> {
        match raw {
            "memory" => Ok(Self::Memory),
            "user" => Ok(Self::User),
            other => Err(MemoryError::new(
                "bad_target",
                format!("unknown memory target: {other}"),
            )),
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Memory => "memory",
            Self::User => "user",
        }
    }
}

/// Structured reason for a rejected write. The frontend localizes by `code`;
/// `message` carries the specifics (also passed verbatim to the model so it
/// can rewrite and retry).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryError {
    pub code: &'static str,
    pub message: String,
    /// On a security-scan hit: `injection` | `secret` | `invisible`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    /// Over the limit: the ledger's current usage and its cap.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub used: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub limit: Option<usize>,
}

impl MemoryError {
    pub fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
            kind: None,
            used: None,
            limit: None,
        }
    }

    pub fn with_scan(mut self, rejection: &scan::ScanRejection) -> Self {
        self.kind = Some(rejection.kind.to_string());
        self
    }

    pub fn with_usage(mut self, used: usize, limit: usize) -> Self {
        self.used = Some(used);
        self.limit = Some(limit);
        self
    }
}

/// A memory entry as persisted.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MemoryEntry {
    pub id: String,
    pub target: String,
    pub bot_id: String,
    pub content: String,
    /// `user` (written manually) | `agent` (written by the memory tool).
    pub source: String,
    pub created_at: i64,
    pub updated_at: i64,
}

/// Current state of one ledger: entries + how many chars injection will use.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryLedger {
    pub target: String,
    pub bot_id: String,
    pub entries: Vec<MemoryEntry>,
    /// Char count after rendering entries as `- content` lines: the budget
    /// actually used when injected into the prompt.
    pub used: usize,
    pub limit: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryView {
    /// The current Bot's MEMORY; None when no Bot is selected.
    pub memory: Option<MemoryLedger>,
    pub user: MemoryLedger,
    /// Writes awaiting user approval (this Bot's MEMORY + the global USER).
    pub pending: Vec<pending::PendingWrite>,
}

/// When a Bot is deleted, clear its MEMORY and pending writes (USER is
/// global and left alone). The two stores are deleted separately; this single
/// entry point makes sure callers never forget the queue.
pub fn forget_bot(db: &Db, bot_id: &str) -> Result<usize, MemoryError> {
    let entries = store::forget_bot(db, bot_id)?;
    pending::forget_bot(db, bot_id)?;
    Ok(entries)
}

pub use store::{
    add, clear, ledger, ledger_limit, list, remove, remove_by_id, render, replace, update,
    used_chars, view,
};
