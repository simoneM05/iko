//! GitHub issues of a workspace's `origin` repository, for the Tracker.
//!
//! - `api`: repository, login, requests and error codes;
//! - `read`: the board, one issue, the pickers' choices;
//! - `edit`: every change.
//!
//! With the GitHub CLI's login, when the user allowed it (`gh_login`), issues
//! come from the GraphQL API with parent, sub-issues and dependencies; without
//! it from the REST API without credentials (public repositories only). No other
//! token is read. Called only when the user opens or edits something, never on
//! a timer.

mod api;
pub mod edit;
pub mod read;
