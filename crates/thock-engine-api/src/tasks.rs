//! Sub-agents and background commands of the live runs, as the engines report
//! them: which ones still run (only those can be stopped) and the output file
//! each one writes. A path gets here from the engine's own stream only; the
//! frontend names a run and a task, never a file.

use crate::events::TaskPatch;
use serde_json::Value;
use std::collections::HashMap;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// Runs remembered: a finished run's output can still be read for a while.
const MAX_RUNS: usize = 64;
const MAX_TASKS_PER_RUN: usize = 256;
/// End of an output file handed to the UI.
pub const OUTPUT_TAIL_BYTES: u64 = 8 * 1024;
/// Longest text of a task event. A sub-agent reads and writes whole files, and
/// its panel shows them as an aside: nothing there needs more.
const MAX_TEXT_BYTES: usize = 16 * 1024;

#[derive(Default)]
struct KnownTask {
    running: bool,
    output: Option<PathBuf>,
    /// The end of the output when the task ended: Claude Code deletes the file
    /// of a finished command.
    saved: Option<String>,
    order: u64,
}

struct RunTasks {
    engine: String,
    tasks: HashMap<String, KnownTask>,
    touched: u64,
}

#[derive(Default)]
struct Book {
    runs: HashMap<String, RunTasks>,
    clock: u64,
}

/// Owned by the process registry (`ProcessRegistry::tasks`).
#[derive(Default)]
pub struct TaskBook(Mutex<Book>);

impl TaskBook {
    fn lock(&self) -> std::sync::MutexGuard<'_, Book> {
        self.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Record what a `task` event says before it reaches the UI.
    pub fn note(&self, run_id: &str, engine: &str, patch: &TaskPatch) {
        let mut book = self.lock();
        book.clock += 1;
        let clock = book.clock;
        if !book.runs.contains_key(run_id) && book.runs.len() >= MAX_RUNS {
            evict(&mut book.runs, |run| run.touched);
        }
        let run = book.runs.entry(run_id.to_string()).or_insert_with(|| RunTasks {
            engine: engine.to_string(),
            tasks: HashMap::new(),
            touched: clock,
        });
        run.touched = clock;
        if !run.tasks.contains_key(&patch.id) && run.tasks.len() >= MAX_TASKS_PER_RUN {
            // Finished ones first.
            evict(&mut run.tasks, |task| (task.running, task.order));
        }
        let task = run.tasks.entry(patch.id.clone()).or_insert_with(|| KnownTask {
            running: true,
            output: None,
            saved: None,
            order: clock,
        });
        if let Some(path) = &patch.output_file {
            task.output = Some(path.clone());
        }
        if let Some(status) = patch.status {
            task.running = status == crate::events::TaskStatus::Running;
            if task.running {
                task.saved = None;
            } else {
                let tail = task.output.as_deref().and_then(|path| read_output_tail(path).ok());
                task.saved = tail.or(task.saved.take());
            }
        }
    }

    /// The engine that runs a task which can still be stopped.
    pub fn running_on(&self, run_id: &str, task_id: &str) -> Result<String, String> {
        let book = self.lock();
        let run = book.runs.get(run_id);
        let task = run.and_then(|run| Some((run, run.tasks.get(task_id)?)));
        match task {
            None => Err("this run has no such task".into()),
            Some((_, task)) if !task.running => Err("the task has already ended".into()),
            Some((run, _)) => Ok(run.engine.clone()),
        }
    }

    /// Tasks of the run no terminal status was reported for, oldest first.
    pub fn still_running(&self, run_id: &str) -> Vec<String> {
        let book = self.lock();
        let Some(run) = book.runs.get(run_id) else { return Vec::new() };
        let mut running: Vec<_> = run.tasks.iter().filter(|(_, task)| task.running).collect();
        running.sort_by_key(|(_, task)| task.order);
        running.into_iter().map(|(id, _)| id.clone()).collect()
    }

    /// The end of what the task wrote so far. Blocking.
    pub fn read_output(&self, run_id: &str, task_id: &str) -> Result<String, String> {
        let (path, saved) = {
            let book = self.lock();
            let task = book
                .runs
                .get(run_id)
                .and_then(|run| run.tasks.get(task_id))
                .ok_or("this run has no such task")?;
            let path = task.output.clone().ok_or("the task reported no output file")?;
            (path, task.saved.clone())
        };
        match saved {
            Some(saved) => Ok(saved),
            None => read_output_tail(&path),
        }
    }
}

fn evict<T, K: Ord>(map: &mut HashMap<String, T>, age: impl Fn(&T) -> K) {
    let oldest = map.iter().min_by_key(|(_, entry)| age(entry)).map(|(key, _)| key.clone());
    if let Some(oldest) = oldest {
        map.remove(&oldest);
    }
}

/// The last [`OUTPUT_TAIL_BYTES`] of a task's output, cut between characters.
/// Blocking. A link is refused: engines write a command's output to a plain
/// file, and whoever replaced it must not choose what is read.
pub fn read_output_tail(path: &Path) -> Result<String, String> {
    let read = || -> std::io::Result<Vec<u8>> {
        if !std::fs::symlink_metadata(path)?.is_file() {
            return Err(std::io::Error::other("not a regular file"));
        }
        let mut file = std::fs::File::open(path)?;
        let start = file.metadata()?.len().saturating_sub(OUTPUT_TAIL_BYTES);
        file.seek(SeekFrom::Start(start))?;
        let mut bytes = Vec::new();
        file.take(OUTPUT_TAIL_BYTES).read_to_end(&mut bytes)?;
        if start > 0 {
            // At most three bytes belong to a character that began before.
            let cut = bytes.iter().take(3).take_while(|b| **b & 0xC0 == 0x80).count();
            bytes.drain(..cut);
        }
        Ok(bytes)
    };
    let mut bytes = read().map_err(|error| format!("read the task's output: {error}"))?;
    // The command may be in the middle of writing a character.
    if let Err(error) = std::str::from_utf8(&bytes) {
        if error.error_len().is_none() {
            bytes.truncate(error.valid_up_to());
        }
    }
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

/// Shorten every long text inside a task event's payload.
pub(crate) fn clip(value: &mut Value) {
    match value {
        Value::String(text) if text.len() > MAX_TEXT_BYTES => {
            let mut end = MAX_TEXT_BYTES;
            while !text.is_char_boundary(end) {
                end -= 1;
            }
            text.truncate(end);
            text.push('…');
        }
        Value::Array(items) => items.iter_mut().for_each(clip),
        Value::Object(map) => map.values_mut().for_each(clip),
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::events::TaskStatus;

    fn patch(id: &str, status: Option<TaskStatus>) -> TaskPatch {
        TaskPatch { status, ..TaskPatch::new(id) }
    }

    #[test]
    fn only_a_running_task_of_that_run_can_be_stopped() {
        let book = TaskBook::default();
        book.note("run", "claude", &patch("a", Some(TaskStatus::Running)));
        book.note("run", "claude", &patch("b", Some(TaskStatus::Running)));
        assert_eq!(book.running_on("run", "a").as_deref(), Ok("claude"));
        assert!(book.running_on("other", "a").is_err());
        assert!(book.running_on("run", "c").is_err());
        assert_eq!(book.still_running("run"), ["a", "b"]);

        book.note("run", "claude", &patch("a", Some(TaskStatus::Completed)));
        // A later detail does not bring it back.
        book.note("run", "claude", &patch("a", None));
        assert!(book.running_on("run", "a").is_err());
        assert_eq!(book.still_running("run"), ["b"]);
    }

    #[test]
    fn output_is_read_per_run_and_survives_the_file() {
        let path = std::env::temp_dir().join(format!("thock-task-{}.output", uuid::Uuid::new_v4()));
        std::fs::write(&path, "one").unwrap();
        let book = TaskBook::default();
        book.note("run", "claude", &patch("a", Some(TaskStatus::Running)));
        assert!(book.read_output("run", "a").unwrap_err().contains("no output file"));
        book.note("run", "claude", &TaskPatch { output_file: Some(path.clone()), ..TaskPatch::new("a") });
        assert_eq!(book.read_output("run", "a").unwrap(), "one");
        std::fs::write(&path, "one two").unwrap();
        assert_eq!(book.read_output("run", "a").unwrap(), "one two", "live while it runs");

        book.note("run", "claude", &patch("a", Some(TaskStatus::Completed)));
        std::fs::remove_file(&path).unwrap();
        // The CLI reports the end twice; the second time the file may be gone.
        book.note("run", "claude", &patch("a", Some(TaskStatus::Completed)));
        assert_eq!(book.read_output("run", "a").unwrap(), "one two");
        assert!(book.read_output("other", "a").unwrap_err().contains("no such task"));
    }

    #[test]
    fn the_book_is_bounded_and_forgets_finished_tasks_first() {
        let book = TaskBook::default();
        for run in 0..MAX_RUNS + 5 {
            book.note(&format!("run-{run}"), "claude", &patch("a", None));
        }
        assert_eq!(book.lock().runs.len(), MAX_RUNS);
        assert!(book.read_output("run-0", "a").unwrap_err().contains("no such task"));

        book.note("run", "claude", &patch("long", Some(TaskStatus::Running)));
        for task in 0..MAX_TASKS_PER_RUN + 5 {
            book.note("run", "claude", &patch(&format!("t{task}"), Some(TaskStatus::Completed)));
        }
        assert_eq!(book.lock().runs["run"].tasks.len(), MAX_TASKS_PER_RUN);
        assert_eq!(book.still_running("run"), ["long"]);
    }

    #[test]
    fn output_tail_is_bounded_and_cut_between_characters() {
        let dir = std::env::temp_dir().join(format!("thock-task-output-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("a.output");
        std::fs::write(&path, "short").unwrap();
        assert_eq!(read_output_tail(&path).unwrap(), "short");

        // Every offset of a four-byte character at the cut.
        for pad in 0..4 {
            let text = format!("{}{}", "🦀".repeat(4000), "x".repeat(pad));
            std::fs::write(&path, &text).unwrap();
            let tail = read_output_tail(&path).unwrap();
            assert!(tail.len() as u64 <= OUTPUT_TAIL_BYTES && tail.len() as u64 > OUTPUT_TAIL_BYTES - 4);
            assert!(text.ends_with(&tail), "no replacement characters");
        }
        // Still writing: the last character is incomplete.
        std::fs::write(&path, &"ok 🦀".as_bytes()[..5]).unwrap();
        assert_eq!(read_output_tail(&path).unwrap(), "ok ");

        assert!(read_output_tail(&dir).is_err());
        assert!(read_output_tail(&dir.join("missing")).is_err());
        #[cfg(unix)]
        {
            let link = dir.join("b.output");
            std::os::unix::fs::symlink(&path, &link).unwrap();
            assert!(read_output_tail(&link).is_err());
        }
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn long_texts_are_clipped_wherever_they_are() {
        let mut value = serde_json::json!({ "a": ["é".repeat(MAX_TEXT_BYTES)], "b": "short" });
        clip(&mut value);
        let text = value["a"][0].as_str().unwrap();
        assert!(text.len() <= MAX_TEXT_BYTES + '…'.len_utf8() && text.ends_with('…'));
        assert_eq!(value["b"], "short");
    }
}
