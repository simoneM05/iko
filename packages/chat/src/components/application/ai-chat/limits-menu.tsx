import { useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Dropdown, DropdownTrigger } from "@thock/ui/components/base/dropdown/dropdown";
import { GlassPopover, GlassRow, GlassSide } from "@thock/ui/components/base/dropdown/glass-menu";
import { CLI_DISPLAY_NAMES } from "@thock/ui/components/foundations/icons/engine-brands";
import { EngineIcon } from "@thock/ui/components/foundations/icons/engine-icon";
import { cx } from "@thock/ui/utils/cx";
import {
  engineLeft,
  formatResetTime,
  limitsOverview,
  useUsageLimitsStore,
  windowLabel,
  windowLeft,
  type EngineLimits,
  type Left,
  type LeftLevel,
} from "../../../features/chat/usage-limits";
import { TRAY_BUTTON } from "./tray-styles";

/**
 * Plan limits: a small ring in the tray that empties with the plan of the
 * engine in use, and the list of every engine that sent its limits; the row
 * pointed at shows its windows beside the list. Data comes only from the
 * `rate_limits` engine event (useUsageLimitsStore): nothing is fetched here.
 */

const RING = 2 * Math.PI * 6;
const RING_COLOR: Record<LeftLevel, string> = {
  normal: "currentColor",
  low: "var(--k-low)",
  out: "var(--k-out)",
};
const LEFT_TEXT: Record<LeftLevel, string> = {
  normal: "text-foreground",
  low: "text-(--k-low-text)",
  out: "text-(--k-out)",
};

function LeftRing({ left }: { left: Left }) {
  const color = RING_COLOR[left.level];
  return (
    <svg
      data-left-ring={left.level}
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      strokeWidth="2.5"
      aria-hidden
      className="shrink-0 -rotate-90 text-foreground"
    >
      <circle cx="8" cy="8" r="6" stroke={left.level === "out" ? color : "var(--k-ring-track)"} />
      {left.percent !== null && left.percent > 0 && (
        <circle
          cx="8"
          cy="8"
          r="6"
          stroke={color}
          strokeDasharray={`${(RING * left.percent) / 100} ${RING}`}
          className="transition-[stroke-dasharray] duration-(--k-dur-slow)"
        />
      )}
    </svg>
  );
}

/** "42% left", the number standing out; "used up" at zero. */
function LeftText({ left }: { left: Left }) {
  const { t } = useTranslation();
  if (left.percent === null) return <span className="text-muted-foreground">—</span>;
  if (left.level === "out") return <span className={LEFT_TEXT.out}>{t("usage.usedUp")}</span>;
  return (
    <span className="whitespace-nowrap text-muted-foreground tabular-nums">
      <Trans
        t={t}
        i18nKey="usage.remaining"
        values={{ percent: left.percent }}
        components={{ b: <span className={cx("font-medium", LEFT_TEXT[left.level])} /> }}
      />
    </span>
  );
}

const engineName = (engine: string) => CLI_DISPLAY_NAMES[engine] ?? engine;

function EngineWindows({ engine, now }: { engine: EngineLimits; now: number }) {
  const { t, i18n } = useTranslation();
  return (
    <div className="flex flex-col gap-4">
      {engine.rows.map((row) => {
        const left = windowLeft(row);
        const reset = formatResetTime(row.window.resetsAt, now, i18n.language, t);
        return (
          <div key={row.window.id}>
            <div className="flex justify-between gap-3">
              <span className="min-w-0 font-medium">{windowLabel(row.window.id, t)}</span>
              <span className={cx("shrink-0 font-medium tabular-nums", LEFT_TEXT[left.level])}>
                {left.percent === null ? "—" : left.level === "out" ? t("usage.usedUp") : `${left.percent}%`}
              </span>
            </div>
            {reset && (
              <div className="text-[12.5px] leading-[18px] text-muted-foreground first-letter:uppercase">{reset}</div>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function LimitsMenu({ engine, model }: {
  /** Engine of the conversation: the ring is its plan. */
  engine?: string;
  /** Its model: some plans reserve a week to one model. */
  model?: string;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [pointed, setPointed] = useState<string | null>(null);
  const byEngine = useUsageLimitsStore((s) => s.byEngine);
  // Render time is "now": figures and reset times follow the row's renders,
  // never a timer.
  const now = Date.now();
  const { engines } = limitsOverview(byEngine, now);
  if (engines.length === 0) return null;

  const leftOf = (limits: EngineLimits) => engineLeft(limits, limits.engine === engine ? model : undefined);
  const current = engines.find((e) => e.engine === engine);
  const left: Left = current ? leftOf(current) : { percent: null, level: "normal" };
  const detail = engines.find((e) => e.engine === pointed);
  const value =
    left.percent === null
      ? t("usage.limitsNone")
      : left.level === "out"
        ? t("usage.usedUp")
        : t("usage.remainingShort", { percent: left.percent });
  const label = `${t("usage.planLimits")}: ${value}`;

  return (
    <Dropdown
      isOpen={open}
      onOpenChange={(next) => {
        setOpen(next);
        setPointed(null);
      }}
    >
      <DropdownTrigger
        data-limits-meter
        aria-label={label}
        title={open ? undefined : label}
        className={cx(TRAY_BUTTON, "shrink-0")}
      >
        <LeftRing left={left} />
      </DropdownTrigger>
      <GlassPopover
        aria-label={t("usage.planLimits")}
        width={264}
        side={detail && (
          <GlassSide
            prefer="left"
            width={236}
            role="group"
            aria-label={t("usage.limitsOf", { name: engineName(detail.engine) })}
            className="p-4"
          >
            <EngineWindows engine={detail} now={now} />
          </GlassSide>
        )}
      >
        {engines.map((limits) => {
          const show = () => setPointed(limits.engine);
          const rowLeft = leftOf(limits);
          return (
            <GlassRow
              key={limits.engine}
              data-limits-engine={limits.engine}
              active={pointed === limits.engine}
              aria-expanded={pointed === limits.engine}
              onMouseEnter={show}
              onFocus={show}
              onClick={show}
            >
              <EngineIcon engine={limits.engine} size={16} className="shrink-0" />
              <span className="min-w-0 flex-1 truncate">{engineName(limits.engine)}</span>
              <LeftText left={rowLeft} />
              <LeftRing left={rowLeft} />
            </GlassRow>
          );
        })}
      </GlassPopover>
    </Dropdown>
  );
}
