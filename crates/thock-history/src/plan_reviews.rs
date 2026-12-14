//! Pulizia delle revisioni dei piani (`plan_reviews`) quando la cronologia
//! cancella una sessione o rimuove un workspace (spostata da
//! `engine/plan_review.rs` dell'app).

/// Cleaned up with the existing lifecycle when a session is deleted or a
/// workspace removed (PRD §4.4: no ghost plans after deleting a session; the
/// sessions row may be created after the plan record, so instead of an FK the
/// deletion points clean up explicitly).
/// Callers pass the connection inside their existing transaction/lock
/// (Transaction derefs to Connection).
pub fn delete_reviews_for_session(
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

pub fn delete_reviews_for_workspace(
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
