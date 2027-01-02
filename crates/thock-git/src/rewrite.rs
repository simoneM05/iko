//! What changes the history of a branch: merge, cherry-pick, revert, rebase,
//! amend and reset. The new commits are made in memory first: a conflict stops
//! the whole operation before the branch, the index or a file has moved.

use std::collections::HashSet;

use git2::{Commit, Index, MergeOptions, Oid, Repository, ResetType, Signature, Sort};
use serde::Deserialize;

use crate::git::{current_branch_name, ff_conflicting_files, open_repo, repo_write_gate};
use crate::history::{blocking, find_commit, text};

/// Commits one rebase may write again.
const MAX_REBASED: usize = 1000;

#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ResetMode {
    Soft,
    Mixed,
    Hard,
}

#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RebaseAction {
    Pick,
    Squash,
    Drop,
}

#[derive(Debug, Clone, Deserialize)]
pub struct RebaseStep {
    pub id: String,
    pub action: RebaseAction,
}

fn signature(repo: &Repository) -> Result<Signature<'static>, String> {
    repo.signature()
        .map(|who| who.to_owned())
        .map_err(|e| format!("git identity not configured (user.name/user.email): {e}"))
}

fn head_commit(repo: &Repository) -> Result<Commit<'_>, String> {
    repo.head().and_then(|head| head.peel_to_commit()).map_err(text)
}

fn message(commit: &Commit) -> String {
    String::from_utf8_lossy(commit.message_bytes()).into_owned()
}

/// A branch of this computer, a remote one, or a commit.
pub(crate) fn resolve<'r>(repo: &'r Repository, name: &str) -> Result<Commit<'r>, String> {
    for prefix in ["refs/heads/", "refs/remotes/", "refs/tags/"] {
        if let Ok(found) = repo.find_reference(&format!("{prefix}{name}")) {
            return found.peel_to_commit().map_err(text);
        }
    }
    find_commit(repo, name).map_err(|_| format!("unknown branch {name}"))
}

/// The tree of a merge done in memory, or the files it cannot put together.
fn clean_tree(repo: &Repository, mut index: Index) -> Result<Oid, String> {
    if index.has_conflicts() {
        let mut files: Vec<String> = index
            .conflicts()
            .map_err(text)?
            .flatten()
            .filter_map(|c| c.our.or(c.their).or(c.ancestor))
            .map(|entry| String::from_utf8_lossy(&entry.path).into_owned())
            .collect();
        files.sort();
        files.dedup();
        return Err(format!("conflicts in: {}. Nothing was changed.", files.join(", ")));
    }
    index.write_tree_to(repo).map_err(text)
}

/// Takes the current branch and its files to `target`. Uncommitted changes the
/// move would overwrite stop it.
fn move_branch(repo: &Repository, target: &Commit, why: &str) -> Result<(), String> {
    let mut checkout = git2::build::CheckoutBuilder::new();
    checkout.safe();
    if let Err(e) = repo.checkout_tree(target.as_object(), Some(&mut checkout)) {
        let files = ff_conflicting_files(repo, target.id());
        return Err(if files.is_empty() {
            text(e)
        } else {
            format!("this would overwrite uncommitted changes in: {}", files.join(", "))
        });
    }
    let name = repo.head().map_err(text)?.name().ok_or("invalid ref name")?.to_string();
    repo.reference(&name, target.id(), true, why).map(|_| ()).map_err(text)
}

/// Runs `work` on the branch of a folder, holding its gate to the end.
fn on_branch<T>(path: &str, work: impl FnOnce(&Repository) -> Result<T, String>) -> Result<T, String> {
    let gate = repo_write_gate(path);
    let _queued = gate.lock();
    let repo = open_repo(path)?;
    current_branch_name(&repo)?;
    if repo.state() != git2::RepositoryState::Clean {
        return Err("a merge or a rebase started elsewhere is still open in this folder".to_string());
    }
    work(&repo)
}

/// The changes of `commit` after `onto`; None when they are already there.
fn replay<'r>(repo: &'r Repository, commit: &Commit, onto: &Commit, who: &Signature) -> Result<Option<Commit<'r>>, String> {
    // A merge is replayed as what it brought to the branch it was made on.
    let mainline = u32::from(commit.parent_count() > 1);
    let index = repo.cherrypick_commit(commit, onto, mainline, None).map_err(text)?;
    let tree = clean_tree(repo, index)?;
    if tree == onto.tree_id() {
        return Ok(None);
    }
    let tree = repo.find_tree(tree).map_err(text)?;
    let id = repo.commit(None, &commit.author(), who, &message(commit), &tree, &[onto]).map_err(text)?;
    repo.find_commit(id).map(Some).map_err(text)
}

pub(crate) fn cherry_pick_blocking(path: &str, id: &str) -> Result<(), String> {
    on_branch(path, |repo| {
        let commit = find_commit(repo, id)?;
        let picked = replay(repo, &commit, &head_commit(repo)?, &signature(repo)?)?
            .ok_or("this branch already has these changes")?;
        move_branch(repo, &picked, &format!("cherry-pick: {}", picked.summary().unwrap_or_default()))
    })
}

pub(crate) fn revert_blocking(path: &str, id: &str) -> Result<(), String> {
    on_branch(path, |repo| {
        let commit = find_commit(repo, id)?;
        let (head, who) = (head_commit(repo)?, signature(repo)?);
        let mainline = u32::from(commit.parent_count() > 1);
        let index = repo.revert_commit(&commit, &head, mainline, None).map_err(text)?;
        let tree = clean_tree(repo, index)?;
        if tree == head.tree_id() {
            return Err("these changes are already undone".to_string());
        }
        let tree = repo.find_tree(tree).map_err(text)?;
        let summary = String::from_utf8_lossy(commit.summary_bytes().unwrap_or_default()).into_owned();
        let text_of = format!("Revert \"{summary}\"\n\nThis reverts commit {}.\n", commit.id());
        let new = repo.commit(None, &who, &who, &text_of, &tree, &[&head]).map_err(text)?;
        move_branch(repo, &repo.find_commit(new).map_err(text)?, &format!("revert: {summary}"))
    })
}

/// Merges another branch into the one of this folder; only moves forward when
/// that is enough.
pub(crate) fn update_from_blocking(path: &str, from: &str) -> Result<(), String> {
    on_branch(path, |repo| {
        let (ours, theirs) = (head_commit(repo)?, resolve(repo, from)?);
        let base = repo.merge_base(ours.id(), theirs.id()).ok();
        if base == Some(theirs.id()) {
            return Ok(());
        }
        if base == Some(ours.id()) {
            return move_branch(repo, &theirs, &format!("merge {from}: Fast-forward"));
        }
        let who = signature(repo)?;
        let index = repo.merge_commits(&ours, &theirs, Some(&MergeOptions::new())).map_err(text)?;
        let tree = repo.find_tree(clean_tree(repo, index)?).map_err(text)?;
        let note = format!("Merge branch '{from}' into {}", current_branch_name(repo)?);
        let id = repo.commit(None, &who, &who, &note, &tree, &[&ours, &theirs]).map_err(text)?;
        move_branch(repo, &repo.find_commit(id).map_err(text)?, &format!("merge {from}"))
    })
}

/// The commits of this branch that `onto` does not have, after it. Merges go
/// away and so do commits whose changes `onto` already has, as `git rebase`.
pub(crate) fn rebase_blocking(path: &str, onto: &str) -> Result<(), String> {
    on_branch(path, |repo| {
        let (head, target) = (head_commit(repo)?, resolve(repo, onto)?);
        let base = repo.merge_base(head.id(), target.id()).ok();
        if base == Some(target.id()) {
            return Ok(());
        }
        let mut walk = repo.revwalk().map_err(text)?;
        walk.set_sorting(Sort::TOPOLOGICAL | Sort::REVERSE).map_err(text)?;
        walk.push(head.id()).map_err(text)?;
        walk.hide(target.id()).map_err(text)?;
        let ids: Vec<Oid> = walk.collect::<Result<_, _>>().map_err(text)?;
        if ids.len() > MAX_REBASED {
            return Err(format!("too many commits to rebase: {}", ids.len()));
        }
        let who = signature(repo)?;
        let mut tip = target;
        for id in ids {
            let commit = repo.find_commit(id).map_err(text)?;
            if commit.parent_count() > 1 {
                continue;
            }
            if let Some(next) = replay(repo, &commit, &tip, &who)? {
                tip = next;
            }
        }
        move_branch(repo, &tip, &format!("rebase onto {onto}"))
    })
}

/// Writes the last commits of the branch again, oldest first, in the order of
/// `steps`. They must be exactly the last ones: a list read before someone else
/// committed is refused instead of losing that commit.
pub(crate) fn rebase_steps_blocking(path: &str, steps: &[RebaseStep]) -> Result<(), String> {
    on_branch(path, |repo| {
        if steps.is_empty() || steps.len() > MAX_REBASED {
            return Err("no commits to rebase".to_string());
        }
        let wanted: HashSet<&str> = steps.iter().map(|s| s.id.as_str()).collect();
        let mut base = head_commit(repo)?;
        for _ in steps {
            if !wanted.contains(base.id().to_string().as_str()) || wanted.len() != steps.len() {
                return Err("the branch has changed: open the rebase again".to_string());
            }
            if base.parent_count() != 1 {
                return Err("a merge or the first commit cannot be written again".to_string());
            }
            base = base.parent(0).map_err(text)?;
        }
        let who = signature(repo)?;
        let (mut tip, mut kept) = (base, false);
        for step in steps {
            let commit = find_commit(repo, &step.id)?;
            match step.action {
                RebaseAction::Drop => {}
                RebaseAction::Pick => {
                    // Untouched so far: the commit stays the same one.
                    let same = commit.parent_id(0).ok() == Some(tip.id());
                    let next = if same { Some(commit) } else { replay(repo, &commit, &tip, &who)? };
                    if let Some(next) = next {
                        (tip, kept) = (next, true);
                    }
                }
                RebaseAction::Squash if !kept => {
                    return Err("the first commit has none before it to join".to_string());
                }
                RebaseAction::Squash => {
                    let index = repo.cherrypick_commit(&commit, &tip, 0, None).map_err(text)?;
                    let tree = repo.find_tree(clean_tree(repo, index)?).map_err(text)?;
                    let note = format!("{}\n\n{}", message(&tip).trim_end(), message(&commit).trim_start());
                    let parent = tip.parent(0).map_err(text)?;
                    let id = repo.commit(None, &tip.author(), &who, &note, &tree, &[&parent]).map_err(text)?;
                    tip = repo.find_commit(id).map_err(text)?;
                }
            }
        }
        move_branch(repo, &tip, "rebase (interactive)")
    })
}

/// The last commit again, with what is staged (`staged`) and, when given,
/// another message.
pub(crate) fn amend_blocking(path: &str, note: Option<&str>, staged: bool) -> Result<(), String> {
    let note = note.map(str::trim);
    if note == Some("") {
        return Err("empty commit message".to_string());
    }
    on_branch(path, |repo| {
        let head = head_commit(repo)?;
        let tree = match staged {
            false => None,
            true => {
                let id = clean_tree(repo, repo.index().map_err(text)?)?;
                Some(repo.find_tree(id).map_err(text)?)
            }
        };
        head.amend(Some("HEAD"), None, Some(&signature(repo)?), None, note, tree.as_ref())
            .map(|_| ())
            .map_err(text)
    })
}

pub(crate) fn reset_blocking(path: &str, id: &str, mode: ResetMode) -> Result<(), String> {
    on_branch(path, |repo| {
        let commit = find_commit(repo, id)?;
        let kind = match mode {
            ResetMode::Soft => ResetType::Soft,
            ResetMode::Mixed => ResetType::Mixed,
            ResetMode::Hard => ResetType::Hard,
        };
        repo.reset(commit.as_object(), kind, None).map_err(text)
    })
}

#[cfg_attr(feature = "tauri", tauri::command)]
pub async fn git_cherry_pick(path: String, id: String) -> Result<(), String> {
    blocking(move || cherry_pick_blocking(&path, &id)).await
}

#[cfg_attr(feature = "tauri", tauri::command)]
pub async fn git_revert(path: String, id: String) -> Result<(), String> {
    blocking(move || revert_blocking(&path, &id)).await
}

#[cfg_attr(feature = "tauri", tauri::command)]
pub async fn git_update_from(path: String, branch: String) -> Result<(), String> {
    blocking(move || update_from_blocking(&path, &branch)).await
}

#[cfg_attr(feature = "tauri", tauri::command)]
pub async fn git_rebase(path: String, onto: String) -> Result<(), String> {
    blocking(move || rebase_blocking(&path, &onto)).await
}

#[cfg_attr(feature = "tauri", tauri::command)]
pub async fn git_rebase_steps(path: String, steps: Vec<RebaseStep>) -> Result<(), String> {
    blocking(move || rebase_steps_blocking(&path, &steps)).await
}

/// Adds what is staged to the last commit; without a message it keeps its own.
#[cfg_attr(feature = "tauri", tauri::command)]
pub async fn git_amend(path: String, message: Option<String>) -> Result<(), String> {
    blocking(move || amend_blocking(&path, message.as_deref(), true)).await
}

/// Another message for the last commit; what is staged stays out of it.
#[cfg_attr(feature = "tauri", tauri::command)]
pub async fn git_reword(path: String, message: String) -> Result<(), String> {
    blocking(move || amend_blocking(&path, Some(&message), false)).await
}

#[cfg_attr(feature = "tauri", tauri::command)]
pub async fn git_reset(path: String, id: String, mode: ResetMode) -> Result<(), String> {
    blocking(move || reset_blocking(&path, &id, mode)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::history::tests::Scratch;

    /// main: base, main 1 (a.txt) — side: base, side 1, side 2; on side.
    fn two_branches() -> (Scratch, Vec<Oid>) {
        let s = Scratch::new();
        s.write("a.txt", "1\n");
        s.write("b.txt", "1\n");
        let base = s.commit("base", 100, &[]);
        s.repo.branch("side", &s.repo.find_commit(base).unwrap(), false).unwrap();
        s.write("a.txt", "main\n");
        let main = s.commit("main 1", 200, &[]);
        crate::git::git_checkout_blocking(s.path(), "side").unwrap();
        s.write("b.txt", "side\n");
        let one = s.commit("side 1", 300, &[]);
        s.write("c.txt", "side\n");
        let two = s.commit("side 2", 400, &[]);
        (s, vec![base, main, one, two])
    }

    fn history(s: &Scratch) -> Vec<String> {
        let mut out = Vec::new();
        let mut at = s.repo.head().unwrap().peel_to_commit().ok();
        while let Some(commit) = at {
            out.push(commit.summary().unwrap().to_string());
            at = commit.parent(0).ok();
        }
        out
    }

    fn clean(s: &Scratch) -> bool {
        let mut opts = git2::StatusOptions::new();
        opts.include_untracked(true);
        s.repo.statuses(Some(&mut opts)).unwrap().is_empty()
    }

    fn step(id: Oid, action: RebaseAction) -> RebaseStep {
        RebaseStep { id: id.to_string(), action }
    }

    #[test]
    fn a_merge_brings_the_other_branch_and_moves_forward_when_it_can() {
        let (s, ids) = two_branches();
        update_from_blocking(s.path(), "main").unwrap();
        let tip = s.repo.head().unwrap().peel_to_commit().unwrap();
        assert_eq!(tip.parent_ids().collect::<Vec<_>>(), [ids[3], ids[1]]);
        assert_eq!(tip.summary(), Some("Merge branch 'main' into side"));
        assert_eq!(s.read("a.txt").as_deref(), Some("main\n"));
        assert!(clean(&s));
        // Nothing new: the branch stays where it is.
        update_from_blocking(s.path(), "main").unwrap();
        assert_eq!(s.repo.head().unwrap().target(), Some(tip.id()));

        crate::git::git_checkout_blocking(s.path(), "main").unwrap();
        update_from_blocking(s.path(), "side").unwrap();
        assert_eq!(s.repo.head().unwrap().target(), Some(tip.id()));
        assert!(clean(&s));
    }

    #[test]
    fn a_conflict_names_the_files_and_changes_nothing() {
        let (s, ids) = two_branches();
        s.write("a.txt", "side\n");
        let tip = s.commit("side 3", 500, &[]);
        s.write("loose.txt", "mine\n");
        let main = ids[1].to_string();
        for failed in [
            update_from_blocking(s.path(), "main"),
            rebase_blocking(s.path(), "main"),
            cherry_pick_blocking(s.path(), &main),
            revert_blocking(s.path(), &ids[0].to_string()),
        ] {
            let error = failed.unwrap_err();
            assert!(error.contains("conflicts in: a.txt"), "{error}");
            assert_eq!(s.repo.head().unwrap().target(), Some(tip));
            assert_eq!(s.repo.state(), git2::RepositoryState::Clean);
            assert_eq!(s.read("a.txt").as_deref(), Some("side\n"));
            assert_eq!(s.read("loose.txt").as_deref(), Some("mine\n"));
            assert!(!s.repo.index().unwrap().has_conflicts());
        }
    }

    #[test]
    fn uncommitted_changes_in_the_way_stop_every_move() {
        let (s, ids) = two_branches();
        s.write("a.txt", "not committed\n");
        for failed in [
            update_from_blocking(s.path(), "main"),
            rebase_blocking(s.path(), "main"),
            cherry_pick_blocking(s.path(), &ids[1].to_string()),
        ] {
            let error = failed.unwrap_err();
            assert!(error.contains("uncommitted changes in: a.txt"), "{error}");
            assert_eq!(s.repo.head().unwrap().target(), Some(ids[3]));
            assert_eq!(s.read("a.txt").as_deref(), Some("not committed\n"));
        }
        // One that is not in the way stays as it is.
        s.write("a.txt", "1\n");
        s.write("c.txt", "not committed\n");
        update_from_blocking(s.path(), "main").unwrap();
        assert_eq!(s.read("c.txt").as_deref(), Some("not committed\n"));
        assert_eq!(s.read("a.txt").as_deref(), Some("main\n"));
    }

    #[test]
    fn a_rebase_puts_the_commits_after_the_other_branch() {
        let (s, ids) = two_branches();
        // Already on main: it goes away instead of becoming an empty commit.
        cherry_pick_blocking(s.path(), &ids[1].to_string()).unwrap();
        rebase_blocking(s.path(), "main").unwrap();
        assert_eq!(history(&s), ["side 2", "side 1", "main 1", "base"]);
        assert!(clean(&s));
        let tip = s.repo.head().unwrap().peel_to_commit().unwrap();
        assert_eq!(tip.author().when().seconds(), 400, "the author keeps the date");
        rebase_blocking(s.path(), "main").unwrap();
        assert_eq!(s.repo.head().unwrap().target(), Some(tip.id()));
    }

    #[test]
    fn steps_drop_join_and_reorder() {
        use RebaseAction::*;
        let (s, ids) = two_branches();
        let all_kept = [step(ids[2], Pick), step(ids[3], Pick)];
        rebase_steps_blocking(s.path(), &all_kept).unwrap();
        assert_eq!(s.repo.head().unwrap().target(), Some(ids[3]), "nothing to write again");

        rebase_steps_blocking(s.path(), &[step(ids[3], Pick), step(ids[2], Pick)]).unwrap();
        assert_eq!(history(&s), ["side 1", "side 2", "base"]);
        reset_blocking(s.path(), &ids[3].to_string(), ResetMode::Hard).unwrap();

        rebase_steps_blocking(s.path(), &[step(ids[2], Pick), step(ids[3], Squash)]).unwrap();
        let tip = s.repo.head().unwrap().peel_to_commit().unwrap();
        assert_eq!(message(&tip), "side 1\n\nside 2");
        assert_eq!(history(&s), ["side 1", "base"]);
        assert!(s.read("c.txt").is_some() && clean(&s));
        reset_blocking(s.path(), &ids[3].to_string(), ResetMode::Hard).unwrap();

        rebase_steps_blocking(s.path(), &[step(ids[2], Drop), step(ids[3], Pick)]).unwrap();
        assert_eq!(history(&s), ["side 2", "base"]);
        assert_eq!(s.read("b.txt").as_deref(), Some("1\n"));
        assert!(clean(&s));
    }

    #[test]
    fn steps_that_are_not_the_last_commits_are_refused() {
        use RebaseAction::*;
        let (s, ids) = two_branches();
        for steps in [
            vec![],
            vec![step(ids[2], Pick)],
            vec![step(ids[1], Pick), step(ids[3], Pick)],
            vec![step(ids[3], Pick), step(ids[3], Pick)],
            vec![step(ids[2], Squash), step(ids[3], Pick)],
            vec![step(ids[2], Drop), step(ids[3], Squash)],
            vec![step(ids[0], Pick), step(ids[2], Pick), step(ids[3], Pick)],
        ] {
            assert!(rebase_steps_blocking(s.path(), &steps).is_err(), "{steps:?}");
            assert_eq!(s.repo.head().unwrap().target(), Some(ids[3]));
        }
    }

    #[test]
    fn a_revert_undoes_one_commit() {
        let (s, ids) = two_branches();
        revert_blocking(s.path(), &ids[2].to_string()).unwrap();
        assert_eq!(history(&s)[0], "Revert \"side 1\"");
        assert_eq!(s.read("b.txt").as_deref(), Some("1\n"));
        assert!(clean(&s));
        assert!(revert_blocking(s.path(), &ids[2].to_string()).unwrap_err().contains("already undone"));
    }

    #[test]
    fn amend_takes_what_is_staged_and_reword_leaves_it_out() {
        let (s, ids) = two_branches();
        s.write("b.txt", "staged\n");
        s.write("a.txt", "not staged\n");
        crate::git::git_stage_blocking(s.path(), &["b.txt".to_string()]).unwrap();

        amend_blocking(s.path(), Some("better words"), false).unwrap();
        let tip = s.repo.head().unwrap().peel_to_commit().unwrap();
        assert_eq!((tip.summary(), tip.parent_id(0).unwrap()), (Some("better words"), ids[2]));
        assert_eq!(tip.tree_id(), s.repo.find_commit(ids[3]).unwrap().tree_id());

        amend_blocking(s.path(), None, true).unwrap();
        let tip = s.repo.head().unwrap().peel_to_commit().unwrap();
        assert_eq!(tip.summary(), Some("better words"));
        let blob = |file: &str| {
            let entry = tip.tree().unwrap().get_name(file).unwrap().id();
            s.repo.find_blob(entry).unwrap().content().to_vec()
        };
        assert_eq!((blob("b.txt"), blob("a.txt")), (b"staged\n".to_vec(), b"1\n".to_vec()));
        assert_eq!(s.read("a.txt").as_deref(), Some("not staged\n"));
        assert!(amend_blocking(s.path(), Some("  "), true).is_err());
    }

    #[test]
    fn reset_keeps_the_changes_staged_in_the_files_or_not_at_all() {
        let (s, ids) = two_branches();
        let back = ids[2].to_string();
        let status = || s.repo.status_file(std::path::Path::new("c.txt")).ok();
        reset_blocking(s.path(), &back, ResetMode::Soft).unwrap();
        assert_eq!(status(), Some(git2::Status::INDEX_NEW));
        reset_blocking(s.path(), &back, ResetMode::Mixed).unwrap();
        assert_eq!(status(), Some(git2::Status::WT_NEW));
        reset_blocking(s.path(), &ids[3].to_string(), ResetMode::Mixed).unwrap();
        reset_blocking(s.path(), &back, ResetMode::Hard).unwrap();
        assert_eq!((status(), s.read("c.txt")), (None, None));
        assert_eq!(s.repo.head().unwrap().shorthand(), Some("side"));
    }

    #[test]
    fn without_a_branch_nothing_is_written() {
        let (s, ids) = two_branches();
        s.repo.set_head_detached(ids[3]).unwrap();
        assert!(reset_blocking(s.path(), &ids[2].to_string(), ResetMode::Hard).is_err());
        assert!(rebase_blocking(s.path(), "main").is_err());
        assert_eq!(s.repo.head().unwrap().target(), Some(ids[3]));
    }
}
