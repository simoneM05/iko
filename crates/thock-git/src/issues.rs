//! Open GitHub issues of a workspace's `origin` repository, for the sidebar
//! Tracker (`git_github_issues` → `ipc.gitGithubIssues`).
//!
//! Uses GitHub's public REST API without credentials: no token is read from
//! the system, `gh` or anywhere else (AGENTS.md, credential rules). Public
//! repositories work; a private one answers 404 and is reported as such.
//! Called only when the user opens the Tracker, never on a timer.

use std::time::Duration;

use git2::Repository;
use serde::{Deserialize, Serialize};

const FETCH_TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IssueLabel {
    pub name: String,
    /// Hex colour without `#`, as GitHub stores it.
    pub color: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GithubIssue {
    pub number: u64,
    pub title: String,
    pub url: String,
    pub labels: Vec<IssueLabel>,
    pub assignees: Vec<String>,
    pub comments: u64,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GithubIssues {
    /// `owner/repo` the issues come from.
    pub repo: String,
    pub issues: Vec<GithubIssue>,
}

#[derive(Deserialize)]
struct RawLabel {
    name: String,
    #[serde(default)]
    color: String,
}

#[derive(Deserialize)]
struct RawUser {
    login: String,
}

#[derive(Deserialize)]
struct RawIssue {
    number: u64,
    title: String,
    html_url: String,
    #[serde(default)]
    labels: Vec<RawLabel>,
    #[serde(default)]
    assignees: Vec<RawUser>,
    #[serde(default)]
    comments: u64,
    #[serde(default)]
    updated_at: String,
    /// Present on pull requests, which the issues endpoint also returns.
    pull_request: Option<serde_json::Value>,
}

/// Keep issues only (the endpoint mixes in pull requests).
fn issues_of(raw: Vec<RawIssue>) -> Vec<GithubIssue> {
    raw.into_iter()
        .filter(|i| i.pull_request.is_none())
        .map(|i| GithubIssue {
            number: i.number,
            title: i.title,
            url: i.html_url,
            labels: i.labels.into_iter().map(|l| IssueLabel { name: l.name, color: l.color }).collect(),
            assignees: i.assignees.into_iter().map(|u| u.login).collect(),
            comments: i.comments,
            updated_at: i.updated_at,
        })
        .collect()
}

fn origin_slug(path: &str) -> Result<String, String> {
    let repo = Repository::discover(path).map_err(|_| "github.err.no_repo".to_string())?;
    let remote = repo.find_remote("origin").map_err(|_| "github.err.no_github_remote".to_string())?;
    let url = remote.url().ok_or_else(|| "github.err.no_github_remote".to_string())?;
    crate::git_worktree::github_owner_repo(url).ok_or_else(|| "github.err.no_github_remote".to_string())
}

/// Open issues (up to 100, most recently updated first). Errors are stable
/// codes the frontend localises: github.err.{no_repo, no_github_remote,
/// not_found, rate_limited, network}.
#[cfg_attr(feature = "tauri", tauri::command)]
pub async fn git_github_issues(path: String) -> Result<GithubIssues, String> {
    let slug = thock_core::process::runtime_handle()
        .spawn_blocking(move || origin_slug(&path))
        .await
        .map_err(|_| "github.err.no_repo".to_string())??;
    let client = reqwest::Client::builder()
        .timeout(FETCH_TIMEOUT)
        .user_agent("thock")
        .build()
        .map_err(|_| "github.err.network".to_string())?;
    let url = format!("https://api.github.com/repos/{slug}/issues?state=open&sort=updated&per_page=100");
    let response = client
        .get(url)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|_| "github.err.network".to_string())?;
    match response.status().as_u16() {
        200 => {}
        404 => return Err("github.err.not_found".to_string()),
        403 | 429 => return Err("github.err.rate_limited".to_string()),
        _ => return Err("github.err.network".to_string()),
    }
    let raw: Vec<RawIssue> = response.json().await.map_err(|_| "github.err.network".to_string())?;
    Ok(GithubIssues { repo: slug, issues: issues_of(raw) })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pull_requests_are_dropped_and_fields_mapped() {
        let raw: Vec<RawIssue> = serde_json::from_str(
            r#"[
              {"number": 7, "title": "Cost counter", "html_url": "https://github.com/o/r/issues/7",
               "labels": [{"name": "feature", "color": "a2eeef"}], "assignees": [{"login": "me"}],
               "comments": 3, "updated_at": "2026-12-14T10:00:00Z"},
              {"number": 8, "title": "A PR", "html_url": "https://github.com/o/r/pull/8",
               "pull_request": {"url": "x"}},
              {"number": 9, "title": "Bare", "html_url": "https://github.com/o/r/issues/9"}
            ]"#,
        )
        .unwrap();
        let out = issues_of(raw);
        assert_eq!(out.len(), 2);
        assert_eq!(out[0].number, 7);
        assert_eq!(out[0].labels, vec![IssueLabel { name: "feature".into(), color: "a2eeef".into() }]);
        assert_eq!(out[0].assignees, vec!["me".to_string()]);
        assert_eq!(out[1].comments, 0);
    }
}
