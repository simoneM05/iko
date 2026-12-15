import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { usageSessionTotal, type RateLimitWindow, type UsageRow } from "@thock/ipc/usage";
import { CLI_DISPLAY_NAMES } from "@thock/ui/components/foundations/icons/engine-brands";
import { cx } from "@thock/ui/utils/cx";
import {
  effectivePercent,
  formatResetTime,
  formatUsd,
  limitLevel,
  meterWindows,
  rowCost,
  sessionCostKey,
  sortWindows,
  useUsageLimitsStore,
  windowLabel,
  type LimitLevel,
} from "../../../features/chat/usage-limits";
import type { CostLine, UsageLimit } from "../agent-limits/agent-limits-card";

/**
 * Plan limits next to the context meter (ticket #7): two tiny bars, 5h and
 * 7d, with their percentage. Data comes from the `rate_limits` engine event
 * through useUsageLimitsStore; nothing is fetched here. The popover's plan
 * section and cost lines are built by useConversationUsage below.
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
 * Everything the status row needs about the active conversation's engine:
 * the meter's windows, the popover's plan rows and the cost lines. The
 * all-time total is read only while the popover is open (a user action),
 * and again when a turn of this conversation lands meanwhile.
 */
export function useConversationUsage({
  engine,
  sessionId,
  open,
}: {
  engine?: string;
  sessionId?: string | null;
  open: boolean;
}) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const payload = useUsageLimitsStore((s) => (engine ? s.byEngine[engine] : undefined));
  const costKey = engine && sessionId ? sessionCostKey(engine, sessionId) : "";
  const live = useUsageLimitsStore((s) => (costKey ? s.sessionCosts[costKey] : undefined));
  const [total, setTotal] = useState<{ key: string; row: UsageRow | null } | null>(null);

  useEffect(() => {
    if (!open || !engine || !sessionId) return;
    const key = sessionCostKey(engine, sessionId);
    let cancelled = false;
    usageSessionTotal(engine, sessionId)
      .then((row) => {
        if (!cancelled) setTotal({ key, row });
      })
      .catch((error) => {
        // No total is not an error worth a banner: the live sum still shows.
        console.warn("[usage] session total failed", error);
        if (!cancelled) setTotal({ key, row: null });
      });
    return () => {
      cancelled = true;
    };
  }, [open, engine, sessionId, live?.turns]);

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

  const cost = useMemo(() => {
    const lines: CostLine[] = [];
    if (live && live.turns > 0) {
      lines.push({ label: t("usage.costSinceOpen"), value: formatUsd(live.usd, live.estimated, locale) });
    }
    const row = total && total.key === costKey ? total.row : null;
    if (row) {
      const { usd, estimated } = rowCost(row);
      lines.push({ label: t("usage.costTotal"), value: formatUsd(usd, estimated, locale) });
      if (row.unpricedTurns > 0) {
        lines.push({
          label: t("usage.unpricedTurnsLabel"),
          value: String(row.unpricedTurns),
        });
      }
    }
    if (lines.length === 0) return undefined;
    // A plan with limits is a subscription: the dollars are what the same
    // tokens would cost through the API.
    return { title: payload ? t("usage.equivalentCostTitle") : t("usage.costTitle"), lines };
  }, [live, total, costKey, payload, t, locale]);

  return { windows, limits, plan, cost, now };
}
