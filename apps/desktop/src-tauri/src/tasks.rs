//! Tasks and reminders, app side: the IPC commands of packages/ipc/src/tasks.ts
//! and the `--tasks` command line, the same on every system, for whatever wants
//! to add to the list from outside: a bar, a launcher, a script. It works with
//! the app open or closed. Storage and rules: thock-db `tasks`.
//!
//! `kitsubi --tasks <list|add|update|done|remove|claim> [json]` prints JSON on
//! stdout. A failure prints its code on stderr and exits 1. `claim` takes the
//! reminders that are due: the caller must raise their notifications.

use std::sync::Arc;

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::db::tasks::{Task, TaskInput};
use crate::db::Db;

pub const FLAG: &str = "--tasks";

#[derive(Deserialize)]
struct UpdateArgs {
    id: i64,
    #[serde(flatten)]
    input: TaskInput,
}

#[derive(Deserialize)]
struct DoneArgs {
    id: i64,
    done: bool,
}

#[derive(Deserialize)]
struct IdArgs {
    id: i64,
}

/// One `--tasks` call (`args` after the flag). Returns what goes to stdout.
pub fn run_cli(db: &Db, args: &[String]) -> Result<String, String> {
    fn arg<T: DeserializeOwned>(args: &[String]) -> Result<T, String> {
        let raw = args.get(1).ok_or("TASKS_USAGE: missing JSON argument")?;
        // serde's message can quote the user's text: only its position is kept.
        serde_json::from_str(raw)
            .map_err(|e| format!("TASKS_USAGE: invalid JSON argument at column {}", e.column()))
    }
    fn out<T: Serialize>(value: T) -> Result<String, String> {
        serde_json::to_string(&value).map_err(|e| e.to_string())
    }
    match args.first().map(String::as_str) {
        Some("list") => out(db.list_tasks()?),
        Some("add") => out(db.add_task(&arg(args)?)?),
        Some("update") => {
            let a: UpdateArgs = arg(args)?;
            out(db.update_task(a.id, &a.input)?)
        }
        Some("done") => {
            let a: DoneArgs = arg(args)?;
            out(db.set_task_done(a.id, a.done)?)
        }
        Some("remove") => {
            let a: IdArgs = arg(args)?;
            out(db.remove_task(a.id)?)
        }
        Some("claim") => out(db.claim_due_reminders()?),
        _ => Err("TASKS_USAGE: list | add | update | done | remove | claim".into()),
    }
}

#[tauri::command]
pub async fn tasks_list(db: State<'_, Arc<Db>>) -> Result<Vec<Task>, String> {
    db.list_tasks()
}

#[tauri::command]
pub async fn tasks_add(db: State<'_, Arc<Db>>, input: TaskInput) -> Result<Task, String> {
    db.add_task(&input)
}

#[tauri::command]
pub async fn tasks_update(db: State<'_, Arc<Db>>, id: i64, input: TaskInput) -> Result<Task, String> {
    db.update_task(id, &input)
}

#[tauri::command]
pub async fn tasks_set_done(db: State<'_, Arc<Db>>, id: i64, done: bool) -> Result<(), String> {
    db.set_task_done(id, done)
}

#[tauri::command]
pub async fn tasks_remove(db: State<'_, Arc<Db>>, id: i64) -> Result<(), String> {
    db.remove_task(id)
}

/// Undo of `tasks_remove`: the task as it was read before.
#[tauri::command]
pub async fn tasks_restore(db: State<'_, Arc<Db>>, task: Task) -> Result<(), String> {
    db.restore_task(&task)
}

/// Desktop only (not on the web bridge): the window that claims a reminder is
/// the one that notifies, on the user's own computer.
#[tauri::command]
pub async fn tasks_claim_due(db: State<'_, Arc<Db>>) -> Result<Vec<Task>, String> {
    db.claim_due_reminders()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    #[test]
    fn command_line_round_trip() {
        let dir = std::env::temp_dir().join(format!("thock-tasks-cli-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let db = Db::open_at(&dir.join("app.db")).unwrap();
        let run = |args: &[&str]| -> Result<Value, String> {
            let args: Vec<String> = args.iter().map(|a| a.to_string()).collect();
            run_cli(&db, &args).map(|text| serde_json::from_str(&text).unwrap())
        };

        // Text is data: quotes and shell syntax come back unchanged.
        let text = "chiama \"Anna\" $(rm -rf) 🎂\nalle 9";
        let input = json!({ "text": text, "notes": "n", "dueDay": "2999-01-02", "dueTime": "09:00", "remindBefore": 10 });
        let added = run(&["add", &input.to_string()]).unwrap();
        assert_eq!(added["text"], text);
        assert_eq!(added["dueDay"], "2999-01-02");
        assert_eq!(added["remindBefore"], 10);
        let id = added["id"].as_i64().unwrap();

        let moved = json!({ "id": id, "text": "b" });
        let moved = run(&["update", &moved.to_string()]).unwrap();
        assert_eq!((&moved["dueDay"], &moved["remindBefore"]), (&Value::Null, &Value::Null));
        // Not named, so not lost.
        assert_eq!(moved["notes"], "n");
        run(&["done", &json!({ "id": id, "done": true }).to_string()]).unwrap();
        assert!(run(&["list"]).unwrap()[0]["doneAt"].is_i64());
        assert_eq!(run(&["claim"]).unwrap(), json!([]));
        run(&["remove", &json!({ "id": id }).to_string()]).unwrap();
        assert_eq!(run(&["list"]).unwrap(), json!([]));

        assert_eq!(run(&["add", r#"{"text":" "}"#]).unwrap_err(), "TASK_TEXT_EMPTY");
        for bad in [&[][..], &["add"], &["add", r#"{"text":["segreto"]}"#], &["drop"]] {
            let error = run(bad).unwrap_err();
            assert!(error.starts_with("TASKS_USAGE"), "{error}");
            assert!(!error.contains("segreto"), "{error}");
        }
        drop(db);
        let _ = std::fs::remove_dir_all(dir);
    }
}
