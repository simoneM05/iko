import { create } from "zustand";
import type { RateLimitsPayload, RateLimitWindow, UsageRow } from "@thock/ipc/usage";

/**
 * Plan limits and turn costs (ticket #7), the frontend half.
 *
 * Limits belong to the account, not to a conversation: the store keeps the
 * latest snapshot per engine, fed only by the `rate_limits` engine event
 * (no fetch, no polling: limits arrive with turns). Claude sends one window
 * per event, so a payload merges into the previous snapshot by window id.
 *
 * Turn costs are summed per conversation (`<engine>/<sessionId>`, the same
 * key `usage_summary` uses for groupBy "session") from the `cost_usd` the
 * `done` event's usage carries, for the meter's popover. The all-time total
 * comes from the backend (`usageSessionTotal`).
 */

export interface SessionCost {
  /** Dollars summed over the priced turns seen since the app started. */
  usd: number;
  /** At least one of those turns is our estimate, not the engine's figure. */
  estimated: boolean;
  /** Priced turns folded in. */
  turns: number;
}

interface UsageLimitsState {
  byEngine: Record<string, RateLimitsPayload>;
  sessionCosts: Record<string, SessionCost>;
}

export const useUsageLimitsStore = create<UsageLimitsState>(() => ({
  byEngine: {},
  sessionCosts: {},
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
export function applyRateLimitsEvent(data: unknown, engine: string): void {
  const payload = parseRateLimitsPayload(data, engine);
  if (!payload) return;
  useUsageLimitsStore.setState((s) => ({
    byEngine: {
      ...s.byEngine,
      [payload.engine]: mergeRateLimits(s.byEngine[payload.engine], payload),
    },
  }));
}

export function sessionCostKey(engine: string, sessionId: string): string {
  return `${engine}/${sessionId}`;
}

/** Fold one `done` usage object's cost into its conversation's live sum.
 *  A usage without a numeric `cost_usd` (older backend, model with no price)
 *  leaves the sum untouched. */
export function recordTurnCost(engine: string, sessionId: string | null, usage: unknown): void {
  if (!sessionId || !usage || typeof usage !== "object") return;
  const raw = usage as Record<string, unknown>;
  if (!("cost_usd" in raw)) return;
  const usd = num(raw.cost_usd);
  // null = the model has no price: nothing to add (the page counts these).
  if (usd === null) return;
  const key = sessionCostKey(engine, sessionId);
  useUsageLimitsStore.setState((s) => {
    const prev = s.sessionCosts[key] ?? { usd: 0, estimated: false, turns: 0 };
    return {
      sessionCosts: {
        ...s.sessionCosts,
        [key]: {
          usd: prev.usd + usd,
          estimated: prev.estimated || raw.cost_estimated === true,
          turns: prev.turns + 1,
        },
      },
    };
  });
}

/* ------------------------------------------------------------ meter rules */

/** Use from which the status-row meters (context and plan limits) turn
 *  amber, then red (docs/ricerca/design/conversazione.md §context). The
 *  composer re-exports them next to `contextLevel`. */
export const CONTEXT_WARN_PCT = 70;
export const CONTEXT_FULL_PCT = 85;

export type LimitLevel = "normal" | "warn" | "full";

/** Percent used now: a window whose reset time has passed starts over. */
export function effectivePercent(window: RateLimitWindow, nowMs: number): number | null {
  if (window.resetsAt !== null && window.resetsAt * 1000 <= nowMs) return 0;
  return window.usedPercent === null ? null : Math.max(0, Math.min(100, window.usedPercent));
}

/** Colour level: the percentage, raised by Claude's own warning status. */
export function limitLevel(window: RateLimitWindow, nowMs: number): LimitLevel {
  const pct = effectivePercent(window, nowMs) ?? 0;
  const expired = window.resetsAt !== null && window.resetsAt * 1000 <= nowMs;
  if (!expired && window.status === "rejected") return "full";
  if (pct >= CONTEXT_FULL_PCT) return "full";
  if (pct >= CONTEXT_WARN_PCT) return "warn";
  if (!expired && window.status === "allowed_warning") return "warn";
  return "normal";
}

/** The two windows the status-row meter shows, in order: 5 hours, 7 days. */
export function meterWindows(payload: RateLimitsPayload | undefined): RateLimitWindow[] {
  if (!payload) return [];
  return ["five_hour", "seven_day"].flatMap((id) => {
    const w = payload.windows.find((candidate) => candidate.id === id);
    return w ? [w] : [];
  });
}

/** Status-row rule: nothing without data; "full" always; "essential" only
 *  once a window is worth watching (≥ 70% or a warning/rejected status). */
export function limitsMeterVisible(
  windows: RateLimitWindow[],
  mode: "essential" | "full" | "hidden",
  nowMs: number,
): boolean {
  if (mode === "hidden" || windows.length === 0) return false;
  if (mode === "full") return true;
  return windows.some((w) => limitLevel(w, nowMs) !== "normal");
}

/** Popover order: 5 hours, week, model-scoped weeks, then the rest. */
export function sortWindows(windows: RateLimitWindow[]): RateLimitWindow[] {
  const rank = (id: string) =>
    id === "five_hour" ? 0 : id === "seven_day" ? 1 : id.startsWith("seven_day_") ? 2 : 3;
  return [...windows].sort((a, b) => rank(a.id) - rank(b.id) || a.id.localeCompare(b.id));
}

type T = (key: string, options?: Record<string, unknown>) => string;

/** Human label of a window id (see RateLimitWindow.id for the shapes). */
export function windowLabel(id: string, t: T): string {
  if (id === "five_hour") return t("usage.window5h");
  if (id === "seven_day") return t("usage.windowWeek");
  if (id === "overage") return t("usage.windowOverage");
  if (id.startsWith("seven_day_")) {
    const model = id.slice("seven_day_".length);
    return t("usage.windowWeekModel", { model: model.charAt(0).toUpperCase() + model.slice(1) });
  }
  const codex = /^codex:.*:(\d+)$/.exec(id);
  if (codex) {
    const mins = Number(codex[1]);
    if (mins % 1440 === 0) return t("usage.windowDays", { count: mins / 1440 });
    if (mins % 60 === 0) return t("usage.windowHours", { count: mins / 60 });
    return t("usage.windowMinutes", { count: mins });
  }
  return id;
}

/* ------------------------------------------------------------- formatting */

function sameLocalDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/** "si azzera alle 14:30" today, "si azzera lunedì 10:00" within a week,
 *  a date further out; "" when the engine gave no reset time. */
export function formatResetTime(
  resetsAt: number | null,
  nowMs: number,
  locale: string,
  t: T,
): string {
  if (resetsAt === null) return "";
  const at = new Date(resetsAt * 1000);
  const now = new Date(nowMs);
  if (at.getTime() <= nowMs) return t("usage.resetDone");
  const time = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(at);
  if (sameLocalDay(at, now)) return t("usage.resetsAt", { time });
  const withinWeek = at.getTime() - nowMs < 6.5 * 24 * 3600 * 1000;
  const day = new Intl.DateTimeFormat(
    locale,
    withinWeek ? { weekday: "long" } : { day: "numeric", month: "short" },
  ).format(at);
  return t("usage.resetsOn", { day, time });
}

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

/** A summary row's total cost: reported + estimated; estimated as soon as any
 *  part of it is our estimate. */
export function rowCost(row: UsageRow): { usd: number; estimated: boolean } {
  return {
    usd: row.reportedCostUsd + row.estimatedCostUsd,
    estimated: row.estimatedCostUsd > 0,
  };
}
