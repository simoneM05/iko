//! Tasks and reminders: the `tasks` table, written by the app and by the
//! `--tasks` command line (a desktop bar) through separate connections.
//!
//! A task may have a day; a reminder always has a day and a time and raises
//! one notification. Dates are the user's LOCAL calendar date and clock, kept
//! as text, so "Friday at 9" stays at 9 across a clock change.
//!
//! Invariant: whoever finds a due reminder first claims it in one statement
//! (`claim_due_reminders`), so two processes never notify the same one twice.

use super::Db;
use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};

pub(crate) const SCHEMA: &str = "
    CREATE TABLE IF NOT EXISTS tasks(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        kind TEXT NOT NULL,
        text TEXT NOT NULL,
        -- YYYY-MM-DD and HH:MM, local time. A reminder has both.
        due_day TEXT,
        due_time TEXT,
        created_at INTEGER NOT NULL,
        done_at INTEGER,
        -- Set by the process that raised the notification.
        notified_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_tasks_due ON tasks(due_day, due_time)
        WHERE kind = 'reminder' AND done_at IS NULL AND notified_at IS NULL;
";

pub const MAX_TEXT_CHARS: usize = 2000;
/// Done rows returned by `list` (the newest); older ones stay stored.
const DONE_LISTED: i64 = 50;

const COLUMNS: &str = "id, kind, text, due_day, due_time, created_at, done_at, notified_at";
const NOW_MS: &str = "CAST(unixepoch('subsec') * 1000 AS INTEGER)";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TaskKind {
    Task,
    Reminder,
}

impl TaskKind {
    fn as_str(self) -> &'static str {
        match self {
            Self::Task => "task",
            Self::Reminder => "reminder",
        }
    }
}

/// Mirrors `Task` in packages/ipc/src/tasks.ts.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    pub id: i64,
    pub kind: TaskKind,
    pub text: String,
    pub due_day: Option<String>,
    pub due_time: Option<String>,
    pub created_at: i64,
    pub done_at: Option<i64>,
    pub notified_at: Option<i64>,
}

/// What the user fills in. Mirrors `TaskInput` in packages/ipc/src/tasks.ts.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskInput {
    pub kind: TaskKind,
    pub text: String,
    #[serde(default)]
    pub due_day: Option<String>,
    #[serde(default)]
    pub due_time: Option<String>,
}

fn row_to_task(row: &Row<'_>) -> rusqlite::Result<Task> {
    let kind: String = row.get(1)?;
    Ok(Task {
        id: row.get(0)?,
        kind: if kind == "reminder" { TaskKind::Reminder } else { TaskKind::Task },
        text: row.get(2)?,
        due_day: row.get(3)?,
        due_time: row.get(4)?,
        created_at: row.get(5)?,
        done_at: row.get(6)?,
        notified_at: row.get(7)?,
    })
}

/// `format` round-trips only a real date or time: SQLite turns 2026-02-31
/// into March 3rd and reads words such as `now`.
fn round_trips(conn: &Connection, format: &str, value: &str) -> Result<bool, String> {
    conn.query_row("SELECT strftime(?1, ?2) IS ?2", params![format, value], |row| row.get(0))
        .map_err(|e| e.to_string())
}

/// Trim, drop empty fields and refuse what cannot be stored. The codes are
/// localized by the frontend (`taskErrorText`).
fn checked(conn: &Connection, input: &TaskInput) -> Result<TaskInput, String> {
    let filled = |value: &Option<String>| {
        value.as_deref().map(str::trim).filter(|v| !v.is_empty()).map(str::to_string)
    };
    let text = input.text.trim().to_string();
    if text.is_empty() {
        return Err("TASK_TEXT_EMPTY".into());
    }
    if text.chars().count() > MAX_TEXT_CHARS {
        return Err("TASK_TEXT_TOO_LONG".into());
    }
    let (due_day, due_time) = (filled(&input.due_day), filled(&input.due_time));
    if let Some(day) = &due_day {
        if !round_trips(conn, "%Y-%m-%d", day)? {
            return Err("TASK_DAY_INVALID".into());
        }
    }
    if let Some(time) = &due_time {
        // SQLite also accepts 24:00, which would sort after the whole day.
        if !round_trips(conn, "%H:%M", time)? || time.as_str() >= "24:00" {
            return Err("TASK_TIME_INVALID".into());
        }
        if due_day.is_none() {
            return Err("TASK_DAY_MISSING".into());
        }
    }
    if input.kind == TaskKind::Reminder && (due_day.is_none() || due_time.is_none()) {
        return Err("TASK_REMINDER_NEEDS_WHEN".into());
    }
    Ok(TaskInput { kind: input.kind, text, due_day, due_time })
}

/// A reminder set in the past would ring at once: refuse it. The current
/// minute is still fine.
fn refuse_past(conn: &Connection, input: &TaskInput) -> Result<(), String> {
    if input.kind != TaskKind::Reminder {
        return Ok(());
    }
    let past: bool = conn
        .query_row(
            "SELECT ?1 || ' ' || ?2 < strftime('%Y-%m-%d %H:%M', 'now', 'localtime')",
            params![input.due_day, input.due_time],
            |row| row.get(0),
        )
        .map_err(|e| e.to_string())?;
    if past { Err("TASK_REMINDER_PAST".into()) } else { Ok(()) }
}

impl Db {
    pub fn add_task(&self, input: &TaskInput) -> Result<Task, String> {
        let conn = self.0.lock();
        let input = checked(&conn, input)?;
        refuse_past(&conn, &input)?;
        conn.query_row(
            &format!(
                "INSERT INTO tasks(kind, text, due_day, due_time, created_at)
                 VALUES(?1, ?2, ?3, ?4, {NOW_MS}) RETURNING {COLUMNS}"
            ),
            params![input.kind.as_str(), input.text, input.due_day, input.due_time],
            row_to_task,
        )
        .map_err(|e| e.to_string())
    }

    /// Moving a reminder arms it again; a change of text alone does not.
    pub fn update_task(&self, id: i64, input: &TaskInput) -> Result<Task, String> {
        let conn = self.0.lock();
        let input = checked(&conn, input)?;
        let same_when: Option<bool> = conn
            .query_row(
                "SELECT kind = ?2 AND due_day IS ?3 AND due_time IS ?4 FROM tasks WHERE id = ?1",
                params![id, input.kind.as_str(), input.due_day, input.due_time],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        let same_when = same_when.ok_or("TASK_NOT_FOUND")?;
        if !same_when {
            refuse_past(&conn, &input)?;
        }
        conn.query_row(
            &format!(
                "UPDATE tasks SET kind = ?2, text = ?3, due_day = ?4, due_time = ?5,
                     notified_at = CASE WHEN ?6 THEN notified_at END
                 WHERE id = ?1 RETURNING {COLUMNS}"
            ),
            params![id, input.kind.as_str(), input.text, input.due_day, input.due_time, same_when],
            row_to_task,
        )
        .optional()
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "TASK_NOT_FOUND".into())
    }

    pub fn set_task_done(&self, id: i64, done: bool) -> Result<(), String> {
        let changed = self
            .0
            .lock()
            .execute(
                &format!("UPDATE tasks SET done_at = CASE WHEN ?2 THEN COALESCE(done_at, {NOW_MS}) END WHERE id = ?1"),
                params![id, done],
            )
            .map_err(|e| e.to_string())?;
        if changed == 0 { Err("TASK_NOT_FOUND".into()) } else { Ok(()) }
    }

    /// Idempotent: the row may already be gone, removed from the other side.
    pub fn remove_task(&self, id: i64) -> Result<(), String> {
        self.0
            .lock()
            .execute("DELETE FROM tasks WHERE id = ?1", [id])
            .map(|_| ())
            .map_err(|e| e.to_string())
    }

    /// Open ones by day and time (no day last), then the newest done ones.
    pub fn list_tasks(&self) -> Result<Vec<Task>, String> {
        let conn = self.read();
        let collect = |sql: String| -> rusqlite::Result<Vec<Task>> {
            conn.prepare(&sql)?.query_map([], row_to_task)?.collect()
        };
        let mut tasks = collect(format!(
            "SELECT {COLUMNS} FROM tasks WHERE done_at IS NULL
             ORDER BY due_day IS NULL, due_day, due_time IS NULL, due_time, id"
        ))
        .map_err(|e| e.to_string())?;
        tasks.extend(
            collect(format!(
                "SELECT {COLUMNS} FROM tasks WHERE done_at IS NOT NULL
                 ORDER BY done_at DESC, id DESC LIMIT {DONE_LISTED}"
            ))
            .map_err(|e| e.to_string())?,
        );
        Ok(tasks)
    }

    /// Take the reminders whose time has come. Each is returned to one caller
    /// only, across processes; the caller raises the notification.
    pub fn claim_due_reminders(&self) -> Result<Vec<Task>, String> {
        const DUE: &str = "kind = 'reminder' AND done_at IS NULL AND notified_at IS NULL
             AND due_day || ' ' || due_time <= strftime('%Y-%m-%d %H:%M', 'now', 'localtime')";
        // Checked on the reader first: this runs on a timer and nearly always
        // finds nothing, so it must not queue behind the history indexer.
        let any: bool = self
            .read()
            .query_row(&format!("SELECT EXISTS(SELECT 1 FROM tasks WHERE {DUE})"), [], |row| row.get(0))
            .map_err(|e| e.to_string())?;
        if !any {
            return Ok(Vec::new());
        }
        let conn = self.0.lock();
        let mut stmt = conn
            .prepare(&format!("UPDATE tasks SET notified_at = {NOW_MS} WHERE {DUE} RETURNING {COLUMNS}"))
            .map_err(|e| e.to_string())?;
        let claimed = stmt
            .query_map([], row_to_task)
            .and_then(|rows| rows.collect::<rusqlite::Result<Vec<_>>>())
            .map_err(|e| e.to_string())?;
        Ok(claimed)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Temp(std::path::PathBuf);
    impl Temp {
        fn new() -> Self {
            let dir = std::env::temp_dir().join(format!("thock-tasks-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }
        fn open(&self) -> Db {
            Db::open_at(&self.0.join("app.db")).unwrap()
        }
    }
    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn input(kind: TaskKind, text: &str, day: Option<&str>, time: Option<&str>) -> TaskInput {
        TaskInput {
            kind,
            text: text.into(),
            due_day: day.map(Into::into),
            due_time: time.map(Into::into),
        }
    }

    /// Move a stored reminder into the past, as time passing would.
    fn make_due(db: &Db, id: i64) {
        db.0.lock()
            .execute("UPDATE tasks SET due_day = '2020-01-01' WHERE id = ?1", [id])
            .unwrap();
    }

    fn future_reminder(db: &Db, text: &str) -> Task {
        db.add_task(&input(TaskKind::Reminder, text, Some("2999-01-02"), Some("09:30"))).unwrap()
    }

    #[test]
    fn refuses_what_cannot_be_scheduled() {
        let temp = Temp::new();
        let db = temp.open();
        let code = |kind, text: &str, day, time| db.add_task(&input(kind, text, day, time)).unwrap_err();
        use TaskKind::{Reminder, Task};
        assert_eq!(code(Task, "  ", None, None), "TASK_TEXT_EMPTY");
        assert_eq!(code(Task, &"è".repeat(MAX_TEXT_CHARS + 1), None, None), "TASK_TEXT_TOO_LONG");
        for day in ["2027-02-31", "2027-2-1", "domani", "2027-01-01 10:00", "now"] {
            assert_eq!(code(Task, "a", Some(day), None), "TASK_DAY_INVALID", "{day}");
        }
        for time in ["24:00", "9:00", "10:61", "now"] {
            assert_eq!(code(Task, "a", Some("2027-01-01"), Some(time)), "TASK_TIME_INVALID", "{time}");
        }
        assert_eq!(code(Task, "a", None, Some("10:00")), "TASK_DAY_MISSING");
        assert_eq!(code(Reminder, "a", Some("2999-01-01"), None), "TASK_REMINDER_NEEDS_WHEN");
        assert_eq!(code(Reminder, "a", Some("2020-01-01"), Some("10:00")), "TASK_REMINDER_PAST");
        assert!(db.list_tasks().unwrap().is_empty());
    }

    #[test]
    fn lists_open_by_day_then_done() {
        let temp = Temp::new();
        let db = temp.open();
        let add = |text, day, time| db.add_task(&input(TaskKind::Task, text, day, time)).unwrap().id;
        add("no day", None, None);
        add("later", Some("2999-05-01"), None);
        add("same day, no time", Some("2999-01-01"), None);
        add("same day, 8", Some("2999-01-01"), Some("08:00"));
        let done = add("done", Some("2000-01-01"), None);
        db.set_task_done(done, true).unwrap();
        let texts: Vec<_> = db.list_tasks().unwrap().into_iter().map(|t| t.text).collect();
        assert_eq!(texts, ["same day, 8", "same day, no time", "later", "no day", "done"]);
        db.remove_task(done).unwrap();
        db.remove_task(done).unwrap();
        assert_eq!(db.set_task_done(done, true).unwrap_err(), "TASK_NOT_FOUND");
    }

    #[test]
    fn only_due_open_reminders_ring() {
        let temp = Temp::new();
        let db = temp.open();
        future_reminder(&db, "future");
        let task = db.add_task(&input(TaskKind::Task, "task", Some("2000-01-01"), Some("10:00"))).unwrap();
        let done = future_reminder(&db, "done");
        make_due(&db, done.id);
        db.set_task_done(done.id, true).unwrap();
        assert!(db.claim_due_reminders().unwrap().is_empty());
        assert_eq!(task.notified_at, None);
        let due = future_reminder(&db, "due");
        make_due(&db, due.id);
        assert_eq!(db.claim_due_reminders().unwrap()[0].id, due.id);
    }

    #[test]
    fn a_reminder_rings_once_across_processes_and_restarts() {
        let temp = Temp::new();
        let ids: Vec<i64> = {
            let db = temp.open();
            (0..20).map(|n| { let r = future_reminder(&db, &n.to_string()); make_due(&db, r.id); r.id }).collect()
        };
        // Four connections, as the app and the bar would hold, all at once.
        let mut claimed: Vec<i64> = std::thread::scope(|scope| {
            let workers: Vec<_> = (0..4)
                .map(|_| {
                    let db = temp.open();
                    scope.spawn(move || db.claim_due_reminders().unwrap())
                })
                .collect();
            workers.into_iter().flat_map(|w| w.join().unwrap()).map(|t| t.id).collect()
        });
        claimed.sort_unstable();
        assert_eq!(claimed, ids);
        assert!(temp.open().claim_due_reminders().unwrap().is_empty());
    }

    #[test]
    fn moving_a_reminder_arms_it_again_but_renaming_does_not() {
        let temp = Temp::new();
        let db = temp.open();
        let reminder = future_reminder(&db, "a");
        make_due(&db, reminder.id);
        db.claim_due_reminders().unwrap();
        // Same (past) moment, new text: accepted, still notified.
        let renamed = db
            .update_task(reminder.id, &input(TaskKind::Reminder, "b", Some("2020-01-01"), Some("09:30")))
            .unwrap();
        assert_eq!(renamed.text, "b");
        assert!(renamed.notified_at.is_some());
        assert!(db.claim_due_reminders().unwrap().is_empty());
        let moved = db
            .update_task(reminder.id, &input(TaskKind::Reminder, "b", Some("2999-01-01"), Some("09:30")))
            .unwrap();
        assert_eq!(moved.notified_at, None);
        make_due(&db, reminder.id);
        assert_eq!(db.claim_due_reminders().unwrap().len(), 1);
        assert_eq!(
            db.update_task(999, &input(TaskKind::Task, "x", None, None)).unwrap_err(),
            "TASK_NOT_FOUND"
        );
    }
}
