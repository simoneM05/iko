//! What the Tracker reads: the board, one issue, and the choices its pickers
//! offer.

use serde::{Deserialize, Serialize};

use super::api::Api;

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
    /// Parent issue in the same repository (GitHub sub-issues).
    pub parent: Option<u64>,
    /// Issues of the same repository this one is blocked by.
    pub blocked_by: Vec<u64>,
    pub sub_total: u64,
    pub sub_done: u64,
    /// GitHub issue type (Bug, Feature, Task…), when the owner uses them.
    pub issue_type: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GithubIssues {
    /// `owner/repo` the issues come from.
    pub repo: String,
    pub issues: Vec<GithubIssue>,
    /// Parent, sub-issues and dependencies were read (only with a token:
    /// GitHub's GraphQL API needs one). Without it they are empty.
    pub relations: bool,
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
    #[serde(default)]
    created_at: String,
    /// Present on pull requests, which the issues endpoint also returns.
    pull_request: Option<serde_json::Value>,
}

impl From<RawLabel> for IssueLabel {
    fn from(raw: RawLabel) -> Self {
        Self { name: raw.name, color: raw.color }
    }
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
            labels: i.labels.into_iter().map(IssueLabel::from).collect(),
            assignees: i.assignees.into_iter().map(|u| u.login).collect(),
            comments: i.comments,
            updated_at: i.updated_at,
            parent: None,
            blocked_by: Vec::new(),
            sub_total: 0,
            sub_done: 0,
            issue_type: None,
            created_at: i.created_at,
        })
        .collect()
}

/// The board without a login: one page per state, most recently updated first.
async fn board_public(api: &Api) -> Result<Vec<GithubIssue>, String> {
    let mut issues = issues_of(api.get("issues?sort=updated&state=open&per_page=100").await?);
    issues.extend(issues_of(api.get("issues?sort=updated&state=closed&per_page=50").await?));
    Ok(issues)
}

/// Labels, assignees and blockers are read in full (GitHub allows 100, 10 and
/// 50): edits send back the whole set, so one left out would be removed.
/// Open issues read with a token: up to this many pages of 100.
const OPEN_PAGES: usize = 3;
const QUERY: &str = "query($owner:String!,$name:String!,$after:String,$states:[IssueState!]){repository(owner:$owner,name:$name){issues(first:100,after:$after,states:$states,orderBy:{field:UPDATED_AT,direction:DESC}){pageInfo{hasNextPage endCursor} nodes{number title url state updatedAt createdAt issueType{name} comments{totalCount} labels(first:100){nodes{name color}} assignees(first:20){nodes{login}} parent{number repository{nameWithOwner}} subIssuesSummary{total completed} blockedBy(first:50){nodes{number repository{nameWithOwner}}}}}}}";

#[derive(Deserialize)]
struct GqlRepo {
    issues: GqlIssues,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GqlIssues {
    page_info: GqlPage,
    nodes: Vec<GqlIssue>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GqlPage {
    has_next_page: bool,
    end_cursor: Option<String>,
}
#[derive(Deserialize)]
struct GqlNodes<T> {
    nodes: Vec<T>,
}
#[derive(Deserialize)]
struct GqlCount {
    #[serde(rename = "totalCount")]
    total_count: u64,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GqlRepoName {
    name_with_owner: String,
}
#[derive(Deserialize)]
struct GqlRef {
    number: u64,
    repository: GqlRepoName,
}
#[derive(Deserialize)]
struct GqlName {
    name: String,
}
#[derive(Deserialize)]
struct GqlSummary {
    total: u64,
    completed: u64,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GqlIssue {
    number: u64,
    title: String,
    url: String,
    state: String,
    updated_at: String,
    created_at: String,
    issue_type: Option<GqlName>,
    comments: GqlCount,
    labels: GqlNodes<RawLabel>,
    assignees: GqlNodes<RawUser>,
    parent: Option<GqlRef>,
    sub_issues_summary: Option<GqlSummary>,
    blocked_by: GqlNodes<GqlRef>,
}

/// GraphQL issues, references to other repositories dropped.
fn issues_of_gql(slug: &str, raw: Vec<GqlIssue>) -> Vec<GithubIssue> {
    let same = |r: &GqlRef| r.repository.name_with_owner.eq_ignore_ascii_case(slug);
    raw.into_iter()
        .map(|i| {
            let summary = i.sub_issues_summary.unwrap_or(GqlSummary { total: 0, completed: 0 });
            GithubIssue {
                number: i.number,
                title: i.title,
                url: i.url,
                closed: i.state == "CLOSED",
                labels: i.labels.nodes.into_iter().map(IssueLabel::from).collect(),
                assignees: i.assignees.nodes.into_iter().map(|u| u.login).collect(),
                comments: i.comments.total_count,
                updated_at: i.updated_at,
                parent: i.parent.filter(|p| same(p)).map(|p| p.number),
                blocked_by: i.blocked_by.nodes.iter().filter(|b| same(b)).map(|b| b.number).collect(),
                sub_total: summary.total,
                sub_done: summary.completed,
                issue_type: i.issue_type.map(|t| t.name),
                created_at: i.created_at,
            }
        })
        .collect()
}

/// The board with the login: open issues (up to OPEN_PAGES pages) and the 100
/// most recently updated closed ones, with parent, sub-issues and dependencies.
async fn board_with_login(api: &Api) -> Result<Vec<GithubIssue>, String> {
    let page = |state: &'static str, after: Option<String>| async move {
        let variables = serde_json::json!({ "states": [state], "after": after });
        api.query::<GqlRepo>(QUERY, variables).await.map(|r| r.issues)
    };
    let mut raw = Vec::new();
    let mut after: Option<String> = None;
    for _ in 0..OPEN_PAGES {
        let open = page("OPEN", after).await?;
        raw.extend(open.nodes);
        if !open.page_info.has_next_page {
            break;
        }
        after = open.page_info.end_cursor;
    }
    raw.extend(page("CLOSED", None).await?.nodes);
    Ok(issues_of_gql(&api.slug, raw))
}

/// Open issues, then recently closed ones, each most recently updated first;
/// pull requests are dropped. Errors are stable codes the frontend localises:
/// github.err.{no_repo, no_github_remote, not_found, forbidden, unauthorized,
/// gh_unauthorized, rate_limited, network}.
#[cfg_attr(feature = "tauri", tauri::command)]
pub async fn git_github_issues(path: String) -> Result<GithubIssues, String> {
    let api = Api::open(path).await?;
    let relations = api.has_login();
    let issues = if relations { board_with_login(&api).await? } else { board_public(&api).await? };
    Ok(GithubIssues { repo: api.slug, issues, relations })
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IssueComment {
    pub author: String,
    pub body: String,
    pub created_at: String,
}

/// What the issue dialog reads: description and the latest comments.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GithubIssueDetail {
    pub number: u64,
    pub author: String,
    pub created_at: String,
    /// Markdown as written on GitHub.
    pub body: String,
    pub comments: Vec<IssueComment>,
}

#[derive(Deserialize)]
struct RawDetail {
    number: u64,
    #[serde(default)]
    body: Option<String>,
    user: Option<RawUser>,
    #[serde(default)]
    created_at: String,
    /// How many there are, to find the page with the latest.
    #[serde(default)]
    comments: u64,
}
#[derive(Deserialize)]
struct RawComment {
    #[serde(default)]
    body: Option<String>,
    user: Option<RawUser>,
    #[serde(default)]
    created_at: String,
}

/// Comments read for the dialog: the most recent ones, oldest first.
const COMMENTS_PER_PAGE: u64 = 50;

/// Pages to read for `total` comments. GitHub sorts them oldest first, so the
/// recent ones are on the last page, which may hold very few: take two.
fn comment_pages(total: u64) -> std::ops::RangeInclusive<u64> {
    let last = total.div_ceil(COMMENTS_PER_PAGE).max(1);
    last.saturating_sub(1).max(1)..=last
}

/// One issue's description and latest comments, for the Tracker's issue dialog.
/// Read only when the user opens the issue.
#[cfg_attr(feature = "tauri", tauri::command)]
pub async fn git_github_issue(path: String, number: u64) -> Result<GithubIssueDetail, String> {
    let api = Api::open(path).await?;
    let issue: RawDetail = api.get(&format!("issues/{number}")).await?;
    let mut comments: Vec<RawComment> = Vec::new();
    if issue.comments > 0 {
        for page in comment_pages(issue.comments) {
            let url = format!("issues/{number}/comments?per_page={COMMENTS_PER_PAGE}&page={page}");
            comments.extend(api.get::<Vec<RawComment>>(&url).await?);
        }
    }
    let login = |u: Option<RawUser>| u.map(|u| u.login).unwrap_or_default();
    Ok(GithubIssueDetail {
        number: issue.number,
        author: login(issue.user),
        created_at: issue.created_at,
        body: issue.body.unwrap_or_default(),
        comments: comments
            .into_iter()
            .map(|c| IssueComment {
                author: login(c.user),
                body: c.body.unwrap_or_default(),
                created_at: c.created_at,
            })
            .collect(),
    })
}

/// What the issue dialog's pickers offer: labels, issue types and people who
/// can be assigned (the first 100 of each).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoChoices {
    pub labels: Vec<IssueLabel>,
    /// Empty when the owner does not use issue types.
    pub types: Vec<String>,
    pub people: Vec<String>,
}

const CHOICES_QUERY: &str = "query($owner:String!,$name:String!){repository(owner:$owner,name:$name){labels(first:100,orderBy:{field:NAME,direction:ASC}){nodes{name color}} issueTypes(first:50){nodes{name}} assignableUsers(first:100){nodes{login}}}}";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GqlChoices {
    labels: Option<GqlNodes<RawLabel>>,
    issue_types: Option<GqlNodes<GqlName>>,
    assignable_users: Option<GqlNodes<RawUser>>,
}

fn choices_of(raw: GqlChoices) -> RepoChoices {
    fn nodes<T>(list: Option<GqlNodes<T>>) -> Vec<T> {
        list.map(|l| l.nodes).unwrap_or_default()
    }
    RepoChoices {
        labels: nodes(raw.labels).into_iter().map(IssueLabel::from).collect(),
        types: nodes(raw.issue_types).into_iter().map(|t| t.name).collect(),
        people: nodes(raw.assignable_users).into_iter().map(|u| u.login).collect(),
    }
}

/// Read when the user opens a picker in the issue dialog. Needs the gh login,
/// like every edit.
#[cfg_attr(feature = "tauri", tauri::command)]
pub async fn git_github_choices(path: String) -> Result<RepoChoices, String> {
    let api = Api::open_to_edit(path).await?;
    api.query(CHOICES_QUERY, serde_json::json!({})).await.map(choices_of)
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

    #[test]
    fn graphql_issues_keep_same_repo_relations_only() {
        let raw: Vec<GqlIssue> = serde_json::from_str(
            r#"[{"number": 7, "title": "Costs", "url": "https://github.com/o/r/issues/7", "state": "OPEN",
                 "updatedAt": "2026-12-14T10:00:00Z", "createdAt": "2026-12-01T10:00:00Z",
                 "issueType": {"name": "Feature"}, "comments": {"totalCount": 2},
                 "labels": {"nodes": [{"name": "x", "color": "ffffff"}]}, "assignees": {"nodes": []},
                 "parent": {"number": 1, "repository": {"nameWithOwner": "O/R"}},
                 "subIssuesSummary": {"total": 3, "completed": 1},
                 "blockedBy": {"nodes": [{"number": 2, "repository": {"nameWithOwner": "o/r"}},
                                         {"number": 9, "repository": {"nameWithOwner": "other/repo"}}]}},
                {"number": 8, "title": "Done", "url": "u", "state": "CLOSED", "updatedAt": "", "createdAt": "", "issueType": null,
                 "comments": {"totalCount": 0}, "labels": {"nodes": []}, "assignees": {"nodes": []},
                 "parent": {"number": 3, "repository": {"nameWithOwner": "other/repo"}},
                 "subIssuesSummary": null, "blockedBy": {"nodes": []}}]"#,
        )
        .unwrap();
        let out = issues_of_gql("o/r", raw);
        assert_eq!(out[0].parent, Some(1));
        assert_eq!(out[0].blocked_by, vec![2]);
        assert_eq!(out[0].issue_type.as_deref(), Some("Feature"));
        assert_eq!(out[1].issue_type, None);
        assert_eq!((out[0].sub_total, out[0].sub_done, out[0].comments), (3, 1, 2));
        assert!(out[1].closed);
        assert_eq!(out[1].parent, None);
    }

    #[test]
    fn the_latest_comments_are_on_the_last_pages() {
        assert_eq!(comment_pages(50), 1..=1);
        assert_eq!(comment_pages(51), 1..=2);
        assert_eq!(comment_pages(170), 3..=4);
    }

    #[test]
    fn choices_survive_an_owner_without_issue_types() {
        let raw: GqlChoices = serde_json::from_str(
            r#"{"labels":{"nodes":[{"name":"bug","color":"d73a4a"}]},"issueTypes":null,"assignableUsers":{"nodes":[{"login":"me"}]}}"#,
        )
        .unwrap();
        let out = choices_of(raw);
        assert_eq!(out.labels[0].name, "bug");
        assert!(out.types.is_empty());
        assert_eq!(out.people, vec!["me".to_string()]);
    }
}
