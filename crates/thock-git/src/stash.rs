//! The stash: changes put aside and taken back. Entries are named by the id of
//! their commit, not by position: the AI or a terminal can push another one
//! between the list on screen and the click.

use std::path::Path;

use git2::{ErrorCode, Oid, Repository, Signature, StashApplyOptions, StashFlags};
use serde::Serialize;

use crate::git::{open_repo, repo_write_gate};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StashEntry {
    pub id: String,
    /// What the user wrote, or the commit it was made on.
    pub message: String,
    /// Branch it was made on.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub branch: Option<String>,
    /// Epoch milliseconds.
    pub created_at: i64,
}

/// `On <branch>: <message>`, or `WIP on <branch>: <id> <summary>` without one.
fn split_message(raw: &str) -> (Option<String>, String) {
    let raw = raw.trim();
    let rest = raw.strip_prefix("WIP on ").or_else(|| raw.strip_prefix("On "));
    match rest.and_then(|r| r.split_once(": ")) {
        Some((branch, message)) => (
            (branch != "(no branch)").then(|| branch.to_string()),
            message.trim().to_string(),
        ),
        None => (None, raw.to_string()),
    }
}

fn list_blocking(path: &str) -> Result<Vec<StashEntry>, String> {
    let mut repo = open_repo(path)?;
    let mut found = Vec::new();
    repo.stash_foreach(|_, message, id| {
        found.push((*id, message.to_string()));
        true
    })
    .map_err(|e| e.message().to_string())?;
    Ok(found
        .into_iter()
        .map(|(id, raw)| {
            let (branch, message) = split_message(&raw);
            let created_at = repo.find_commit(id).map(|c| c.time().seconds() * 1000).unwrap_or(0);
            StashEntry { id: id.to_string(), message, branch, created_at }
        })
        .collect())
}

/// Puts aside `files`, or everything when there are none, new files included.
fn save_blocking(path: &str, message: &str, files: &[String]) -> Result<(), String> {
    let gate = repo_write_gate(path);
    let _queued = gate.lock();
    let mut repo = open_repo(path)?;
    let who = repo
        .signature()
        .map_err(|e| format!("git identity not configured (user.name/user.email): {e}"))?;
    let message = message.trim();
    if files.is_empty() {
        let message = (!message.is_empty()).then_some(message);
        return repo
            .stash_save2(&who, message, Some(StashFlags::INCLUDE_UNTRACKED))
            .map(|_| ())
            .map_err(|e| e.message().to_string());
    }
    save_files(&repo, &who, message, files).map_err(|e| e.message().to_string())
}

/// `git stash push -- <files>`. Not libgit2's own: after saving the chosen
/// files it checks the whole last commit out, and the edits to the others are
/// lost. The entry has git's shape: the files as they are on top of HEAD, with
/// HEAD, the index and (for files git does not know) a root commit as parents.
/// Nothing is put back before the entry is written.
fn save_files(repo: &Repository, who: &Signature, message: &str, files: &[String]) -> Result<(), git2::Error> {
    let head = repo.head()?;
    let base = head.peel_to_commit()?;
    let base_tree = base.tree()?;
    let branch = head.shorthand().filter(|_| head.is_branch()).unwrap_or("(no branch)");
    let id = base.id().to_string();
    let on = format!("{branch}: {} {}", &id[..7], base.summary().unwrap_or_default());
    let workdir = repo.workdir().ok_or_else(|| git2::Error::from_str("bare repository"))?;

    // An index to build trees with: changed in memory, never written.
    let mut index = repo.index()?;
    index.read(true)?;
    let (tracked, new): (Vec<&Path>, Vec<&Path>) = files
        .iter()
        .map(Path::new)
        .partition(|f| index.get_path(f, 0).is_some() || base_tree.get_path(f).is_ok());
    index.read_tree(&base_tree)?;
    for file in &tracked {
        if workdir.join(file).symlink_metadata().is_ok() {
            index.add_path(file)?;
        } else {
            index.remove_path(file)?;
        }
    }
    let tree = index.write_tree()?;
    let new_tree = if new.is_empty() {
        None
    } else {
        index.clear()?;
        for file in &new {
            index.add_path(file)?;
        }
        Some(index.write_tree()?)
    };
    if tree == base_tree.id() && new_tree.is_none() {
        return Err(git2::Error::from_str("there is nothing to stash."));
    }

    let commit = |message: &str, tree: Oid, parents: &[&git2::Commit]| -> Result<git2::Commit, git2::Error> {
        repo.find_commit(repo.commit(None, who, who, message, &repo.find_tree(tree)?, parents)?)
    };
    let staged = commit(&format!("index on {on}"), base_tree.id(), &[&base])?;
    let untracked = new_tree.map(|tree| commit(&format!("untracked files on {on}"), tree, &[])).transpose()?;
    let mut parents = vec![&base, &staged];
    parents.extend(untracked.as_ref());
    let name = if message.is_empty() { format!("WIP on {on}") } else { format!("On {branch}: {message}") };
    let entry = commit(&name, tree, &parents)?;
    repo.reference_ensure_log("refs/stash")?;
    repo.reference("refs/stash", entry.id(), true, &name)?;

    index.read(true)?;
    for file in tracked.iter().chain(&new) {
        if base_tree.get_path(file).is_ok() {
            let mut checkout = git2::build::CheckoutBuilder::new();
            checkout.force().disable_pathspec_match(true).path(file);
            repo.checkout_tree(base_tree.as_object(), Some(&mut checkout))?;
        } else {
            index.read(true)?;
            if index.get_path(file, 0).is_some() {
                index.remove_path(file)?;
                index.write()?;
            }
            let full = workdir.join(file);
            std::fs::remove_file(&full).map_err(|e| git2::Error::from_str(&e.to_string()))?;
            // git keeps no empty folder either.
            for folder in full.ancestors().skip(1).take_while(|f| *f != workdir && f.starts_with(workdir)) {
                if std::fs::remove_dir(folder).is_err() {
                    break;
                }
            }
        }
    }
    Ok(())
}

fn position(repo: &mut Repository, id: &str) -> Result<usize, String> {
    let mut found = None;
    repo.stash_foreach(|index, _, entry| {
        if entry.to_string() == id {
            found = Some(index);
        }
        found.is_none()
    })
    .map_err(|e| e.message().to_string())?;
    found.ok_or_else(|| "STASH_GONE".to_string())
}

/// Brings the changes back. `drop` removes the entry afterwards, and only when
/// everything came back clean: with conflicts it stays, as git does.
fn apply_blocking(path: &str, id: &str, drop: bool) -> Result<(), String> {
    let gate = repo_write_gate(path);
    let _queued = gate.lock();
    let mut repo = open_repo(path)?;
    let index = position(&mut repo, id)?;
    let mut checkout = git2::build::CheckoutBuilder::new();
    checkout.safe();
    let mut opts = StashApplyOptions::new();
    opts.checkout_options(checkout);
    repo.stash_apply(index, Some(&mut opts)).map_err(|e| {
        // Changes of now in the way: nothing was touched.
        if matches!(e.code(), ErrorCode::Conflict | ErrorCode::MergeConflict | ErrorCode::Uncommitted) {
            "STASH_BLOCKED".to_string()
        } else {
            e.message().to_string()
        }
    })?;
    let conflicts = repo.index().map(|i| i.has_conflicts()).unwrap_or(true);
    if conflicts {
        return Err("STASH_CONFLICTS".to_string());
    }
    if drop {
        repo.stash_drop(index).map_err(|e| e.message().to_string())?;
    }
    Ok(())
}

fn drop_blocking(path: &str, id: &str) -> Result<(), String> {
    let gate = repo_write_gate(path);
    let _queued = gate.lock();
    let mut repo = open_repo(path)?;
    let index = position(&mut repo, id)?;
    repo.stash_drop(index).map_err(|e| e.message().to_string())
}

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    thock_core::process::runtime_handle().spawn_blocking(work).await.map_err(|e| e.to_string())?
}

#[cfg_attr(feature = "tauri", tauri::command)]
pub async fn git_stash_list(path: String) -> Result<Vec<StashEntry>, String> {
    blocking(move || list_blocking(&path)).await
}

#[cfg_attr(feature = "tauri", tauri::command)]
pub async fn git_stash_save(path: String, message: String, files: Vec<String>) -> Result<(), String> {
    blocking(move || save_blocking(&path, &message, &files)).await
}

#[cfg_attr(feature = "tauri", tauri::command)]
pub async fn git_stash_apply(path: String, id: String, drop: bool) -> Result<(), String> {
    blocking(move || apply_blocking(&path, &id, drop)).await
}

#[cfg_attr(feature = "tauri", tauri::command)]
pub async fn git_stash_drop(path: String, id: String) -> Result<(), String> {
    blocking(move || drop_blocking(&path, &id)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::history::tests::Scratch;

    fn repo() -> Scratch {
        let s = Scratch::new();
        s.write("a.txt", "a\n");
        s.write("b.txt", "b\n");
        s.commit("first", 100, &[]);
        s
    }

    #[test]
    fn puts_everything_aside_and_takes_it_back() {
        let s = repo();
        s.write("a.txt", "edited\n");
        s.write("new.txt", "new\n");
        save_blocking(s.path(), " try: this ", &[]).unwrap();
        assert_eq!((s.read("a.txt").as_deref(), s.read("new.txt")), (Some("a\n"), None));
        let list = list_blocking(s.path()).unwrap();
        assert_eq!((list[0].message.as_str(), list[0].branch.as_deref()), ("try: this", Some("main")));
        assert!(list[0].created_at > 0);

        // Read like a commit, new files included.
        let files = thock_core::process::runtime_handle()
            .block_on(crate::history::git_commit_files(s.path().into(), list[0].id.clone()))
            .unwrap();
        assert_eq!(
            files.files.iter().map(|f| (f.path.as_str(), f.status.as_str())).collect::<Vec<_>>(),
            [("a.txt", "modified"), ("new.txt", "added")]
        );

        apply_blocking(s.path(), &list[0].id, false).unwrap();
        assert_eq!((s.read("a.txt").as_deref(), s.read("new.txt").as_deref()), (Some("edited\n"), Some("new\n")));
        assert_eq!(list_blocking(s.path()).unwrap().len(), 1);
        drop_blocking(s.path(), &list[0].id).unwrap();
        assert!(list_blocking(s.path()).unwrap().is_empty());
        assert_eq!(drop_blocking(s.path(), &list[0].id).unwrap_err(), "STASH_GONE");
    }

    #[test]
    fn puts_aside_only_the_chosen_files() {
        let s = repo();
        s.write("a.txt", "edited a\n");
        s.write("b.txt", "edited b\n");
        s.write("new.txt", "new\n");
        s.write("other.txt", "other\n");
        save_blocking(s.path(), "", &["a.txt".into(), "new.txt".into()]).unwrap();
        assert_eq!(s.read("a.txt").as_deref(), Some("a\n"));
        assert_eq!(s.read("new.txt"), None);
        assert_eq!(s.read("b.txt").as_deref(), Some("edited b\n"));
        assert_eq!(s.read("other.txt").as_deref(), Some("other\n"));
        let id = list_blocking(s.path()).unwrap()[0].id.clone();
        apply_blocking(s.path(), &id, true).unwrap();
        assert_eq!(s.read("a.txt").as_deref(), Some("edited a\n"));
        assert_eq!(s.read("b.txt").as_deref(), Some("edited b\n"));
        assert_eq!(s.read("new.txt").as_deref(), Some("new\n"));
    }

    #[test]
    fn a_partial_stash_keeps_its_name_among_the_others() {
        let s = repo();
        for name in ["one", "two"] {
            s.write("a.txt", name);
            save_blocking(s.path(), name, &["a.txt".into()]).unwrap();
        }
        let list = list_blocking(s.path()).unwrap();
        assert_eq!(
            list.iter().map(|e| (e.message.as_str(), e.branch.as_deref())).collect::<Vec<_>>(),
            [("two", Some("main")), ("one", Some("main"))]
        );
        apply_blocking(s.path(), &list[1].id, true).unwrap();
        assert_eq!(s.read("a.txt").as_deref(), Some("one"));
    }

    #[test]
    fn a_partial_stash_takes_staged_new_and_deleted_files() {
        let s = repo();
        s.write("dir/staged.txt", "staged\n");
        s.write("dir/deep/new.txt", "new\n");
        crate::git::git_stage_blocking(s.path(), &["dir/staged.txt".into()]).unwrap();
        std::fs::remove_file(s.dir.join("a.txt")).unwrap();
        s.write("b.txt", "kept, staged\n");
        crate::git::git_stage_blocking(s.path(), &["b.txt".into()]).unwrap();
        let chosen = ["dir/staged.txt", "dir/deep/new.txt", "a.txt"].map(String::from);
        save_blocking(s.path(), "three", &chosen).unwrap();
        assert_eq!(s.read("a.txt").as_deref(), Some("a\n"));
        assert!(!s.dir.join("dir").exists());
        let status = s.repo.statuses(None).unwrap();
        assert_eq!(status.iter().map(|e| (e.path().unwrap().to_string(), e.status())).collect::<Vec<_>>(), [("b.txt".to_string(), git2::Status::INDEX_MODIFIED)]);
        crate::git::git_unstage_blocking(s.path(), &["b.txt".into()]).unwrap();

        let id = list_blocking(s.path()).unwrap()[0].id.clone();
        apply_blocking(s.path(), &id, true).unwrap();
        assert_eq!(s.read("a.txt"), None);
        assert_eq!(s.read("dir/staged.txt").as_deref(), Some("staged\n"));
        assert_eq!(s.read("dir/deep/new.txt").as_deref(), Some("new\n"));
        assert_eq!(s.read("b.txt").as_deref(), Some("kept, staged\n"));
    }

    /// The git CLI reads and takes back what is written here.
    #[cfg(unix)]
    #[test]
    fn the_git_command_understands_a_partial_stash() {
        let s = repo();
        s.write("a.txt", "edited\n");
        s.write("new.txt", "new\n");
        s.write("b.txt", "mine\n");
        save_blocking(s.path(), "by thock", &["a.txt".into(), "new.txt".into()]).unwrap();
        let git = |args: &[&str]| {
            let Ok(out) = std::process::Command::new("git").args(args).current_dir(&s.dir).output() else { return None };
            assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
            Some(String::from_utf8_lossy(&out.stdout).trim().to_string())
        };
        let Some(list) = git(&["stash", "list"]) else { return };
        assert_eq!(list, "stash@{0}: On main: by thock");
        git(&["stash", "pop"]);
        assert_eq!(s.read("a.txt").as_deref(), Some("edited\n"));
        assert_eq!(s.read("new.txt").as_deref(), Some("new\n"));
        assert_eq!(s.read("b.txt").as_deref(), Some("mine\n"));
    }

    #[cfg(unix)]
    #[test]
    fn a_name_that_reads_as_a_pattern_is_only_a_name() {
        let s = Scratch::new();
        for file in ["[id].tsx", "i.tsx", "*.md", "a.md"] {
            s.write(file, "1\n");
        }
        s.commit("first", 100, &[]);
        for file in ["[id].tsx", "i.tsx", "*.md", "a.md"] {
            s.write(file, "2\n");
        }
        save_blocking(s.path(), "", &["[id].tsx".into(), "*.md".into()]).unwrap();
        let now: Vec<_> = ["[id].tsx", "i.tsx", "*.md", "a.md"].map(|f| s.read(f).unwrap()).into();
        assert_eq!(now, ["1\n", "2\n", "1\n", "2\n"]);
    }

    #[test]
    fn nothing_to_put_aside_is_an_error() {
        let s = repo();
        assert!(save_blocking(s.path(), "", &[]).is_err());
        assert!(list_blocking(s.path()).unwrap().is_empty());
    }

    #[test]
    fn edits_in_the_way_are_kept_and_so_is_the_stash() {
        let s = repo();
        s.write("a.txt", "stashed\n");
        save_blocking(s.path(), "", &[]).unwrap();
        let id = list_blocking(s.path()).unwrap()[0].id.clone();
        s.write("a.txt", "now\n");
        assert_eq!(apply_blocking(s.path(), &id, true).unwrap_err(), "STASH_BLOCKED");
        assert_eq!(s.read("a.txt").as_deref(), Some("now\n"));
        assert_eq!(list_blocking(s.path()).unwrap().len(), 1);
    }

    #[test]
    fn a_stash_that_conflicts_with_later_commits_is_not_lost() {
        let s = repo();
        s.write("a.txt", "stashed\n");
        save_blocking(s.path(), "", &[]).unwrap();
        let id = list_blocking(s.path()).unwrap()[0].id.clone();
        s.write("a.txt", "committed\n");
        s.commit("second", 200, &[]);
        assert!(apply_blocking(s.path(), &id, true).is_err());
        assert_eq!(list_blocking(s.path()).unwrap().len(), 1);
    }

    #[test]
    fn an_entry_is_found_by_id_after_another_is_added() {
        let s = repo();
        s.write("a.txt", "one\n");
        save_blocking(s.path(), "one", &[]).unwrap();
        let one = list_blocking(s.path()).unwrap()[0].id.clone();
        s.write("a.txt", "two\n");
        save_blocking(s.path(), "two", &[]).unwrap();
        apply_blocking(s.path(), &one, true).unwrap();
        assert_eq!(s.read("a.txt").as_deref(), Some("one\n"));
        assert_eq!(list_blocking(s.path()).unwrap().iter().map(|e| e.message.as_str()).collect::<Vec<_>>(), ["two"]);
    }

    #[test]
    fn reads_the_messages_git_writes() {
        assert_eq!(split_message("On feat/x: a: b"), (Some("feat/x".into()), "a: b".into()));
        assert_eq!(split_message("WIP on main: 1234567 first"), (Some("main".into()), "1234567 first".into()));
        assert_eq!(split_message("On (no branch): x"), (None, "x".into()));
        assert_eq!(split_message("by hand"), (None, "by hand".into()));
    }
}
