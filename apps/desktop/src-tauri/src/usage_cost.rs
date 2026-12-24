//! Usage and cost of every turn (ticket #7), app side: stores each settled
//! turn in `usage_turns` (thock-db), prices turns whose engine reports no cost
//! from the bundled LiteLLM snapshot, and serves the two read-only IPC
//! commands of packages/ipc/src/usage.ts.
//!
//! The price list is the Tauri resource `pricing/model-prices.json`, read once
//! on the first turn that needs an estimate. No network, no credentials.

use std::path::PathBuf;
use std::sync::{Arc, OnceLock};

use crate::db::usage::{UsageQuery, UsageRow, UsageTurn};
use crate::db::Db;
use serde_json::Value;
use thock_engine_api::turn::SettledTurn;
use thock_engine_api::usage::{
    apply_billing, classify_billing, default_billing, settle_turn, Billing, ModelPrice,
    PriceTable,
};

static DB: OnceLock<Arc<Db>> = OnceLock::new();
static PRICES_FILE: OnceLock<Option<PathBuf>> = OnceLock::new();
static PRICES: OnceLock<Option<PriceTable>> = OnceLock::new();

const PRICES_RESOURCE: &str = "pricing/model-prices.json";

/// Connect turn recording to the app database and the bundled price list
/// (`resource_dir` from Tauri). Once, at setup; later calls change nothing.
pub fn attach(db: Arc<Db>, resource_dir: Option<PathBuf>) {
    // Turns stored before #113 get their engine's usual billing, once.
    let rule = |engine: &str| default_billing(engine).as_str();
    if let Err(error) = db.backfill_usage_billing(&rule) {
        eprintln!("[usage] assigning billing to stored turns failed: {error}");
    }
    let _ = DB.set(db);
    let _ = PRICES_FILE.set(resource_dir.map(|dir| dir.join(PRICES_RESOURCE)));
}

fn prices_path() -> Option<PathBuf> {
    let bundled = PRICES_FILE.get().cloned().flatten();
    if bundled.as_ref().is_some_and(|path| path.is_file()) {
        return bundled;
    }
    // `cargo run` / `tauri dev` without copied resources: the source tree.
    if cfg!(debug_assertions) {
        let source = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("resources")
            .join(PRICES_RESOURCE);
        if source.is_file() {
            return Some(source);
        }
    }
    bundled
}

fn prices() -> Option<&'static PriceTable> {
    PRICES
        .get_or_init(|| {
            let path = prices_path()?;
            let loaded = std::fs::read_to_string(&path)
                .map_err(|e| e.to_string())
                .and_then(|text| PriceTable::parse(&text));
            match loaded {
                Ok(table) => Some(table),
                Err(error) => {
                    eprintln!("[usage] price list {} unreadable: {error}", path.display());
                    None
                }
            }
        })
        .as_ref()
}

fn price_of(model: &str) -> Option<ModelPrice> {
    prices().and_then(|table| table.price(model))
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// A turn settled: fold the cost (reported or estimated) into the `done`
/// usage and store the row. The insert runs off the dispatch thread: the
/// writer connection can be held by a history index pass for a while.
pub(crate) fn record_turn(turn: SettledTurn<'_>, mut usage: Option<&mut Value>) {
    let Some(mut record) = settle_turn(usage.as_deref_mut(), turn.totals, turn.model, price_of)
    else {
        return;
    };
    let billing = classify_billing(
        turn.engine_id,
        record.model.as_deref(),
        turn.billing_hint,
        user_billing_choice(turn.engine_id),
    );
    apply_billing(&mut record, usage, billing);
    let Some(db) = DB.get().cloned() else {
        return;
    };
    let row = UsageTurn {
        engine: turn.engine_id.to_string(),
        session_id: turn.session_id.map(str::to_string),
        workspace_path: crate::mcp::workspace_for_run(turn.run_id),
        model: record.model,
        ts_ms: now_ms(),
        input_tokens: record.tokens.input,
        output_tokens: record.tokens.output,
        cache_read_tokens: record.tokens.cache_read,
        cache_write_tokens: record.tokens.cache_write,
        cost_usd: record.cost_usd,
        cost_estimated: record.cost_estimated,
        duration_ms: record.duration_ms,
        billing: billing.as_str().to_string(),
    };
    tauri::async_runtime::spawn_blocking(move || {
        if let Err(error) = db.insert_usage_turn(&row) {
            eprintln!("[usage] storing the turn of {} failed: {error}", row.engine);
        }
    });
}

/// The engine's billing chosen by hand in Settings › Usage and costs, if any.
/// settings.json is read once per finished turn (a small file).
fn user_billing_choice(engine: &str) -> Option<Billing> {
    let settings = crate::settings::read_settings().ok()?;
    billing_of_choice(settings.billing_override(engine)?)
}

/// The Usage page's choice ("subscription" | "api") as a billing.
fn billing_of_choice(choice: &str) -> Option<Billing> {
    match choice {
        "subscription" => Some(Billing::Equivalent),
        "api" => Some(Billing::Spend),
        _ => None,
    }
}

/// Totals over `[fromMs, toMs)`, one row per group, largest cost first.
#[tauri::command]
pub async fn usage_summary(
    db: tauri::State<'_, Arc<Db>>,
    query: UsageQuery,
) -> Result<Vec<UsageRow>, String> {
    db.usage_summary(&query)
}

/// Totals of one conversation, all time, one row per billing kind; empty when
/// nothing is recorded.
#[tauri::command]
pub async fn usage_session_total(
    db: tauri::State<'_, Arc<Db>>,
    engine: String,
    session_id: String,
) -> Result<Vec<UsageRow>, String> {
    db.usage_session_total(&engine, &session_id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_usage_page_choice_maps_to_a_billing() {
        assert_eq!(billing_of_choice("subscription"), Some(Billing::Equivalent));
        assert_eq!(billing_of_choice("api"), Some(Billing::Spend));
        assert_eq!(billing_of_choice("local"), None);
        assert_eq!(billing_of_choice(""), None);
    }
}
