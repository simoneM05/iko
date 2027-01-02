//! Copies a repository to this computer, from "Add project". In process with
//! libgit2, as every other network operation of the app; the credentials are
//! those of push and pull (git's own helpers, ssh-agent). The gh login is not
//! used here: its token goes only to api.github.com.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use crate::git_worktree::CreationCancel;

pub const PROGRESS_EVENT: &str = "project-clone://progress";

/// What `@thock/ipc/errors` turns into words.
#[cfg(feature = "tauri")]
const BAD_ADDRESS: &str = "CLONE_BAD_ADDRESS";
const EXISTS: &str = "CLONE_EXISTS:";
const CANCELED: &str = "CLONE_CANCELED";

/// An address of another computer over https or ssh. Anything else libgit2
/// would take (a local path, `file://`, `git://`, plain http) is refused.
fn is_remote(url: &str) -> bool {
    if url.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return false;
    }
    if let Some((scheme, rest)) = url.split_once("://") {
        let host = rest.split('/').next().unwrap_or_default();
        return matches!(scheme, "https" | "ssh") && !host.is_empty() && rest.len() > host.len() + 1;
    }
    // git@host:owner/name
    url.split_once(':').is_some_and(|(login, path)| {
        !path.is_empty()
            && login.split_once('@').is_some_and(|(user, host)| {
                !user.is_empty() && !host.is_empty() && !host.contains(['/', '\\', '@'])
            })
    })
}

/// One folder name, visible, that stays inside its parent on every system.
fn is_folder_name(name: &str) -> bool {
    !name.is_empty()
        && !name.starts_with('.')
        && !name.ends_with('.')
        && name.chars().all(|c| c.is_alphanumeric() || matches!(c, '-' | '_' | '.'))
}

fn parent_folder(folder: &str) -> Result<PathBuf, String> {
    let folder = folder.trim();
    let path = match folder.strip_prefix('~') {
        Some("") => thock_core::paths::home_dir(),
        Some(rest) if rest.starts_with(['/', '\\']) => thock_core::paths::home_dir().join(&rest[1..]),
        _ => PathBuf::from(folder),
    };
    if path.is_absolute() { Ok(path) } else { Err(format!("not an absolute folder: {folder}")) }
}

/// How far it is, 0 to 100: what arrives counts for most of it, the rest is
/// putting the pieces together.
fn percent(received: usize, indexed_deltas: usize, objects: usize, deltas: usize) -> usize {
    let part = |done: usize, all: usize, weight: usize| (done * weight).checked_div(all).unwrap_or(0).min(weight);
    let arrived = part(received, objects, 90);
    if objects == 0 || received < objects {
        return arrived;
    }
    if deltas == 0 { 99 } else { 90 + part(indexed_deltas, deltas, 9) }
}

/// Everything after the address was accepted. Only the folder made here is
/// ever removed, when the copy fails or is stopped.
fn copy_to(url: &str, target: &Path, cancel: &Arc<CreationCancel>, tell: impl Fn(usize)) -> Result<(), String> {
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("{}: {e}", parent.display()))?;
    }
    // Fails when it is there already, so what is removed below is ours.
    std::fs::create_dir(target).map_err(|e| match e.kind() {
        std::io::ErrorKind::AlreadyExists => format!("{EXISTS}{}", target.display()),
        _ => format!("{}: {e}", target.display()),
    })?;
    let result = receive(url, target, cancel, tell);
    let result = if cancel.is_cancelled() { Err(CANCELED.to_string()) } else { result };
    if result.is_err() {
        if let Err(e) = std::fs::remove_dir_all(target) {
            eprintln!("[clone] could not remove the unfinished copy: {e}");
        }
    }
    result
}

fn receive(url: &str, target: &Path, cancel: &Arc<CreationCancel>, tell: impl Fn(usize)) -> Result<(), String> {
    let mut callbacks = crate::git::remote_callbacks(crate::git::user_config()?);
    let mut told = None;
    callbacks.transfer_progress(move |p| {
        let now = percent(p.received_objects(), p.indexed_deltas(), p.total_objects(), p.total_deltas());
        if told != Some(now) {
            told = Some(now);
            tell(now);
        }
        !cancel.is_cancelled()
    });
    callbacks.sideband_progress(|_| !cancel.is_cancelled());
    let mut options = git2::FetchOptions::new();
    options.remote_callbacks(callbacks);
    let address = crate::git::add_dot_git(url);
    git2::build::RepoBuilder::new()
        .fetch_options(options)
        .clone(address.as_deref().unwrap_or(url), target)
        .map(|_| ())
        .map_err(crate::git::map_remote_error)
}

#[cfg(feature = "tauri")]
#[derive(serde::Serialize)]
struct Progress<'a> {
    id: &'a str,
    percent: usize,
}

/// Copies `url` into `folder`/`name` and answers with that path.
#[cfg(feature = "tauri")]
#[tauri::command]
pub async fn project_clone(
    app: tauri::AppHandle,
    state: tauri::State<'_, crate::GitState>,
    id: String,
    url: String,
    folder: String,
    name: String,
) -> Result<String, String> {
    use thock_core::event_sink::Emit;

    if id.trim().is_empty() {
        return Err("empty id".to_string());
    }
    let url = url.trim().to_string();
    if !is_remote(&url) || !is_folder_name(&name) {
        return Err(BAD_ADDRESS.to_string());
    }
    let target = parent_folder(&folder)?.join(&name);
    let cancel = state.clones.register(&id);
    let (told, path) = (id.clone(), target.clone());
    let result = thock_core::process::runtime_handle()
        .spawn_blocking(move || {
            copy_to(&url, &path, &cancel, |percent| {
                if let Ok(json) = serde_json::to_string(&Progress { id: &told, percent }) {
                    app.emit_json(PROGRESS_EVENT, &json);
                }
            })
        })
        .await;
    state.clones.finish(&id);
    result.map_err(|e| e.to_string())??;
    Ok(target.to_string_lossy().into_owned())
}

/// Stops one in progress; what had arrived is removed.
#[cfg(feature = "tauri")]
#[tauri::command]
pub fn project_clone_cancel(state: tauri::State<'_, crate::GitState>, id: String) -> bool {
    state.clones.cancel(&id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git_worktree::CreationRegistry;
    use std::cell::RefCell;

    struct Scratch(PathBuf);
    impl Scratch {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!("thock-clone-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir_all(&path).unwrap();
            Self(path)
        }
        /// A repository with one commit, and its `file://` address.
        fn source(&self) -> String {
            let root = self.0.join("source");
            let repo = git2::Repository::init(&root).unwrap();
            std::fs::write(root.join("a.txt"), "a").unwrap();
            let mut index = repo.index().unwrap();
            index.add_path(Path::new("a.txt")).unwrap();
            let tree = repo.find_tree(index.write_tree().unwrap()).unwrap();
            let who = git2::Signature::now("test", "t@e.st").unwrap();
            repo.commit(Some("HEAD"), &who, &who, "first", &tree, &[]).unwrap();
            format!("file://{}", root.display())
        }
    }
    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn only_addresses_of_another_computer_are_taken() {
        for url in ["https://github.com/acme/shop", "ssh://git@host:22/acme/shop.git", "git@gitlab.com:acme/shop.git"] {
            assert!(is_remote(url), "{url}");
        }
        for url in ["", "/home/me/shop", "file:///home/me/shop", "git://host/a/b", "http://host/a/b", "ext::sh -c id", "C:\\shop", "https://host", "https:///a/b", "https://host/a b"] {
            assert!(!is_remote(url), "{url}");
        }
    }

    #[test]
    fn the_folder_stays_inside_the_chosen_one() {
        assert!(is_folder_name("shop") && is_folder_name("my_shop-2.0"));
        for name in ["", ".", "..", ".git", "a/b", "a\\b", "C:", "shop."] {
            assert!(!is_folder_name(name), "{name}");
        }
        assert!(parent_folder("~/Projects").unwrap().ends_with("Projects"));
        assert!(parent_folder("Projects").is_err() && parent_folder("").is_err() && parent_folder("~you/x").is_err());
    }

    #[test]
    fn progress_only_grows_and_never_says_done() {
        assert_eq!(percent(0, 0, 0, 0), 0);
        assert_eq!(percent(50, 0, 100, 0), 45);
        assert_eq!(percent(100, 0, 100, 40), 90);
        assert_eq!(percent(100, 40, 100, 40), 99);
        assert_eq!(percent(100, 0, 100, 0), 99);
    }

    #[test]
    fn a_copy_arrives_with_its_files() {
        let scratch = Scratch::new();
        let url = scratch.source();
        let target = scratch.0.join("new/shop");
        let said = RefCell::new(Vec::new());
        copy_to(&url, &target, &CreationRegistry::default().register("1"), |p| said.borrow_mut().push(p)).unwrap();
        assert_eq!(std::fs::read_to_string(target.join("a.txt")).unwrap(), "a");
        assert!(said.borrow().is_sorted());
    }

    #[test]
    fn a_folder_that_was_there_is_never_touched() {
        let scratch = Scratch::new();
        let url = scratch.source();
        let target = scratch.0.join("shop");
        std::fs::create_dir(&target).unwrap();
        std::fs::write(target.join("mine.txt"), "mine").unwrap();
        let error = copy_to(&url, &target, &CreationRegistry::default().register("1"), |_| {}).unwrap_err();
        assert!(error.starts_with(EXISTS));
        assert_eq!(std::fs::read_to_string(target.join("mine.txt")).unwrap(), "mine");
    }

    #[test]
    fn a_failed_or_stopped_copy_leaves_nothing() {
        let scratch = Scratch::new();
        let target = scratch.0.join("shop");
        let none = format!("file://{}", scratch.0.join("nowhere").display());
        assert!(copy_to(&none, &target, &CreationRegistry::default().register("1"), |_| {}).is_err());
        assert!(!target.exists());

        let all = CreationRegistry::default();
        let cancel = all.register("1");
        assert!(all.cancel("1"));
        assert_eq!(copy_to(&scratch.source(), &target, &cancel, |_| {}).unwrap_err(), CANCELED);
        assert!(!target.exists());
    }
}
