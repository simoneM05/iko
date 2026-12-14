//! Pulizia delle revisioni dei piani (`plan_reviews`) quando la cronologia
//! cancella una sessione o rimuove un workspace (spostata da
//! `engine/plan_review.rs` dell'app).

/// 会话删除/工作区移除时随现有生命周期清理（PRD §4.4：删除会话后无幽灵
/// 计划；sessions 行可能晚于计划记录创建，故不用 FK 而由删除点显式清理）。
/// 调用方在既有事务/锁内传入连接（Transaction 解引用为 Connection）。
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
