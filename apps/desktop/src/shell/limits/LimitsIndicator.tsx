import { useEffect, useReducer, useRef, type PointerEvent as ReactPointerEvent } from "react";
import { useTranslation } from "react-i18next";
import { engineDisplayName } from "@thock/chat/components/application/ai-chat/session-engine-filter";
import {
  formatResetTime,
  limitsOverview,
  useUsageLimitsStore,
  windowLabel,
  type LimitLevel,
  type LimitRow,
} from "@thock/chat/features/chat/usage-limits";
import { EngineIcon } from "@thock/ui/components/foundations/icons/engine-icon";
import { Popover, PopoverContent, PopoverTrigger } from "@thock/ui/shadcn/popover";
import { kx } from "@thock/ui/kit/primitives";
import {
  LIMITS_LEAVE_MS,
  LIMITS_POPOVER_CLOSED,
  nextLimitsPopover,
} from "./limits-popover";

/**
 * Plan limits of every engine, top right in the top bar (#110).
 *
 * Closed: a ring filled to the highest percent among all windows of all
 * engines, with the number, both in the colour of the most urgent level
 * (70% / 85%, raised by Claude's `allowed_warning` / `rejected`). Before any
 * engine sent limits: an empty grey ring and no number.
 *
 * Data comes only from the `rate_limits` engine event through
 * useUsageLimitsStore (Claude `rate_limit_event`, Codex
 * `account/rateLimits/updated`): nothing is fetched, nothing runs on mount,
 * focus or a timer. Percentages and reset times are computed at render
 * time, so they refresh when limits arrive or the panel opens.
 */

const RING_STROKE: Record<LimitLevel, string> = {
  normal: "var(--k-fg-2)",
  warn: "var(--k-waiting)",
  full: "var(--k-error)",
};

const LEVEL_TEXT: Record<LimitLevel, string> = {
  normal: "text-fg-2",
  warn: "text-waiting",
  full: "text-error",
};

const LEVEL_BAR: Record<LimitLevel, string> = {
  normal: "bg-fg-3",
  warn: "bg-waiting-solid",
  full: "bg-error",
};

function percentText(pct: number | null): string {
  return pct === null ? "—" : `${Math.round(pct)}%`;
}

/** 16px ring; no arc without data or at 0% (a round cap would paint a dot). */
function LimitsRing({ pct, level }: { pct: number | null; level: LimitLevel | null }) {
  const r = 6;
  const c = 2 * Math.PI * r;
  const filled = Math.min(100, Math.max(0, pct ?? 0));
  return (
    <svg aria-hidden width="16" height="16" viewBox="0 0 16 16" className="shrink-0 -rotate-90" data-limits-ring={level ?? "empty"}>
      <circle cx="8" cy="8" r={r} fill="none" stroke="var(--k-line-strong)" strokeWidth="2" />
      {level && filled > 0 && (
        <circle
          cx="8"
          cy="8"
          r={r}
          fill="none"
          stroke={RING_STROKE[level]}
          strokeWidth="2"
          strokeLinecap="round"
          strokeDasharray={`${(filled / 100) * c} ${c}`}
        />
      )}
    </svg>
  );
}

function WindowRow({ row, now, locale }: { row: LimitRow; now: number; locale: string }) {
  const { t } = useTranslation();
  const reset = formatResetTime(row.window.resetsAt, now, locale, t);
  return (
    <li data-limit-window={row.window.id} className="flex flex-col gap-1 py-1">
      <div className="flex items-baseline justify-between gap-3 text-small">
        <span className="min-w-0 truncate text-fg-2">{windowLabel(row.window.id, t)}</span>
        <span className={kx("k-tnum shrink-0 font-medium", LEVEL_TEXT[row.level])}>{percentText(row.percent)}</span>
      </div>
      <div aria-hidden className="h-1 overflow-hidden rounded-full bg-hover">
        <div className={kx("h-full rounded-full", LEVEL_BAR[row.level])} style={{ width: `${Math.min(100, row.percent ?? 0)}%` }} />
      </div>
      {reset && <span className="text-small text-fg-3">{reset}</span>}
    </li>
  );
}

export function LimitsIndicator() {
  const { t, i18n } = useTranslation();
  const byEngine = useUsageLimitsStore((s) => s.byEngine);
  const [state, dispatch] = useReducer(nextLimitsPopover, LIMITS_POPOVER_CLOSED);
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancelLeave = () => {
    if (leaveTimer.current !== null) {
      clearTimeout(leaveTimer.current);
      leaveTimer.current = null;
    }
  };
  useEffect(() => cancelLeave, []);

  // Hover is for a mouse or pen: a touch opens through the click (pinned).
  const onEnter = (event: ReactPointerEvent) => {
    if (event.pointerType === "touch") return;
    cancelLeave();
    dispatch("hover");
  };
  const onLeave = (event: ReactPointerEvent) => {
    if (event.pointerType === "touch") return;
    cancelLeave();
    leaveTimer.current = setTimeout(() => {
      leaveTimer.current = null;
      dispatch("leave");
    }, LIMITS_LEAVE_MS);
  };

  // Render time is "now" (no timer): a reset that passed shows as 0% on the
  // next render, for example when the panel opens.
  const now = Date.now();
  const locale = i18n.language;
  const { peak, engines } = limitsOverview(byEngine, now);
  const label = peak
    ? t("usage.limitsIconLabel", { percent: percentText(peak.percent) })
    : t("usage.limitsIconEmpty");

  return (
    <Popover
      open={state.open}
      onOpenChange={(open) => {
        // Radix closes on Esc and on a press outside the panel and the icon.
        if (!open) {
          cancelLeave();
          dispatch("dismiss");
        }
      }}
    >
      <PopoverTrigger
        aria-label={label}
        aria-haspopup="dialog"
        data-limits-indicator={peak ? peak.level : "empty"}
        data-pinned={state.pinned || undefined}
        onPointerEnter={onEnter}
        onPointerLeave={onLeave}
        onClick={(event) => {
          // The reducer owns open/pinned; Radix's own toggle is skipped.
          event.preventDefault();
          cancelLeave();
          dispatch("press");
        }}
        className={kx(
          "k-press flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-1.5 outline-none transition-colors duration-(--k-dur-instant) hover:bg-hover focus-visible:ring-[3px] focus-visible:ring-ring/50",
          state.pinned && "bg-selected",
        )}
      >
        <LimitsRing pct={peak?.percent ?? null} level={peak?.level ?? null} />
        {peak && (
          <span className={kx("k-tnum text-small font-medium", LEVEL_TEXT[peak.level])}>{percentText(peak.percent)}</span>
        )}
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={6}
        aria-label={t("usage.planLimits")}
        data-limits-panel
        // Opening on hover must not take the focus from the composer; a
        // keyboard user keeps it on the icon, where Esc closes the panel.
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onPointerEnter={onEnter}
        onPointerLeave={onLeave}
        className="w-72 p-3"
      >
        <div className="mb-1 text-small font-medium text-fg-1">{t("usage.planLimits")}</div>
        {engines.length === 0 ? (
          <p className="text-small text-fg-3">{t("usage.limitsFirstMessage")}</p>
        ) : (
          <>
            {engines.map(({ engine, rows }) => (
              <section key={engine} data-limits-engine={engine} aria-label={engineDisplayName(engine)} className="mt-2">
                <div className="flex items-center gap-2 text-small font-medium text-fg-1">
                  <EngineIcon engine={engine as never} size={14} />
                  <span className="min-w-0 truncate">{engineDisplayName(engine)}</span>
                </div>
                <ul role="list" className="mt-1">
                  {rows.map((row) => (
                    <WindowRow key={row.window.id} row={row} now={now} locale={locale} />
                  ))}
                </ul>
              </section>
            ))}
            <p className="mt-3 border-t border-line-card pt-2 text-small text-fg-3">{t("usage.limitsOtherEngines")}</p>
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}
