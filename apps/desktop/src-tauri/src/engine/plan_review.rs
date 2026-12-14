//! Minimal typed contract for plan preview and human approval (PRD §4).
//!
//! The source of truth for approval is the `plan_reviews` table plus the
//! parked native reply context in the backend registry; neither the CLI
//! transcript nor the session_messages search index carries approval
//! semantics. The frontend only submits
//! `planId + expectedRevision + decision + optional feedback`; the native RPC
//! method, path and reply context never leave the backend.
//!
//! State machine (approval):
//! `draft → awaiting_review → submitting → approved | changes_requested | deferred`
//! plus the terminal states `cancelled | expired | superseded`. `deferred`
//! ("not now") is not terminal: the native wait point is still parked, and the
//! user can come back to the same session and keep reviewing (both deferred
//! and awaiting_review accept submissions).
//!
//! Execution state is tracked separately: `not_started / starting / running /
//! completed / failed / unknown`. approved ≠ executed successfully; a
//! successful pipe write is not proof that the remote side executed either —
//! on lost contact only mark unknown and check upstream first, never blindly
//! resend (none of the five engines has an idempotent approval key, see
//! p0-evidence-plan-approval-2026-09-24.md §cross-engine constraint 6).

use crate::db::Db;
use rusqlite::OptionalExtension;

// I tipi stanno in thock-engine-api; qui restano le funzioni sul db.
pub use thock_engine_api::plan_review::*;

/// La tabella `plan_reviews` come archivio dei piani dei turni
/// (`thock_engine_api::turn::PlanStore`).
struct DbPlanStore(std::sync::Arc<Db>);

impl thock_engine_api::turn::PlanStore for DbPlanStore {
    fn record_review(&self, review: &PlanReview) -> Result<i64, String> {
        record_review(&self.0, review)
    }

    fn expire_reviews(&self, parked: &[(String, i64)]) -> Result<Vec<(String, i64)>, String> {
        Ok(expire_reviews(&self.0, parked)?
            .into_iter()
            .map(|(plan_id, revision, _previous)| (plan_id, revision))
            .collect())
    }
}

/// Archivio dei piani per `TurnCore::plans`.
pub(crate) fn plan_store(db: &std::sync::Arc<Db>) -> std::sync::Arc<dyn thock_engine_api::turn::PlanStore> {
    std::sync::Arc::new(DbPlanStore(std::sync::Arc::clone(db)))
}

/// Records a new plan version: revision = the planId's current max revision + 1,
/// and every older version is marked superseded (approved/superseded versions
/// can only be viewed and copied, never approved again).
/// Returns the new record's revision.
pub(crate) fn record_review(db: &Db, review: &PlanReview) -> Result<i64, String> {
    let conn = db.0.lock();
    let next: i64 = conn
        .query_row(
            "SELECT COALESCE(MAX(revision), 0) + 1 FROM plan_reviews WHERE plan_id=?1",
            rusqlite::params![review.plan_id],
            |row| row.get(0),
        )
        .map_err(|e| e.to_string())?;
    let now = now_ms();
    conn.execute(
        "UPDATE plan_reviews SET status=?1, superseded_by=?2, updated_at=?3
         WHERE plan_id=?4 AND status IN (?5, ?6, ?7, ?8)",
        rusqlite::params![
            PlanStatus::Superseded.as_str(),
            next,
            now,
            review.plan_id,
            PlanStatus::Draft.as_str(),
            PlanStatus::AwaitingReview.as_str(),
            PlanStatus::Submitting.as_str(),
            PlanStatus::Deferred.as_str(),
        ],
    )
    .map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT INTO plan_reviews
            (plan_id, engine, session_id, workspace_path, run_id, revision,
             title, content, content_hash, complete, review_kind, native_plan_id,
             exec_permission, status, execution, created_at, updated_at)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?16)",
        rusqlite::params![
            review.plan_id,
            review.engine,
            review.session_id,
            review.workspace_path,
            review.run_id,
            next,
            review.title,
            review.content,
            review.content_hash,
            review.complete as i64,
            review.review_kind.as_str(),
            review.native_plan_id,
            review.exec_permission,
            review.status.as_str(),
            review.execution.as_str(),
            now,
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(next)
}

fn map_review(row: &rusqlite::Row) -> rusqlite::Result<PlanReview> {
    let status: String = row.get(13)?;
    let execution: String = row.get(14)?;
    let review_kind: String = row.get(10)?;
    Ok(PlanReview {
        plan_id: row.get(0)?,
        engine: row.get(1)?,
        session_id: row.get(2)?,
        workspace_path: row.get(3)?,
        run_id: row.get(4)?,
        revision: row.get(5)?,
        title: row.get(6)?,
        content: row.get(7)?,
        content_hash: row.get(8)?,
        complete: row.get::<_, i64>(9)? != 0,
        review_kind: PlanReviewKind::parse(&review_kind).unwrap_or(PlanReviewKind::NativeRequest),
        native_plan_id: row.get(11)?,
        exec_permission: row.get(12)?,
        status: PlanStatus::parse(&status).unwrap_or(PlanStatus::Expired),
        execution: PlanExecution::parse(&execution).unwrap_or(PlanExecution::Unknown),
        decision: row
            .get::<_, Option<String>>(15)?
            .and_then(|raw| serde_json::from_str(&raw).ok()),
        decision_intent_at: row.get(16)?,
        applied_at: row.get(17)?,
        created_at: row.get(18)?,
        updated_at: row.get(19)?,
        superseded_by: row.get(20)?,
    })
}

const REVIEW_COLUMNS: &str = "plan_id, engine, session_id, workspace_path, run_id,
     revision, title, content, content_hash, complete, review_kind, native_plan_id,
     exec_permission, status, execution, decision, decision_intent_at, applied_at,
     created_at, updated_at, superseded_by";

pub(crate) fn get_review(
    db: &Db,
    plan_id: &str,
    revision: i64,
) -> Result<Option<PlanReview>, String> {
    let conn = db.0.lock();
    conn.query_row(
        &format!("SELECT {REVIEW_COLUMNS} FROM plan_reviews WHERE plan_id=?1 AND revision=?2"),
        rusqlite::params![plan_id, revision],
        map_review,
    )
    .optional()
    .map_err(|e| e.to_string())
}

/// All plan versions of a session (history page load; naturally deduplicated by the planId/revision primary key).
pub(crate) fn list_reviews(db: &Db, engine: &str, session_id: &str) -> Result<Vec<PlanReview>, String> {
    let conn = db.0.lock();
    let mut stmt = conn
        .prepare(&format!(
            "SELECT {REVIEW_COLUMNS} FROM plan_reviews
             WHERE engine=?1 AND session_id=?2
             ORDER BY plan_id, revision"
        ))
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(rusqlite::params![engine, session_id], map_review)
        .map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row.map_err(|e| e.to_string())?);
    }
    Ok(out)
}

/// Unopened sessions can still own a durable next-turn approval after restart.
pub(crate) fn list_pending_reviews(db: &Db) -> Result<Vec<PlanReview>, String> {
    let conn = db.0.lock();
    let mut stmt = conn.prepare(&format!(
        "SELECT {REVIEW_COLUMNS} FROM plan_reviews
         WHERE review_kind = 'next_turn' AND status = 'awaiting_review'
         ORDER BY plan_id, revision"
    )).map_err(|e| e.to_string())?;
    let rows = stmt.query_map([], map_review).map_err(|e| e.to_string())?;
    rows.collect::<rusqlite::Result<Vec<_>>>().map_err(|e| e.to_string())
}

/// CAS result: either this call claimed the right to submit, or the current
/// state is returned as-is so the caller can show the conflict (repeated
/// clicks return the same result or an explicit conflict — PRD §4.2).
#[derive(Debug)]
pub(crate) enum SubmitOutcome {
    /// Claimed: the record is now submitting and the decision intent is persisted.
    Claimed { previous: PlanStatus },
    /// Conflict: the current state/revision does not match what the caller expected.
    Conflict(Box<PlanReview>),
}

/// Atomically claims the submission: expectedRevision + conditional status
/// update. Read-then-write under the db mutex, serialized within this process;
/// at most one submitter per planId/revision (acceptance spec §2 "double click,
/// two windows, retry").
pub(crate) fn submit_decision(
    db: &Db,
    plan_id: &str,
    expected_revision: i64,
    decision: PlanDecision,
    feedback: Option<&str>,
) -> Result<SubmitOutcome, String> {
    if decision == PlanDecision::RequestChanges
        && feedback.map(|f| f.trim().is_empty()).unwrap_or(true)
    {
        return Err("request_changes requires non-empty feedback".to_string());
    }
    let conn = db.0.lock();
    let current = conn
        .query_row(
            &format!("SELECT {REVIEW_COLUMNS} FROM plan_reviews WHERE plan_id=?1 AND revision=?2"),
            rusqlite::params![plan_id, expected_revision],
            map_review,
        )
        .optional()
        .map_err(|e| e.to_string())?;
    let Some(current) = current else {
        return Err("plan review not found for this revision".to_string());
    };
    if !current.complete {
        return Err("plan content is incomplete; approval is not allowed yet".to_string());
    }
    if !current.status.accepts_submission() {
        return Ok(SubmitOutcome::Conflict(Box::new(current)));
    }
    let decision_json = serde_json::json!({
        "decision": decision.as_str(),
        "feedback": feedback,
    });
    let now = now_ms();
    conn.execute(
        "UPDATE plan_reviews
         SET status=?1, decision=?2, decision_intent_at=?3, updated_at=?3
         WHERE plan_id=?4 AND revision=?5",
        rusqlite::params![
            PlanStatus::Submitting.as_str(),
            decision_json.to_string(),
            now,
            plan_id,
            expected_revision,
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(SubmitOutcome::Claimed {
        previous: current.status,
    })
}

/// Settles after native confirmation: submitting → the decision's final state, applied_at records the confirmation time.
pub(crate) fn mark_applied(
    db: &Db,
    plan_id: &str,
    revision: i64,
    decision: PlanDecision,
) -> Result<(), String> {
    let conn = db.0.lock();
    conn.execute(
        "UPDATE plan_reviews SET status=?1, applied_at=?2, updated_at=?2
         WHERE plan_id=?3 AND revision=?4 AND status=?5",
        rusqlite::params![
            decision.settled_status().as_str(),
            now_ms(),
            plan_id,
            revision,
            PlanStatus::Submitting.as_str(),
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// Pipe write failed: the decision intent is kept (decision/decision_intent_at
/// untouched), the status reverts to its pre-claim value, and approval is never
/// shown as successful (acceptance spec §2 "pipe write failure").
pub(crate) fn revert_submission(
    db: &Db,
    plan_id: &str,
    revision: i64,
    previous: PlanStatus,
) -> Result<(), String> {
    let conn = db.0.lock();
    conn.execute(
        "UPDATE plan_reviews SET status=?1, updated_at=?2
         WHERE plan_id=?3 AND revision=?4 AND status=?5",
        rusqlite::params![
            previous.as_str(),
            now_ms(),
            plan_id,
            revision,
            PlanStatus::Submitting.as_str(),
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// Advances the execution state (approved ≠ executed successfully; on lost contact mark unknown and check upstream first).
pub(crate) fn mark_execution(
    db: &Db,
    plan_id: &str,
    revision: i64,
    execution: PlanExecution,
) -> Result<(), String> {
    let conn = db.0.lock();
    conn.execute(
        "UPDATE plan_reviews SET execution=?1, updated_at=?2
         WHERE plan_id=?3 AND revision=?4",
        rusqlite::params![execution.as_str(), now_ms(), plan_id, revision],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// When a run ends, all of its parked plans expire: the native requests die with
/// the process, and the history UI must not pretend they can still be approved
/// (PRD §8 line of defense 3). next_turn plans have no parked context and never
/// show up here. Returns (plan_id, revision, previous status).
pub(crate) fn expire_reviews(
    db: &Db,
    parked: &[(String, i64)],
) -> Result<Vec<(String, i64, PlanStatus)>, String> {
    if parked.is_empty() {
        return Ok(Vec::new());
    }
    let conn = db.0.lock();
    let now = now_ms();
    let mut expired = Vec::new();
    for (plan_id, revision) in parked {
        let previous = conn
            .query_row(
                "SELECT status FROM plan_reviews WHERE plan_id=?1 AND revision=?2",
                rusqlite::params![plan_id, revision],
                |row| row.get::<_, String>(0),
            )
            .optional()
            .map_err(|e| e.to_string())?
            .and_then(|s| PlanStatus::parse(&s));
        let Some(previous) = previous else { continue };
        // Only versions still open for review expire; decided/terminal versions stay as they are.
        if !matches!(
            previous,
            PlanStatus::Draft
                | PlanStatus::AwaitingReview
                | PlanStatus::Submitting
                | PlanStatus::Deferred
        ) {
            continue;
        }
        conn.execute(
            "UPDATE plan_reviews SET status=?1, updated_at=?2
             WHERE plan_id=?3 AND revision=?4",
            rusqlite::params![PlanStatus::Expired.as_str(), now, plan_id, revision],
        )
        .map_err(|e| e.to_string())?;
        expired.push((plan_id.clone(), *revision, previous));
    }
    Ok(expired)
}

/// Cleaned up with the existing lifecycle when a session is deleted or a
/// workspace removed (PRD §4.4: no ghost plans after deleting a session; the
/// sessions row may be created after the plan record, so instead of an FK the
/// deletion points clean up explicitly). The caller passes the connection from
/// inside its existing transaction/lock (Transaction derefs to Connection).
pub(crate) fn delete_reviews_for_session(
    conn: &rusqlite::Connection,
    engine: &str,
    session_id: &str,
) -> Result<(), String> {
    conn.execute(
        "DELETE FROM plan_reviews WHERE engine=?1 AND session_id=?2",
        rusqlite::params![engine, session_id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

pub(crate) fn delete_reviews_for_workspace(
    conn: &rusqlite::Connection,
    workspace_path: &str,
) -> Result<(), String> {
    conn.execute(
        "DELETE FROM plan_reviews WHERE workspace_path=?1",
        rusqlite::params![workspace_path],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_db(name: &str) -> (Db, std::path::PathBuf) {
        let dir = std::env::temp_dir().join(format!(
            "thock-plan-review-{name}-{}-{}",
            std::process::id(),
            now_ms()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("test.db");
        (Db::open_at(&path).unwrap(), dir)
    }

    fn review(plan_id: &str, session: &str) -> PlanReview {
        PlanReview {
            plan_id: plan_id.into(),
            engine: "dsh".into(),
            session_id: session.into(),
            workspace_path: "/tmp/ws".into(),
            run_id: Some("run-1".into()),
            revision: 1,
            title: "Test plan".into(),
            content: "# Plan\nStep one".into(),
            content_hash: content_hash("# Plan\nStep one"),
            complete: true,
            review_kind: PlanReviewKind::NativeRequest,
            native_plan_id: Some("plan-review".into()),
            exec_permission: "auto".into(),
            status: PlanStatus::AwaitingReview,
            execution: PlanExecution::NotStarted,
            decision: None,
            decision_intent_at: None,
            applied_at: None,
            created_at: 0,
            updated_at: 0,
            superseded_by: None,
        }
    }

    #[test]
    fn new_revision_supersedes_open_versions_only() {
        let (db, dir) = temp_db("supersede");
        let r = review("p1", "s1");
        assert_eq!(record_review(&db, &r).unwrap(), 1);
        // Second version: the old one is superseded, the new one has revision=2.
        let mut r2 = review("p1", "s1");
        r2.content = "# Plan\nStep one\nStep two".into();
        r2.content_hash = content_hash(&r2.content);
        assert_eq!(record_review(&db, &r2).unwrap(), 2);
        let old = get_review(&db, "p1", 1).unwrap().unwrap();
        assert_eq!(old.status, PlanStatus::Superseded);
        assert_eq!(old.superseded_by, Some(2));
        let new = get_review(&db, "p1", 2).unwrap().unwrap();
        assert_eq!(new.status, PlanStatus::AwaitingReview);
        // Third version: the already superseded r1 stays as is, r2 gets superseded.
        assert_eq!(record_review(&db, &review("p1", "s1")).unwrap(), 3);
        let r1 = get_review(&db, "p1", 1).unwrap().unwrap();
        assert_eq!(r1.superseded_by, Some(2));
        let r2 = get_review(&db, "p1", 2).unwrap().unwrap();
        assert_eq!(r2.status, PlanStatus::Superseded);
        assert_eq!(r2.superseded_by, Some(3));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn cas_claims_exactly_once_and_conflicts_afterwards() {
        let (db, dir) = temp_db("cas");
        record_review(&db, &review("p1", "s1")).unwrap();
        // The first submitter claims it.
        let first = submit_decision(&db, "p1", 1, PlanDecision::Approve, None).unwrap();
        assert!(matches!(
            first,
            SubmitOutcome::Claimed {
                previous: PlanStatus::AwaitingReview
            }
        ));
        // Double click/second window: the same revision can no longer be submitted; returns a conflict with the current state.
        let second = submit_decision(&db, "p1", 1, PlanDecision::Approve, None).unwrap();
        match second {
            SubmitOutcome::Conflict(current) => {
                assert_eq!(current.status, PlanStatus::Submitting)
            }
            SubmitOutcome::Claimed { .. } => panic!("double submit must conflict"),
        }
        // A stale revision is not a submittable version.
        let stale = submit_decision(&db, "p1", 99, PlanDecision::Approve, None);
        assert!(stale.is_err());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn applied_and_revert_follow_the_intent_first_rule() {
        let (db, dir) = temp_db("intent");
        record_review(&db, &review("p1", "s1")).unwrap();
        submit_decision(&db, "p1", 1, PlanDecision::Approve, None).unwrap();
        mark_applied(&db, "p1", 1, PlanDecision::Approve).unwrap();
        let approved = get_review(&db, "p1", 1).unwrap().unwrap();
        assert_eq!(approved.status, PlanStatus::Approved);
        assert!(approved.applied_at.is_some());

        record_review(&db, &review("p2", "s1")).unwrap();
        submit_decision(&db, "p2", 1, PlanDecision::Defer, None).unwrap();
        revert_submission(&db, "p2", 1, PlanStatus::AwaitingReview).unwrap();
        let reverted = get_review(&db, "p2", 1).unwrap().unwrap();
        // Pipe write failed: back to awaiting review, decision intent kept, approval not shown as successful.
        assert_eq!(reverted.status, PlanStatus::AwaitingReview);
        assert!(reverted.decision_intent_at.is_some());
        assert!(reverted.applied_at.is_none());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn request_changes_requires_feedback_and_deferred_can_resubmit() {
        let (db, dir) = temp_db("feedback");
        record_review(&db, &review("p1", "s1")).unwrap();
        assert!(submit_decision(&db, "p1", 1, PlanDecision::RequestChanges, None).is_err());
        assert!(submit_decision(&db, "p1", 1, PlanDecision::RequestChanges, Some("  ")).is_err());
        // After "not now" the same version can be reviewed again.
        submit_decision(&db, "p1", 1, PlanDecision::Defer, None).unwrap();
        mark_applied(&db, "p1", 1, PlanDecision::Defer).unwrap();
        let deferred = get_review(&db, "p1", 1).unwrap().unwrap();
        assert_eq!(deferred.status, PlanStatus::Deferred);
        let resubmitted = submit_decision(&db, "p1", 1, PlanDecision::Approve, None).unwrap();
        assert!(matches!(resubmitted, SubmitOutcome::Claimed { .. }));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn incomplete_plan_never_accepts_submission() {
        let (db, dir) = temp_db("incomplete");
        let mut draft = review("p1", "s1");
        draft.complete = false;
        draft.status = PlanStatus::Draft;
        record_review(&db, &draft).unwrap();
        assert!(submit_decision(&db, "p1", 1, PlanDecision::Approve, None).is_err());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn expire_only_closes_open_versions() {
        let (db, dir) = temp_db("expire");
        record_review(&db, &review("p1", "s1")).unwrap();
        let mut approved = review("p2", "s1");
        record_review(&db, &approved).unwrap();
        submit_decision(&db, "p2", 1, PlanDecision::Approve, None).unwrap();
        mark_applied(&db, "p2", 1, PlanDecision::Approve).unwrap();
        approved.plan_id = "p2".into();
        let expired = expire_reviews(&db, &[("p1".into(), 1), ("p2".into(), 1)]).unwrap();
        assert_eq!(expired.len(), 1);
        assert_eq!(expired[0].0, "p1");
        assert_eq!(
            get_review(&db, "p1", 1).unwrap().unwrap().status,
            PlanStatus::Expired
        );
        // Approved versions do not expire.
        assert_eq!(
            get_review(&db, "p2", 1).unwrap().unwrap().status,
            PlanStatus::Approved
        );
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn delete_follows_session_and_workspace_lifecycle() {
        let (db, dir) = temp_db("delete");
        record_review(&db, &review("p1", "s1")).unwrap();
        record_review(&db, &review("p2", "s2")).unwrap();
        {
            let conn = db.0.lock();
            delete_reviews_for_session(&conn, "dsh", "s1").unwrap();
            delete_reviews_for_workspace(&conn, "/tmp/ws-empty").unwrap();
        }
        assert!(get_review(&db, "p1", 1).unwrap().is_none());
        assert!(get_review(&db, "p2", 1).unwrap().is_some());
        {
            let conn = db.0.lock();
            delete_reviews_for_workspace(&conn, "/tmp/ws").unwrap();
        }
        assert!(get_review(&db, "p2", 1).unwrap().is_none());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn startup_lists_only_outstanding_next_turn_reviews() {
        let (db, dir) = temp_db("startup-pending");
        record_review(&db, &review("native", "s1")).unwrap();
        let mut plan = review("next", "s2");
        plan.review_kind = PlanReviewKind::NextTurn;
        record_review(&db, &plan).unwrap();
        record_review(&db, &plan).unwrap();
        let pending = list_pending_reviews(&db).unwrap();
        assert_eq!(pending.len(), 1);
        assert_eq!(pending[0].plan_id, "next");
        assert_eq!(pending[0].revision, 2);
        drop(db);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn records_survive_reopen() {
        let (db, dir) = temp_db("reopen");
        let path = dir.join("test.db");
        record_review(&db, &review("p1", "s1")).unwrap();
        drop(db);
        let reopened = Db::open_at(&path).unwrap();
        let loaded = get_review(&reopened, "p1", 1).unwrap().unwrap();
        assert_eq!(loaded.content, "# Plan\nStep one");
        assert_eq!(loaded.status, PlanStatus::AwaitingReview);
        assert_eq!(list_reviews(&reopened, "dsh", "s1").unwrap().len(), 1);
        std::fs::remove_dir_all(&dir).ok();
    }
}
