//! Minimal typed contract for plan preview and human approval (PRD §4).
//!
//! The approval source of truth is the `plan_reviews` table plus the parked native
//! reply context in the backend registry; neither the CLI transcript nor the
//! session_messages search index carries approval semantics. The frontend only
//! submits `planId + expectedRevision + decision + optional feedback`; native RPC
//! methods, paths and reply context never leave the backend.
//!
//! State machine (approval):
//! `draft → awaiting_review → submitting → approved | changes_requested | deferred`
//! plus terminal states `cancelled | expired | superseded`. `deferred` (not now)
//! is not terminal: the native wait point is still parked and the user can come
//! back to the same session to continue approval (both deferred and
//! awaiting_review accept submissions).
//!
//! Execution state is tracked separately: `not_started / starting / running /
//! completed / failed / unknown`. approved != executed successfully; a successful
//! pipe write is not evidence the remote side executed either -
//! on lost contact only unknown may be set, and upstream must be checked first;
//! blind resends are forbidden (none of the five engines has an idempotent
//! approval key, see p0-evidence-plan-approval-2026-09-24.md §cross-engine
//! constraint 6).

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Plan approval capability declaration (PRD §4.1: supported or not, evidence,
/// reviewKind, limitation notes).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum PlanApproval {
    /// The typed human approval backbone is wired (P3+ adapters declare it per engine).
    Typed {
        #[serde(rename = "reviewKind")]
        review_kind: PlanReviewKind,
        /// transport/version validation evidence (source + version).
        evidence: &'static str,
        /// User-visible limitation notes.
        limitations: &'static str,
    },
    /// The engine's own native plan entry point, keeping existing behaviour
    /// (claude/kimi/agy/opencode); it does not go through this approval backbone and
    /// is out of scope for this migration.
    Legacy,
    /// No verifiable human plan approval path: an explicit plan request must be
    /// refused in a controlled way before sending; silently falling back via
    /// resolve_permission or downgrading to auto-approve flags is forbidden.
    Unavailable { reason: &'static str },
}

/// The two native lifecycles (PRD §4.3).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PlanReviewKind {
    /// The native request really pauses execution, waiting for the client to answer
    /// in the native format (OMP/DSH/Grok/Qoder).
    NativeRequest,
    /// Arbitrated by the client after the plan turn ends normally; approval =
    /// atomically create one execution turn (Codex).
    NextTurn,
}

impl PlanReviewKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::NativeRequest => "native_request",
            Self::NextTurn => "next_turn",
        }
    }
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "native_request" => Some(Self::NativeRequest),
            "next_turn" => Some(Self::NextTurn),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PlanStatus {
    Draft,
    AwaitingReview,
    Submitting,
    Approved,
    ChangesRequested,
    Deferred,
    Cancelled,
    Expired,
    Superseded,
}

impl PlanStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Draft => "draft",
            Self::AwaitingReview => "awaiting_review",
            Self::Submitting => "submitting",
            Self::Approved => "approved",
            Self::ChangesRequested => "changes_requested",
            Self::Deferred => "deferred",
            Self::Cancelled => "cancelled",
            Self::Expired => "expired",
            Self::Superseded => "superseded",
        }
    }
    pub fn parse(s: &str) -> Option<Self> {
        Some(match s {
            "draft" => Self::Draft,
            "awaiting_review" => Self::AwaitingReview,
            "submitting" => Self::Submitting,
            "approved" => Self::Approved,
            "changes_requested" => Self::ChangesRequested,
            "deferred" => Self::Deferred,
            "cancelled" => Self::Cancelled,
            "expired" => Self::Expired,
            "superseded" => Self::Superseded,
            _ => return None,
        })
    }
    /// Submitting a decision may only atomically claim from these two states: any
    /// other state (including submitting and every terminal state) is a conflict.
    pub fn accepts_submission(self) -> bool {
        matches!(self, Self::AwaitingReview | Self::Deferred)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PlanExecution {
    NotStarted,
    Starting,
    Running,
    Completed,
    Failed,
    Unknown,
}

impl PlanExecution {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::NotStarted => "not_started",
            Self::Starting => "starting",
            Self::Running => "running",
            Self::Completed => "completed",
            Self::Failed => "failed",
            Self::Unknown => "unknown",
        }
    }
    pub fn parse(s: &str) -> Option<Self> {
        Some(match s {
            "not_started" => Self::NotStarted,
            "starting" => Self::Starting,
            "running" => Self::Running,
            "completed" => Self::Completed,
            "failed" => Self::Failed,
            "unknown" => Self::Unknown,
            _ => return None,
        })
    }
}

/// The user's decision. The frontend submits only this enum + optional feedback
/// text; approval carries no native parameters.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PlanDecision {
    Approve,
    RequestChanges,
    Defer,
}

impl PlanDecision {
    /// Approval state after the decision takes effect.
    pub fn settled_status(self) -> PlanStatus {
        match self {
            Self::Approve => PlanStatus::Approved,
            Self::RequestChanges => PlanStatus::ChangesRequested,
            Self::Defer => PlanStatus::Deferred,
        }
    }
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Approve => "approve",
            Self::RequestChanges => "request_changes",
            Self::Defer => "defer",
        }
    }
}

/// Plan approval record (approval source of truth). Identity = workspace + engine +
/// session +
/// run/turn + planId + revision (PRD §3.3).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanReview {
    pub plan_id: String,
    pub engine: String,
    pub session_id: String,
    pub workspace_path: String,
    pub run_id: Option<String>,
    pub revision: i64,
    pub title: String,
    /// Final Markdown the user sees and copies; must match the native final body
    /// verbatim.
    pub content: String,
    /// Body change detection (non-cryptographic hash; re-checked before submit; the
    /// TOCTOU limitation of file-based sources is recorded in the capability
    /// declaration per PRD §5-OMP.3).
    pub content_hash: String,
    /// false = draft/uncertain source: every approval path must refuse it.
    pub complete: bool,
    pub review_kind: PlanReviewKind,
    /// Native plan/item ID (the engine's own identifier, stored as-is).
    pub native_plan_id: Option<String>,
    /// Snapshot of the execution permissions approval will use; approval must not
    /// change it (PRD §1 invariant 4).
    pub exec_permission: String,
    pub status: PlanStatus,
    pub execution: PlanExecution,
    /// Persisted decision intent {decision, feedback?}; kept when the pipe write
    /// fails or contact is lost.
    pub decision: Option<Value>,
    pub decision_intent_at: Option<i64>,
    /// When the native confirmation/state change was recorded; None = not yet
    /// confirmed (including unknown).
    pub applied_at: Option<i64>,
    pub created_at: i64,
    pub updated_at: i64,
    pub superseded_by: Option<i64>,
}

/// Feedback text injection into the native reply frame: when parking, the adapter
/// writes the string leaves of the frame that must carry user feedback as this
/// placeholder, replaced at send time (e.g. DSH's custom field). Frames without a
/// placeholder pass through unchanged; what the placeholder becomes without
/// feedback (empty / null semantics) is up to the adapter - the DSH rule is
/// feedback answer = selected:[] + custom text, and an approval answer never
/// carries custom.
pub const PLAN_FEEDBACK_PLACEHOLDER: &str = "__THOCK_PLAN_FEEDBACK__";

pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// Non-cryptographic body fingerprint: detects body changes between revisions
/// and before/after submit. Not used for security binding (races from concurrent
/// native file edits can only be solved by an immutable upstream proposal, see PRD
/// §5-OMP.3), so the std SipHash is enough and no new dependency is added.
pub fn content_hash(content: &str) -> String {
    use std::hash::{Hash, Hasher};
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    content.len().hash(&mut hasher);
    content.hash(&mut hasher);
    format!("{:016x}", hasher.finish())
}
