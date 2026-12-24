//! What the Tracker changes on GitHub, as the user (gh login). Desktop only and
//! only on an explicit action in the issue dialog. Error codes are those of
//! `read`, plus github.err.{needs_gh, invalid, empty_title, empty_comment}.

use reqwest::Method;
use serde::{Deserialize, Serialize};

use super::api::Api;

/// What the issue dialog may change. `None` leaves a field as it is.
#[derive(Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IssueUpdate {
    pub title: Option<String>,
    pub body: Option<String>,
    /// "open" or "closed".
    pub state: Option<String>,
    /// The full new set of label names.
    pub labels: Option<Vec<String>>,
    /// The full new set of assignee logins.
    pub assignees: Option<Vec<String>>,
    /// GitHub issue type by name; an empty string removes it.
    pub issue_type: Option<String>,
}

/// Body of the PATCH: only the fields that change, state checked.
fn update_body(update: &IssueUpdate) -> Result<serde_json::Value, String> {
    let mut body = serde_json::Map::new();
    if let Some(title) = &update.title {
        let title = title.trim();
        if title.is_empty() {
            return Err("github.err.empty_title".into());
        }
        body.insert("title".into(), title.into());
    }
    if let Some(text) = &update.body {
        body.insert("body".into(), text.as_str().into());
    }
    if let Some(state) = &update.state {
        if state != "open" && state != "closed" {
            return Err("github.err.invalid".into());
        }
        body.insert("state".into(), state.as_str().into());
    }
    if let Some(labels) = &update.labels {
        body.insert("labels".into(), serde_json::json!(labels));
    }
    if let Some(assignees) = &update.assignees {
        body.insert("assignees".into(), serde_json::json!(assignees));
    }
    if let Some(kind) = &update.issue_type {
        let value = (!kind.is_empty()).then_some(kind.as_str());
        body.insert("type".into(), serde_json::json!(value));
    }
    Ok(serde_json::Value::Object(body))
}

/// Change an issue's title, description, state, labels, people or type.
#[cfg_attr(feature = "tauri", tauri::command)]
pub async fn git_github_issue_update(path: String, number: u64, update: IssueUpdate) -> Result<(), String> {
    let body = update_body(&update)?;
    let api = Api::open_to_edit(path).await?;
    api.write(Method::PATCH, &format!("issues/{number}"), &body).await
}

/// An issue to open, as the Tracker's dialog describes it.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct NewIssue {
    pub title: String,
    pub body: String,
    pub labels: Vec<String>,
    pub assignees: Vec<String>,
    /// GitHub issue type by name.
    pub issue_type: Option<String>,
    pub parent: Option<u64>,
    pub blocked_by: Vec<u64>,
}

#[derive(Debug, Serialize)]
pub struct CreatedIssue {
    pub number: u64,
    /// False when the issue exists but its parent or a dependency was refused.
    /// Not an error: trying again would open the issue twice.
    pub linked: bool,
}

fn create_body(issue: &NewIssue) -> Result<serde_json::Value, String> {
    let title = issue.title.trim();
    if title.is_empty() {
        return Err("github.err.empty_title".into());
    }
    let mut body = serde_json::json!({
        "title": title,
        "body": issue.body,
        "labels": issue.labels,
        "assignees": issue.assignees,
    });
    if let Some(kind) = issue.issue_type.as_deref().filter(|k| !k.is_empty()) {
        body["type"] = kind.into();
    }
    Ok(body)
}

/// Open an issue, then set its parent and what it waits on.
#[cfg_attr(feature = "tauri", tauri::command)]
pub async fn git_github_issue_create(path: String, issue: NewIssue) -> Result<CreatedIssue, String> {
    #[derive(Deserialize)]
    struct Created {
        number: u64,
    }
    let body = create_body(&issue)?;
    let api = Api::open_to_edit(path).await?;
    let Created { number } = api.create("issues", &body).await?;
    let parent = issue.parent.map(|other| RelationChange { kind: RelationKind::SetParent, other });
    let blockers = issue.blocked_by.iter().map(|&other| RelationChange { kind: RelationKind::AddBlocker, other });
    let mut linked = true;
    for change in parent.into_iter().chain(blockers) {
        linked &= relate(&api, number, change).await.is_ok();
    }
    Ok(CreatedIssue { number, linked })
}

/// Add a comment to an issue.
#[cfg_attr(feature = "tauri", tauri::command)]
pub async fn git_github_issue_comment(path: String, number: u64, body: String) -> Result<(), String> {
    if body.trim().is_empty() {
        return Err("github.err.empty_comment".into());
    }
    let api = Api::open_to_edit(path).await?;
    let body = serde_json::json!({ "body": body });
    api.write(Method::POST, &format!("issues/{number}/comments"), &body).await
}

/// One change to how an issue relates to `other`, of the same repository.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
pub struct RelationChange {
    pub kind: RelationKind,
    pub other: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RelationKind {
    /// `other` becomes the parent, replacing the current one if any.
    SetParent,
    RemoveParent,
    /// The issue waits on `other`.
    AddBlocker,
    RemoveBlocker,
}

impl RelationKind {
    /// Mutation over `$issue` and `$other` (node ids).
    fn mutation(self) -> &'static str {
        match self {
            Self::SetParent => "mutation($issue:ID!,$other:ID!){addSubIssue(input:{issueId:$other,subIssueId:$issue,replaceParent:true}){clientMutationId}}",
            Self::RemoveParent => "mutation($issue:ID!,$other:ID!){removeSubIssue(input:{issueId:$other,subIssueId:$issue}){clientMutationId}}",
            Self::AddBlocker => "mutation($issue:ID!,$other:ID!){addBlockedBy(input:{issueId:$issue,blockingIssueId:$other}){clientMutationId}}",
            Self::RemoveBlocker => "mutation($issue:ID!,$other:ID!){removeBlockedBy(input:{issueId:$issue,blockingIssueId:$other}){clientMutationId}}",
        }
    }
}

const IDS_QUERY: &str = "query($owner:String!,$name:String!,$issue:Int!,$other:Int!){repository(owner:$owner,name:$name){issue:issue(number:$issue){id} other:issue(number:$other){id}}}";

#[derive(Deserialize)]
struct Ids {
    issue: NodeId,
    other: NodeId,
}
#[derive(Deserialize)]
struct NodeId {
    id: String,
}

/// Set or remove an issue's parent, or something it waits on.
#[cfg_attr(feature = "tauri", tauri::command)]
pub async fn git_github_issue_relation(path: String, number: u64, change: RelationChange) -> Result<(), String> {
    if change.other == number {
        return Err("github.err.invalid".into());
    }
    relate(&Api::open_to_edit(path).await?, number, change).await
}

async fn relate(api: &Api, number: u64, change: RelationChange) -> Result<(), String> {
    let ids: Ids = api
        .query(IDS_QUERY, serde_json::json!({ "issue": number, "other": change.other }))
        .await?;
    api.mutate(
        change.kind.mutation(),
        serde_json::json!({ "issue": ids.issue.id, "other": ids.other.id }),
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn updates_send_only_what_changes() {
        let body = update_body(&IssueUpdate { state: Some("closed".into()), ..Default::default() }).unwrap();
        assert_eq!(body, serde_json::json!({ "state": "closed" }));
        let body = update_body(&IssueUpdate {
            title: Some("  New title ".into()),
            labels: Some(vec!["bug".into()]),
            ..Default::default()
        })
        .unwrap();
        assert_eq!(body, serde_json::json!({ "title": "New title", "labels": ["bug"] }));
        assert_eq!(
            update_body(&IssueUpdate { title: Some("  ".into()), ..Default::default() }).unwrap_err(),
            "github.err.empty_title"
        );
        assert!(update_body(&IssueUpdate { state: Some("deleted".into()), ..Default::default() }).is_err());
    }

    #[test]
    fn a_new_issue_needs_a_title_and_sends_a_type_only_when_chosen() {
        let parse = |s: &str| create_body(&serde_json::from_str::<NewIssue>(s).unwrap());
        assert_eq!(parse(r#"{"title":"  "}"#).unwrap_err(), "github.err.empty_title");
        assert_eq!(
            parse(r#"{"title":" Crash ","issueType":""}"#).unwrap(),
            serde_json::json!({ "title": "Crash", "body": "", "labels": [], "assignees": [] })
        );
        let full = parse(r#"{"title":"Crash","body":"x","labels":["bug"],"issueType":"Bug","parent":1,"blockedBy":[2]}"#).unwrap();
        // Parent and dependencies are separate requests.
        assert_eq!(full, serde_json::json!({ "title": "Crash", "body": "x", "labels": ["bug"], "assignees": [], "type": "Bug" }));
    }

    #[test]
    fn people_and_type_are_sent_and_an_empty_type_removes_it() {
        let body = update_body(&IssueUpdate {
            assignees: Some(vec![]),
            issue_type: Some("Bug".into()),
            ..Default::default()
        })
        .unwrap();
        assert_eq!(body, serde_json::json!({ "assignees": [], "type": "Bug" }));
        let body = update_body(&IssueUpdate { issue_type: Some(String::new()), ..Default::default() }).unwrap();
        assert_eq!(body, serde_json::json!({ "type": null }));
    }

    #[test]
    fn relation_changes_parse_and_point_the_right_way() {
        let parse = |s: &str| serde_json::from_str::<RelationChange>(s).unwrap();
        let parent = parse(r#"{"kind":"setParent","other":1}"#);
        assert_eq!((parent.kind, parent.other), (RelationKind::SetParent, 1));
        // The parent is the issue that receives the sub-issue.
        assert!(parent.kind.mutation().contains("issueId:$other,subIssueId:$issue"));
        let blocker = parse(r#"{"kind":"addBlocker","other":4}"#);
        assert!(blocker.kind.mutation().contains("issueId:$issue,blockingIssueId:$other"));
    }
}
