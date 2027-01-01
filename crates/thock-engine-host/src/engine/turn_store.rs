//! SQLite implementation of the storage seam used by `TurnCore`.

use crate::db::Db;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use thock_engine_api::plan_review::PlanReview;
use thock_engine_api::turn::TurnStore;

struct DbTurnStore {
    db: Arc<Db>,
    selection: parking_lot::Mutex<Option<RequestedModel>>,
}

pub(super) struct RequestedModel {
    pub engine: String,
    pub model: String,
    pub stamp: i64,
    pub killed: Arc<AtomicBool>,
}

impl TurnStore for DbTurnStore {
    fn record_review(&self, review: &PlanReview) -> Result<i64, String> {
        super::plan_review::record_review(&self.db, review)
    }

    fn expire_reviews(&self, parked: &[(String, i64)]) -> Result<Vec<(String, i64)>, String> {
        Ok(super::plan_review::expire_reviews(&self.db, parked)?
            .into_iter()
            .map(|(plan_id, revision, _previous)| (plan_id, revision))
            .collect())
    }

    fn complete_turn(&self, session_id: &str) {
        let Some(selection) = self.selection.lock().take() else {
            return;
        };
        if selection.killed.load(Ordering::SeqCst) {
            return;
        }
        let write = self.db.stage_session_model(
            selection.engine,
            session_id.to_string(),
            selection.model,
            selection.stamp,
        );
        // The next send can already read this choice. Leave SQLite's writer
        // to the blocking pool so a history scan cannot stall the stream.
        thock_core::process::runtime_handle().spawn_blocking(move || {
            if let Err(error) = write.persist() {
                eprintln!("[engine] could not store requested session model: {error}");
            }
        });
    }
}

pub(super) fn turn_store(db: &Arc<Db>, selection: Option<RequestedModel>) -> Arc<dyn TurnStore> {
    Arc::new(DbTurnStore {
        db: Arc::clone(db),
        selection: parking_lot::Mutex::new(selection),
    })
}
