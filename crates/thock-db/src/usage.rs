//! Usage and cost of every finished turn (ticket #7): the `usage_turns` table
//! and the totals the "Uso e costi" page reads. Shapes mirror
//! packages/ipc/src/usage.ts (`UsageRow`, `UsageQuery`). Money is US dollars.
//!
//! Rows are a billing history: they are not tied to the `sessions` table and
//! stay when a conversation is deleted.
//!
//! Every row carries how the turn was paid (`billing`: spend | equivalent |
//! local, #113). Totals are grouped by it too, so the three kinds are never
//! summed into one figure.

use super::Db;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};

pub(crate) const SCHEMA: &str = "
    CREATE TABLE IF NOT EXISTS usage_turns(
        id INTEGER PRIMARY KEY,
        engine TEXT NOT NULL,
        session_id TEXT,
        workspace_path TEXT,
        model TEXT,
        ts_ms INTEGER NOT NULL,
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        cache_read_tokens INTEGER NOT NULL DEFAULT 0,
        cache_write_tokens INTEGER NOT NULL DEFAULT 0,
        -- NULL: the engine reported no cost and the model has no price.
        cost_usd REAL,
        -- 1: cost_usd is the price-list estimate, 0: the engine's own figure.
        cost_estimated INTEGER NOT NULL DEFAULT 0,
        duration_ms INTEGER,
        -- spend | equivalent | local (#113). NULL only on rows stored before
        -- the column existed, until the host assigns them (backfill_billing).
        billing TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_usage_turns_ts ON usage_turns(ts_ms);
    CREATE INDEX IF NOT EXISTS idx_usage_turns_session ON usage_turns(engine, session_id);
";

/// One finished turn to store.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct UsageTurn {
    pub engine: String,
    pub session_id: Option<String>,
    pub workspace_path: Option<String>,
    pub model: Option<String>,
    pub ts_ms: i64,
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub cache_read_tokens: u64,
    pub cache_write_tokens: u64,
    pub cost_usd: Option<f64>,
    pub cost_estimated: bool,
    pub duration_ms: Option<u64>,
    /// spend | equivalent | local.
    pub billing: String,
}

/// Add `billing` to a table created before #113. Idempotent.
pub(crate) fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    let exists = conn
        .prepare("PRAGMA table_info(usage_turns)")?
        .query_map([], |row| row.get::<_, String>(1))?
        .flatten()
        .any(|column| column == "billing");
    if !exists {
        conn.execute("ALTER TABLE usage_turns ADD COLUMN billing TEXT", [])?;
    }
    Ok(())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum UsageGroupBy {
    Day,
    Engine,
    Model,
    Session,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageQuery {
    pub from_ms: i64,
    pub to_ms: i64,
    pub group_by: UsageGroupBy,
    /// One row per local day, engine and group instead of one per group; the
    /// rows then carry `day` and `engine`.
    #[serde(default)]
    pub per_day: bool,
}

/// Totals of one group (`UsageRow` in usage.ts).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageRow {
    pub key: String,
    /// spend | equivalent | local: a group never mixes them.
    pub billing: String,
    pub turns: i64,
    pub input_tokens: i64,
    pub output_tokens: i64,
    pub cache_read_tokens: i64,
    pub cache_write_tokens: i64,
    pub reported_cost_usd: f64,
    pub estimated_cost_usd: f64,
    pub unpriced_turns: i64,
    /// Local date and engine of the row, only when the query asks `per_day`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub day: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub engine: Option<String>,
}

/// SQL key of each grouping. Days are the user's LOCAL calendar date
/// (SQLite's `localtime` uses the process time zone).
fn group_key(group_by: UsageGroupBy) -> &'static str {
    match group_by {
        UsageGroupBy::Day => "strftime('%Y-%m-%d', ts_ms / 1000, 'unixepoch', 'localtime')",
        UsageGroupBy::Engine => "engine",
        UsageGroupBy::Model => "COALESCE(NULLIF(model, ''), 'unknown')",
        UsageGroupBy::Session => "engine || '/' || COALESCE(session_id, '')",
    }
}

const AGGREGATES: &str = "
    COUNT(*),
    COALESCE(SUM(input_tokens), 0),
    COALESCE(SUM(output_tokens), 0),
    COALESCE(SUM(cache_read_tokens), 0),
    COALESCE(SUM(cache_write_tokens), 0),
    COALESCE(SUM(CASE WHEN cost_estimated = 0 THEN cost_usd END), 0.0),
    COALESCE(SUM(CASE WHEN cost_estimated = 1 THEN cost_usd END), 0.0),
    COALESCE(SUM(CASE WHEN cost_usd IS NULL THEN 1 ELSE 0 END), 0)
";

/// The stored billing, or "spend" for a row not yet assigned.
const BILLING: &str = "COALESCE(billing, 'spend')";

fn row_from(
    key: String,
    billing: String,
    row: &rusqlite::Row<'_>,
    offset: usize,
) -> rusqlite::Result<UsageRow> {
    Ok(UsageRow {
        key,
        billing,
        turns: row.get(offset)?,
        input_tokens: row.get(offset + 1)?,
        output_tokens: row.get(offset + 2)?,
        cache_read_tokens: row.get(offset + 3)?,
        cache_write_tokens: row.get(offset + 4)?,
        reported_cost_usd: row.get(offset + 5)?,
        estimated_cost_usd: row.get(offset + 6)?,
        unpriced_turns: row.get(offset + 7)?,
        day: None,
        engine: None,
    })
}

fn clamp_i64(n: u64) -> i64 {
    i64::try_from(n).unwrap_or(i64::MAX)
}

pub(crate) fn insert(conn: &Connection, turn: &UsageTurn) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO usage_turns(engine, session_id, workspace_path, model, ts_ms,
            input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
            cost_usd, cost_estimated, duration_ms, billing)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
        params![
            turn.engine,
            turn.session_id,
            turn.workspace_path,
            turn.model,
            turn.ts_ms,
            clamp_i64(turn.input_tokens),
            clamp_i64(turn.output_tokens),
            clamp_i64(turn.cache_read_tokens),
            clamp_i64(turn.cache_write_tokens),
            turn.cost_usd.filter(|c| c.is_finite()),
            turn.cost_estimated,
            turn.duration_ms.map(clamp_i64),
            turn.billing,
        ],
    )?;
    Ok(())
}

pub(crate) fn summary(conn: &Connection, query: &UsageQuery) -> rusqlite::Result<Vec<UsageRow>> {
    let (day, engine) = if query.per_day {
        (group_key(UsageGroupBy::Day), group_key(UsageGroupBy::Engine))
    } else {
        ("NULL", "NULL")
    };
    let sql = format!(
        "SELECT {key} AS k, {BILLING} AS b, {day} AS d, {engine} AS e, {AGGREGATES}
         FROM usage_turns
         WHERE ts_ms >= ?1 AND ts_ms < ?2
         GROUP BY k, b, d, e",
        key = group_key(query.group_by),
    );
    let mut stmt = conn.prepare(&sql)?;
    let mut rows = stmt
        .query_map(params![query.from_ms, query.to_ms], |row| {
            Ok(UsageRow {
                day: row.get(2)?,
                engine: row.get(3)?,
                ..row_from(row.get(0)?, row.get(1)?, row, 4)?
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    sort_rows(&mut rows);
    Ok(rows)
}

/// Largest cost first, then key, then billing: the order the page shows.
fn sort_rows(rows: &mut [UsageRow]) {
    rows.sort_by(|a, b| {
        let cost = |r: &UsageRow| r.reported_cost_usd + r.estimated_cost_usd;
        cost(b)
            .partial_cmp(&cost(a))
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.key.cmp(&b.key))
            .then_with(|| a.billing.cmp(&b.billing))
            .then_with(|| a.day.cmp(&b.day))
            .then_with(|| a.engine.cmp(&b.engine))
    });
}

/// All-time totals of one conversation, one row per billing kind it used
/// (usually one). Empty when nothing is recorded.
pub(crate) fn session_total(
    conn: &Connection,
    engine: &str,
    session_id: &str,
) -> rusqlite::Result<Vec<UsageRow>> {
    let sql = format!(
        "SELECT {BILLING} AS b, {AGGREGATES} FROM usage_turns
         WHERE engine = ?1 AND session_id = ?2
         GROUP BY b"
    );
    let mut stmt = conn.prepare(&sql)?;
    let mut rows = stmt
        .query_map(params![engine, session_id], |row| {
            row_from(format!("{engine}/{session_id}"), row.get(0)?, row, 1)
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    sort_rows(&mut rows);
    Ok(rows)
}

/// Assign a billing to the rows stored before the column existed, one engine
/// at a time with `rule` (the host's per-engine default). Runs once in
/// practice: later calls find no NULL row. Returns the rows updated.
pub(crate) fn backfill_billing(
    conn: &Connection,
    rule: &dyn Fn(&str) -> &'static str,
) -> rusqlite::Result<usize> {
    let engines = conn
        .prepare("SELECT DISTINCT engine FROM usage_turns WHERE billing IS NULL")?
        .query_map([], |row| row.get::<_, String>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let mut updated = 0;
    for engine in engines {
        updated += conn.execute(
            "UPDATE usage_turns SET billing = ?1 WHERE billing IS NULL AND engine = ?2",
            params![rule(&engine), engine],
        )?;
    }
    Ok(updated)
}

impl Db {
    /// Store one finished turn (writer connection).
    pub fn insert_usage_turn(&self, turn: &UsageTurn) -> Result<(), String> {
        insert(&self.0.lock(), turn).map_err(|e| e.to_string())
    }

    /// Totals over `[from_ms, to_ms)`, one row per group, largest cost first.
    pub fn usage_summary(&self, query: &UsageQuery) -> Result<Vec<UsageRow>, String> {
        summary(&self.read(), query).map_err(|e| e.to_string())
    }

    /// All-time totals of one conversation, one row per billing kind; empty
    /// when nothing is recorded.
    pub fn usage_session_total(
        &self,
        engine: &str,
        session_id: &str,
    ) -> Result<Vec<UsageRow>, String> {
        session_total(&self.read(), engine, session_id).map_err(|e| e.to_string())
    }

    /// Give the turns stored before #113 a billing, per engine (writer
    /// connection). Returns how many rows changed.
    pub fn backfill_usage_billing(
        &self,
        rule: &dyn Fn(&str) -> &'static str,
    ) -> Result<usize, String> {
        backfill_billing(&self.0.lock(), rule).map_err(|e| e.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn conn() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(SCHEMA).unwrap();
        conn
    }

    /// Noon UTC of 2026-12-01 + `day` days: the same local date in every
    /// time zone within ±11h.
    fn noon(day: i64) -> i64 {
        1_796_126_400_000 + day * 86_400_000
    }

    fn turn(engine: &str, session: &str, model: &str, day: i64, cost: Option<f64>, estimated: bool) -> UsageTurn {
        UsageTurn {
            engine: engine.into(),
            session_id: Some(session.into()),
            workspace_path: Some("/ws".into()),
            model: (!model.is_empty()).then(|| model.into()),
            ts_ms: noon(day),
            input_tokens: 100,
            output_tokens: 10,
            cache_read_tokens: 1000,
            cache_write_tokens: 5,
            cost_usd: cost,
            cost_estimated: estimated,
            duration_ms: Some(1200),
            billing: match engine {
                "claude" | "codex" => "equivalent",
                "pi" => "local",
                _ => "spend",
            }
            .into(),
        }
    }

    fn seeded() -> Connection {
        let c = conn();
        for t in [
            turn("claude", "s1", "claude-opus-4-8", 0, Some(0.50), false),
            turn("claude", "s1", "claude-opus-4-8", 1, Some(0.25), false),
            turn("codex", "t1", "gpt-5.5", 1, Some(0.10), true),
            turn("pi", "p1", "local-llama", 1, None, false),
            turn("pi", "p1", "", 2, None, false),
        ] {
            insert(&c, &t).unwrap();
        }
        c
    }

    fn query(group_by: UsageGroupBy) -> UsageQuery {
        UsageQuery {
            from_ms: noon(0) - 1,
            to_ms: noon(2) + 1,
            group_by,
            per_day: false,
        }
    }

    #[test]
    fn summary_by_engine_splits_reported_estimated_and_unpriced() {
        let rows = summary(&seeded(), &query(UsageGroupBy::Engine)).unwrap();
        let keys: Vec<&str> = rows.iter().map(|r| r.key.as_str()).collect();
        assert_eq!(keys, ["claude", "codex", "pi"], "largest cost first, then key");
        let claude = &rows[0];
        assert_eq!(claude.turns, 2);
        assert_eq!(claude.input_tokens, 200);
        assert_eq!(claude.cache_read_tokens, 2000);
        assert!((claude.reported_cost_usd - 0.75).abs() < 1e-9);
        assert_eq!(claude.estimated_cost_usd, 0.0);
        assert_eq!(claude.unpriced_turns, 0);
        assert!((rows[1].estimated_cost_usd - 0.10).abs() < 1e-9);
        assert_eq!(rows[1].reported_cost_usd, 0.0);
        assert_eq!(rows[2].unpriced_turns, 2);
        assert_eq!(rows[2].reported_cost_usd + rows[2].estimated_cost_usd, 0.0);
    }

    #[test]
    fn summary_by_day_uses_local_dates_and_the_half_open_range() {
        let rows = summary(&seeded(), &query(UsageGroupBy::Day)).unwrap();
        // Day 1 splits into its equivalent turns (claude + codex) and its local one.
        let split: Vec<(&str, &str, i64)> =
            rows.iter().map(|r| (r.key.as_str(), r.billing.as_str(), r.turns)).collect();
        // Day 0 (0.50) outweighs day 1 (0.25 + 0.10); the local rows have no cost.
        assert_eq!(
            split,
            [
                ("2026-12-01", "equivalent", 1),
                ("2026-12-02", "equivalent", 2),
                ("2026-12-02", "local", 1),
                ("2026-12-03", "local", 1),
            ]
        );
        // to_ms is exclusive.
        let rows = summary(
            &seeded(),
            &UsageQuery { from_ms: noon(0), to_ms: noon(1), group_by: UsageGroupBy::Day, per_day: false },
        )
        .unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].turns, 1);
    }

    #[test]
    fn summary_by_model_and_session() {
        let rows = summary(&seeded(), &query(UsageGroupBy::Model)).unwrap();
        let keys: Vec<&str> = rows.iter().map(|r| r.key.as_str()).collect();
        assert_eq!(keys, ["claude-opus-4-8", "gpt-5.5", "local-llama", "unknown"]);
        let rows = summary(&seeded(), &query(UsageGroupBy::Session)).unwrap();
        let keys: Vec<&str> = rows.iter().map(|r| r.key.as_str()).collect();
        assert_eq!(keys, ["claude/s1", "codex/t1", "pi/p1"]);
    }

    #[test]
    fn per_day_splits_every_group_by_date_and_engine_and_loses_nothing() {
        let c = seeded();
        // The same model through another engine stays a row of its own.
        insert(&c, &turn("pi", "p1", "claude-opus-4-8", 1, None, false)).unwrap();
        for group_by in [UsageGroupBy::Engine, UsageGroupBy::Model, UsageGroupBy::Session] {
            let whole = summary(&c, &query(group_by)).unwrap();
            let split = summary(&c, &UsageQuery { per_day: true, ..query(group_by) }).unwrap();
            assert!(whole.iter().all(|r| r.day.is_none() && r.engine.is_none()));
            assert!(split.iter().all(|r| r.day.is_some() && r.engine.is_some()));
            let turns = |rows: &[UsageRow]| rows.iter().map(|r| r.turns).sum::<i64>();
            assert_eq!(turns(&whole), turns(&split));
        }
        let rows =
            summary(&c, &UsageQuery { per_day: true, ..query(UsageGroupBy::Model) }).unwrap();
        let opus: Vec<(&str, &str, i64)> = rows
            .iter()
            .filter(|r| r.key == "claude-opus-4-8")
            .map(|r| (r.day.as_deref().unwrap(), r.engine.as_deref().unwrap(), r.turns))
            .collect();
        assert_eq!(opus, [("2026-12-01", "claude", 1), ("2026-12-02", "claude", 1), ("2026-12-02", "pi", 1)]);
    }

    #[test]
    fn session_total_is_all_time_and_none_when_empty() {
        let c = seeded();
        let rows = session_total(&c, "claude", "s1").unwrap();
        assert_eq!(rows.len(), 1);
        let row = &rows[0];
        assert_eq!(row.key, "claude/s1");
        assert_eq!(row.billing, "equivalent");
        assert_eq!(row.turns, 2);
        assert!((row.reported_cost_usd - 0.75).abs() < 1e-9);
        assert!(session_total(&c, "claude", "nope").unwrap().is_empty());
    }

    #[test]
    fn group_by_deserialises_from_the_ipc_query() {
        let q: UsageQuery =
            serde_json::from_value(serde_json::json!({"fromMs": 1, "toMs": 2, "groupBy": "day"}))
                .unwrap();
        assert_eq!(q.group_by, UsageGroupBy::Day);
        assert!(!q.per_day, "older clients do not send it");
        let row = serde_json::to_value(UsageRow {
            key: "k".into(),
            billing: "spend".into(),
            turns: 1,
            input_tokens: 2,
            output_tokens: 3,
            cache_read_tokens: 4,
            cache_write_tokens: 5,
            reported_cost_usd: 0.5,
            estimated_cost_usd: 0.25,
            unpriced_turns: 0,
            day: None,
            engine: None,
        })
        .unwrap();
        assert_eq!(
            row,
            serde_json::json!({"key": "k", "billing": "spend", "turns": 1, "inputTokens": 2, "outputTokens": 3,
                "cacheReadTokens": 4, "cacheWriteTokens": 5, "reportedCostUsd": 0.5,
                "estimatedCostUsd": 0.25, "unpricedTurns": 0})
        );
    }

    #[test]
    fn migrated_db_stores_and_reads_turns() {
        let dir = std::env::temp_dir().join(format!("thock-usage-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        {
            let db = Db::open_at(&dir.join("app.db")).unwrap();
            db.insert_usage_turn(&turn("codex", "t9", "gpt-5.5", 0, Some(0.2), true)).unwrap();
            let total = db.usage_session_total("codex", "t9").unwrap();
            assert_eq!(total[0].turns, 1);
            assert!((total[0].estimated_cost_usd - 0.2).abs() < 1e-9);
            let rows = db.usage_summary(&query(UsageGroupBy::Engine)).unwrap();
            assert_eq!(rows.len(), 1);
        }
        // Reopening re-runs the migration on an existing table.
        let db = Db::open_at(&dir.join("app.db")).unwrap();
        assert_eq!(db.usage_session_total("codex", "t9").unwrap()[0].turns, 1);
        drop(db);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_group_never_mixes_billing_kinds() {
        let c = conn();
        let mut spend = turn("claude", "s1", "claude-opus-4-8", 0, Some(1.0), false);
        spend.billing = "spend".into();
        insert(&c, &spend).unwrap();
        insert(&c, &turn("claude", "s1", "claude-opus-4-8", 0, Some(0.5), false)).unwrap();
        let rows = summary(&c, &query(UsageGroupBy::Engine)).unwrap();
        let split: Vec<(&str, &str, i64)> =
            rows.iter().map(|r| (r.key.as_str(), r.billing.as_str(), r.turns)).collect();
        assert_eq!(split, [("claude", "spend", 1), ("claude", "equivalent", 1)]);
        let total = session_total(&c, "claude", "s1").unwrap();
        let kinds: Vec<&str> = total.iter().map(|r| r.billing.as_str()).collect();
        assert_eq!(kinds, ["spend", "equivalent"], "largest cost first");
        // Grand total per kind = sum of the per-kind rows: nothing lost, nothing doubled.
        let day = summary(&c, &query(UsageGroupBy::Day)).unwrap();
        let sum: f64 = day.iter().map(|r| r.reported_cost_usd).sum();
        assert!((sum - 1.5).abs() < 1e-9);
    }

    #[test]
    fn an_old_table_gains_billing_and_the_backfill_assigns_it_once() {
        let c = Connection::open_in_memory().unwrap();
        // The table as it was before #113.
        c.execute_batch(
            "CREATE TABLE usage_turns(
                id INTEGER PRIMARY KEY, engine TEXT NOT NULL, session_id TEXT,
                workspace_path TEXT, model TEXT, ts_ms INTEGER NOT NULL,
                input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0,
                cache_read_tokens INTEGER NOT NULL DEFAULT 0, cache_write_tokens INTEGER NOT NULL DEFAULT 0,
                cost_usd REAL, cost_estimated INTEGER NOT NULL DEFAULT 0, duration_ms INTEGER);
             INSERT INTO usage_turns(engine, session_id, ts_ms, cost_usd) VALUES
                ('claude', 's1', 1, 0.5), ('codex', 't1', 2, 0.1), ('grok', 'g1', 3, 0.2);",
        )
        .unwrap();
        c.execute_batch(SCHEMA).unwrap();
        migrate(&c).unwrap();
        migrate(&c).unwrap(); // idempotent
        let rule = |engine: &str| -> &'static str {
            if engine == "grok" { "spend" } else { "equivalent" }
        };
        assert_eq!(backfill_billing(&c, &rule).unwrap(), 3);
        assert_eq!(backfill_billing(&c, &rule).unwrap(), 0, "only NULL rows, so once");
        let kinds: Vec<(String, String)> = c
            .prepare("SELECT engine, billing FROM usage_turns ORDER BY id")
            .unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap();
        assert_eq!(
            kinds,
            [
                ("claude".to_string(), "equivalent".to_string()),
                ("codex".to_string(), "equivalent".to_string()),
                ("grok".to_string(), "spend".to_string()),
            ]
        );
        // A later rule change does not touch rows already assigned.
        assert_eq!(backfill_billing(&c, &|_: &str| "local").unwrap(), 0);
    }
}
