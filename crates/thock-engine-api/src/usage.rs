//! Usage and cost of a turn (ticket #7), shared by every engine adapter and by
//! the host that stores each finished turn. The wire shapes mirror
//! `packages/ipc/src/usage.ts`:
//! - [`RateLimitWindow`] is one entry of the `rate_limits` event's `windows`;
//! - the `done` event's `usage` object gains `cost_usd` / `cost_estimated`
//!   ([`settle_turn`] writes them).
//!
//! Money is US dollars. Limits come only from what the CLIs emit on their own
//! stream: nothing here reads credentials or calls a network.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;

/// One subscription window, normalised across engines (`RateLimitWindow` in
/// usage.ts).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RateLimitWindow {
    pub id: String,
    /// 0–100, already scaled.
    pub used_percent: Option<f64>,
    /// Unix seconds when the window resets.
    pub resets_at: Option<i64>,
    /// Claude: allowed | allowed_warning | rejected. Absent for Codex.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status: Option<String>,
}

/// A utilisation reported as a 0–1 fraction (Claude), scaled to 0–100. A value
/// above 1 is taken as already being a percent.
pub fn percent_from_fraction(value: f64) -> Option<f64> {
    if !value.is_finite() || value < 0.0 {
        return None;
    }
    Some(if value > 1.0 { value } else { value * 100.0 })
}

/// A reset instant as unix seconds. Accepts a number or a numeric string; a
/// value that looks like milliseconds (> 1e12) is divided by 1000.
pub fn resets_at_secs(value: &Value) -> Option<i64> {
    let raw = match value {
        Value::Number(n) => n.as_f64()?,
        Value::String(s) => s.trim().parse::<f64>().ok()?,
        _ => return None,
    };
    if !raw.is_finite() || raw <= 0.0 {
        return None;
    }
    let secs = if raw > 1e12 { raw / 1000.0 } else { raw };
    Some(secs.round() as i64)
}

/// Token buckets of one turn. The four parts never overlap: `input` is the
/// uncached prompt, cache reads and writes are counted on their own.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct TokenCounts {
    pub input: u64,
    pub output: u64,
    pub cache_read: u64,
    pub cache_write: u64,
}

impl TokenCounts {
    pub fn is_empty(&self) -> bool {
        self.input == 0 && self.output == 0 && self.cache_read == 0 && self.cache_write == 0
    }
}

fn num(u: &Value, key: &str) -> u64 {
    match u.get(key) {
        Some(Value::Number(n)) => n
            .as_u64()
            .or_else(|| n.as_f64().filter(|f| *f > 0.0).map(|f| f as u64))
            .unwrap_or(0),
        _ => 0,
    }
}

fn first(u: &Value, keys: &[&str]) -> u64 {
    keys.iter().map(|key| num(u, key)).find(|n| *n > 0).unwrap_or(0)
}

/// Normalise the per-engine usage shapes into one token breakdown — the Rust
/// twin of `parseUsage` in packages/chat/src/features/chat/usage.ts: snake_case
/// for claude/codex, bare keys for pi/omp, camelCase for dsh. Codex counts its
/// cache inside `input_tokens` (`cached_input_tokens` is a part of it), so the
/// cache is folded out there. None when no token was reported.
pub fn token_counts(usage: &Value) -> Option<TokenCounts> {
    if !usage.is_object() {
        return None;
    }
    let info = usage.get("info").filter(|v| v.is_object()).unwrap_or(usage);
    let u = info
        .get("last_token_usage")
        .filter(|v| v.is_object())
        .unwrap_or(info);
    let reported_input = first(u, &["input_tokens", "input", "inputTokens"]);
    let output = first(u, &["output_tokens", "output", "outputTokens"]);
    let cache_read = first(
        u,
        &[
            "cache_read_input_tokens",
            "cacheRead",
            "cached_input_tokens",
            "cacheReadTokens",
        ],
    );
    let cache_write = first(
        u,
        &[
            "cache_creation_input_tokens",
            "cacheWrite",
            "cache_write_input_tokens",
            "cacheWriteTokens",
        ],
    );
    let cache_inside_input = matches!(u.get("cached_input_tokens"), Some(Value::Number(_)));
    let input = if cache_inside_input {
        reported_input.saturating_sub(cache_read + cache_write)
    } else {
        reported_input
    };
    let counts = TokenCounts {
        input,
        output,
        cache_read,
        cache_write,
    };
    (!counts.is_empty()).then_some(counts)
}

/// Billable totals of the turn that is finishing, when the engine reports
/// them apart from the `done` usage (whose numbers feed the context meter and
/// may be an occupancy rather than a bill: Claude after compaction, Codex's
/// last response). Carried by [`crate::events::EngineEvent::TurnTotals`].
#[derive(Debug, Clone, Default, PartialEq)]
pub struct TurnTotals {
    pub tokens: TokenCounts,
    /// The engine's own cost for the turn, in dollars.
    pub cost_usd: Option<f64>,
    pub duration_ms: Option<u64>,
    /// The model that did most of the turn's work, when the engine names it.
    pub model: Option<String>,
}

// ==================== price list ====================

/// Dollars per token. A missing cache price counts as 0 (the LiteLLM row has
/// none, typically because the provider does not bill that bucket apart).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ModelPrice {
    pub input: f64,
    pub output: f64,
    pub cache_read: Option<f64>,
    pub cache_write: Option<f64>,
}

impl ModelPrice {
    pub fn cost(&self, tokens: &TokenCounts) -> f64 {
        tokens.input as f64 * self.input
            + tokens.output as f64 * self.output
            + tokens.cache_read as f64 * self.cache_read.unwrap_or(0.0)
            + tokens.cache_write as f64 * self.cache_write.unwrap_or(0.0)
    }
}

/// First-party providers win when several LiteLLM keys share a bare id.
const PROVIDER_PREFERENCE: [&str; 12] = [
    "anthropic",
    "openai",
    "deepseek",
    "moonshot",
    "xai",
    "gemini",
    "mistral",
    "zai",
    "minimax",
    "dashscope",
    "openrouter",
    "vertex_ai",
];

/// The LiteLLM snapshot (apps/desktop/src-tauri/resources/pricing/
/// model-prices.json, built by apps/desktop/scripts/build-model-prices.mjs):
/// `{ "snapshotDate", "models": { "<id>": [input, output, cacheRead|null,
/// cacheWrite|null] } }`.
pub struct PriceTable {
    prices: HashMap<String, ModelPrice>,
    /// lowercase id → table id
    lower: HashMap<String, String>,
    /// lowercase id without provider path → provider-prefixed table ids
    bare: HashMap<String, Vec<String>>,
}

#[derive(Deserialize)]
struct Snapshot {
    models: HashMap<String, [Option<f64>; 4]>,
}

impl PriceTable {
    pub fn parse(text: &str) -> Result<Self, String> {
        let snapshot: Snapshot =
            serde_json::from_str(text).map_err(|e| format!("price table: {e}"))?;
        let mut prices = HashMap::with_capacity(snapshot.models.len());
        for (id, [input, output, cache_read, cache_write]) in snapshot.models {
            if let (Some(input), Some(output)) = (input, output) {
                prices.insert(
                    id,
                    ModelPrice {
                        input,
                        output,
                        cache_read,
                        cache_write,
                    },
                );
            }
        }
        let mut ids: Vec<&String> = prices.keys().collect();
        ids.sort();
        let mut lower = HashMap::new();
        let mut bare: HashMap<String, Vec<String>> = HashMap::new();
        for id in ids {
            let lowered = id.to_lowercase();
            if let Some((_, tail)) = lowered.rsplit_once('/') {
                bare.entry(tail.to_string()).or_default().push(id.clone());
            }
            lower.entry(lowered).or_insert_with(|| id.clone());
        }
        Ok(Self {
            prices,
            lower,
            bare,
        })
    }

    pub fn len(&self) -> usize {
        self.prices.len()
    }

    pub fn is_empty(&self) -> bool {
        self.prices.is_empty()
    }

    pub fn price(&self, model: &str) -> Option<ModelPrice> {
        self.resolve(model).and_then(|id| self.prices.get(&id).copied())
    }

    /// Table id for `model`: exact → lowercase → without provider prefix /
    /// `[1m]` marker → without date suffix → Claude dotted version →
    /// provider-prefixed table ids → a mode suffix (`-high`, `-thinking`…)
    /// stripped. Any other suffix names a different model, which stays
    /// unpriced rather than borrowing a price.
    pub fn resolve(&self, model: &str) -> Option<String> {
        let raw = model.trim();
        if raw.is_empty() || raw == "unknown" || raw == "default" {
            return None;
        }
        if self.prices.contains_key(raw) {
            return Some(raw.to_string());
        }
        let candidates = candidates(raw);
        if let Some(id) = candidates.iter().find_map(|c| self.lower.get(c)) {
            return Some(id.clone());
        }
        if let Some(id) = candidates
            .iter()
            .find_map(|c| self.bare.get(c).and_then(|ids| preferred(ids)))
        {
            return Some(id);
        }
        candidates.iter().find_map(|c| self.longest_prefix(c))
    }

    fn longest_prefix(&self, candidate: &str) -> Option<String> {
        let mut cut = candidate.len();
        while let Some(pos) = candidate[..cut].rfind(['-', ':', '@', '_', '/']) {
            let segment = &candidate[pos + 1..cut];
            if pos < 3 || !MODE_SUFFIXES.contains(&segment) {
                return None;
            }
            let prefix = &candidate[..pos];
            if let Some(id) = self.lower.get(prefix) {
                return Some(id.clone());
            }
            if let Some(id) = self.bare.get(prefix).and_then(|ids| preferred(ids)) {
                return Some(id);
            }
            cut = pos;
        }
        None
    }
}

/// Suffixes that pick a mode of one model rather than a different model.
const MODE_SUFFIXES: &[&str] = &[
    "minimal", "low", "medium", "high", "xhigh", "max", "thinking", "nothinking", "latest", "free",
];

fn preferred(ids: &[String]) -> Option<String> {
    let rank = |id: &str| {
        let provider = id.split('/').next().unwrap_or_default();
        PROVIDER_PREFERENCE
            .iter()
            .position(|p| *p == provider)
            .unwrap_or(PROVIDER_PREFERENCE.len())
    };
    ids.iter()
        .min_by(|a, b| rank(a).cmp(&rank(b)).then(a.cmp(b)))
        .cloned()
}

/// `-20250929`, `@20250929`, `_20250929`, `-2025-09-29`, `@2025-09-29`.
fn strip_date_suffix(id: &str) -> &str {
    let bytes = id.as_bytes();
    let digits = |s: &[u8]| s.iter().all(u8::is_ascii_digit);
    let n = bytes.len();
    if n > 9 && matches!(bytes[n - 9], b'-' | b'@' | b'_') && digits(&bytes[n - 8..]) {
        return &id[..n - 9];
    }
    if n > 11
        && matches!(bytes[n - 11], b'-' | b'@')
        && digits(&bytes[n - 10..n - 6])
        && bytes[n - 6] == b'-'
        && digits(&bytes[n - 5..n - 3])
        && bytes[n - 3] == b'-'
        && digits(&bytes[n - 2..])
    {
        return &id[..n - 11];
    }
    id
}

/// `claude-opus-4.5…` → `claude-opus-4-5…` (LiteLLM uses dashes).
fn claude_dashed(id: &str) -> String {
    static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let re = RE.get_or_init(|| {
        regex::Regex::new(r"^claude-(opus|sonnet|haiku|fable)-(\d+)\.(\d+)").expect("static regex")
    });
    re.replace(id, "claude-$1-$2-$3").into_owned()
}

/// Normalised lookup ids, most specific first, without duplicates.
fn candidates(raw: &str) -> Vec<String> {
    let lower = raw.to_lowercase();
    // `anthropic/claude-x`, `openrouter/anthropic/claude-x` → `claude-x`;
    // a `[1m]`-style context marker is not part of the id.
    let tail = lower.rsplit('/').next().unwrap_or(&lower);
    let bare = tail.split('[').next().unwrap_or(tail).trim().to_string();
    let undated = strip_date_suffix(&bare).to_string();
    let claude = claude_dashed(&undated);
    let mut out: Vec<String> = Vec::with_capacity(4);
    for candidate in [lower.clone(), bare, undated, claude] {
        if !candidate.is_empty() && !out.contains(&candidate) {
            out.push(candidate);
        }
    }
    out
}

// ==================== who pays for a turn ====================

/// How a turn is paid for (ticket #7, decision on #7, work in #113). The three
/// kinds are never summed into one figure:
/// - `Spend`: real money, an API key billed per token;
/// - `Equivalent`: a subscription (Claude Pro/Max, ChatGPT plan). The dollars
///   are what the same tokens would cost through the API;
/// - `Local`: a model running on this machine. Tokens only, no money.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Billing {
    Spend,
    Equivalent,
    Local,
}

impl Billing {
    /// Wire and database spelling (`billing` in usage.ts, `usage_turns.billing`).
    pub fn as_str(self) -> &'static str {
        match self {
            Billing::Spend => "spend",
            Billing::Equivalent => "equivalent",
            Billing::Local => "local",
        }
    }

    pub fn parse(value: &str) -> Option<Billing> {
        match value.trim() {
            "spend" => Some(Billing::Spend),
            "equivalent" => Some(Billing::Equivalent),
            "local" => Some(Billing::Local),
            _ => None,
        }
    }
}

/// Engines whose models always run on this machine.
const LOCAL_ENGINES: &[&str] = &["local", "ollama", "lmstudio"];
/// Model id prefixes that name a local runtime (`ollama/llama3` through Pi or
/// OpenCode, for example).
const LOCAL_MODEL_PREFIXES: &[&str] = &["ollama/", "ollama:", "lmstudio/", "lm_studio/"];
/// Engines Thock drives through a subscription login by default.
const SUBSCRIPTION_ENGINES: &[&str] = &["claude", "codex"];

/// The rule used when nothing better is known: the engine's usual way of
/// paying. Also the one-off assignment of the turns stored before the column
/// existed (decision 7 on #7).
pub fn default_billing(engine: &str) -> Billing {
    if LOCAL_ENGINES.contains(&engine) {
        Billing::Local
    } else if SUBSCRIPTION_ENGINES.contains(&engine) {
        Billing::Equivalent
    } else {
        Billing::Spend
    }
}

fn local_model(model: Option<&str>) -> bool {
    model.is_some_and(|m| {
        let m = m.trim().to_ascii_lowercase();
        LOCAL_MODEL_PREFIXES.iter().any(|p| m.starts_with(p))
    })
}

/// Billing of one turn, strongest signal first:
/// 1. a local engine or local model: always `Local` (no override turns a
///    local model into money);
/// 2. the user's per-engine choice in the Usage page (`Abbonamento` / `API`);
/// 3. what the engine said on its own stream this turn (`hint`: Claude's
///    `apiKeySource`, or subscription limits seen from that engine);
/// 4. [`default_billing`].
pub fn classify_billing(
    engine: &str,
    model: Option<&str>,
    hint: Option<Billing>,
    user_choice: Option<Billing>,
) -> Billing {
    if default_billing(engine) == Billing::Local || local_model(model) {
        return Billing::Local;
    }
    user_choice
        .filter(|b| *b != Billing::Local)
        .or(hint)
        .unwrap_or_else(|| default_billing(engine))
}

/// Claude Code's `system/init` names where its credentials come from:
/// `"none"` means the claude.ai login (a subscription); any other source
/// (`ANTHROPIC_API_KEY`, an `apiKeyHelper`, …) is an API key billed per token.
/// Absent or empty: no signal.
pub fn billing_from_api_key_source(value: Option<&Value>) -> Option<Billing> {
    let source = value?.as_str()?.trim();
    if source.is_empty() {
        None
    } else if source.eq_ignore_ascii_case("none") {
        Some(Billing::Equivalent)
    } else {
        Some(Billing::Spend)
    }
}

/// Engines that sent subscription limits during this app run. Limits belong
/// to a subscription account, so a turn of such an engine with no stronger
/// signal is a subscription turn. Process-wide, never stored.
fn limits_seen() -> &'static std::sync::Mutex<std::collections::HashSet<String>> {
    static SEEN: std::sync::OnceLock<std::sync::Mutex<std::collections::HashSet<String>>> =
        std::sync::OnceLock::new();
    SEEN.get_or_init(Default::default)
}

/// Record that `engine` sent subscription limits (the `rate_limits` event).
pub fn note_limits_from(engine: &str) {
    if let Ok(mut seen) = limits_seen().lock() {
        seen.insert(engine.to_string());
    }
}

/// Whether `engine` sent subscription limits during this app run.
pub fn limits_seen_from(engine: &str) -> bool {
    limits_seen().lock().map(|seen| seen.contains(engine)).unwrap_or(false)
}

// ==================== settling a turn ====================

/// What gets stored for one finished turn (the host's `usage_turns` row,
/// minus the identity columns the host knows).
#[derive(Debug, Clone, PartialEq)]
pub struct TurnRecord {
    pub model: Option<String>,
    pub tokens: TokenCounts,
    /// None when the engine reported no cost and the model has no price.
    pub cost_usd: Option<f64>,
    /// `cost_usd` is our price-list estimate, not the engine's figure.
    pub cost_estimated: bool,
    pub duration_ms: Option<u64>,
}

fn positive_cost(value: Option<&Value>) -> Option<f64> {
    value
        .and_then(Value::as_f64)
        .filter(|cost| cost.is_finite() && *cost >= 0.0)
}

/// Settle the cost of a finished turn and say what to store.
///
/// The turn's tokens are the engine's billable totals when it sent some
/// ([`TurnTotals`]), else the `done` usage normalised by [`token_counts`].
/// The cost is the engine's own (`usage.cost_usd` not marked estimated, or the
/// totals' cost); without one it is `tokens × price` from `price_of(model)`,
/// written back into `usage` as `cost_usd` + `cost_estimated: true` so the UI
/// shows it live. A model without a price leaves the cost unknown (None).
/// Returns None when the turn reported no tokens and no non-zero cost.
pub fn settle_turn(
    usage: Option<&mut Value>,
    totals: Option<TurnTotals>,
    model: Option<&str>,
    price_of: impl FnOnce(&str) -> Option<ModelPrice>,
) -> Option<TurnRecord> {
    let mut usage = usage.filter(|u| u.is_object());
    let usage_reported = usage.as_deref().and_then(|u| {
        let estimated = u.get("cost_estimated").and_then(Value::as_bool) == Some(true);
        (!estimated).then(|| positive_cost(u.get("cost_usd"))).flatten()
    });
    let totals = totals.unwrap_or_default();
    let tokens = if totals.tokens.is_empty() {
        usage.as_deref().and_then(token_counts)
    } else {
        Some(totals.tokens)
    };
    let reported = usage_reported.or(totals.cost_usd.filter(|c| c.is_finite() && *c >= 0.0));
    // Nothing billed (no tokens, no cost or a zero one): nothing to store.
    if tokens.is_none() && reported.map_or(true, |cost| cost == 0.0) {
        return None;
    }
    let tokens = tokens.unwrap_or_default();
    let model = totals
        .model
        .clone()
        .or_else(|| model.map(str::to_string))
        .filter(|m| !m.trim().is_empty());
    let duration_ms = totals.duration_ms.or_else(|| {
        usage
            .as_deref()
            .and_then(|u| u.get("duration_ms"))
            .and_then(Value::as_u64)
    });
    let (cost_usd, cost_estimated) = match reported {
        Some(cost) => (Some(cost), false),
        None => match model.as_deref().and_then(price_of) {
            Some(price) => (Some(price.cost(&tokens)), true),
            None => (None, false),
        },
    };
    if let (Some(cost), Some(object)) = (cost_usd, usage.as_deref_mut().and_then(Value::as_object_mut)) {
        object.insert("cost_usd".to_string(), Value::from(cost));
        object.insert("cost_estimated".to_string(), Value::Bool(cost_estimated));
    }
    Some(TurnRecord {
        model,
        tokens,
        cost_usd,
        cost_estimated,
        duration_ms,
    })
}

/// Stamp the turn's billing on what gets stored and on the `done` usage the
/// UI reads live (`billing`). A local turn costs no money: whatever price a
/// hosted copy of the model has, its cost is 0 and not an estimate.
pub fn apply_billing(record: &mut TurnRecord, usage: Option<&mut Value>, billing: Billing) {
    if billing == Billing::Local {
        record.cost_usd = Some(0.0);
        record.cost_estimated = false;
    }
    if let Some(object) = usage.and_then(Value::as_object_mut) {
        object.insert("billing".to_string(), Value::from(billing.as_str()));
        if billing == Billing::Local {
            object.insert("cost_usd".to_string(), Value::from(0.0));
            object.insert("cost_estimated".to_string(), Value::Bool(false));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn table() -> PriceTable {
        PriceTable::parse(
            r#"{"source":"litellm","snapshotDate":"2026-10-28","models":{
                "claude-sonnet-4-5": [0.000003, 0.000015, 3e-7, 3.75e-6],
                "claude-sonnet-4-5-20250929": [0.000003, 0.000015, 3e-7, 3.75e-6],
                "gpt-5.5": [0.000005, 0.00003, 5e-7, null],
                "azure/eu/gpt-5.5": [0.0000055, 0.000033, 5.5e-7, null],
                "openai/gpt-9": [0.000001, 0.000002, null, null],
                "vertex_ai/gpt-9": [0.000009, 0.000009, null, null],
                "broken": [null, 0.000001, null, null]
            }}"#,
        )
        .unwrap()
    }

    #[test]
    fn price_matching_exact_then_normalised() {
        let t = table();
        assert_eq!(t.len(), 6, "rows without an input price are dropped");
        assert_eq!(t.resolve("gpt-5.5").as_deref(), Some("gpt-5.5"));
        assert_eq!(t.resolve("GPT-5.5").as_deref(), Some("gpt-5.5"));
        assert_eq!(t.resolve("openai/gpt-5.5").as_deref(), Some("gpt-5.5"));
        // Date suffix and `[1m]` marker go; dotted Claude versions become dashed.
        assert_eq!(
            t.resolve("claude-sonnet-4-5-20250929").as_deref(),
            Some("claude-sonnet-4-5-20250929")
        );
        assert_eq!(t.resolve("claude-sonnet-4-5-20991231").as_deref(), Some("claude-sonnet-4-5"));
        assert_eq!(t.resolve("claude-sonnet-4.5[1m]").as_deref(), Some("claude-sonnet-4-5"));
        // Only provider-prefixed rows: the first-party provider wins.
        assert_eq!(t.resolve("gpt-9").as_deref(), Some("openai/gpt-9"));
        // Mode suffix strips; any other suffix is a different model.
        assert_eq!(t.resolve("gpt-5.5-high").as_deref(), Some("gpt-5.5"));
        assert_eq!(t.resolve("gpt-5.5-pro"), None);
        assert_eq!(t.resolve("llama3:8b"), None);
        assert_eq!(t.resolve(""), None);
        assert_eq!(t.resolve("broken"), None);
    }

    #[test]
    fn estimate_multiplies_each_bucket_and_null_cache_price_is_zero() {
        let t = table();
        let tokens = TokenCounts {
            input: 1_000,
            output: 100,
            cache_read: 10_000,
            cache_write: 500,
        };
        let sonnet = t.price("claude-sonnet-4-5").unwrap();
        let expected = 1_000.0 * 3e-6 + 100.0 * 15e-6 + 10_000.0 * 3e-7 + 500.0 * 3.75e-6;
        assert!((sonnet.cost(&tokens) - expected).abs() < 1e-12);
        let gpt = t.price("gpt-5.5").unwrap();
        let expected = 1_000.0 * 5e-6 + 100.0 * 30e-6 + 10_000.0 * 5e-7; // cache write: no price
        assert!((gpt.cost(&tokens) - expected).abs() < 1e-12);
    }

    #[test]
    fn token_counts_normalise_engine_shapes() {
        // Claude: cache outside input.
        assert_eq!(
            token_counts(&json!({"input_tokens": 10, "output_tokens": 5,
                "cache_read_input_tokens": 100, "cache_creation_input_tokens": 7})),
            Some(TokenCounts { input: 10, output: 5, cache_read: 100, cache_write: 7 })
        );
        // Codex: cached tokens are part of input_tokens.
        assert_eq!(
            token_counts(&json!({"input_tokens": 1000, "cached_input_tokens": 800,
                "output_tokens": 50, "total_tokens": 1050})),
            Some(TokenCounts { input: 200, output: 50, cache_read: 800, cache_write: 0 })
        );
        // dsh camelCase, pi bare keys.
        assert_eq!(
            token_counts(&json!({"inputTokens": 3, "outputTokens": 4, "cacheReadTokens": 5})),
            Some(TokenCounts { input: 3, output: 4, cache_read: 5, cache_write: 0 })
        );
        assert_eq!(
            token_counts(&json!({"input": 3, "output": 4, "cacheWrite": 2})),
            Some(TokenCounts { input: 3, output: 4, cache_read: 0, cache_write: 2 })
        );
        assert_eq!(token_counts(&json!({"model_context_window": 200000})), None);
        assert_eq!(token_counts(&Value::Null), None);
    }

    #[test]
    fn reported_cost_wins_and_is_not_estimated() {
        let mut usage = json!({"input_tokens": 10, "output_tokens": 5,
            "cost_usd": 0.25, "cost_estimated": false});
        let record = settle_turn(Some(&mut usage), None, Some("gpt-5.5"), |_| {
            panic!("a reported cost needs no price")
        })
        .unwrap();
        assert_eq!(record.cost_usd, Some(0.25));
        assert!(!record.cost_estimated);
        assert_eq!(usage["cost_usd"], json!(0.25));
        assert_eq!(usage["cost_estimated"], json!(false));
    }

    #[test]
    fn missing_cost_is_estimated_and_written_into_usage() {
        let t = table();
        let mut usage = json!({"input_tokens": 1000, "cached_input_tokens": 0, "output_tokens": 100});
        let record = settle_turn(Some(&mut usage), None, Some("gpt-5.5"), |m| t.price(m)).unwrap();
        let expected = 1000.0 * 5e-6 + 100.0 * 30e-6;
        assert!((record.cost_usd.unwrap() - expected).abs() < 1e-12);
        assert!(record.cost_estimated);
        assert_eq!(usage["cost_estimated"], json!(true));
        assert!((usage["cost_usd"].as_f64().unwrap() - expected).abs() < 1e-12);
        assert_eq!(record.model.as_deref(), Some("gpt-5.5"));
    }

    #[test]
    fn unpriced_model_leaves_cost_unknown() {
        let mut usage = json!({"input_tokens": 1000, "output_tokens": 100});
        let record = settle_turn(Some(&mut usage), None, Some("llama3:8b"), |_| None).unwrap();
        assert_eq!(record.cost_usd, None);
        assert!(!record.cost_estimated);
        assert!(usage.get("cost_usd").is_none());
        // No model at all: same.
        let record = settle_turn(None, Some(TurnTotals {
            tokens: TokenCounts { input: 1, ..Default::default() },
            ..Default::default()
        }), None, |_| panic!("no model, no lookup")).unwrap();
        assert_eq!(record.cost_usd, None);
    }

    #[test]
    fn totals_override_the_occupancy_usage() {
        let mut usage = json!({"input_tokens": 5, "output_tokens": 1, "cost_usd": 0.5});
        let totals = TurnTotals {
            tokens: TokenCounts { input: 900, output: 90, cache_read: 9, cache_write: 0 },
            cost_usd: None,
            duration_ms: Some(1234),
            model: Some("claude-sonnet-4-5".into()),
        };
        let record = settle_turn(Some(&mut usage), Some(totals), Some("other"), |_| None).unwrap();
        assert_eq!(record.tokens.input, 900);
        assert_eq!(record.cost_usd, Some(0.5));
        assert_eq!(record.duration_ms, Some(1234));
        assert_eq!(record.model.as_deref(), Some("claude-sonnet-4-5"));
        // Nothing at all: no record.
        assert_eq!(settle_turn(None, None, Some("gpt-5.5"), |_| None), None);
    }

    #[test]
    fn rate_limit_helpers() {
        assert_eq!(percent_from_fraction(0.42), Some(42.0));
        assert_eq!(percent_from_fraction(1.0), Some(100.0));
        assert_eq!(percent_from_fraction(73.0), Some(73.0));
        assert_eq!(percent_from_fraction(-1.0), None);
        assert_eq!(resets_at_secs(&json!(1_765_000_000)), Some(1_765_000_000));
        assert_eq!(resets_at_secs(&json!(1_765_000_000_123_i64)), Some(1_765_000_000));
        assert_eq!(resets_at_secs(&json!("1765000000")), Some(1_765_000_000));
        assert_eq!(resets_at_secs(&json!(null)), None);
        assert_eq!(
            serde_json::to_value(RateLimitWindow {
                id: "five_hour".into(),
                used_percent: Some(12.5),
                resets_at: None,
                status: None,
            })
            .unwrap(),
            json!({"id": "five_hour", "usedPercent": 12.5, "resetsAt": null})
        );
    }

    // ---- billing (#113) ----

    #[test]
    fn default_billing_follows_the_engine() {
        assert_eq!(default_billing("claude"), Billing::Equivalent);
        assert_eq!(default_billing("codex"), Billing::Equivalent);
        assert_eq!(default_billing("ollama"), Billing::Local);
        assert_eq!(default_billing("pi"), Billing::Spend);
        assert_eq!(default_billing("grok"), Billing::Spend);
    }

    #[test]
    fn classify_billing_takes_the_strongest_signal() {
        // Stream hint beats the default.
        assert_eq!(classify_billing("claude", None, Some(Billing::Spend), None), Billing::Spend);
        assert_eq!(classify_billing("pi", None, Some(Billing::Equivalent), None), Billing::Equivalent);
        // The user's choice beats the stream.
        assert_eq!(
            classify_billing("claude", None, Some(Billing::Equivalent), Some(Billing::Spend)),
            Billing::Spend
        );
        // No signal: the default.
        assert_eq!(classify_billing("codex", None, None, None), Billing::Equivalent);
        // Local wins over everything, and a user choice can never be "local".
        assert_eq!(classify_billing("ollama", None, Some(Billing::Spend), Some(Billing::Spend)), Billing::Local);
        assert_eq!(classify_billing("pi", Some("ollama/llama3.3"), None, Some(Billing::Spend)), Billing::Local);
        assert_eq!(classify_billing("pi", Some("Ollama:qwen3"), None, None), Billing::Local);
        assert_eq!(classify_billing("grok", None, None, Some(Billing::Local)), Billing::Spend);
    }

    #[test]
    fn api_key_source_none_is_the_subscription() {
        assert_eq!(billing_from_api_key_source(Some(&json!("none"))), Some(Billing::Equivalent));
        assert_eq!(billing_from_api_key_source(Some(&json!("ANTHROPIC_API_KEY"))), Some(Billing::Spend));
        assert_eq!(billing_from_api_key_source(Some(&json!("apiKeyHelper"))), Some(Billing::Spend));
        assert_eq!(billing_from_api_key_source(Some(&json!(""))), None);
        assert_eq!(billing_from_api_key_source(Some(&json!(3))), None);
        assert_eq!(billing_from_api_key_source(None), None);
    }

    #[test]
    fn billing_round_trips_its_wire_spelling() {
        for b in [Billing::Spend, Billing::Equivalent, Billing::Local] {
            assert_eq!(Billing::parse(b.as_str()), Some(b));
            assert_eq!(serde_json::to_value(b).unwrap(), json!(b.as_str()));
        }
        assert_eq!(Billing::parse("subscription"), None);
    }

    #[test]
    fn limits_seen_is_per_engine() {
        assert!(!limits_seen_from("test-engine-limits-a"));
        note_limits_from("test-engine-limits-a");
        assert!(limits_seen_from("test-engine-limits-a"));
        assert!(!limits_seen_from("test-engine-limits-b"));
    }

    #[test]
    fn apply_billing_stamps_usage_and_zeroes_local_turns() {
        let record = || TurnRecord {
            model: Some("llama3".into()),
            tokens: TokenCounts { input: 10, output: 5, cache_read: 0, cache_write: 0 },
            cost_usd: Some(0.02),
            cost_estimated: true,
            duration_ms: None,
        };
        let mut r = record();
        let mut usage = json!({"input_tokens": 10, "cost_usd": 0.02, "cost_estimated": true});
        apply_billing(&mut r, Some(&mut usage), Billing::Local);
        assert_eq!((r.cost_usd, r.cost_estimated), (Some(0.0), false));
        assert_eq!(usage["billing"], "local");
        assert_eq!(usage["cost_usd"], 0.0);
        assert_eq!(usage["cost_estimated"], false);

        let mut r = record();
        let mut usage = json!({"cost_usd": 0.02, "cost_estimated": true});
        apply_billing(&mut r, Some(&mut usage), Billing::Equivalent);
        assert_eq!((r.cost_usd, r.cost_estimated), (Some(0.02), true), "money untouched");
        assert_eq!(usage["billing"], "equivalent");
        assert_eq!(usage["cost_usd"], 0.02);

        let mut r = record();
        apply_billing(&mut r, None, Billing::Spend);
        assert_eq!(r.cost_usd, Some(0.02));
    }
}
