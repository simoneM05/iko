import { invoke } from "./transport";

/**
 * Usage and cost (ticket #7). Contract shared by the Rust side
 * (`usage_summary` / `usage_session_total` commands, the `usage_turns` table,
 * the `rate_limits` engine event) and the UI (status-row meters, the
 * "Uso e costi" page). Money is in US dollars, as the sources report it.
 *
 * Every turn has a billing (#113): real spend (API keys), the subscription
 * equivalent (what the same tokens would cost through the API) or local
 * (tokens only). The three are never summed into one figure.
 */

/** How a turn is paid for. Rust twin: `thock_engine_api::usage::Billing`. */
export type Billing = "spend" | "equivalent" | "local";

export const BILLINGS: readonly Billing[] = ["spend", "equivalent", "local"];

export function isBilling(value: unknown): value is Billing {
  return value === "spend" || value === "equivalent" || value === "local";
}

/** One subscription window, normalised across engines.
 *  Claude `rate_limit_event`: id = rateLimitType (five_hour, seven_day,
 *  seven_day_opus, seven_day_sonnet, overage). Codex
 *  `account/rateLimits/updated`: id = "five_hour" for the primary window when
 *  it lasts 300 minutes, "seven_day" for 10080, else `codex:<limitId>:<mins>`. */
export interface RateLimitWindow {
  id: string;
  /** 0–100, already scaled (Claude's `utilization` is a 0–1 fraction). */
  usedPercent: number | null;
  /** Unix seconds when the window resets; null when unknown. */
  resetsAt: number | null;
  /** Claude: allowed | allowed_warning | rejected; Codex: absent. */
  status?: string;
}

/** Payload of the `rate_limits` engine event (kind "rate_limits" on
 *  engine://event). Limits belong to the account, not the session: the UI
 *  keeps the latest snapshot per engine. Windows not in a payload keep their
 *  previous value (Claude sends one window per event). */
export interface RateLimitsPayload {
  engine: string;
  windows: RateLimitWindow[];
  /** Unix ms when the snapshot was received. */
  receivedAt: number;
}

/** Extra fields the `done` event's `usage` object may now carry. */
export interface TurnCost {
  /** Dollars. Claude Code's own `total_cost_usd` for the turn, or the price
   *  list estimate (tokens × LiteLLM price) for engines that do not report it. */
  cost_usd?: number | null;
  /** true when cost_usd is our estimate, false when the engine reported it. */
  cost_estimated?: boolean;
  /** How the turn is paid for (absent from a backend older than #113). */
  billing?: Billing;
}

export type UsageGroupBy = "day" | "engine" | "model" | "session";

export interface UsageRow {
  /** day: "YYYY-MM-DD" (local time); engine: engine id; model: model id;
   *  session: "<engine>/<sessionId>". */
  key: string;
  /** A row never mixes billings: one key can have up to three rows. */
  billing: Billing;
  turns: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  /** Sum of costs the engines reported. */
  reportedCostUsd: number;
  /** Sum of our estimates for the other turns. */
  estimatedCostUsd: number;
  /** Turns whose model has no price (cost unknown, counted as 0). */
  unpricedTurns: number;
  /** Local "YYYY-MM-DD" and engine of the row, only with `perDay`. */
  day?: string;
  engine?: string;
}

export interface UsageQuery {
  fromMs: number;
  toMs: number;
  groupBy: UsageGroupBy;
  /** One row per day, engine and group, for a chart over time. */
  perDay?: boolean;
}

/** Totals over [fromMs, toMs), one row per group, largest cost first. */
export function usageSummary(query: UsageQuery): Promise<UsageRow[]> {
  return invoke<UsageRow[]>("usage_summary", { query });
}

/** Totals for one conversation, all time, one row per billing it used.
 *  Empty when nothing is recorded. */
export function usageSessionTotal(engine: string, sessionId: string): Promise<UsageRow[]> {
  return invoke<UsageRow[]>("usage_session_total", { engine, sessionId });
}
