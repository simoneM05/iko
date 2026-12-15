//! Open and recently closed GitHub issues of a workspace's `origin` repository, for the sidebar
//! Tracker (`git_github_issues` → `ipc.gitGithubIssues`).
//!
//! Uses GitHub's REST API with Thock's own sign-in when the user connected one
//! (`github_auth`), without credentials otherwise: no token is read from the
//! system, `gh` or anywhere else (AGENTS.md, credential rules).
//! Called only when the user opens the Tracker, never on a timer.

use git2::Repository;
use serde::{Deserialize, Serialize};

use crate::github_auth;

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
    /// Closed issues fill the board's Done column.
    pub closed: bool,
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
    state: String,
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
            closed: i.state == "closed",
            labels: i
                .labels
                .into_iter()
                .map(|l| IssueLabel {
                    name: l.name,
                    color: l.color,
                })
                .collect(),
            assignees: i.assignees.into_iter().map(|u| u.login).collect(),
            comments: i.comments,
            updated_at: i.updated_at,
        })
        .collect()
}

fn origin_slug(path: &str) -> Result<String, String> {
    let repo = Repository::discover(path).map_err(|_| "github.err.no_repo".to_string())?;
    let remote = repo
        .find_remote("origin")
        .map_err(|_| "github.err.no_github_remote".to_string())?;
    let url = remote
        .url()
        .ok_or_else(|| "github.err.no_github_remote".to_string())?;
    crate::git_worktree::github_owner_repo(url)
        .ok_or_else(|| "github.err.no_github_remote".to_string())
}

/// Stable error code for a GitHub status, `None` when it is a success.
fn error_of(status: u16) -> Option<&'static str> {
    match status {
        200 => None,
        401 => Some("github.err.unauthorized"),
        404 => Some("github.err.not_found"),
        403 | 429 => Some("github.err.rate_limited"),
        _ => Some("github.err.network"),
    }
}

async fn fetch_issues(
    client: &reqwest::Client,
    slug: &str,
    query: &str,
    token: Option<&str>,
) -> Result<Vec<GithubIssue>, String> {
    let mut request = client
        .get(format!(
            "https://api.github.com/repos/{slug}/issues?sort=updated&{query}"
        ))
        .header("Accept", "application/vnd.github+json");
    if let Some(token) = token {
        request = request.bearer_auth(token);
    }
    let response = request
        .send()
        .await
        .map_err(|_| "github.err.network".to_string())?;
    if let Some(code) = error_of(response.status().as_u16()) {
        return Err(code.to_string());
    }
    let raw: Vec<RawIssue> = response
        .json()
        .await
        .map_err(|_| "github.err.network".to_string())?;
    Ok(issues_of(raw))
}

async fn fetch_board(
    client: &reqwest::Client,
    slug: &str,
    token: Option<&str>,
) -> Result<Vec<GithubIssue>, String> {
    let mut issues = fetch_issues(client, slug, "state=open&per_page=100", token).await?;
    issues.extend(fetch_issues(client, slug, "state=closed&per_page=50", token).await?);
    Ok(issues)
}

/// Open issues, then recently closed ones, each most recently updated first.
/// One page per state (100 open, 50 closed), pull requests included in that
/// count by GitHub and dropped here. Errors are stable codes the frontend localises: github.err.{no_repo, no_github_remote,
/// not_found, not_installed, rate_limited, network}.
#[cfg_attr(feature = "tauri", tauri::command)]
pub async fn git_github_issues(path: String) -> Result<GithubIssues, String> {
    let slug = thock_core::process::runtime_handle()
        .spawn_blocking(move || origin_slug(&path))
        .await
        .map_err(|_| "github.err.no_repo".to_string())??;
    let client = github_auth::client()?;
    let Some(token) = github_auth::access_token(&client).await? else {
        let issues = fetch_board(&client, &slug, None).await?;
        return Ok(GithubIssues { repo: slug, issues });
    };
    let issues = match fetch_board(&client, &slug, Some(&token)).await {
        Err(code) if code == "github.err.network" => return Err(code),
        // The app sees only the repositories it is installed on: a refusal may
        // still be a public repository, readable without the token.
        Err(code) => {
            if code == "github.err.unauthorized" {
                github_auth::discard(&token).await;
            }
            let signed_in = code != "github.err.unauthorized";
            fetch_board(&client, &slug, None)
                .await
                .map_err(|e| match e.as_str() {
                    "github.err.not_found" if signed_in => "github.err.not_installed".to_string(),
                    _ => e,
                })?
        }
        Ok(issues) => issues,
    };
    Ok(GithubIssues { repo: slug, issues })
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
              {"number": 9, "title": "Bare", "html_url": "https://github.com/o/r/issues/9",
               "state": "closed"}
            ]"#,
        )
        .unwrap();
        let out = issues_of(raw);
        assert_eq!(out.len(), 2);
        assert_eq!(out[0].number, 7);
        assert_eq!(
            out[0].labels,
            vec![IssueLabel {
                name: "feature".into(),
                color: "a2eeef".into()
            }]
        );
        assert_eq!(out[0].assignees, vec!["me".to_string()]);
        assert_eq!(out[1].comments, 0);
        assert!(!out[0].closed);
        assert!(out[1].closed);
    }
}
