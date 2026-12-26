import { create } from "zustand";
import type { RateLimitsPayload, RateLimitWindow } from "@thock/ipc/usage";
import {
  addTurn,
  emptyParts,
  liveTurnFromUsage,
  type CostParts,
  type LiveTurn,
} from "./cost-counter";
import { recordLimitReading } from "./limit-samples";

export { formatUsd } from "./cost-counter";

/**
 * Plan limits and turn costs (ticket #7), the frontend half.
 *
 * Limits belong to the account, not to a conversation: the store keeps the
 * latest snapshot per engine, fed only by the `rate_limits` engine event
 * (no fetch, no polling: limits arrive with turns). Claude sends one window
 * per event, so a payload merges into the previous snapshot by window id.
 * Each reading also joins the limit's history (limit-samples.ts), which
 * Settings › Usage draws.
 *
 * Turn costs are summed per conversation (`<engine>/<sessionId>`, the same
 * key `usage_summary` uses for groupBy "session") from the `cost_usd` and
 * `billing` the `done` event's usage carries, one part per billing (#113).
 * The all-time total comes from the backend (`usageSessionTotal`); the
 * counter adds what arrived since it read it (cost-counter.ts).
 */

export interface SessionCost {
  /** Turns seen since the app started, one part per billing. */
  parts: CostParts;
  /** The newest of them. */
  last: LiveTurn | null;
}

interface UsageLimitsState {
  byEngine: Record<string, RateLimitsPayload>;
  sessionCosts: Record<string, SessionCost>;
  /** Real spend (billing "spend") of every turn since the app started, all
   *  conversations: the budget adds it to the month it read. */
  liveSpendUsd: number;
}

export const useUsageLimitsStore = create<UsageLimitsState>(() => ({
  byEngine: {},
  sessionCosts: {},
  liveSpendUsd: 0,
}));

/** Windows of `next` replace the same ids in `prev`; the others stay. */
export function mergeRateLimits(
  prev: RateLimitsPayload | undefined,
  next: RateLimitsPayload,
): RateLimitsPayload {
  if (!prev) return next;
  const incoming = new Set(next.windows.map((w) => w.id));
  return {
    engine: next.engine,
    windows: [...prev.windows.filter((w) => !incoming.has(w.id)), ...next.windows],
    receivedAt: Math.max(prev.receivedAt, next.receivedAt),
  };
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Validate an event's data; malformed windows are dropped, not guessed. */
export function parseRateLimitsPayload(
  data: unknown,
  fallbackEngine: string,
): RateLimitsPayload | null {
  if (!data || typeof data !== "object") return null;
  const raw = data as Record<string, unknown>;
  if (!Array.isArray(raw.windows)) return null;
  const windows: RateLimitWindow[] = [];
  for (const item of raw.windows) {
    if (!item || typeof item !== "object") continue;
    const w = item as Record<string, unknown>;
    if (typeof w.id !== "string" || !w.id) continue;
    windows.push({
      id: w.id,
      usedPercent: num(w.usedPercent),
      resetsAt: num(w.resetsAt),
      ...(typeof w.status === "string" ? { status: w.status } : {}),
    });
  }
  if (windows.length === 0) return null;
  return {
    engine: typeof raw.engine === "string" && raw.engine ? raw.engine : fallbackEngine,
    windows,
    receivedAt: num(raw.receivedAt) ?? Date.now(),
  };
}

/** Engine-event entry point for kind "rate_limits". */
export function applyRateLimitsEvent(data: unknown, engine: string): RateLimitsPayload | null {
  const payload = parseRateLimitsPayload(data, engine);
  if (!payload) return null;
  recordLimitReading(payload);
  useUsageLimitsStore.setState((s) => ({
    byEngine: {
      ...s.byEngine,
      [payload.engine]: mergeRateLimits(s.byEngine[payload.engine], payload),
    },
  }));
  return payload;
}

export function sessionCostKey(engine: string, sessionId: string): string {
  return `${engine}/${sessionId}`;
}

/** Fold one `done` usage object into its conversation's live parts. A usage
 *  the backend stamped nothing on (no `billing`, no `cost_usd`: no tokens
 *  were billed) leaves everything untouched. */
export function recordTurnCost(engine: string, sessionId: string | null, usage: unknown): void {
  const turn = liveTurnFromUsage(usage);
  if (!turn) return;
  const spend = turn.billing === "spend" ? (turn.usd ?? 0) : 0;
  useUsageLimitsStore.setState((s) => {
    const next: Partial<UsageLimitsState> = { liveSpendUsd: s.liveSpendUsd + spend };
    if (sessionId) {
      const key = sessionCostKey(engine, sessionId);
      const prev = s.sessionCosts[key]?.parts ?? emptyParts();
      next.sessionCosts = { ...s.sessionCosts, [key]: { parts: addTurn(prev, turn), last: turn } };
    }
    return next;
  });
}

// Meter rules and formatting live in usage-limit-rules.ts (plain logic, no
// store, nothing that reaches IPC), re-exported here for existing callers.
export * from "./usage-limit-rules";
