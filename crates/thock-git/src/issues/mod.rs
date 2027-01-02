//! GitHub issues of a workspace's `origin` repository, for the Tracker, and what
//! concerns the user in every repository, for the sidebar.
//!
//! - `api`: repository, login, requests and error codes;
//! - `read`: the board, one issue, the pickers' choices;
//! - `edit`: every change;
//! - `mine`: the user's open pull requests and issues (gh login only);
//! - `repos`: the repositories they can clone (gh login only).
//!
//! With the GitHub CLI's login, when the user allowed it (`gh_login`), issues
//! come from the GraphQL API with parent, sub-issues and dependencies; without
//! it from the REST API without credentials (public repositories only). No other
//! token is read. Called only when the user opens or edits something, never on
//! a timer.

mod api;
pub mod edit;
pub mod mine;
pub mod read;
pub mod repos;
