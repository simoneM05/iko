import { isBilling, BILLINGS, type Billing, type UsageRow } from "@thock/ipc/usage";
import { parseUsage } from "./usage";

/**
 * The cost counter (decision on #7, work in #113): what a conversation, a day
 * or a month cost, split by billing and never summed across billings:
 * - spend: real money (API keys), coloured by the monthly budget;
 * - equivalent: a subscription, shown as what the same tokens would cost
 *   through the API ("$0.42 equiv."), grey, never coloured by the budget;
 * - local: tokens only ("12k tokens").
 * "~" marks only a price-list estimate. Plan-limit percentages stay with the
 * limits icon (#110): nothing here speaks in percent of a plan.
 */

export interface CostPart {
  /** Dollars over the priced turns (local turns are 0). */
  usd: number;
  /** At least one priced turn is our price-list estimate. */
  estimated: boolean;
  turns: number;
  /** Input + output + cache read + cache write. */
  tokens: number;
  /** Turns whose model has no price (their cost is unknown, not 0). */
  unpriced: number;
}

export type CostParts = Record<Billing, CostPart>;

const EMPTY_PART: CostPart = { usd: 0, estimated: false, turns: 0, tokens: 0, unpriced: 0 };

export function emptyParts(): CostParts {
  return { spend: { ...EMPTY_PART }, equivalent: { ...EMPTY_PART }, local: { ...EMPTY_PART } };
}

export function rowTokens(row: UsageRow): number {
  return row.inputTokens + row.outputTokens + row.cacheReadTokens + row.cacheWriteTokens;
}

/** Sum summary rows into one part per billing (rows of an unknown billing,
 *  from a backend older than #113, count as spend like the database does). */
export function partsFromRows(rows: readonly UsageRow[]): CostParts {
  const parts = emptyParts();
  for (const row of rows) {
    const billing: Billing = isBilling(row.billing) ? row.billing : "spend";
    const part = parts[billing];
    part.usd += row.reportedCostUsd + row.estimatedCostUsd;
    part.estimated ||= row.estimatedCostUsd > 0;
    part.turns += row.turns;
    part.tokens += rowTokens(row);
    part.unpriced += row.unpricedTurns;
  }
  return parts;
}

export function addParts(a: CostParts, b: CostParts): CostParts {
  const out = emptyParts();
  for (const billing of BILLINGS) {
    out[billing] = {
      usd: a[billing].usd + b[billing].usd,
      estimated: a[billing].estimated || b[billing].estimated,
      turns: a[billing].turns + b[billing].turns,
      tokens: a[billing].tokens + b[billing].tokens,
      unpriced: a[billing].unpriced + b[billing].unpriced,
    };
  }
  return out;
}

/** What `now` gained over `then` (two snapshots of the same growing sum). */
export function diffParts(now: CostParts, then: CostParts): CostParts {
  const out = emptyParts();
  for (const billing of BILLINGS) {
    const gained = now[billing].turns - then[billing].turns;
    out[billing] = {
      usd: Math.max(0, now[billing].usd - then[billing].usd),
      estimated: gained > 0 && now[billing].estimated,
      turns: Math.max(0, gained),
      tokens: Math.max(0, now[billing].tokens - then[billing].tokens),
      unpriced: Math.max(0, now[billing].unpriced - then[billing].unpriced),
    };
  }
  return out;
}

/** The billing the status-row number shows: real spend first, then the
 *  subscription equivalent, then local tokens; null with no turn at all. */
export function headlineBilling(parts: CostParts): Billing | null {
  for (const billing of BILLINGS) if (parts[billing].turns > 0) return billing;
  return null;
}

/** One finished turn as the `done` event's usage reports it. */
export interface LiveTurn {
  billing: Billing;
  /** null: the model has no price. */
  usd: number | null;
  estimated: boolean;
  tokens: number;
}

/** Read a `done` usage object. Null when the backend recorded nothing for the
 *  turn (it stamps `billing` and `cost_usd` on every turn it stores). */
export function liveTurnFromUsage(usage: unknown): LiveTurn | null {
  if (!usage || typeof usage !== "object") return null;
  const raw = usage as Record<string, unknown>;
  if (!("billing" in raw) && !("cost_usd" in raw)) return null;
  const usd = typeof raw.cost_usd === "number" && Number.isFinite(raw.cost_usd) ? raw.cost_usd : null;
  const parsed = parseUsage(usage);
  return {
    billing: isBilling(raw.billing) ? raw.billing : "spend",
    usd,
    estimated: usd !== null && raw.cost_estimated === true,
    tokens: parsed ? parsed.input + parsed.output + parsed.cacheRead + parsed.cacheWrite : 0,
  };
}

/** Fold one live turn into a conversation's parts. */
export function addTurn(parts: CostParts, turn: LiveTurn): CostParts {
  const prev = parts[turn.billing];
  return {
    ...parts,
    [turn.billing]: {
      usd: prev.usd + (turn.usd ?? 0),
      estimated: prev.estimated || turn.estimated,
      turns: prev.turns + 1,
      tokens: prev.tokens + turn.tokens,
      unpriced: prev.unpriced + (turn.usd === null ? 1 : 0),
    },
  };
}

/* ------------------------------------------------------------- formatting */

/** Dollars in the user's locale, "~" in front when the figure is our
 *  estimate; amounts under a cent read "< 0.01". */
export function formatUsd(usd: number, estimated: boolean, locale: string): string {
  const fmt = new Intl.NumberFormat(locale, {
    style: "currency",
    currency: "USD",
    currencyDisplay: "narrowSymbol",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const body = usd > 0 && usd < 0.01 ? `< ${fmt.format(0.01)}` : fmt.format(usd);
  return estimated ? `~${body}` : body;
}

/** "12k", "1.2M": short token counts. */
export function formatTokenCount(tokens: number, locale: string): string {
  return new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 }).format(tokens);
}

type T = (key: string, options?: Record<string, unknown>) => string;

/** A part as the counter writes it: "$0.42", "$0.42 equiv.", "12k tokens".
 *  A part whose turns all lack a price has no dollar figure: its tokens show. */
export function formatPart(billing: Billing, part: CostPart, locale: string, t: T): string {
  const unknownCost = part.turns > 0 && part.unpriced === part.turns;
  if (billing === "local" || unknownCost) {
    return t("usage.tokensAmount", { amount: formatTokenCount(part.tokens, locale) });
  }
  const amount = formatUsd(part.usd, part.estimated, locale);
  return billing === "equivalent" ? t("usage.equivAmount", { amount }) : amount;
}

/** Name of a billing for labels and the Usage page's "type" column. */
export function billingLabel(billing: Billing, t: T): string {
  return t(`usage.billing.${billing}`);
}

/* ------------------------------------------------------------------ budget */

export type BudgetLevel = "normal" | "warn" | "full";

/** Share of the monthly budget from which the spend turns amber, then red. */
export const BUDGET_WARN_RATIO = 0.8;
export const BUDGET_FULL_RATIO = 1;

/** Colour of the month's real spend against the budget; null when no budget
 *  is set (the setting is off by default). */
export function budgetLevel(spendUsd: number, budgetUsd: number | null | undefined): BudgetLevel | null {
  if (budgetUsd === null || budgetUsd === undefined || !Number.isFinite(budgetUsd) || budgetUsd <= 0) {
    return null;
  }
  const ratio = spendUsd / budgetUsd;
  if (ratio >= BUDGET_FULL_RATIO) return "full";
  if (ratio >= BUDGET_WARN_RATIO) return "warn";
  return "normal";
}

/** [start of the current local calendar month, now + 1 ms) in Unix ms. */
export function monthRange(nowMs: number): { fromMs: number; toMs: number } {
  const now = new Date(nowMs);
  return { fromMs: new Date(now.getFullYear(), now.getMonth(), 1).getTime(), toMs: nowMs + 1 };
}
