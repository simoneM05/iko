//! The Tracker's backend against the real GitHub. Ignored by default: it needs
//! the network, `gh` logged in and its use allowed in Thock (the consent file
//! of the real app home is read, never written).
//!
//! ```sh
//! cargo test -p thock-git --test github_live reads -- --ignored --nocapture
//! # Changes an issue, then puts it back (one comment and the history stay):
//! THOCK_LIVE_REPO=/path/to/clone THOCK_LIVE_ISSUE=12 THOCK_LIVE_OTHER=13 \
//!   cargo test -p thock-git --test github_live edits -- --ignored --nocapture
//! ```

use thock_git::issues::edit::*;
use thock_git::issues::read::*;

fn repo() -> String {
    std::env::var("THOCK_LIVE_REPO").unwrap_or_else(|_| env!("CARGO_MANIFEST_DIR").to_string())
}
fn number(name: &str) -> u64 {
    std::env::var(name).ok().and_then(|v| v.parse().ok()).unwrap_or_else(|| panic!("set {name}"))
}
async fn find(n: u64) -> GithubIssue {
    let board = git_github_issues(repo(), None).await.unwrap();
    board.issues.into_iter().find(|i| i.number == n).expect("issue on the board")
}
fn change() -> IssueUpdate {
    IssueUpdate::default()
}

#[tokio::test]
#[ignore = "real GitHub, read only"]
async fn reads() {
    let board = git_github_issues(repo(), None).await.unwrap();
    assert!(board.relations, "gh login not allowed or not logged in");
    let open = board.issues.iter().filter(|i| !i.closed).count();
    let choices = git_github_choices(repo()).await.unwrap();
    println!(
        "{}: {open} open, {} closed, {} with a parent, {} waiting; {} labels, types {:?}, {} people",
        board.repo,
        board.issues.len() - open,
        board.issues.iter().filter(|i| i.parent.is_some()).count(),
        board.issues.iter().filter(|i| !i.blocked_by.is_empty()).count(),
        choices.labels.len(),
        choices.types,
        choices.people.len(),
    );
    let most = board.issues.iter().max_by_key(|i| i.comments).unwrap();
    let detail = git_github_issue(repo(), most.number).await.unwrap();
    println!("#{}: {} comments, {} read", most.number, most.comments, detail.comments.len());
    assert_eq!(detail.comments.is_empty(), most.comments == 0);
    assert_eq!(git_github_issue(repo(), 99_999_999).await.unwrap_err(), "github.err.not_found");
    println!("open: {open} read of {:?}, partial {}", board.open_total, board.open_partial);
    assert_eq!(board.open_partial, board.open_total.is_some_and(|total| total > open as u64));
    let found = git_github_issue_search(repo(), format!("#{}", most.number)).await.unwrap();
    assert_eq!(found.iter().map(|i| i.number).collect::<Vec<_>>(), vec![most.number]);
    let found = git_github_issue_search(repo(), most.title.clone()).await.unwrap();
    assert!(found.iter().any(|i| i.number == most.number), "search by title");
}

#[tokio::test]
#[ignore = "changes a real issue"]
async fn edits() {
    let (n, other) = (number("THOCK_LIVE_ISSUE"), number("THOCK_LIVE_OTHER"));
    let before = find(n).await;
    let body = git_github_issue(repo(), n).await.unwrap().body;
    assert!(!before.closed && before.parent.is_none() && before.blocked_by.is_empty(), "use a plain open issue");
    let me = git_github_choices(repo()).await.unwrap().people[0].clone();
    let names = |i: &GithubIssue| i.labels.iter().map(|l| l.name.clone()).collect::<Vec<_>>();
    let mut labels = names(&before);
    labels.push("question".into());

    let update = IssueUpdate {
        title: Some(format!("{} (test)", before.title)),
        body: Some("Changed by the Thock live test.".into()),
        state: Some("closed".into()),
        labels: Some(labels),
        assignees: Some(vec![me.clone()]),
        issue_type: None,
    };
    git_github_issue_update(repo(), n, update).await.unwrap();
    git_github_issue_comment(repo(), n, "Thock live test.".into()).await.unwrap();
    for kind in [RelationKind::SetParent, RelationKind::AddBlocker] {
        git_github_issue_relation(repo(), n, RelationChange { kind, other }).await.unwrap();
    }
    let after = find(n).await;
    let after_body = git_github_issue(repo(), n).await.unwrap().body;

    // Put everything back before asserting.
    for kind in [RelationKind::RemoveParent, RelationKind::RemoveBlocker] {
        git_github_issue_relation(repo(), n, RelationChange { kind, other }).await.unwrap();
    }
    let restore = IssueUpdate {
        title: Some(before.title.clone()),
        body: Some(body.clone()),
        state: Some("open".into()),
        labels: Some(names(&before)),
        assignees: Some(before.assignees.clone()),
        issue_type: None,
    };
    git_github_issue_update(repo(), n, restore).await.unwrap();
    let restored = find(n).await;

    assert!(after.closed && after.title.ends_with("(test)"));
    assert_eq!(after_body, "Changed by the Thock live test.");
    assert!(names(&after).contains(&"question".to_string()) && after.assignees == [me]);
    assert_eq!((after.parent, after.blocked_by.as_slice()), (Some(other), [other].as_slice()));
    assert_eq!((restored.title, restored.closed, restored.parent), (before.title, false, None));

    // Refused by GitHub (no such type): a clear code, not a network error.
    let bad = IssueUpdate { issue_type: Some("No such type".into()), ..change() };
    let refused = git_github_issue_update(repo(), n, bad).await.unwrap_err();
    assert!(["github.err.invalid", "github.err.not_found"].contains(&refused.as_str()), "{refused}");
}
