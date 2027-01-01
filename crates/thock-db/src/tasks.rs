//! Tasks and reminders: the `tasks` table, written by the app and by the
//! `--tasks` command line through separate connections.
//!
//! A task may have a day and an hour. It has a reminder when `remind_before` is
//! set: how many minutes before its hour the one notification is raised. Dates
//! are the user's LOCAL calendar date and clock, kept as text, so "Friday at 9"
//! stays at 9 across a clock change.
//!
//! Invariant: whoever finds a due reminder first claims it in one statement
//! (`claim_due_reminders`), so two windows or processes never notify the same one twice.

use super::Db;
use rusqlite::{params, Connection, OptionalExtension, Row, TransactionBehavior};
use serde::{Deserialize, Serialize};

pub(crate) const SCHEMA: &str = "
    CREATE TABLE IF NOT EXISTS tasks(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        -- Retired: 'reminder' when remind_before is set, else 'task'. Written for
        -- an older app on the same file, never read.
        kind TEXT NOT NULL,
        text TEXT NOT NULL,
        -- YYYY-MM-DD and HH:MM, local time. A reminder needs both.
        due_day TEXT,
        due_time TEXT,
        created_at INTEGER NOT NULL,
        done_at INTEGER,
        -- Set by the process that raised the notification.
        notified_at INTEGER,
        notes TEXT NOT NULL DEFAULT '',
        -- Minutes before the hour; NULL is no reminder.
        remind_before INTEGER,
        -- The linked GitHub issue: all three or none.
        issue_project TEXT,
        issue_number INTEGER,
        issue_title TEXT
    );
";

/// Notes, reminder and linked issue came later. A reminder already set rang at
/// its hour: it becomes one of 0 minutes before, and one that rang stays rung.
pub(crate) fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    let migrated = |conn: &Connection| -> rusqlite::Result<bool> {
        Ok(conn
            .prepare("PRAGMA table_info(tasks)")?
            .query_map([], |row| row.get::<_, String>(1))?
            .flatten()
            .any(|column| column == "remind_before"))
    };
    if !migrated(conn)? {
        // All or nothing, and checked again inside: the app and `--tasks` can
        // open an old file together.
        let tx = rusqlite::Transaction::new_unchecked(conn, TransactionBehavior::Immediate)?;
        if !migrated(&tx)? {
            tx.execute_batch(
                "ALTER TABLE tasks ADD COLUMN notes TEXT NOT NULL DEFAULT '';
                 ALTER TABLE tasks ADD COLUMN remind_before INTEGER;
                 ALTER TABLE tasks ADD COLUMN issue_project TEXT;
                 ALTER TABLE tasks ADD COLUMN issue_number INTEGER;
                 ALTER TABLE tasks ADD COLUMN issue_title TEXT;
                 UPDATE tasks SET remind_before = 0 WHERE kind = 'reminder';",
            )?;
        }
        tx.commit()?;
    }
    conn.execute_batch(
        "DROP INDEX IF EXISTS idx_tasks_due;
         CREATE INDEX IF NOT EXISTS idx_tasks_remind ON tasks(due_day, due_time)
             WHERE remind_before IS NOT NULL AND done_at IS NULL AND notified_at IS NULL;",
    )
}

pub const MAX_TEXT_CHARS: usize = 2000;
pub const MAX_NOTES_CHARS: usize = 20_000;
/// The choices of a reminder, in minutes before the hour.
const REMIND_BEFORE: [i64; 3] = [0, 10, 60];
/// Done rows returned by `list` (the newest); older ones stay stored.
const DONE_LISTED: i64 = 50;

const COLUMNS: &str = "id, text, notes, due_day, due_time, remind_before,
     issue_project, issue_number, issue_title, created_at, done_at, notified_at";
const NOW_MS: &str = "CAST(unixepoch('subsec') * 1000 AS INTEGER)";

/// The GitHub issue a task is about. Mirrors `TaskIssue` in packages/ipc/src/tasks.ts.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskIssue {
    pub workspace_path: String,
    pub number: i64,
    pub title: String,
}

/// Mirrors `Task` in packages/ipc/src/tasks.ts.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    pub id: i64,
    pub text: String,
    pub notes: String,
    pub due_day: Option<String>,
    pub due_time: Option<String>,
    pub remind_before: Option<i64>,
    pub issue: Option<TaskIssue>,
    pub created_at: i64,
    pub done_at: Option<i64>,
    pub notified_at: Option<i64>,
}

/// What the user fills in. Mirrors `TaskInput` in packages/ipc/src/tasks.ts.
/// `notes` and `issue` left out keep what is stored: the small form and the
/// command line do not show them, and must not lose them.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskInput {
    pub text: String,
    #[serde(default)]
    pub notes: Option<String>,
    #[serde(default)]
    pub due_day: Option<String>,
    #[serde(default)]
    pub due_time: Option<String>,
    #[serde(default)]
    pub remind_before: Option<i64>,
    #[serde(default)]
    pub issue: Option<TaskIssue>,
}

fn row_to_task(row: &Row<'_>) -> rusqlite::Result<Task> {
    let project: Option<String> = row.get(6)?;
    let number: Option<i64> = row.get(7)?;
    let title: Option<String> = row.get(8)?;
    Ok(Task {
        id: row.get(0)?,
        text: row.get(1)?,
        notes: row.get(2)?,
        due_day: row.get(3)?,
        due_time: row.get(4)?,
        remind_before: row.get(5)?,
        issue: project.zip(number).map(|(workspace_path, number)| TaskIssue {
            workspace_path,
            number,
            title: title.unwrap_or_default(),
        }),
        created_at: row.get(9)?,
        done_at: row.get(10)?,
        notified_at: row.get(11)?,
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
    let notes = input.notes.as_deref().map(|notes| notes.trim_end().to_string());
    if notes.as_ref().is_some_and(|notes| notes.chars().count() > MAX_NOTES_CHARS) {
        return Err("TASK_NOTES_TOO_LONG".into());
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
    if let Some(minutes) = input.remind_before {
        if !REMIND_BEFORE.contains(&minutes) {
            return Err("TASK_REMIND_INVALID".into());
        }
        if due_day.is_none() || due_time.is_none() {
            return Err("TASK_REMINDER_NEEDS_WHEN".into());
        }
    }
    if input.issue.as_ref().is_some_and(|i| i.number < 1 || i.workspace_path.trim().is_empty()) {
        return Err("TASK_ISSUE_INVALID".into());
    }
    Ok(TaskInput {
        text,
        notes,
        due_day,
        due_time,
        remind_before: input.remind_before,
        issue: input.issue.clone(),
    })
}

/// When a reminder rings, on the user's clock, from the SQL of its three parts.
fn rings_at(day: &str, time: &str, before: &str) -> String {
    format!("strftime('%Y-%m-%d %H:%M', {day} || ' ' || {time}, '-' || {before} || ' minutes')")
}
const LOCAL_NOW: &str = "strftime('%Y-%m-%d %H:%M', 'now', 'localtime')";

/// A reminder set in the past would ring at once: refuse it. The current
/// minute is still fine.
fn refuse_past(conn: &Connection, input: &TaskInput) -> Result<(), String> {
    let Some(before) = input.remind_before else { return Ok(()) };
    let past: bool = conn
        .query_row(
            &format!("SELECT {} < {LOCAL_NOW}", rings_at("?1", "?2", "?3")),
            params![input.due_day, input.due_time, before],
            |row| row.get(0),
        )
        .map_err(|e| e.to_string())?;
    if past { Err("TASK_REMINDER_PAST".into()) } else { Ok(()) }
}

/// The retired `kind` column, kept in step.
fn old_kind(remind_before: Option<i64>) -> &'static str {
    if remind_before.is_some() { "reminder" } else { "task" }
}

impl Db {
    pub fn add_task(&self, input: &TaskInput) -> Result<Task, String> {
        let conn = self.0.lock();
        let input = checked(&conn, input)?;
        refuse_past(&conn, &input)?;
        let issue = input.issue.as_ref();
        conn.query_row(
            &format!(
                "INSERT INTO tasks(kind, text, notes, due_day, due_time, remind_before,
                     issue_project, issue_number, issue_title, created_at)
                 VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, {NOW_MS}) RETURNING {COLUMNS}"
            ),
            params![
                old_kind(input.remind_before),
                input.text,
                input.notes.as_deref().unwrap_or_default(),
                input.due_day,
                input.due_time,
                input.remind_before,
                issue.map(|i| &i.workspace_path),
                issue.map(|i| i.number),
                issue.map(|i| &i.title),
            ],
            row_to_task,
        )
        .map_err(|e| e.to_string())
    }

    /// Put back a removed task as it was, with its id, its done mark and
    /// whether it rang. Nothing happens when it is there already.
    pub fn restore_task(&self, task: &Task) -> Result<(), String> {
        let conn = self.0.lock();
        // The stored rules hold here too. A reminder whose moment passed
        // meanwhile is not refused: it rings now.
        let input = checked(
            &conn,
            &TaskInput {
                text: task.text.clone(),
                notes: Some(task.notes.clone()),
                due_day: task.due_day.clone(),
                due_time: task.due_time.clone(),
                remind_before: task.remind_before,
                issue: task.issue.clone(),
            },
        )?;
        let issue = input.issue.as_ref();
        conn.execute(
            "INSERT INTO tasks(id, kind, text, notes, due_day, due_time, remind_before,
                 issue_project, issue_number, issue_title, created_at, done_at, notified_at)
             VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
             ON CONFLICT(id) DO NOTHING",
            params![
                task.id,
                old_kind(input.remind_before),
                input.text,
                input.notes,
                input.due_day,
                input.due_time,
                input.remind_before,
                issue.map(|i| &i.workspace_path),
                issue.map(|i| i.number),
                issue.map(|i| &i.title),
                task.created_at,
                task.done_at,
                task.notified_at,
            ],
        )
        .map(|_| ())
        .map_err(|e| e.to_string())
    }

    /// Moving a reminder, or how long before it rings, arms it again; a change
    /// of text alone does not.
    pub fn update_task(&self, id: i64, input: &TaskInput) -> Result<Task, String> {
        let conn = self.0.lock();
        let input = checked(&conn, input)?;
        let same_when: Option<bool> = conn
            .query_row(
                "SELECT due_day IS ?2 AND due_time IS ?3 AND remind_before IS ?4 FROM tasks WHERE id = ?1",
                params![id, input.due_day, input.due_time, input.remind_before],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        let same_when = same_when.ok_or("TASK_NOT_FOUND")?;
        if !same_when {
            refuse_past(&conn, &input)?;
        }
        let issue = input.issue.as_ref();
        conn.query_row(
            &format!(
                "UPDATE tasks SET kind = ?2, text = ?3, due_day = ?4, due_time = ?5, remind_before = ?6,
                     notified_at = CASE WHEN ?7 THEN notified_at END,
                     notes = COALESCE(?8, notes),
                     issue_project = COALESCE(?9, issue_project),
                     issue_number = COALESCE(?10, issue_number),
                     issue_title = COALESCE(?11, issue_title)
                 WHERE id = ?1 RETURNING {COLUMNS}"
            ),
            params![
                id,
                old_kind(input.remind_before),
                input.text,
                input.due_day,
                input.due_time,
                input.remind_before,
                same_when,
                input.notes,
                issue.map(|i| &i.workspace_path),
                issue.map(|i| i.number),
                issue.map(|i| &i.title),
            ],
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

    /// Idempotent: the row may already be gone, removed from another window.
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
        let due = format!(
            "remind_before IS NOT NULL AND done_at IS NULL AND notified_at IS NULL AND {} <= {LOCAL_NOW}",
            rings_at("due_day", "due_time", "remind_before")
        );
        // Checked on the reader first: this runs on a timer and nearly always
        // finds nothing, so it must not queue behind the history indexer.
        let any: bool = self
            .read()
            .query_row(&format!("SELECT EXISTS(SELECT 1 FROM tasks WHERE {due})"), [], |row| row.get(0))
            .map_err(|e| e.to_string())?;
        if !any {
            return Ok(Vec::new());
        }
        let conn = self.0.lock();
        let mut stmt = conn
            .prepare(&format!("UPDATE tasks SET notified_at = {NOW_MS} WHERE {due} RETURNING {COLUMNS}"))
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

    fn input(remind_before: Option<i64>, text: &str, day: Option<&str>, time: Option<&str>) -> TaskInput {
        TaskInput {
            text: text.into(),
            due_day: day.map(Into::into),
            due_time: time.map(Into::into),
            remind_before,
            ..Default::default()
        }
    }

    /// Local day and time, so many minutes from now.
    fn in_minutes(db: &Db, minutes: i64) -> (String, String) {
        db.0.lock()
            .query_row(
                "SELECT strftime('%Y-%m-%d', 'now', 'localtime', ?1), strftime('%H:%M', 'now', 'localtime', ?1)",
                [format!("{minutes:+} minutes")],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap()
    }

    /// Move a stored reminder into the past, as time passing would.
    fn make_due(db: &Db, id: i64) {
        db.0.lock()
            .execute("UPDATE tasks SET due_day = '2020-01-01' WHERE id = ?1", [id])
            .unwrap();
    }

    fn future_reminder(db: &Db, text: &str) -> Task {
        db.add_task(&input(Some(0), text, Some("2999-01-02"), Some("09:30"))).unwrap()
    }

    #[test]
    fn refuses_what_cannot_be_scheduled() {
        let temp = Temp::new();
        let db = temp.open();
        let code = |remind, text: &str, day, time| db.add_task(&input(remind, text, day, time)).unwrap_err();
        assert_eq!(code(None, "  ", None, None), "TASK_TEXT_EMPTY");
        assert_eq!(code(None, &"è".repeat(MAX_TEXT_CHARS + 1), None, None), "TASK_TEXT_TOO_LONG");
        for day in ["2027-02-31", "2027-2-1", "domani", "2027-01-01 10:00", "now"] {
            assert_eq!(code(None, "a", Some(day), None), "TASK_DAY_INVALID", "{day}");
        }
        for time in ["24:00", "9:00", "10:61", "now"] {
            assert_eq!(code(None, "a", Some("2027-01-01"), Some(time)), "TASK_TIME_INVALID", "{time}");
        }
        assert_eq!(code(None, "a", None, Some("10:00")), "TASK_DAY_MISSING");
        assert_eq!(code(Some(0), "a", Some("2999-01-01"), None), "TASK_REMINDER_NEEDS_WHEN");
        assert_eq!(code(Some(0), "a", Some("2020-01-01"), Some("10:00")), "TASK_REMINDER_PAST");
        assert_eq!(code(Some(5), "a", Some("2999-01-01"), Some("10:00")), "TASK_REMIND_INVALID");
        let long = TaskInput { notes: Some("è".repeat(MAX_NOTES_CHARS + 1)), ..input(None, "a", None, None) };
        assert_eq!(db.add_task(&long).unwrap_err(), "TASK_NOTES_TOO_LONG");
        let issue = TaskIssue { workspace_path: "/p".into(), number: 0, title: String::new() };
        let bad = TaskInput { issue: Some(issue), ..input(None, "a", None, None) };
        assert_eq!(db.add_task(&bad).unwrap_err(), "TASK_ISSUE_INVALID");
        assert!(db.list_tasks().unwrap().is_empty());
    }

    #[test]
    fn lists_open_by_day_then_done() {
        let temp = Temp::new();
        let db = temp.open();
        let add = |text, day, time| db.add_task(&input(None, text, day, time)).unwrap().id;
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
        let task = db.add_task(&input(None, "task", Some("2000-01-01"), Some("10:00"))).unwrap();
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
        // Four connections, as separate processes would hold, all at once.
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
            .update_task(reminder.id, &input(Some(0), "b", Some("2020-01-01"), Some("09:30")))
            .unwrap();
        assert_eq!(renamed.text, "b");
        assert!(renamed.notified_at.is_some());
        assert!(db.claim_due_reminders().unwrap().is_empty());
        let moved = db
            .update_task(reminder.id, &input(Some(0), "b", Some("2999-01-01"), Some("09:30")))
            .unwrap();
        assert_eq!(moved.notified_at, None);
        make_due(&db, reminder.id);
        assert_eq!(db.claim_due_reminders().unwrap().len(), 1);
        assert_eq!(
            db.update_task(999, &input(None, "x", None, None)).unwrap_err(),
            "TASK_NOT_FOUND"
        );
    }

    #[test]
    fn an_old_file_keeps_its_reminders() {
        let temp = Temp::new();
        let path = temp.0.join("app.db");
        {
            // The table and the rows as 0.7 left them.
            let old = Connection::open(&path).unwrap();
            old.execute_batch(
                "CREATE TABLE tasks(
                     id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, text TEXT NOT NULL,
                     due_day TEXT, due_time TEXT, created_at INTEGER NOT NULL, done_at INTEGER, notified_at INTEGER
                 );
                 CREATE INDEX idx_tasks_due ON tasks(due_day, due_time)
                     WHERE kind = 'reminder' AND done_at IS NULL AND notified_at IS NULL;
                 INSERT INTO tasks VALUES
                     (1, 'reminder', 'due', '2020-01-01', '09:00', 5, NULL, NULL),
                     (2, 'reminder', 'rang', '2020-01-01', '09:00', 5, NULL, 6),
                     (3, 'reminder', 'future', '2999-01-01', '09:00', 5, NULL, NULL),
                     (4, 'task', 'plain', '2020-01-01', '09:00', 5, NULL, NULL),
                     (5, 'reminder', 'done', '2020-01-01', '09:00', 5, 7, NULL);",
            )
            .unwrap();
        }
        let db = temp.open();
        let mut tasks = db.list_tasks().unwrap();
        tasks.sort_by_key(|t| t.id);
        assert_eq!(tasks.iter().map(|t| t.remind_before).collect::<Vec<_>>(), [Some(0), Some(0), Some(0), None, Some(0)]);
        assert!(tasks.iter().all(|t| t.notes.is_empty() && t.issue.is_none() && t.created_at == 5));
        // Still once: only the one that was due and had not rung.
        let rang: Vec<_> = db.claim_due_reminders().unwrap().into_iter().map(|t| t.id).collect();
        assert_eq!(rang, [1]);
        // Opening again changes nothing, also for a reminder removed meanwhile.
        db.update_task(3, &input(None, "future", Some("2999-01-01"), Some("09:00"))).unwrap();
        drop(db);
        let db = temp.open();
        assert_eq!(db.list_tasks().unwrap().iter().find(|t| t.id == 3).unwrap().remind_before, None);
        assert!(db.claim_due_reminders().unwrap().is_empty());
    }

    #[test]
    fn a_reminder_rings_its_minutes_before_the_hour() {
        let temp = Temp::new();
        let db = temp.open();
        let add = |before, minutes| {
            let (day, time) = in_minutes(&db, minutes);
            db.add_task(&input(Some(before), "a", Some(&day), Some(&time)))
        };
        // Two minutes of margin: the clock may turn while the test runs.
        add(0, 2).unwrap();
        add(10, 13).unwrap();
        add(60, 63).unwrap();
        assert!(db.claim_due_reminders().unwrap().is_empty());
        // The hour is ahead, its notice is not.
        assert_eq!(add(10, 5).unwrap_err(), "TASK_REMINDER_PAST");
        assert_eq!(add(60, 50).unwrap_err(), "TASK_REMINDER_PAST");

        let (day, time) = in_minutes(&db, 30);
        db.0.lock().execute("UPDATE tasks SET due_day = ?1, due_time = ?2", [&day, &time]).unwrap();
        let rang = db.claim_due_reminders().unwrap();
        assert_eq!(rang.iter().map(|t| t.remind_before).collect::<Vec<_>>(), [Some(60)]);
        assert!(db.claim_due_reminders().unwrap().is_empty());
        // A shorter notice of the same hour is a new one.
        let armed = db.update_task(rang[0].id, &input(Some(10), "a", Some(&day), Some(&time))).unwrap();
        assert_eq!(armed.notified_at, None);
    }

    #[test]
    fn notes_and_issue_stay_unless_given_and_a_removed_task_comes_back_whole() {
        let temp = Temp::new();
        let db = temp.open();
        let issue = TaskIssue { workspace_path: "/p/kitsubi".into(), number: 71, title: "Colours".into() };
        let added = db
            .add_task(&TaskInput {
                notes: Some("first\n- second\n".into()),
                issue: Some(issue.clone()),
                ..input(Some(60), "a", Some("2999-01-02"), Some("09:30"))
            })
            .unwrap();
        assert_eq!(added.notes, "first\n- second");
        let kept = db.update_task(added.id, &input(None, "b", None, None)).unwrap();
        assert_eq!((kept.notes.as_str(), kept.issue.as_ref()), ("first\n- second", Some(&issue)));
        let cleared = TaskInput { notes: Some(String::new()), ..input(Some(0), "b", Some("2999-01-02"), Some("09:30")) };
        assert_eq!(db.update_task(added.id, &cleared).unwrap().notes, "");

        // Due, rung and done: as it was, and it does not ring again.
        make_due(&db, added.id);
        assert_eq!(db.claim_due_reminders().unwrap().len(), 1);
        db.set_task_done(added.id, true).unwrap();
        let before = db.list_tasks().unwrap();
        db.remove_task(added.id).unwrap();
        db.restore_task(&before[0]).unwrap();
        db.restore_task(&before[0]).unwrap();
        assert_eq!(db.list_tasks().unwrap(), before);
        db.set_task_done(added.id, false).unwrap();
        assert!(db.claim_due_reminders().unwrap().is_empty());
    }
}
