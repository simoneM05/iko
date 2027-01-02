//! Branches and tags as names: made, renamed, deleted, here and on `origin`;
//! the commits of one file and the past places of the branch.

use std::path::Path;

use git2::{BranchType, Commit, DiffFindOptions, Oid, Repository, Sort};
use serde::Serialize;

use crate::git::{current_branch_name, local_name_for_remote_branch, open_repo, push_refs, repo_write_gate};
use crate::history::{blocking, commit_info, find_commit, refs_by_commit, text, unpushed, CommitInfo};

/// Commits read to find those of one file, and how many are told.
const MAX_SEARCHED: usize = 20_000;
const MAX_FILE_COMMITS: usize = 200;
const MAX_MOVES: usize = 200;

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ReflogEntry {
    /// The commit the branch went to.
    pub id: String,
    /// What moved it: "commit: …", "reset: …".
    pub text: String,
    pub at: i64,
}

fn named(name: &str) -> Result<&str, String> {
    match name.trim() {
        "" => Err("empty name".to_string()),
        name => Ok(name),
    }
}

/// Runs `work` on the repository of a folder, holding its gate to the end.
fn writing<T>(path: &str, work: impl FnOnce(&Repository) -> Result<T, String>) -> Result<T, String> {
    let gate = repo_write_gate(path);
    let _queued = gate.lock();
    work(&open_repo(path)?)
}

fn add_branch_blocking(path: &str, name: &str, id: &str) -> Result<(), String> {
    let name = named(name)?;
    writing(path, |repo| repo.branch(name, &find_commit(repo, id)?, false).map(|_| ()).map_err(text))
}

/// libgit2 refuses a branch that a folder has checked out, this one or another
/// worktree.
fn delete_branch_blocking(path: &str, name: &str) -> Result<(), String> {
    writing(path, |repo| repo.find_branch(name, BranchType::Local).and_then(|mut b| b.delete()).map_err(text))
}

/// The folders on the branch follow its new name.
fn rename_branch_blocking(path: &str, name: &str, next: &str) -> Result<(), String> {
    let next = named(next)?;
    writing(path, |repo| {
        let mut branch = repo.find_branch(name, BranchType::Local).map_err(text)?;
        branch.rename(next, false).map(|_| ()).map_err(text)
    })
}

/// `name` with or without `origin/` in front.
fn delete_remote_branch_blocking(path: &str, name: &str) -> Result<(), String> {
    let repo = open_repo(path)?;
    let tracked = repo.find_reference(&format!("refs/remotes/{name}")).is_ok();
    let short = match tracked {
        true => local_name_for_remote_branch(&repo, name).ok_or_else(|| format!("no remote matches {name}"))?,
        false => name.to_string(),
    };
    push_refs(&repo, &format!(":refs/heads/{}", named(&short)?), None)
}

/// Replaces the branch on `origin` with this one, only while the remote still
/// has what was read from it last.
fn force_push_blocking(path: &str) -> Result<(), String> {
    let repo = open_repo(path)?;
    let branch = current_branch_name(&repo)?;
    let read = repo
        .refname_to_id(&format!("refs/remotes/origin/{branch}"))
        .map_err(|_| format!("{branch} is not on the remote yet: push it"))?;
    push_refs(&repo, &format!("+refs/heads/{branch}:refs/heads/{branch}"), Some(read))
}

fn add_tag_blocking(path: &str, name: &str, id: &str) -> Result<(), String> {
    let name = named(name)?;
    writing(path, |repo| {
        let commit = find_commit(repo, id)?;
        repo.tag_lightweight(name, commit.as_object(), false).map(|_| ()).map_err(text)
    })
}

fn delete_tag_blocking(path: &str, name: &str) -> Result<(), String> {
    writing(path, |repo| repo.tag_delete(name).map_err(text))
}

fn push_tag_blocking(path: &str, name: &str) -> Result<(), String> {
    push_refs(&open_repo(path)?, &format!("refs/tags/{name}:refs/tags/{name}"), None)
}

/// What the file is in a commit; None when it is not there.
fn blob_at(commit: &Commit, file: &Path) -> Option<Oid> {
    Some(commit.tree().ok()?.get_path(file).ok()?.id())
}

/// The name a file had before `commit` gave it the one it has.
fn name_before(repo: &Repository, commit: &Commit, file: &Path) -> Option<std::path::PathBuf> {
    let old = commit.parent(0).ok()?.tree().ok()?;
    let mut diff = repo.diff_tree_to_tree(Some(&old), Some(&commit.tree().ok()?), None).ok()?;
    diff.find_similar(Some(DiffFindOptions::new().renames(true))).ok()?;
    let delta = diff.deltas().find(|d| d.status() == git2::Delta::Renamed && d.new_file().path() == Some(file))?;
    delta.old_file().path().map(Path::to_path_buf)
}

fn file_log_blocking(path: &str, file: &str) -> Result<Vec<CommitInfo>, String> {
    let repo = open_repo(path)?;
    let mut walk = repo.revwalk().map_err(text)?;
    walk.set_sorting(Sort::TIME).map_err(text)?;
    if walk.push_head().is_err() {
        return Ok(Vec::new());
    }
    let (mut refs, unpushed) = (refs_by_commit(&repo), unpushed(&repo));
    let (mut file, mut out) = (Path::new(file).to_path_buf(), Vec::new());
    for id in walk.take(MAX_SEARCHED) {
        let commit = repo.find_commit(id.map_err(text)?).map_err(text)?;
        let now = blob_at(&commit, &file);
        let before: Vec<Option<Oid>> = commit.parents().map(|parent| blob_at(&parent, &file)).collect();
        // A merge that took the file of one side changed nothing itself.
        if before.contains(&now) || (before.is_empty() && now.is_none()) {
            continue;
        }
        out.push(commit_info(&commit, &mut refs, &unpushed));
        if out.len() == MAX_FILE_COMMITS {
            break;
        }
        if now.is_some() && before.iter().all(Option::is_none) {
            if let Some(old) = name_before(&repo, &commit, &file) {
                file = old;
            }
        }
    }
    Ok(out)
}

fn reflog_blocking(path: &str) -> Result<Vec<ReflogEntry>, String> {
    let log = open_repo(path)?.reflog("HEAD").map_err(text)?;
    Ok(log
        .iter()
        .take(MAX_MOVES)
        .map(|entry| ReflogEntry {
            id: entry.id_new().to_string(),
            text: String::from_utf8_lossy(entry.message_bytes().unwrap_or_default()).into_owned(),
            at: entry.committer().when().seconds() * 1000,
        })
        .collect())
}

/// A new branch from a commit; the folder stays on its own.
#[cfg_attr(feature = "tauri", tauri::command)]
pub async fn git_add_branch(path: String, name: String, id: String) -> Result<(), String> {
    blocking(move || add_branch_blocking(&path, &name, &id)).await
}

#[cfg_attr(feature = "tauri", tauri::command)]
pub async fn git_delete_branch(path: String, name: String) -> Result<(), String> {
    blocking(move || delete_branch_blocking(&path, &name)).await
}

#[cfg_attr(feature = "tauri", tauri::command)]
pub async fn git_rename_branch(path: String, name: String, next: String) -> Result<(), String> {
    blocking(move || rename_branch_blocking(&path, &name, &next)).await
}

#[cfg_attr(feature = "tauri", tauri::command)]
pub async fn git_delete_remote_branch(path: String, name: String) -> Result<(), String> {
    blocking(move || delete_remote_branch_blocking(&path, &name)).await
}

#[cfg_attr(feature = "tauri", tauri::command)]
pub async fn git_force_push(path: String) -> Result<(), String> {
    blocking(move || force_push_blocking(&path)).await
}

#[cfg_attr(feature = "tauri", tauri::command)]
pub async fn git_add_tag(path: String, name: String, id: String) -> Result<(), String> {
    blocking(move || add_tag_blocking(&path, &name, &id)).await
}

#[cfg_attr(feature = "tauri", tauri::command)]
pub async fn git_delete_tag(path: String, name: String) -> Result<(), String> {
    blocking(move || delete_tag_blocking(&path, &name)).await
}

#[cfg_attr(feature = "tauri", tauri::command)]
pub async fn git_push_tag(path: String, name: String) -> Result<(), String> {
    blocking(move || push_tag_blocking(&path, &name)).await
}

/// The commits that changed a file, newest first, under its old names too.
#[cfg_attr(feature = "tauri", tauri::command)]
pub async fn git_file_log(path: String, file: String) -> Result<Vec<CommitInfo>, String> {
    blocking(move || file_log_blocking(&path, &file)).await
}

/// Where this folder has been, newest first.
#[cfg_attr(feature = "tauri", tauri::command)]
pub async fn git_reflog(path: String) -> Result<Vec<ReflogEntry>, String> {
    blocking(move || reflog_blocking(&path)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::{git_checkout_blocking, git_fetch_blocking, git_pull_blocking, git_push_blocking};
    use crate::history::tests::Scratch;

    /// A repository with one commit, pushed to a bare one on this disk.
    fn with_remote() -> (Scratch, Scratch, Oid) {
        let (remote, s) = (Scratch::new(), Scratch::new());
        Repository::init_bare(remote.dir.join("bare")).unwrap();
        s.repo.remote("origin", remote.dir.join("bare").to_str().unwrap()).unwrap();
        s.write("a.txt", "1\n");
        let first = s.commit("first", 100, &[]);
        git_push_blocking(s.path(), None).unwrap();
        (remote, s, first)
    }

    fn on_remote(remote: &Scratch, name: &str) -> Option<Oid> {
        Repository::open(remote.dir.join("bare")).unwrap().refname_to_id(name).ok()
    }

    /// Someone else's clone that puts one commit on `branch`.
    fn someone_pushes(remote: &Scratch, branch: &str, text: &str) -> Oid {
        let other = Scratch::new();
        other.repo.remote("origin", remote.dir.join("bare").to_str().unwrap()).unwrap();
        git_fetch_blocking(other.path()).unwrap();
        let tip = other.repo.refname_to_id(&format!("refs/remotes/origin/{branch}")).unwrap();
        let tip = other.repo.find_commit(tip).unwrap();
        if branch != "main" {
            other.repo.branch(branch, &tip, false).unwrap();
            other.repo.set_head(&format!("refs/heads/{branch}")).unwrap();
        }
        other.repo.reset(tip.as_object(), git2::ResetType::Hard, None).unwrap();
        other.write("a.txt", text);
        let id = other.commit("theirs", 500, &[]);
        git_push_blocking(other.path(), None).unwrap();
        id
    }

    #[test]
    fn a_branch_is_made_renamed_and_deleted_where_it_is_not_in_use() {
        let (_remote, s, first) = with_remote();
        add_branch_blocking(s.path(), " side ", &first.to_string()).unwrap();
        assert_eq!(s.repo.head().unwrap().shorthand(), Some("main"));
        assert!(add_branch_blocking(s.path(), "side", &first.to_string()).is_err());
        assert!(add_branch_blocking(s.path(), " ", &first.to_string()).is_err());

        let copy = s.dir.with_extension("copy");
        let mut opts = git2::WorktreeAddOptions::new();
        let side = s.repo.find_reference("refs/heads/side").unwrap();
        opts.reference(Some(&side));
        s.repo.worktree("copy", &copy, Some(&opts)).unwrap();
        for used in ["main", "side"] {
            assert!(delete_branch_blocking(s.path(), used).is_err(), "{used}");
            assert!(s.repo.find_branch(used, BranchType::Local).is_ok(), "{used}");
        }
        rename_branch_blocking(s.path(), "side", "topic").unwrap();
        assert_eq!(Repository::open(&copy).unwrap().head().unwrap().shorthand(), Some("topic"));
        rename_branch_blocking(s.path(), "main", "trunk").unwrap();
        assert_eq!(s.repo.head().unwrap().shorthand(), Some("trunk"));
        assert!(rename_branch_blocking(s.path(), "topic", "trunk").is_err());

        add_branch_blocking(s.path(), "old", &first.to_string()).unwrap();
        delete_branch_blocking(s.path(), "old").unwrap();
        assert!(s.repo.find_branch("old", BranchType::Local).is_err());
        std::fs::remove_dir_all(copy).unwrap();
    }

    #[test]
    fn another_branch_is_pushed_and_pulled_without_a_checkout() {
        let (remote, s, first) = with_remote();
        add_branch_blocking(s.path(), "side", &first.to_string()).unwrap();
        git_push_blocking(s.path(), Some("side")).unwrap();
        assert_eq!(on_remote(&remote, "refs/heads/side"), Some(first));
        let side = || s.repo.find_branch("side", BranchType::Local).unwrap();
        assert_eq!(side().upstream().unwrap().name().unwrap(), Some("origin/side"));

        let theirs = someone_pushes(&remote, "side", "2\n");
        git_pull_blocking(s.path(), Some("side")).unwrap();
        assert_eq!(side().get().target(), Some(theirs));
        assert_eq!((s.repo.head().unwrap().target(), s.read("a.txt").as_deref()), (Some(first), Some("1\n")));
        git_pull_blocking(s.path(), Some("side")).unwrap();

        // Both sides moved: it stays as it is.
        git_checkout_blocking(s.path(), "side").unwrap();
        s.write("b.txt", "mine\n");
        let mine = s.commit("mine", 600, &[]);
        git_checkout_blocking(s.path(), "main").unwrap();
        someone_pushes(&remote, "side", "3\n");
        assert!(git_pull_blocking(s.path(), Some("side")).unwrap_err().contains("both have new commits"));
        assert_eq!(side().get().target(), Some(mine));
    }

    #[test]
    fn a_branch_in_another_folder_is_not_moved_under_its_files() {
        let (remote, s, first) = with_remote();
        add_branch_blocking(s.path(), "side", &first.to_string()).unwrap();
        git_push_blocking(s.path(), Some("side")).unwrap();
        let copy = s.dir.with_extension("copy");
        let side = s.repo.find_reference("refs/heads/side").unwrap();
        s.repo.worktree("copy", &copy, Some(git2::WorktreeAddOptions::new().reference(Some(&side)))).unwrap();
        someone_pushes(&remote, "side", "2\n");
        assert!(git_pull_blocking(s.path(), Some("side")).is_err());
        assert_eq!(s.repo.refname_to_id("refs/heads/side").unwrap(), first);
        std::fs::remove_dir_all(copy).unwrap();
    }

    #[test]
    fn a_force_push_never_covers_commits_not_read_yet() {
        let (remote, s, first) = with_remote();
        s.write("a.txt", "2\n");
        let pushed = s.commit("second", 200, &[]);
        git_push_blocking(s.path(), None).unwrap();
        s.repo.find_commit(pushed).unwrap().amend(Some("HEAD"), None, None, None, Some("again"), None).unwrap();
        let again = s.repo.head().unwrap().target();
        assert!(git_push_blocking(s.path(), None).is_err(), "a plain push does not replace");
        assert_eq!(on_remote(&remote, "refs/heads/main"), Some(pushed));
        force_push_blocking(s.path()).unwrap();
        assert_eq!(on_remote(&remote, "refs/heads/main"), again);

        let theirs = someone_pushes(&remote, "main", "theirs\n");
        assert!(force_push_blocking(s.path()).unwrap_err().contains("fetch first"));
        assert_eq!(on_remote(&remote, "refs/heads/main"), Some(theirs));
        add_branch_blocking(s.path(), "new", &first.to_string()).unwrap();
        git_checkout_blocking(s.path(), "new").unwrap();
        assert!(force_push_blocking(s.path()).is_err(), "never pushed: nothing to compare with");
    }

    #[test]
    fn a_remote_branch_and_tags_come_and_go() {
        let (remote, s, first) = with_remote();
        for name in ["one", "two"] {
            add_branch_blocking(s.path(), name, &first.to_string()).unwrap();
            git_push_blocking(s.path(), Some(name)).unwrap();
        }
        delete_remote_branch_blocking(s.path(), "origin/one").unwrap();
        delete_remote_branch_blocking(s.path(), "two").unwrap();
        for name in ["one", "two"] {
            assert_eq!(on_remote(&remote, &format!("refs/heads/{name}")), None);
            assert!(s.repo.find_reference(&format!("refs/remotes/origin/{name}")).is_err());
            assert!(s.repo.find_branch(name, BranchType::Local).is_ok(), "the one here stays");
        }
        add_tag_blocking(s.path(), "v1", &first.to_string()).unwrap();
        assert!(add_tag_blocking(s.path(), "v1", &first.to_string()).is_err());
        push_tag_blocking(s.path(), "v1").unwrap();
        assert_eq!(on_remote(&remote, "refs/tags/v1"), Some(first));
        delete_tag_blocking(s.path(), "v1").unwrap();
        assert!(s.repo.find_reference("refs/tags/v1").is_err());
    }

    #[test]
    fn the_log_of_a_file_follows_its_old_name() {
        let s = Scratch::new();
        assert!(file_log_blocking(s.path(), "a.txt").unwrap().is_empty());
        s.write("old.txt", "one\ntwo\nthree\nfour\n");
        s.commit("made", 100, &[]);
        s.write("other.txt", "1\n");
        s.commit("another file", 200, &[]);
        std::fs::rename(s.dir.join("old.txt"), s.dir.join("new.txt")).unwrap();
        s.commit("renamed", 300, &[]);
        s.write("new.txt", "one\ntwo\nthree\n5\n");
        s.commit("changed", 400, &[]);
        let names = |file: &str| -> Vec<String> {
            file_log_blocking(s.path(), file).unwrap().into_iter().map(|c| c.summary).collect()
        };
        assert_eq!(names("new.txt"), ["changed", "renamed", "made"]);
        assert_eq!(names("other.txt"), ["another file"]);
        assert!(names("none.txt").is_empty());
    }

    #[test]
    fn the_reflog_tells_where_the_branch_was() {
        let (_remote, s, first) = with_remote();
        s.write("a.txt", "2\n");
        let second = s.commit("second", 200, &[]);
        crate::rewrite::reset_blocking(s.path(), &first.to_string(), crate::rewrite::ResetMode::Hard).unwrap();
        let log = reflog_blocking(s.path()).unwrap();
        let ids: Vec<&str> = log.iter().map(|e| e.id.as_str()).collect();
        assert_eq!(ids[..2], [first.to_string(), second.to_string()]);
        assert!(log[1].text.contains("second"), "{log:?}");
    }
}
