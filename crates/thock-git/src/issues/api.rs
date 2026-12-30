//! How the Tracker talks to GitHub: which repository, with which login, and
//! what each failure is called. Every request of `read`, `edit` and `mine` goes through
//! here, so errors mean the same thing everywhere.

use git2::Repository;
use serde::{de::DeserializeOwned, Deserialize};

const REST: &str = "https://api.github.com";
const GRAPHQL: &str = "https://api.github.com/graphql";

/// One repository, reached with the gh login when there is one; or the login
/// alone (`account`).
pub(super) struct Api {
    client: reqwest::Client,
    /// `owner/repo`; empty for `account`, whose searches name no repository.
    pub slug: String,
    token: Option<String>,
}

impl Api {
    /// The GitHub repository of `path`, with the gh login if the user allowed it.
    pub async fn open(path: String) -> Result<Self, String> {
        let slug = thock_core::process::runtime_handle()
            .spawn_blocking(move || origin_slug(&path))
            .await
            .map_err(|_| "github.err.no_repo".to_string())??;
        Self::with_slug(slug).await
    }

    /// The gh login without a repository, for what concerns the user anywhere.
    pub async fn account() -> Result<Self, String> {
        Self::with_slug(String::new()).await?.needs_login()
    }

    async fn with_slug(slug: String) -> Result<Self, String> {
        let client = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(15))
            .user_agent("thock")
            .build()
            .map_err(|_| "github.err.network".to_string())?;
        Ok(Self { client, slug, token: crate::gh_login::token().await })
    }

    fn needs_login(self) -> Result<Self, String> {
        if self.token.is_none() {
            return Err("github.err.needs_gh".into());
        }
        Ok(self)
    }

    /// Same, for edits: GitHub accepts no change without a login.
    pub async fn open_to_edit(path: String) -> Result<Self, String> {
        Self::open(path).await?.needs_login()
    }

    pub fn has_login(&self) -> bool {
        self.token.is_some()
    }

    /// A REST request under `/repos/{slug}`.
    fn request(&self, method: reqwest::Method, path: &str) -> reqwest::RequestBuilder {
        let request = self
            .client
            .request(method, format!("{REST}/repos/{}/{path}", self.slug))
            .header("Accept", "application/vnd.github+json");
        self.authorized(request)
    }

    fn authorized(&self, request: reqwest::RequestBuilder) -> reqwest::RequestBuilder {
        match &self.token {
            Some(token) => request.bearer_auth(token),
            None => request,
        }
    }

    async fn send(&self, request: reqwest::RequestBuilder) -> Result<reqwest::Response, String> {
        let response = request.send().await.map_err(|_| "github.err.network".to_string())?;
        let headers = response.headers();
        let limited = headers.contains_key("retry-after")
            || headers.get("x-ratelimit-remaining").is_some_and(|v| v == "0");
        match error_of(response.status().as_u16(), limited, self.has_login()) {
            Some(code) => Err(code.to_string()),
            None => Ok(response),
        }
    }

    pub async fn get<T: DeserializeOwned>(&self, path: &str) -> Result<T, String> {
        let response = self.send(self.request(reqwest::Method::GET, path)).await?;
        response.json().await.map_err(|_| "github.err.network".to_string())
    }

    /// A POST whose answer matters: what was created.
    pub async fn create<T: DeserializeOwned>(&self, path: &str, body: &serde_json::Value) -> Result<T, String> {
        let response = self.send(self.request(reqwest::Method::POST, path).json(body)).await?;
        response.json().await.map_err(|_| "github.err.network".to_string())
    }

    /// PATCH or POST; only whether it worked matters.
    pub async fn write(&self, method: reqwest::Method, path: &str, body: &serde_json::Value) -> Result<(), String> {
        self.send(self.request(method, path).json(body)).await.map(|_| ())
    }

    /// A GraphQL query over this repository: `$owner` and `$name` are added to
    /// `variables`, and the answer is its `repository` object.
    pub async fn query<T: DeserializeOwned>(&self, query: &str, variables: serde_json::Value) -> Result<T, String> {
        let (owner, name) = self.slug.split_once('/').ok_or("github.err.no_github_remote")?;
        let mut variables = variables;
        variables["owner"] = owner.into();
        variables["name"] = name.into();
        let mut data = self.graphql(query, variables, "github.err.network").await?;
        match data["repository"].take() {
            serde_json::Value::Null => Err("github.err.not_found".into()),
            repository => serde_json::from_value(repository).map_err(|_| "github.err.network".to_string()),
        }
    }

    /// A GraphQL query that is not about one repository (GitHub's search): the
    /// answer is the whole `data` object.
    pub async fn query_root<T: DeserializeOwned>(&self, query: &str, variables: serde_json::Value) -> Result<T, String> {
        let data = self.graphql(query, variables, "github.err.network").await?;
        serde_json::from_value(data).map_err(|_| "github.err.network".to_string())
    }

    /// Like `query_root`, but what GitHub shows is kept when it refuses a part
    /// (one organization that wants its single sign-on): the refused parts are
    /// null in the answer.
    pub async fn query_shown<T: DeserializeOwned>(&self, query: &str, variables: serde_json::Value) -> Result<T, String> {
        let data = shown(self.reply(query, variables).await?)?;
        serde_json::from_value(data).map_err(|_| "github.err.network".to_string())
    }

    /// A GraphQL change. What GitHub refuses without saying why (a dependency
    /// cycle, too many sub-issues) is `invalid`.
    pub async fn mutate(&self, mutation: &str, variables: serde_json::Value) -> Result<(), String> {
        self.graphql(mutation, variables, "github.err.invalid").await.map(|_| ())
    }

    async fn graphql(&self, query: &str, variables: serde_json::Value, unknown: &str) -> Result<serde_json::Value, String> {
        let reply = self.reply(query, variables).await?;
        match reply.data {
            Some(data) if reply.errors.is_empty() => Ok(data),
            _ => Err(gql_error_of(&reply.errors).unwrap_or(unknown).to_string()),
        }
    }

    async fn reply(&self, query: &str, variables: serde_json::Value) -> Result<GqlReply, String> {
        let body = serde_json::json!({ "query": query, "variables": variables });
        let response = self.send(self.authorized(self.client.post(GRAPHQL)).json(&body)).await?;
        response.json().await.map_err(|_| "github.err.network".to_string())
    }
}

/// The data of a reply that has some, whatever was refused beside it.
fn shown(reply: GqlReply) -> Result<serde_json::Value, String> {
    match reply.data {
        Some(data) if data.as_object().is_some_and(|parts| parts.values().any(|v| !v.is_null())) => Ok(data),
        _ => Err(gql_error_of(&reply.errors).unwrap_or("github.err.network").to_string()),
    }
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

/// Stable error code for a GitHub status, `None` when it is a success. A 403 is
/// either the request limit or a refusal (an organization that wants SSO): the
/// headers tell them apart (`limited`).
fn error_of(status: u16, limited: bool, with_login: bool) -> Option<&'static str> {
    match status {
        200..=299 => None,
        401 if with_login => Some("github.err.gh_unauthorized"),
        401 => Some("github.err.unauthorized"),
        429 => Some("github.err.rate_limited"),
        403 if limited => Some("github.err.rate_limited"),
        403 => Some("github.err.forbidden"),
        404 => Some("github.err.not_found"),
        422 => Some("github.err.invalid"),
        _ => Some("github.err.network"),
    }
}

#[derive(Deserialize)]
struct GqlReply {
    data: Option<serde_json::Value>,
    #[serde(default)]
    errors: Vec<GqlError>,
}
#[derive(Deserialize)]
struct GqlError {
    #[serde(rename = "type", default)]
    kind: String,
}

/// Stable code for GraphQL errors (they come with status 200); `None` when
/// GitHub does not say which kind it is.
fn gql_error_of(errors: &[GqlError]) -> Option<&'static str> {
    let has = |kind: &str| errors.iter().any(|e| e.kind == kind);
    if has("NOT_FOUND") {
        Some("github.err.not_found")
    } else if has("FORBIDDEN") {
        Some("github.err.forbidden")
    } else if has("RATE_LIMITED") {
        Some("github.err.rate_limited")
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_403_is_a_limit_only_when_the_headers_say_so() {
        assert_eq!(error_of(403, true, true), Some("github.err.rate_limited"));
        assert_eq!(error_of(403, false, true), Some("github.err.forbidden"));
        assert_eq!(error_of(401, false, true), Some("github.err.gh_unauthorized"));
        assert_eq!(error_of(401, false, false), Some("github.err.unauthorized"));
        assert_eq!(error_of(422, false, true), Some("github.err.invalid"));
        assert_eq!(error_of(201, false, true), None);
    }

    #[test]
    fn a_partly_refused_answer_keeps_what_it_shows() {
        let reply = |data: serde_json::Value| GqlReply { data: Some(data), errors: vec![GqlError { kind: "FORBIDDEN".into() }] };
        assert!(shown(reply(serde_json::json!({ "a": null, "b": {} }))).is_ok());
        assert_eq!(shown(reply(serde_json::json!({ "a": null }))), Err("github.err.forbidden".to_string()));
    }

    #[test]
    fn graphql_errors_map_to_codes() {
        let e = |k: &str| GqlError { kind: k.into() };
        assert_eq!(gql_error_of(&[e("NOT_FOUND")]), Some("github.err.not_found"));
        assert_eq!(gql_error_of(&[e("FORBIDDEN")]), Some("github.err.forbidden"));
        assert_eq!(gql_error_of(&[e("UNPROCESSABLE")]), None);
    }
}
