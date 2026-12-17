import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { usageSessionTotal, usageSummary, BILLINGS, type RateLimitWindow } from "@thock/ipc/usage";
import { CLI_DISPLAY_NAMES } from "@thock/ui/components/foundations/icons/engine-brands";
import { cx } from "@thock/ui/utils/cx";
import {
  effectivePercent,
  formatResetTime,
  limitLevel,
  meterWindows,
  sessionCostKey,
  sortWindows,
  useUsageLimitsStore,
  windowLabel,
  type LimitLevel,
} from "../../../features/chat/usage-limits";
import {
  addParts,
  billingLabel,
  budgetLevel,
  diffParts,
  emptyParts,
  formatPart,
  formatTokenCount,
  formatUsd,
  headlineBilling,
  monthRange,
  partsFromRows,
  type BudgetLevel,
  type CostParts,
} from "../../../features/chat/cost-counter";
import { useMonthlyBudget } from "../../../features/chat/cost-budget";
import type { CostLine, UsageLimit } from "../agent-limits/agent-limits-card";

/**
 * Plan limits next to the context meter (ticket #7): two tiny bars, 5h and
 * 7d, with their percentage. Data comes from the `rate_limits` engine event
 * through useUsageLimitsStore; nothing is fetched here. The popover's plan
 * section comes from useConversationUsage, its cost lines and the cost
 * number from useConversationCost (#113), both below.
 */

const LEVEL_FILL: Record<LimitLevel, string> = {
  normal: "var(--color-foreground-icon-secondary)",
  warn: "var(--color-text-warning-primary)",
  full: "var(--color-text-error-primary)",
};

const LEVEL_TEXT: Record<LimitLevel, string> = {
  normal: "text-text-secondary",
  warn: "text-text-warning-primary",
  full: "text-text-error-primary",
};

/** Short tag of a meter window: "5h" / "7g" (it) / "7d" (en). */
function shortLabel(id: string, t: (key: string) => string): string {
  return id === "five_hour" ? t("usage.short5h") : t("usage.short7d");
}

export function LimitsMeter({ windows, now }: { windows: RateLimitWindow[]; now: number }) {
  const { t } = useTranslation();
  return (
    <span data-limits-meter className="flex items-center gap-2">
      {windows.map((w) => {
        const pct = effectivePercent(w, now);
        const level = limitLevel(w, now);
        return (
          <span key={w.id} className="flex items-center gap-1">
            <span className="text-caption-1-regular text-text-tertiary">{shortLabel(w.id, t)}</span>
            <span aria-hidden className="h-1 w-3.5 overflow-hidden rounded-full bg-separator-border-strong">
              <span
                className="block h-full rounded-full"
                style={{ width: `${pct ?? 0}%`, backgroundColor: LEVEL_FILL[level] }}
              />
            </span>
            <span className={cx("text-body-2-medium whitespace-nowrap tabular-nums", LEVEL_TEXT[level])}>
              {pct === null ? "—" : `${Math.round(pct)}%`}
            </span>
          </span>
        );
      })}
    </span>
  );
}

/** Screen-reader text of the meter: "5h 42%, 7d 12%". */
export function limitsMeterLabel(
  windows: RateLimitWindow[],
  now: number,
  t: (key: string) => string,
): string {
  return windows
    .map((w) => {
      const pct = effectivePercent(w, now);
      return `${shortLabel(w.id, t)} ${pct === null ? "—" : `${Math.round(pct)}%`}`;
    })
    .join(", ");
}

/**
 * The conversation's cost for the status-row number and the popover (#113).
 *
 * The all-time total is read from Thock's own ledger when the conversation
 * opens (engine or session changes), never on a timer; turns that land later
 * are added from the live store, so no read follows each turn. With a budget
 * set, the month's real spend is read the same way (plus live spend).
 */
export function useConversationCost({
  engine,
  sessionId,
}: {
  engine?: string;
  sessionId?: string | null;
}) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const costKey = engine && sessionId ? sessionCostKey(engine, sessionId) : "";
  const live = useUsageLimitsStore((s) => (costKey ? s.sessionCosts[costKey] : undefined));
  const liveSpend = useUsageLimitsStore((s) => s.liveSpendUsd);
  const budget = useMonthlyBudget();

  const [stored, setStored] = useState<{ key: string; parts: CostParts; liveAtRead: CostParts } | null>(null);
  useEffect(() => {
    if (!engine || !sessionId) return;
    const key = sessionCostKey(engine, sessionId);
    // What the live store already holds is in the ledger too: only turns
    // after this point are added on top of the read.
    const liveAtRead = useUsageLimitsStore.getState().sessionCosts[key]?.parts ?? emptyParts();
    let cancelled = false;
    usageSessionTotal(engine, sessionId)
      .then((rows) => {
        if (!cancelled) setStored({ key, parts: partsFromRows(rows), liveAtRead });
      })
      .catch((error) => {
        // The live sum still counts: the number just misses older turns.
        console.warn("[usage] session total failed", error);
        if (!cancelled) setStored({ key, parts: emptyParts(), liveAtRead });
      });
    return () => {
      cancelled = true;
    };
  }, [engine, sessionId]);

  const [month, setMonth] = useState<{ spend: number; liveAtRead: number } | null>(null);
  useEffect(() => {
    if (budget === null) {
      setMonth(null);
      return;
    }
    const liveAtRead = useUsageLimitsStore.getState().liveSpendUsd;
    let cancelled = false;
    usageSummary({ ...monthRange(Date.now()), groupBy: "engine" })
      .then((rows) => {
        if (!cancelled) setMonth({ spend: partsFromRows(rows).spend.usd, liveAtRead });
      })
      .catch((error) => {
        console.warn("[usage] month spend failed", error);
        if (!cancelled) setMonth(null);
      });
    return () => {
      cancelled = true;
    };
  }, [budget, engine, sessionId]);

  const parts = useMemo<CostParts | null>(() => {
    if (!stored || stored.key !== costKey) return null;
    return addParts(stored.parts, diffParts(live?.parts ?? emptyParts(), stored.liveAtRead));
  }, [stored, costKey, live]);

  const headline = parts ? headlineBilling(parts) : null;
  const monthSpend = month ? month.spend + Math.max(0, liveSpend - month.liveAtRead) : null;
  const level: BudgetLevel | null = monthSpend === null ? null : budgetLevel(monthSpend, budget);

  const cost = useMemo(() => {
    if (!parts || !headline) return undefined;
    const lines: CostLine[] = [];
    const last = live?.last;
    if (last) {
      lines.push({
        label: t("usage.costLastTurn"),
        value: formatPart(
          last.billing,
          {
            usd: last.usd ?? 0,
            estimated: last.estimated,
            turns: 1,
            tokens: last.tokens,
            unpriced: last.usd === null ? 1 : 0,
          },
          locale,
          t,
        ),
      });
    }
    const sinceOpen = live?.parts;
    const sinceOpenKind = sinceOpen ? headlineBilling(sinceOpen) : null;
    if (sinceOpen && sinceOpenKind) {
      lines.push({
        label: t("usage.costSinceOpen"),
        value: formatPart(sinceOpenKind, sinceOpen[sinceOpenKind], locale, t),
      });
    }
    const kinds = BILLINGS.filter((b) => parts[b].turns > 0);
    for (const kind of kinds) {
      lines.push({
        label:
          kinds.length > 1
            ? `${t("usage.costTotal")} · ${billingLabel(kind, t)}`
            : t("usage.costTotal"),
        value: formatPart(kind, parts[kind], locale, t),
      });
    }
    const tokens = BILLINGS.reduce((sum, b) => sum + parts[b].tokens, 0);
    lines.push({ label: t("usage.tokensLabel"), value: formatTokenCount(tokens, locale) });
    const unpriced = parts.spend.unpriced + parts.equivalent.unpriced;
    if (unpriced > 0) lines.push({ label: t("usage.unpricedTurnsLabel"), value: String(unpriced) });
    if (budget !== null && monthSpend !== null) {
      lines.push({
        label: t("usage.budgetMonth"),
        value: `${formatUsd(monthSpend, false, locale)} / ${formatUsd(budget, false, locale)}`,
      });
    }
    // A subscription's dollars are what the same tokens would cost via the API.
    return {
      title: headline === "equivalent" ? t("usage.equivalentCostTitle") : t("usage.costTitle"),
      lines,
    };
  }, [parts, headline, live, budget, monthSpend, t, locale]);

  const value = parts && headline ? formatPart(headline, parts[headline], locale, t) : null;
  return {
    /** The status-row number; null before the first turn. */
    value,
    headline,
    /** Budget colour of the number: only real spend is coloured. */
    level: headline === "spend" ? level : null,
    /** The month's spend reached the budget (any conversation). */
    overBudget: level === "full",
    cost,
  };
}

const BUDGET_TEXT: Record<BudgetLevel, string> = {
  normal: "text-text-secondary",
  warn: "text-text-warning-primary",
  full: "text-text-error-primary",
};

/** The number under the composer: "$0.42", "$0.42 equiv." (grey), "12k tokens". */
export function CostBadge({
  value,
  headline,
  level,
}: {
  value: string;
  headline: ReturnType<typeof useConversationCost>["headline"];
  level: BudgetLevel | null;
}) {
  return (
    <span
      data-cost-badge={headline ?? undefined}
      className={cx(
        "text-body-2-medium whitespace-nowrap tabular-nums",
        headline === "equivalent"
          ? "text-text-tertiary"
          : headline === "spend" && level
            ? BUDGET_TEXT[level]
            : "text-text-secondary",
      )}
    >
      {value}
    </span>
  );
}

/**
 * Everything the status row needs about the active conversation's engine:
 * the meter's windows and the popover's plan rows. Nothing is fetched here.
 */
export function useConversationUsage({ engine }: { engine?: string }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const payload = useUsageLimitsStore((s) => (engine ? s.byEngine[engine] : undefined));

  // Render time is "now": percentages and reset times are recomputed whenever
  // the row re-renders, never on a timer.
  const now = Date.now();
  const windows = useMemo(() => meterWindows(payload), [payload]);

  const limits = useMemo<UsageLimit[]>(
    () =>
      payload
        ? sortWindows(payload.windows).map((w) => ({
            label: windowLabel(w.id, t),
            used: (effectivePercent(w, now) ?? 0) / 100,
            resets: formatResetTime(w.resetsAt, now, locale, t),
            tone: limitLevel(w, now),
          }))
        : [],
    // `now` is deliberately left out: it changes on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [payload, t, locale],
  );

  const plan = engine && payload ? (CLI_DISPLAY_NAMES as Record<string, string>)[engine] ?? engine : "";

  return { windows, limits, plan, now };
}
