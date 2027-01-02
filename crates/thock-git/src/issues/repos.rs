//! The repositories the user can clone: the "Add project" window lists them.

use serde::{Deserialize, Serialize};

use super::api::Api;

/// The last pushed first; the window searches inside these, and the link of
/// any other can be pasted.
const QUERY: &str = "query{viewer{repositories(first:100,orderBy:{field:PUSHED_AT,direction:DESC},\
affiliations:[OWNER,COLLABORATOR,ORGANIZATION_MEMBER],ownerAffiliations:[OWNER,COLLABORATOR,ORGANIZATION_MEMBER])\
{nodes{name description isPrivate pushedAt owner{login}}}}}";

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GithubRepo {
    pub owner: String,
    pub name: String,
    pub description: Option<String>,
    pub private: bool,
    /// Of the last push, as GitHub writes it; absent in an empty repository.
    pub updated_at: Option<String>,
}

#[derive(Deserialize)]
struct Raw {
    viewer: RawViewer,
}
#[derive(Deserialize)]
struct RawViewer {
    repositories: RawList,
}
#[derive(Deserialize)]
struct RawList {
    /// Values, not types: GitHub puts a null where it may not show one.
    nodes: Vec<serde_json::Value>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawRepo {
    name: String,
    description: Option<String>,
    is_private: bool,
    pushed_at: Option<String>,
    owner: RawOwner,
}
#[derive(Deserialize)]
struct RawOwner {
    login: String,
}

fn repos_of(raw: Raw) -> Vec<GithubRepo> {
    raw.viewer
        .repositories
        .nodes
        .into_iter()
        .filter_map(|node| serde_json::from_value::<RawRepo>(node).ok())
        .map(|r| GithubRepo {
            owner: r.owner.login,
            name: r.name,
            description: r.description.filter(|d| !d.trim().is_empty()),
            private: r.is_private,
            updated_at: r.pushed_at,
        })
        .collect()
}

/// Needs the gh login the user allowed; asked for when "Add project" is open.
#[cfg_attr(feature = "tauri", tauri::command)]
pub async fn github_repos() -> Result<Vec<GithubRepo>, String> {
    let api = Api::account().await?;
    api.query_shown(QUERY, serde_json::json!({})).await.map(repos_of)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn what_github_keeps_back_leaves_the_rest() {
        let raw = json!({ "viewer": { "repositories": { "nodes": [
            null,
            { "name": "shop", "description": " ", "isPrivate": true, "pushedAt": "2026-01-02T00:00:00Z", "owner": { "login": "acme" } },
            { "name": "new", "description": "Just made", "isPrivate": false, "pushedAt": null, "owner": { "login": "me" } },
        ] } } });
        let got = repos_of(serde_json::from_value(raw).unwrap());
        assert_eq!(got.len(), 2);
        assert_eq!((got[0].owner.as_str(), got[0].private, &got[0].description), ("acme", true, &None));
        assert_eq!((got[1].description.as_deref(), &got[1].updated_at), (Some("Just made"), &None));
    }
}
