//! What the sidebar's two GitHub panels read: the open pull requests and the
//! open issues that concern the user, in every repository their login can see.

use serde::{de::DeserializeOwned, Deserialize, Serialize};

use super::api::Api;

/// The most of each search; the panels say when there are more.
const FIRST: usize = 50;

/// `involves` is author, assignee, mentioned or commenter. A requested review
/// is not part of it, hence the second search.
const INVOLVED: &str = "is:pr is:open archived:false involves:@me sort:updated-desc";
const REVIEW: &str = "is:pr is:open archived:false review-requested:@me sort:updated-desc";
const ISSUES: &str = "is:issue is:open archived:false involves:@me sort:updated-desc";

const QUERY: &str = "query($involved:String!,$review:String!,$issues:String!,$first:Int!){\
involved:search(query:$involved,type:ISSUE,first:$first){issueCount nodes{...Pull}} \
review:search(query:$review,type:ISSUE,first:$first){issueCount nodes{...Pull}} \
issues:search(query:$issues,type:ISSUE,first:$first){issueCount nodes{... on Issue{number title url updatedAt repository{nameWithOwner}}}}} \
fragment Pull on PullRequest{number title url updatedAt isDraft reviewDecision repository{nameWithOwner} \
commits(last:1){nodes{commit{statusCheckRollup{state}}}}}";

/// What a pull request waits for, the most pressing thing only.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum PullState {
    /// The user was asked for a review.
    AsksReview,
    ChecksFailed,
    ChangesRequested,
    Draft,
    Approved,
    ChecksRunning,
    Open,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MyPull {
    /// `owner/repo`.
    pub repo: String,
    pub number: u64,
    pub title: String,
    pub url: String,
    pub updated_at: String,
    pub state: PullState,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MyIssue {
    /// `owner/repo`.
    pub repo: String,
    pub number: u64,
    pub title: String,
    pub url: String,
    pub updated_at: String,
}

/// One panel's list, the most recently updated first.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MyList<T> {
    pub items: Vec<T>,
    /// GitHub has more than these, or kept some back (an organization that
    /// wants its single sign-on).
    pub partial: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MyWork {
    pub pulls: MyList<MyPull>,
    pub issues: MyList<MyIssue>,
}

/// Each search is absent when GitHub refused that one.
#[derive(Deserialize)]
struct Raw {
    involved: Option<RawFound>,
    review: Option<RawFound>,
    issues: Option<RawFound>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawFound {
    issue_count: usize,
    /// Values, not types: GitHub puts a null where it may not show a result.
    nodes: Vec<serde_json::Value>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawItem {
    number: u64,
    title: String,
    url: String,
    updated_at: String,
    repository: RawRepo,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawRepo {
    name_with_owner: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawPull {
    #[serde(flatten)]
    item: RawItem,
    is_draft: bool,
    review_decision: Option<String>,
    commits: RawCommits,
}
#[derive(Deserialize)]
struct RawCommits {
    nodes: Vec<RawCommitNode>,
}
#[derive(Deserialize)]
struct RawCommitNode {
    commit: RawCommit,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawCommit {
    status_check_rollup: Option<RawRollup>,
}
#[derive(Deserialize)]
struct RawRollup {
    state: String,
}

impl RawPull {
    fn state(&self, asks_review: bool) -> PullState {
        let checks = self
            .commits
            .nodes
            .last()
            .and_then(|n| n.commit.status_check_rollup.as_ref())
            .map(|r| r.state.as_str());
        let review = self.review_decision.as_deref();
        if asks_review {
            PullState::AsksReview
        } else if matches!(checks, Some("FAILURE" | "ERROR")) {
            PullState::ChecksFailed
        } else if review == Some("CHANGES_REQUESTED") {
            PullState::ChangesRequested
        } else if self.is_draft {
            PullState::Draft
        } else if review == Some("APPROVED") {
            PullState::Approved
        } else if matches!(checks, Some("PENDING" | "EXPECTED")) {
            PullState::ChecksRunning
        } else {
            PullState::Open
        }
    }
}

/// The readable results of one search, and whether some are missing.
fn found<T: DeserializeOwned>(raw: Option<RawFound>) -> (Vec<T>, bool) {
    let Some(raw) = raw else { return (Vec::new(), true) };
    let items: Vec<T> = raw
        .nodes
        .into_iter()
        .filter_map(|node| serde_json::from_value(node).ok())
        .collect();
    let partial = items.len() < raw.issue_count;
    (items, partial)
}

fn work_of(raw: Raw) -> MyWork {
    let (review, review_partial) = found::<RawPull>(raw.review);
    let (involved, involved_partial) = found::<RawPull>(raw.involved);
    let (issues, issues_partial) = found::<RawItem>(raw.issues);

    let mut pulls: Vec<MyPull> = Vec::new();
    // Requested reviews first: a pull request in both lists keeps that state.
    let asked = review.into_iter().map(|p| (p, true));
    for (pull, asks_review) in asked.chain(involved.into_iter().map(|p| (p, false))) {
        if pulls.iter().any(|p| p.url == pull.item.url) {
            continue;
        }
        let state = pull.state(asks_review);
        let RawItem { number, title, url, updated_at, repository } = pull.item;
        pulls.push(MyPull { repo: repository.name_with_owner, number, title, url, updated_at, state });
    }
    // GitHub's times are all UTC in one format: their text sorts as time does.
    pulls.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));

    let issues = issues
        .into_iter()
        .map(|i| MyIssue { repo: i.repository.name_with_owner, number: i.number, title: i.title, url: i.url, updated_at: i.updated_at })
        .collect();
    MyWork {
        pulls: MyList { items: pulls, partial: review_partial || involved_partial },
        issues: MyList { items: issues, partial: issues_partial },
    }
}

/// Open pull requests and issues that concern the user. One request, with the
/// gh login only: "me" means nothing without it.
#[cfg_attr(feature = "tauri", tauri::command)]
pub async fn git_github_mine() -> Result<MyWork, String> {
    let api = Api::account().await?;
    let variables = serde_json::json!({ "involved": INVOLVED, "review": REVIEW, "issues": ISSUES, "first": FIRST });
    api.query_shown(QUERY, variables).await.map(work_of)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    fn pull(number: u64, updated: &str, extra: Value) -> Value {
        let mut node = json!({
            "number": number, "title": format!("Pull {number}"), "url": format!("https://github.com/o/r/pull/{number}"),
            "updatedAt": updated, "isDraft": false, "reviewDecision": null,
            "repository": { "nameWithOwner": "o/r" },
            "commits": { "nodes": [{ "commit": { "statusCheckRollup": null } }] },
        });
        for (key, value) in extra.as_object().unwrap() {
            node[key] = value.clone();
        }
        node
    }
    fn checks(state: &str) -> Value {
        json!({ "nodes": [{ "commit": { "statusCheckRollup": { "state": state } } }] })
    }
    fn list(nodes: Vec<Value>) -> Value {
        json!({ "issueCount": nodes.len(), "nodes": nodes })
    }
    fn work(data: Value) -> MyWork {
        work_of(serde_json::from_value(data).unwrap())
    }

    #[test]
    fn a_pull_in_both_searches_is_listed_once_as_a_review_to_do() {
        let seen = work(json!({
            "involved": list(vec![pull(1, "2026-01-03T00:00:00Z", json!({})), pull(2, "2026-01-01T00:00:00Z", json!({}))]),
            "review": list(vec![pull(2, "2026-01-01T00:00:00Z", json!({})), pull(3, "2026-01-02T00:00:00Z", json!({}))]),
            "issues": list(vec![]),
        }));
        let got: Vec<_> = seen.pulls.items.iter().map(|p| (p.number, p.state)).collect();
        assert_eq!(got, [(1, PullState::Open), (3, PullState::AsksReview), (2, PullState::AsksReview)]);
        assert!(!seen.pulls.partial && !seen.issues.partial);
    }

    #[test]
    fn the_most_pressing_state_wins() {
        let state = |extra: Value| {
            let seen = work(json!({ "involved": list(vec![pull(1, "", extra)]), "review": list(vec![]), "issues": list(vec![]) }));
            seen.pulls.items[0].state
        };
        assert_eq!(state(json!({ "commits": checks("FAILURE"), "isDraft": true })), PullState::ChecksFailed);
        assert_eq!(state(json!({ "reviewDecision": "CHANGES_REQUESTED", "commits": checks("PENDING") })), PullState::ChangesRequested);
        assert_eq!(state(json!({ "isDraft": true, "commits": checks("SUCCESS") })), PullState::Draft);
        assert_eq!(state(json!({ "reviewDecision": "APPROVED" })), PullState::Approved);
        assert_eq!(state(json!({ "commits": checks("PENDING") })), PullState::ChecksRunning);
        assert_eq!(state(json!({ "commits": { "nodes": [] } })), PullState::Open);
    }

    #[test]
    fn what_github_keeps_back_leaves_the_rest_readable() {
        let issue = json!({ "number": 7, "title": "Crash", "url": "https://github.com/o/r/issues/7", "updatedAt": "2026-01-01T00:00:00Z", "repository": { "nameWithOwner": "o/r" } });
        let seen = work(json!({ "involved": null, "review": list(vec![]), "issues": { "issueCount": 3, "nodes": [null, issue, {}] } }));
        assert_eq!(seen.issues.items.len(), 1);
        assert_eq!(seen.issues.items[0].repo, "o/r");
        assert!(seen.issues.partial && seen.pulls.partial);
    }
}
