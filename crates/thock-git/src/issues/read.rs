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
    /// Open issues the repository has, when GitHub says (GraphQL, with the
    /// login). The REST API without credentials does not count them.
    pub open_total: Option<u64>,
    /// Some open issues were not read: the board holds the most recently
    /// updated ones only, and may point at issues it does not have.
    pub open_partial: bool,
    /// Asking for more pages would read more open issues (`open_partial` and
    /// fewer than `MAX_OPEN_PAGES` asked).
    pub open_more: bool,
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

/// Open issues per page, with and without the login.
const PER_PAGE: usize = 100;
/// Pages of open issues read when the caller does not say (the Tracker's
/// first load; its "Load more" asks for this many more each time).
const OPEN_PAGES: u32 = 3;
/// The most pages one read goes through: every refresh rereads them all, one
/// request each, and GitHub search finds the rest.
const MAX_OPEN_PAGES: u32 = 20;

/// Pages of open issues to read for `asked`: the default when absent, at least
/// one, at most `MAX_OPEN_PAGES`.
fn open_pages(asked: Option<u32>) -> u32 {
    asked.unwrap_or(OPEN_PAGES).clamp(1, MAX_OPEN_PAGES)
}

/// One page of open issues and where the next one starts (`None`: the last).
struct Page<T> {
    items: Vec<T>,
    /// How many there are in all, when the API says.
    total: Option<u64>,
    next: Option<String>,
}

/// Open issues read so far.
struct OpenIssues<T> {
    items: Vec<T>,
    total: Option<u64>,
    /// GitHub has more than were read.
    partial: bool,
}

/// Reads up to `pages` pages through `fetch`, each from where the last one
/// ended, and stops early at the last page.
async fn read_pages<T, F, Fut>(pages: u32, mut fetch: F) -> Result<OpenIssues<T>, String>
where
    F: FnMut(Option<String>) -> Fut,
    Fut: std::future::Future<Output = Result<Page<T>, String>>,
{
    let mut read = OpenIssues { items: Vec::new(), total: None, partial: false };
    let mut after: Option<String> = None;
    for _ in 0..pages {
        let page = fetch(after.take()).await?;
        read.items.extend(page.items);
        read.total = page.total.or(read.total);
        match page.next {
            Some(next) => after = Some(next),
            None => return Ok(read),
        }
    }
    read.partial = true;
    Ok(read)
}

/// The board: issues, the count of open ones and whether some were left out.
struct Board {
    issues: Vec<GithubIssue>,
    open_total: Option<u64>,
    open_partial: bool,
}

/// The board without a login: `pages` pages of open issues and one of closed
/// ones, most recently updated first. A full page means there may be more (the
/// REST API gives no count; it mixes in pull requests, so it is counted before
/// they are dropped).
async fn board_public(api: &Api, pages: u32) -> Result<Board, String> {
    let open = read_pages(pages, |after: Option<String>| async move {
        let page: u32 = after.as_deref().and_then(|a| a.parse().ok()).unwrap_or(1);
        let raw: Vec<RawIssue> = api.get(&format!("issues?sort=updated&state=open&per_page={PER_PAGE}&page={page}")).await?;
        let next = (raw.len() == PER_PAGE).then(|| (page + 1).to_string());
        Ok::<Page<GithubIssue>, String>(Page { items: issues_of(raw), total: None, next })
    })
    .await?;
    let mut issues = open.items;
    issues.extend(issues_of(api.get("issues?sort=updated&state=closed&per_page=50").await?));
    Ok(Board { issues, open_total: None, open_partial: open.partial })
}

/// What every query reads of an issue. Labels, assignees and blockers are read
/// in full (GitHub allows 100, 10 and 50): edits send back the whole set, so
/// one left out would be removed.
const ISSUE_FIELDS: &str = "number title url state updatedAt createdAt issueType{name} comments{totalCount} labels(first:100){nodes{name color}} assignees(first:20){nodes{login}} parent{number repository{nameWithOwner}} subIssuesSummary{total completed} blockedBy(first:50){nodes{number repository{nameWithOwner}}}";

/// The board's query: one page of issues in one state, with how many there are.
fn board_query() -> String {
    "query($owner:String!,$name:String!,$after:String,$states:[IssueState!]){repository(owner:$owner,name:$name){issues(first:100,after:$after,states:$states,orderBy:{field:UPDATED_AT,direction:DESC}){totalCount pageInfo{hasNextPage endCursor} nodes{FIELDS}}}}"
        .replace("FIELDS", ISSUE_FIELDS)
}

#[derive(Deserialize)]
struct GqlRepo {
    issues: GqlIssues,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GqlIssues {
    total_count: u64,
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

/// A GraphQL page as `read_pages` takes it.
fn page_of(issues: GqlIssues) -> Page<GqlIssue> {
    let next = if issues.page_info.has_next_page { issues.page_info.end_cursor } else { None };
    Page { items: issues.nodes, total: Some(issues.total_count), next }
}

/// The board with the login: open issues (`pages` pages) and the 100 most
/// recently updated closed ones, with parent, sub-issues and dependencies.
async fn board_with_login(api: &Api, pages: u32) -> Result<Board, String> {
    let query = board_query();
    let query = query.as_str();
    let page = |state: &'static str, after: Option<String>| async move {
        let variables = serde_json::json!({ "states": [state], "after": after });
        api.query::<GqlRepo>(query, variables).await.map(|r| page_of(r.issues))
    };
    let open = read_pages(pages, |after| page("OPEN", after)).await?;
    let mut raw = open.items;
    raw.extend(page("CLOSED", None).await?.items);
    Ok(Board { issues: issues_of_gql(&api.slug, raw), open_total: open.total, open_partial: open.partial })
}

/// Open issues, then recently closed ones, each most recently updated first;
/// pull requests are dropped. `pages` is how many pages of 100 open issues to
/// read (default 3, at most 20): the Tracker's "Load more" asks for more, and
/// keeps asking for as many on every refresh. Errors are stable codes the
/// frontend localises: github.err.{no_repo, no_github_remote, not_found,
/// forbidden, unauthorized, gh_unauthorized, rate_limited, network}.
#[cfg_attr(feature = "tauri", tauri::command)]
pub async fn git_github_issues(path: String, pages: Option<u32>) -> Result<GithubIssues, String> {
    let api = Api::open(path).await?;
    let relations = api.has_login();
    let pages = open_pages(pages);
    let board = if relations { board_with_login(&api, pages).await? } else { board_public(&api, pages).await? };
    Ok(GithubIssues {
        repo: api.slug,
        issues: board.issues,
        relations,
        open_total: board.open_total,
        open_partial: board.open_partial,
        open_more: board.open_partial && pages < MAX_OPEN_PAGES,
    })
}

/// What a GitHub search runs for the text typed in the Tracker.
#[derive(Debug, PartialEq, Eq)]
enum Search {
    /// `#12` or `12`: that issue.
    Number(u64),
    /// Anything else: GitHub's search over this repository's issues.
    Text(String),
}

/// Longest text sent to GitHub's search (it refuses queries over 256 characters).
const SEARCH_CHARS: usize = 200;

/// `None` for empty text. The repository and `is:issue` come first, so the
/// search stays inside it (results from elsewhere are dropped anyway).
fn search_of(slug: &str, text: &str) -> Option<Search> {
    let text = text.trim();
    if text.is_empty() {
        return None;
    }
    if let Some(number) = text.strip_prefix('#').unwrap_or(text).parse::<u64>().ok() {
        return Some(Search::Number(number));
    }
    let text: String = text.chars().take(SEARCH_CHARS).collect();
    Some(Search::Text(format!("repo:{slug} is:issue {text}")))
}

/// Issues GitHub's search found that belong to `slug`; anything else it
/// returns (another repository, an empty node) is dropped.
fn found_of(slug: &str, nodes: Vec<serde_json::Value>) -> Vec<GithubIssue> {
    let raw = nodes
        .into_iter()
        .filter(|n| n["repository"]["nameWithOwner"].as_str().is_some_and(|r| r.eq_ignore_ascii_case(slug)))
        .filter_map(|n| serde_json::from_value::<GqlIssue>(n).ok())
        .collect();
    issues_of_gql(slug, raw)
}

/// Results of one GitHub search.
const SEARCH_RESULTS: u32 = 50;

fn search_query() -> String {
    "query($q:String!,$first:Int!){search(query:$q,type:ISSUE,first:$first){nodes{... on Issue{repository{nameWithOwner} FIELDS}}}}"
        .replace("FIELDS", ISSUE_FIELDS)
}

fn number_query() -> String {
    "query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){issue(number:$number){FIELDS}}}"
        .replace("FIELDS", ISSUE_FIELDS)
}

#[derive(Deserialize)]
struct GqlSearch {
    search: GqlNodes<serde_json::Value>,
}
#[derive(Deserialize)]
struct GqlOne {
    issue: Option<GqlIssue>,
}

/// Issues of the repository that GitHub finds for `text`, also those the board
/// did not load (titles and descriptions are searched; `#12` reads issue 12).
/// Run only when the user asks, after the loaded issues matched nothing. Needs
/// the gh login: GitHub's GraphQL API only answers with one.
#[cfg_attr(feature = "tauri", tauri::command)]
pub async fn git_github_issue_search(path: String, text: String) -> Result<Vec<GithubIssue>, String> {
    let api = Api::open(path).await?;
    if !api.has_login() {
        return Err("github.err.needs_gh".into());
    }
    match search_of(&api.slug, &text) {
        None => Ok(Vec::new()),
        Some(Search::Number(number)) => {
            let variables = serde_json::json!({ "number": number });
            match api.query::<GqlOne>(&number_query(), variables).await {
                Ok(one) => Ok(issues_of_gql(&api.slug, one.issue.into_iter().collect())),
                // A pull request, or no such number.
                Err(code) if code == "github.err.not_found" => Ok(Vec::new()),
                Err(code) => Err(code),
            }
        }
        Some(Search::Text(q)) => {
            let variables = serde_json::json!({ "q": q, "first": SEARCH_RESULTS });
            let found = api.query_root::<GqlSearch>(&search_query(), variables).await?;
            Ok(found_of(&api.slug, found.search.nodes))
        }
    }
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

    /// `count` open issues served `PER_PAGE` at a time, the cursor being the
    /// page's index; records the cursors it was asked for.
    async fn read_repo(count: usize, pages: u32) -> (OpenIssues<usize>, Vec<Option<String>>) {
        let mut asked = Vec::new();
        let read = read_pages(pages, |after: Option<String>| {
            asked.push(after.clone());
            let start: usize = after.map_or(0, |a| a.parse().unwrap());
            let end = (start + PER_PAGE).min(count);
            let next = (end < count).then(|| end.to_string());
            std::future::ready(Ok::<_, String>(Page { items: (start..end).collect(), total: Some(count as u64), next }))
        })
        .await
        .unwrap();
        (read, asked)
    }

    // Issue #81: a repository with more than 300 open issues lost the rest
    // without saying so.
    #[tokio::test]
    async fn a_board_cut_short_says_so_and_how_many_there_are() {
        let (read, asked) = read_repo(1234, open_pages(None)).await;
        assert_eq!(read.items.len(), 300);
        assert!(read.partial);
        assert_eq!(read.total, Some(1234));
        assert_eq!(asked, vec![None, Some("100".into()), Some("200".into())]);
    }

    #[tokio::test]
    async fn more_pages_read_on_from_where_the_last_ended_and_stop_at_the_end() {
        let (read, asked) = read_repo(450, 6).await;
        assert_eq!(read.items, (0..450).collect::<Vec<_>>());
        assert!(!read.partial);
        assert_eq!(asked.len(), 5);
        // Exactly full pages: the last one says there is no next.
        let (read, asked) = read_repo(300, 3).await;
        assert!(!read.partial);
        assert_eq!(asked.len(), 3);
        let (read, _) = read_repo(0, 3).await;
        assert!(read.items.is_empty() && !read.partial);
    }

    #[test]
    fn pages_asked_are_bounded() {
        assert_eq!(open_pages(None), 3);
        assert_eq!(open_pages(Some(0)), 1);
        assert_eq!(open_pages(Some(6)), 6);
        assert_eq!(open_pages(Some(1_000)), MAX_OPEN_PAGES);
    }

    #[test]
    fn a_graphql_page_carries_the_total_and_the_cursor() {
        let raw: GqlIssues = serde_json::from_str(
            r#"{"totalCount": 812, "pageInfo": {"hasNextPage": true, "endCursor": "abc"}, "nodes": []}"#,
        )
        .unwrap();
        let page = page_of(raw);
        assert_eq!((page.total, page.next.as_deref()), (Some(812), Some("abc")));
        let last: GqlIssues = serde_json::from_str(
            r#"{"totalCount": 3, "pageInfo": {"hasNextPage": false, "endCursor": "abc"}, "nodes": []}"#,
        )
        .unwrap();
        assert_eq!(page_of(last).next, None);
    }

    #[test]
    fn queries_are_well_formed() {
        for query in [board_query(), search_query(), number_query()] {
            assert_eq!(query.matches('{').count(), query.matches('}').count(), "{query}");
            assert!(query.contains("blockedBy(first:50)") && !query.contains("FIELDS"), "{query}");
        }
        assert!(board_query().contains("totalCount pageInfo"));
    }

    #[test]
    fn a_number_reads_that_issue_and_text_searches_this_repository() {
        assert_eq!(search_of("o/r", "  "), None);
        assert_eq!(search_of("o/r", "#812"), Some(Search::Number(812)));
        assert_eq!(search_of("o/r", " 812 "), Some(Search::Number(812)));
        assert_eq!(search_of("o/r", "cost counter"), Some(Search::Text("repo:o/r is:issue cost counter".into())));
        let long = "é".repeat(300);
        let Some(Search::Text(q)) = search_of("o/r", &long) else { panic!("text search") };
        assert_eq!(q.chars().count(), "repo:o/r is:issue ".len() + SEARCH_CHARS);
    }

    #[test]
    fn search_results_from_elsewhere_are_dropped() {
        let issue = |repo: &str, number: u64| {
            serde_json::json!({"repository": {"nameWithOwner": repo}, "number": number, "title": "t", "url": "u",
                "state": "OPEN", "updatedAt": "", "createdAt": "", "issueType": null, "comments": {"totalCount": 0},
                "labels": {"nodes": []}, "assignees": {"nodes": []}, "parent": null, "subIssuesSummary": null,
                "blockedBy": {"nodes": []}})
        };
        let nodes = vec![issue("O/R", 900), issue("other/repo", 901), serde_json::json!({})];
        let found = found_of("o/r", nodes);
        assert_eq!(found.iter().map(|i| i.number).collect::<Vec<_>>(), vec![900]);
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
