//! Commit history of the workspace repository: the log with its refs, what a
//! commit changed, its diffs, and a branch started from it. Everything goes
//! through libgit2 in process.

use std::collections::{HashMap, HashSet};
use std::path::Path;

use git2::{Commit, Delta, Diff, DiffFindOptions, DiffOptions, Oid, Repository, Sort, Tree};
use serde::Serialize;

use crate::git::{
    diff_line_counts, diff_patch_text, ensure_image_size, image_data_url, open_repo,
    repo_write_gate, GitFileEntry, GitImageDiff,
};
use crate::rewrite::resolve;

/// Commits one request may return.
const MAX_PAGE: usize = 1000;
/// Commits a search reads before it gives up: a word that never appears must
/// not walk a history of a million commits.
const MAX_SEARCHED: usize = 20_000;
/// Files listed for one commit.
const MAX_FILES: usize = 1000;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitRef {
    pub name: String,
    /// "head" (the branch checked out, or a detached HEAD) | "branch" |
    /// "remote" | "tag"
    pub kind: &'static str,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitInfo {
    pub id: String,
    pub summary: String,
    /// The message after its first line.
    pub body: String,
    pub author: String,
    pub email: String,
    /// Epoch milliseconds.
    pub authored_at: i64,
    /// Who wrote the commit object, only when it is not the author (a rebase,
    /// a merge made on GitHub).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub committer: Option<String>,
    pub committed_at: i64,
    pub parents: Vec<String>,
    pub refs: Vec<CommitRef>,
    /// On the current branch and not yet on its upstream.
    pub unpushed: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitLog {
    pub commits: Vec<CommitInfo>,
    /// There are older ones.
    pub more: bool,
    /// Page of the repository on GitHub, to link a commit; `None` elsewhere.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub web_url: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitFiles {
    pub files: Vec<GitFileEntry>,
    /// All of them, also when the list is cut.
    pub total: usize,
}

pub(crate) fn text(e: git2::Error) -> String {
    e.message().to_string()
}

pub(crate) fn find_commit<'r>(repo: &'r Repository, id: &str) -> Result<Commit<'r>, String> {
    let oid = Oid::from_str(id).map_err(text)?;
    repo.find_commit(oid).map_err(text)
}

/// Branches and tags by the commit they point at, the current branch first.
pub(crate) fn refs_by_commit(repo: &Repository) -> HashMap<Oid, Vec<CommitRef>> {
    let mut out: HashMap<Oid, Vec<CommitRef>> = HashMap::new();
    let head = repo.head().ok();
    let head_name = head.as_ref().and_then(|h| h.name()).map(str::to_string);
    if let Some(head) = &head {
        if let Some(target) = head.target() {
            let name = head.shorthand().unwrap_or("HEAD").to_string();
            out.entry(target).or_default().push(CommitRef { name, kind: "head" });
        }
    }
    let Ok(references) = repo.references() else {
        return out;
    };
    for reference in references.flatten() {
        // Symbolic ones (origin/HEAD) only repeat another ref.
        if reference.symbolic_target_bytes().is_some() || reference.name() == head_name.as_deref() {
            continue;
        }
        let kind = if reference.is_branch() {
            "branch"
        } else if reference.is_remote() {
            "remote"
        } else if reference.is_tag() {
            "tag"
        } else {
            continue;
        };
        let (Some(name), Ok(commit)) = (reference.shorthand(), reference.peel_to_commit()) else {
            continue;
        };
        out.entry(commit.id()).or_default().push(CommitRef { name: name.to_string(), kind });
    }
    out
}

/// Commits a push would send: reachable from HEAD and not from the upstream.
pub(crate) fn unpushed(repo: &Repository) -> HashSet<Oid> {
    let walk = || -> Option<HashSet<Oid>> {
        let head = repo.head().ok()?;
        let upstream = repo.branch_upstream_name(head.name()?).ok()?;
        let upstream = repo.find_reference(upstream.as_str()?).ok()?.target()?;
        let mut walk = repo.revwalk().ok()?;
        walk.push(head.target()?).ok()?;
        walk.hide(upstream).ok()?;
        Some(walk.flatten().collect())
    };
    walk().unwrap_or_default()
}

/// `https://github.com/<owner>/<repo>` from the `origin` remote, in any of the
/// forms git accepts. Built from its parts: a token in the URL never gets out.
fn github_page(repo: &Repository) -> Option<String> {
    let remote = repo.find_remote("origin").ok()?;
    let url = remote.url()?;
    let path = match url.split_once("://") {
        Some((_, rest)) => {
            let (authority, path) = rest.split_once('/')?;
            let host = authority.rsplit('@').next()?;
            (host.split(':').next()? == "github.com").then_some(path)?
        }
        None => url.rsplit('@').next()?.strip_prefix("github.com:")?,
    };
    let path = path.trim_matches('/');
    let (owner, name) = path.strip_suffix(".git").unwrap_or(path).split_once('/')?;
    let plain = |s: &str| !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c));
    (plain(owner) && plain(name)).then(|| format!("https://github.com/{owner}/{name}"))
}

fn matches(commit: &Commit, query: &str) -> bool {
    let has = |s: &str| s.to_lowercase().contains(query);
    commit.id().to_string().starts_with(query)
        || has(&String::from_utf8_lossy(commit.message_bytes()))
        || has(&String::from_utf8_lossy(commit.author().name_bytes()))
}

pub(crate) fn commit_info(
    commit: &Commit,
    refs: &mut HashMap<Oid, Vec<CommitRef>>,
    unpushed: &HashSet<Oid>,
) -> CommitInfo {
    let message = String::from_utf8_lossy(commit.message_bytes()).into_owned();
    let (summary, body) = message.trim().split_once('\n').unwrap_or((message.trim(), ""));
    let name = |s: &git2::Signature| String::from_utf8_lossy(s.name_bytes()).into_owned();
    let (author, committer) = (commit.author(), commit.committer());
    CommitInfo {
        id: commit.id().to_string(),
        summary: summary.trim_end().to_string(),
        body: body.trim().to_string(),
        author: name(&author),
        email: String::from_utf8_lossy(author.email_bytes()).into_owned(),
        authored_at: author.when().seconds() * 1000,
        committer: (name(&committer) != name(&author)).then(|| name(&committer)),
        committed_at: committer.when().seconds() * 1000,
        parents: commit.parent_ids().map(|id| id.to_string()).collect(),
        refs: refs.remove(&commit.id()).unwrap_or_default(),
        unpushed: unpushed.contains(&commit.id()),
    }
}

fn log_blocking(path: &str, skip: usize, limit: usize, all: bool, query: &str) -> Result<CommitLog, String> {
    let repo = open_repo(path)?;
    let mut log = CommitLog { commits: Vec::new(), more: false, web_url: github_page(&repo) };
    let mut walk = repo.revwalk().map_err(text)?;
    // By time only: an order by topology reads the whole history first.
    walk.set_sorting(Sort::TIME).map_err(text)?;
    if walk.push_head().is_err() && !all {
        // No commit yet.
        return Ok(log);
    }
    if all {
        walk.push_glob("refs/heads/*").map_err(text)?;
        walk.push_glob("refs/remotes/*").map_err(text)?;
    }
    let (mut refs, unpushed) = (refs_by_commit(&repo), unpushed(&repo));
    let limit = limit.clamp(1, MAX_PAGE);
    let query = query.trim().to_lowercase();
    let mut skipped = 0;
    for (read, id) in walk.enumerate() {
        let id = id.map_err(text)?;
        if query.is_empty() && read < skip {
            continue;
        }
        let commit = repo.find_commit(id).map_err(text)?;
        if !query.is_empty() {
            if read >= MAX_SEARCHED {
                break;
            }
            if !matches(&commit, &query) {
                continue;
            }
            if skipped < skip {
                skipped += 1;
                continue;
            }
        }
        if log.commits.len() == limit {
            log.more = true;
            break;
        }
        log.commits.push(commit_info(&commit, &mut refs, &unpushed));
    }
    Ok(log)
}

/// A stash keeps the new files in a third parent of its own, a root commit.
fn stashed_new_files<'r>(commit: &Commit<'r>) -> Option<Tree<'r>> {
    let third = commit.parent(2).ok()?;
    let stash = third.parent_count() == 0 && third.summary()?.starts_with("untracked files on ");
    stash.then(|| third.tree().ok()).flatten()
}

/// The main branch here and on the remote.
fn main_branches(repo: &Repository) -> Vec<String> {
    let main = ["main", "master"]
        .into_iter()
        .find(|name| repo.find_branch(name, git2::BranchType::Local).is_ok())
        .or_else(|| ["main", "master"].into_iter().find(|name| repo.find_reference(&format!("refs/remotes/origin/{name}")).is_ok()));
    main.map(|name| vec![name.to_string(), format!("origin/{name}")]).unwrap_or_default()
}

/// Where `tip` left the nearest of `bases`.
fn left_at(repo: &Repository, tip: Oid, bases: &[String]) -> Option<Oid> {
    let mut nearest: Option<Oid> = None;
    for base in bases {
        let Ok(base) = resolve(repo, base) else { continue };
        let Ok(at) = repo.merge_base(tip, base.id()) else { continue };
        if nearest.is_none_or(|old| repo.graph_descendant_of(at, old).unwrap_or(false)) {
            nearest = Some(at);
        }
    }
    nearest
}

/// What `id` names: a commit, `branch:<name>` (all a branch has more than the
/// main one) or `compare:<with>...<name>` (all `name` has more than `with`).
/// The older side, None for the first commit, and the newer one.
fn sides<'r>(repo: &'r Repository, id: &str) -> Result<(Option<Commit<'r>>, Commit<'r>), String> {
    let (tip, bases) = if let Some(name) = id.strip_prefix("branch:") {
        let bases = main_branches(repo).into_iter().filter(|base| base != name).collect();
        (resolve(repo, name)?, bases)
    } else if let Some(pair) = id.strip_prefix("compare:") {
        let (with, name) = pair.split_once("...").ok_or("invalid comparison")?;
        resolve(repo, with)?;
        (resolve(repo, name)?, vec![with.to_string()])
    } else {
        let commit = find_commit(repo, id)?;
        let parent = match commit.parent_count() {
            0 => None,
            _ => Some(commit.parent(0).map_err(text)?),
        };
        return Ok((parent, commit));
    };
    // Nothing in common (or no main branch at all): all of it is new.
    let base = left_at(repo, tip.id(), &bases).map(|at| repo.find_commit(at).map_err(text)).transpose()?;
    Ok((base, tip))
}

/// What a commit changed against its first parent (everything, for the first
/// one), and the new files of a stash; or what a branch changed (see `sides`).
/// `only`: one file, under its old and new name.
fn commit_diffs<'r>(
    repo: &'r Repository,
    id: &str,
    only: Option<&str>,
    context: Option<u32>,
) -> Result<Vec<Diff<'r>>, String> {
    let (base, tip) = sides(repo, id)?;
    let tree = tip.tree().map_err(text)?;
    let parent = base.map(|base| base.tree().map_err(text)).transpose()?;
    let mut diff = repo.diff_tree_to_tree(parent.as_ref(), Some(&tree), None).map_err(text)?;
    diff.find_similar(Some(DiffFindOptions::new().renames(true))).map_err(text)?;
    let mut diffs = match only {
        None => vec![diff],
        Some(file) => {
            let delta = diff.deltas().find(|d| d.new_file().path() == Some(Path::new(file)));
            match delta {
                None => Vec::new(),
                Some(delta) => {
                    let mut opts = DiffOptions::new();
                    opts.disable_pathspec_match(true);
                    if let Some(lines) = context {
                        opts.context_lines(lines);
                    }
                    for side in [delta.old_file().path(), delta.new_file().path()].into_iter().flatten() {
                        opts.pathspec(side);
                    }
                    let mut one = repo
                        .diff_tree_to_tree(parent.as_ref(), Some(&tree), Some(&mut opts))
                        .map_err(text)?;
                    one.find_similar(Some(DiffFindOptions::new().renames(true))).map_err(text)?;
                    vec![one]
                }
            }
        }
    };
    if let Some(new_files) = stashed_new_files(&tip) {
        let mut opts = DiffOptions::new();
        if let Some(file) = only {
            opts.disable_pathspec_match(true).pathspec(file);
        }
        diffs.push(repo.diff_tree_to_tree(None, Some(&new_files), Some(&mut opts)).map_err(text)?);
    }
    Ok(diffs)
}

fn files_blocking(path: &str, id: &str) -> Result<CommitFiles, String> {
    let repo = open_repo(path)?;
    let mut files = Vec::new();
    let mut total = 0;
    for mut diff in commit_diffs(&repo, id, None, None)? {
        let counts = diff_line_counts(&mut diff);
        for delta in diff.deltas() {
            total += 1;
            if files.len() == MAX_FILES {
                continue;
            }
            let status = match delta.status() {
                Delta::Added => "added",
                Delta::Deleted => "deleted",
                Delta::Renamed => "renamed",
                Delta::Typechange => "typechange",
                _ => "modified",
            };
            let file = delta.new_file().path().or(delta.old_file().path());
            let Some(file) = file.map(|p| p.to_string_lossy().into_owned()) else { continue };
            let lines = counts.get(&file);
            files.push(GitFileEntry {
                status: status.to_string(),
                additions: lines.map(|l| l.0),
                deletions: lines.map(|l| l.1),
                path: file,
            });
        }
    }
    files.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(CommitFiles { files, total })
}

fn diff_blocking(path: &str, id: &str, file: &str, context: Option<u32>) -> Result<String, String> {
    let repo = open_repo(path)?;
    let diffs = commit_diffs(&repo, id, Some(file), context)?;
    diffs.iter().map(diff_patch_text).collect()
}

fn images_blocking(path: &str, id: &str, file: &str) -> Result<GitImageDiff, String> {
    if !crate::files::is_image(Path::new(file)) {
        return Err(format!("not an image file: {file}"));
    }
    let repo = open_repo(path)?;
    let read = |oid: Oid| -> Result<Option<String>, String> {
        if oid.is_zero() {
            return Ok(None);
        }
        let blob = repo.find_blob(oid).map_err(text)?;
        ensure_image_size(blob.size())?;
        Ok(Some(image_data_url(file, blob.content())))
    };
    let mut sides = GitImageDiff { old: None, new: None };
    let diffs = commit_diffs(&repo, id, Some(file), None)?;
    for diff in &diffs {
        if let Some(delta) = diff.deltas().next() {
            sides = GitImageDiff { old: read(delta.old_file().id())?, new: read(delta.new_file().id())? };
        }
    }
    Ok(sides)
}

/// A new branch at a commit, checked out. Local edits it would overwrite stop
/// it, and leave no branch behind.
fn branch_at_blocking(path: &str, name: &str, id: &str) -> Result<(), String> {
    let gate = repo_write_gate(path);
    let _queued = gate.lock();
    let name = name.trim();
    if name.is_empty() {
        return Err("empty branch name".to_string());
    }
    let repo = open_repo(path)?;
    let commit = find_commit(&repo, id)?;
    let mut branch = repo.branch(name, &commit, false).map_err(text)?;
    if let Err(e) = repo.checkout_tree(commit.as_object(), None) {
        let _ = branch.delete();
        return Err(text(e));
    }
    repo.set_head(&format!("refs/heads/{name}")).map_err(text)
}

pub(crate) async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    thock_core::process::runtime_handle().spawn_blocking(work).await.map_err(|e| e.to_string())?
}

/// The newest `limit` commits of the current branch, or of every branch, after
/// the first `skip`: a long history is read a page at a time.
/// `query` keeps those with the text in the message or the author, or whose id
/// starts with it.
#[cfg_attr(feature = "tauri", tauri::command)]
pub async fn git_log(
    path: String,
    limit: usize,
    all: bool,
    query: String,
    skip: Option<usize>,
) -> Result<CommitLog, String> {
    blocking(move || log_blocking(&path, skip.unwrap_or(0), limit, all, &query)).await
}

#[cfg_attr(feature = "tauri", tauri::command)]
pub async fn git_commit_files(path: String, id: String) -> Result<CommitFiles, String> {
    blocking(move || files_blocking(&path, &id)).await
}

/// `context` as in `git_diff`.
#[cfg_attr(feature = "tauri", tauri::command)]
pub async fn git_commit_diff(
    path: String,
    id: String,
    file: String,
    context: Option<u32>,
) -> Result<String, String> {
    blocking(move || diff_blocking(&path, &id, &file, context)).await
}

#[cfg_attr(feature = "tauri", tauri::command)]
pub async fn git_commit_images(path: String, id: String, file: String) -> Result<GitImageDiff, String> {
    blocking(move || images_blocking(&path, &id, &file)).await
}

#[cfg_attr(feature = "tauri", tauri::command)]
pub async fn git_branch_at(path: String, name: String, id: String) -> Result<(), String> {
    blocking(move || branch_at_blocking(&path, &name, &id)).await
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::path::PathBuf;

    /// A repository in a folder of its own, removed at the end.
    pub(crate) struct Scratch {
        pub dir: PathBuf,
        pub repo: Repository,
    }

    impl Scratch {
        pub fn new() -> Self {
            let dir = std::env::temp_dir().join(format!("thock-git-history-{}", uuid::Uuid::new_v4()));
            let mut opts = git2::RepositoryInitOptions::new();
            opts.initial_head("main");
            let repo = Repository::init_opts(&dir, &opts).unwrap();
            let mut config = repo.config().unwrap();
            config.set_str("user.name", "Ada").unwrap();
            config.set_str("user.email", "ada@example.com").unwrap();
            Self { dir, repo }
        }
        pub fn path(&self) -> &str {
            self.dir.to_str().unwrap()
        }
        pub fn write(&self, file: &str, content: &str) {
            let full = self.dir.join(file);
            std::fs::create_dir_all(full.parent().unwrap()).unwrap();
            std::fs::write(full, content).unwrap();
        }
        pub fn read(&self, file: &str) -> Option<String> {
            std::fs::read_to_string(self.dir.join(file)).ok()
        }
        /// Commits the worktree as it is, `seconds` after the epoch.
        pub fn commit(&self, message: &str, seconds: i64, other_parents: &[Oid]) -> Oid {
            let mut index = self.repo.index().unwrap();
            index.add_all(["*"], git2::IndexAddOption::DEFAULT, None).unwrap();
            index.update_all(["*"], None).unwrap();
            index.write().unwrap();
            let tree = self.repo.find_tree(index.write_tree().unwrap()).unwrap();
            let when = git2::Time::new(seconds, 0);
            let who = git2::Signature::new("Ada", "ada@example.com", &when).unwrap();
            let mut parents: Vec<Commit> = self.repo.head().ok().map(|h| h.peel_to_commit().unwrap()).into_iter().collect();
            parents.extend(other_parents.iter().map(|id| self.repo.find_commit(*id).unwrap()));
            let parents: Vec<&Commit> = parents.iter().collect();
            self.repo.commit(Some("HEAD"), &who, &who, message, &tree, &parents).unwrap()
        }
    }

    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    fn names(log: &CommitLog) -> Vec<&str> {
        log.commits.iter().map(|c| c.summary.as_str()).collect()
    }

    #[test]
    fn a_repository_without_commits_has_an_empty_log() {
        let s = Scratch::new();
        for all in [false, true] {
            let log = log_blocking(s.path(), 0, 10, all, "").unwrap();
            assert!(log.commits.is_empty() && !log.more);
        }
    }

    #[test]
    fn the_log_tells_message_people_refs_and_pages() {
        let s = Scratch::new();
        s.write("a.txt", "1\n");
        let first = s.commit("first", 100, &[]);
        s.write("a.txt", "2\n");
        let second = s.commit("second: è\n\nWhy it changed.\n\n- one\n", 200, &[]);
        s.repo.tag_lightweight("v1", &s.repo.find_object(first, None).unwrap(), false).unwrap();
        s.repo.branch("side", &s.repo.find_commit(first).unwrap(), false).unwrap();

        let log = log_blocking(s.path(), 0, 10, false, "").unwrap();
        assert_eq!(names(&log), ["second: è", "first"]);
        assert!(!log.more && log.web_url.is_none());
        let top = &log.commits[0];
        assert_eq!(top.body, "Why it changed.\n\n- one");
        assert_eq!((top.author.as_str(), top.email.as_str(), top.authored_at), ("Ada", "ada@example.com", 200_000));
        assert_eq!(top.committer, None);
        assert_eq!(top.parents, [first.to_string()]);
        assert_eq!(top.refs, [CommitRef { name: "main".into(), kind: "head" }]);
        let mut older = log.commits[1].refs.clone();
        older.sort_by_key(|r| r.kind);
        assert_eq!(older, [CommitRef { name: "side".into(), kind: "branch" }, CommitRef { name: "v1".into(), kind: "tag" }]);

        let page = log_blocking(s.path(), 0, 1, false, "").unwrap();
        assert_eq!((names(&page), page.more), (vec!["second: è"], true));
        // By message, by author, by the start of the id.
        assert_eq!(names(&log_blocking(s.path(), 0, 10, false, " WHY ").unwrap()), ["second: è"]);
        assert_eq!(log_blocking(s.path(), 0, 10, false, "ada").unwrap().commits.len(), 2);
        assert_eq!(names(&log_blocking(s.path(), 0, 10, false, &second.to_string()[..8]).unwrap()), ["second: è"]);
        assert!(log_blocking(s.path(), 0, 10, false, "nothing like it").unwrap().commits.is_empty());
    }

    #[test]
    fn pages_follow_one_another_also_in_a_search() {
        let s = Scratch::new();
        for n in 0..5 {
            s.write("a.txt", &format!("{n}\n"));
            s.commit(&format!("{} {n}", if n % 2 == 0 { "even" } else { "odd" }), 100 + n, &[]);
        }
        let page = |skip, query| {
            let log = log_blocking(s.path(), skip, 2, true, query).unwrap();
            (names(&log).join(","), log.more)
        };
        assert_eq!(page(0, ""), ("even 4,odd 3".into(), true));
        assert_eq!(page(2, ""), ("even 2,odd 1".into(), true));
        assert_eq!(page(4, ""), ("even 0".into(), false));
        assert_eq!(page(9, ""), (String::new(), false));
        assert_eq!(page(2, "even"), ("even 0".into(), false));
    }

    #[test]
    fn a_diff_gives_the_lines_around_when_asked() {
        let s = Scratch::new();
        let text = |changed: &str| (1..=20).map(|n| if n == 10 { format!("{changed}\n") } else { format!("line {n}\n") }).collect::<String>();
        s.write("a.txt", &text("old"));
        s.commit("first", 100, &[]);
        s.write("a.txt", &text("new"));
        let second = s.commit("second", 200, &[]).to_string();
        let near = diff_blocking(s.path(), &second, "a.txt", None).unwrap();
        assert!(near.contains("@@ -7,7 +7,7 @@") && !near.contains("line 1\n"));
        let whole = diff_blocking(s.path(), &second, "a.txt", Some(1_000_000)).unwrap();
        assert!(whole.contains("@@ -1,20 +1,20 @@") && whole.contains(" line 1\n") && whole.contains(" line 20\n"));
    }

    #[test]
    fn other_branches_show_only_when_asked() {
        let s = Scratch::new();
        s.write("a.txt", "1\n");
        let first = s.commit("first", 100, &[]);
        branch_at_blocking(s.path(), " side ", &first.to_string()).unwrap();
        s.write("b.txt", "b\n");
        s.commit("on side", 200, &[]);
        crate::git::git_checkout_blocking(s.path(), "main").unwrap();
        assert_eq!(names(&log_blocking(s.path(), 0, 10, false, "").unwrap()), ["first"]);
        assert_eq!(names(&log_blocking(s.path(), 0, 10, true, "").unwrap()), ["on side", "first"]);
    }

    #[test]
    fn commits_the_upstream_lacks_are_marked() {
        let s = Scratch::new();
        s.write("a.txt", "1\n");
        let first = s.commit("first", 100, &[]);
        assert!(!log_blocking(s.path(), 0, 10, false, "").unwrap().commits[0].unpushed, "no upstream, nothing to tell");
        s.repo.remote("origin", "git@github.com:o/r.git").unwrap();
        s.repo.reference("refs/remotes/origin/main", first, true, "").unwrap();
        s.repo.find_branch("main", git2::BranchType::Local).unwrap().set_upstream(Some("origin/main")).unwrap();
        s.write("a.txt", "2\n");
        s.commit("second", 200, &[]);
        let log = log_blocking(s.path(), 0, 10, false, "").unwrap();
        assert_eq!(log.commits.iter().map(|c| c.unpushed).collect::<Vec<_>>(), [true, false]);
        assert_eq!(log.web_url.as_deref(), Some("https://github.com/o/r"));
    }

    #[test]
    fn the_github_page_never_carries_a_token() {
        let s = Scratch::new();
        let page = |url: &str| {
            let _ = s.repo.remote_delete("origin");
            s.repo.remote("origin", url).unwrap();
            github_page(&s.repo)
        };
        for url in ["https://x:ghp_secret@github.com/o/r.git", "ssh://git@github.com:22/o/r", "https://github.com/o/r/"] {
            assert_eq!(page(url).as_deref(), Some("https://github.com/o/r"), "{url}");
        }
        for url in ["https://gitlab.com/o/r.git", "https://github.com.evil.io/o/r", "/tmp/o/r", "https://github.com/o/r?x=<y>"] {
            assert_eq!(page(url), None, "{url}");
        }
    }

    #[test]
    fn a_commit_lists_its_files_and_their_diffs() {
        let s = Scratch::new();
        let long = (0..20).map(|n| format!("line {n}\n")).collect::<String>();
        s.write("keep.txt", "1\n");
        s.write("old name.txt", &long);
        s.write("gone.txt", "bye\n");
        let first = s.commit("first", 100, &[]);
        let files = files_blocking(s.path(), &first.to_string()).unwrap();
        assert_eq!((files.total, files.files[0].status.as_str()), (3, "added"));

        s.write("keep.txt", "1\n2\n");
        std::fs::remove_file(s.dir.join("gone.txt")).unwrap();
        std::fs::rename(s.dir.join("old name.txt"), s.dir.join("new.txt")).unwrap();
        s.write("[a].txt", "x\n");
        let second = s.commit("second", 200, &[]).to_string();
        let files = files_blocking(s.path(), &second).unwrap();
        let told: Vec<_> = files.files.iter().map(|f| (f.path.as_str(), f.status.as_str(), f.additions, f.deletions)).collect();
        assert_eq!(told, [
            ("[a].txt", "added", Some(1), Some(0)),
            ("gone.txt", "deleted", Some(0), Some(1)),
            ("keep.txt", "modified", Some(1), Some(0)),
            ("new.txt", "renamed", Some(0), Some(0)),
        ]);
        let keep = diff_blocking(s.path(), &second, "keep.txt", None).unwrap();
        assert!(keep.contains("\n+2\n") && !keep.contains("gone"));
        assert!(diff_blocking(s.path(), &second, "new.txt", None).unwrap().contains("rename from old name.txt"));
        // A name that reads as a pattern is only a name.
        assert!(diff_blocking(s.path(), &second, "[a].txt", None).unwrap().contains("\n+x\n"));
        assert_eq!(diff_blocking(s.path(), &second, "absent.txt", None).unwrap(), "");
        assert!(diff_blocking(s.path(), "not an id", "keep.txt", None).is_err());
    }

    #[test]
    fn a_merge_shows_what_it_brought_to_its_branch() {
        let s = Scratch::new();
        s.write("a.txt", "1\n");
        let first = s.commit("first", 100, &[]);
        branch_at_blocking(s.path(), "side", &first.to_string()).unwrap();
        s.write("b.txt", "b\n");
        let side = s.commit("side", 200, &[]);
        crate::git::git_checkout_blocking(s.path(), "main").unwrap();
        s.write("b.txt", "b\n");
        let merge = s.commit("merge", 300, &[side]);
        let log = log_blocking(s.path(), 0, 10, false, "").unwrap();
        assert_eq!(names(&log), ["merge", "side", "first"]);
        assert_eq!(log.commits[0].parents, [first.to_string(), side.to_string()]);
        let files = files_blocking(s.path(), &merge.to_string()).unwrap().files;
        assert_eq!(files.iter().map(|f| f.path.as_str()).collect::<Vec<_>>(), ["b.txt"]);
    }

    #[test]
    fn an_image_comes_back_on_both_sides() {
        let s = Scratch::new();
        s.write("a.png", "one");
        let first = s.commit("first", 100, &[]).to_string();
        s.write("a.png", "two");
        let second = s.commit("second", 200, &[]).to_string();
        let sides = images_blocking(s.path(), &first, "a.png").unwrap();
        assert!(sides.old.is_none() && sides.new.is_some());
        let sides = images_blocking(s.path(), &second, "a.png").unwrap();
        assert!(sides.old.is_some() && sides.old != sides.new);
        assert!(images_blocking(s.path(), &second, "a.txt").is_err());
    }

    #[test]
    fn a_branch_that_would_overwrite_edits_is_not_made() {
        let s = Scratch::new();
        s.write("a.txt", "1\n");
        let first = s.commit("first", 100, &[]).to_string();
        s.write("a.txt", "2\n");
        s.commit("second", 200, &[]);
        s.write("a.txt", "mine\n");
        assert!(branch_at_blocking(s.path(), "back", &first).is_err());
        assert_eq!(s.read("a.txt").as_deref(), Some("mine\n"));
        assert!(s.repo.find_branch("back", git2::BranchType::Local).is_err());
        assert_eq!(s.repo.head().unwrap().shorthand(), Some("main"));
    }

    /// A branch against the main one, and against any other.
    #[test]
    fn a_branch_tells_all_it_has_more_than_another() {
        let s = Scratch::new();
        s.write("a.txt", "1\n");
        let base = s.commit("base", 100, &[]);
        s.repo.branch("side", &s.repo.find_commit(base).unwrap(), false).unwrap();
        s.write("a.txt", "main\n");
        s.commit("main 1", 200, &[]);
        crate::git::git_checkout_blocking(s.path(), "side").unwrap();
        s.write("b.txt", "1\n");
        s.commit("side 1", 300, &[]);
        s.write("b.txt", "1\n2\n");
        let tip = s.commit("side 2", 400, &[]);
        s.repo.reference("refs/remotes/origin/side", tip, true, "").unwrap();

        let paths = |id: &str| -> Vec<(String, Option<usize>)> {
            files_blocking(s.path(), id).unwrap().files.into_iter().map(|f| (f.path, f.additions)).collect()
        };
        let side = vec![("b.txt".to_string(), Some(2))];
        for id in ["branch:side", "branch:origin/side", "compare:main...side", "compare:main...origin/side"] {
            assert_eq!(paths(id), side, "{id}");
        }
        assert_eq!(paths("compare:side...main"), [("a.txt".to_string(), Some(1))]);
        assert!(paths("compare:side...side").is_empty());
        assert!(diff_blocking(s.path(), "branch:side", "b.txt", None).unwrap().contains("+2"));
        for unknown in ["branch:none", "compare:none...side", "compare:side", "zz"] {
            assert!(files_blocking(s.path(), unknown).is_err(), "{unknown}");
        }
        // What main has more than the remote one: what waits for a push.
        s.repo.reference("refs/remotes/origin/main", base, true, "").unwrap();
        assert_eq!(paths("branch:main"), [("a.txt".to_string(), Some(1))]);
    }
}
