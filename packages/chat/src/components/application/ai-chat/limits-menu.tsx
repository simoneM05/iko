import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Dropdown, DropdownTrigger } from "@thock/ui/components/base/dropdown/dropdown";
import { GlassDivider, GlassPopover } from "@thock/ui/components/base/dropdown/glass-menu";
import { CLI_DISPLAY_NAMES } from "@thock/ui/components/foundations/icons/engine-brands";
import { EngineIcon } from "@thock/ui/components/foundations/icons/engine-icon";
import { useUiPrefs } from "@thock/ui/kit/ui-prefs";
import { cx } from "@thock/ui/utils/cx";
import {
  engineLeft,
  formatClock,
  formatResetTime,
  isFiveHours,
  limitsOverview,
  mainWindow,
  otherWindows,
  pressingWindow,
  timeToReset,
  useUsageLimitsStore,
  windowLabel,
  windowLeft,
  type EngineLimits,
  type LeftLevel,
  type LimitRow,
} from "../../../features/chat/usage-limits";
import { TRAY_BUTTON } from "./tray-styles";

/**
 * Plan limits: a small ring in the tray that fills with the 5 hours of the
 * engine in use, and its panel: one large ring at a time, or a row of figures
 * per engine (a preference), always with the week below. Another window that
 * is running out colours the ring and is named in its label. Data comes only
 * from the `rate_limits` engine event (useUsageLimitsStore): nothing is
 * fetched here.
 */

/** Engines whose protocol carries the limits of the plan. */
const SENDS_LIMITS = new Set(["claude", "codex"]);

const RING_COLOR: Record<LeftLevel, string> = {
  normal: "currentColor",
  low: "var(--k-low)",
  out: "var(--k-out)",
};
const TEXT: Record<LeftLevel, string> = {
  normal: "",
  low: "text-(--k-low-text)",
  out: "text-(--k-out)",
};

function Ring({ percent, level, size, box, width }: {
  /** Used; null = not known yet. */
  percent: number | null;
  level: LeftLevel;
  size: number;
  /** Side and stroke of the drawing. */
  box: number;
  width: number;
}) {
  const radius = box / 2 - width / 2 - (box > 16 ? 1.5 : 0.75);
  const length = 2 * Math.PI * radius;
  const circle = { cx: box / 2, cy: box / 2, r: radius };
  return (
    <svg
      data-limit-ring={level}
      width={size}
      height={size}
      viewBox={`0 0 ${box} ${box}`}
      fill="none"
      strokeWidth={width}
      aria-hidden
      className="shrink-0 -rotate-90 text-foreground"
    >
      {/* A warning with nothing used yet still has to be seen. */}
      <circle {...circle} stroke={level !== "normal" && !percent ? RING_COLOR[level] : "var(--k-ring-track)"} />
      {percent !== null && percent > 0 && (
        <circle
          {...circle}
          stroke={RING_COLOR[level]}
          strokeLinecap={box > 16 ? "round" : undefined}
          strokeDasharray={`${(length * percent) / 100} ${length * 2}`}
          className="transition-[stroke-dasharray] duration-(--k-dur-slow) motion-reduce:transition-none"
        />
      )}
    </svg>
  );
}

const engineName = (engine: string) => CLI_DISPLAY_NAMES[engine] ?? engine;

/** What one engine shows: its main window, and another one if it presses. */
interface Shown {
  engine: string;
  main: LimitRow | null;
  /** Used of the main window; null = no figure. */
  percent: number | null;
  level: LeftLevel;
  pressing: LimitRow | null;
  /** Its other windows, first of all the week. */
  others: LimitRow[];
}

const usedOf = (row: LimitRow | null): number | null => {
  const left = row && windowLeft(row).percent;
  return left === null ? null : 100 - left;
};

const resetClock = ({ window, expired }: LimitRow, now: number, language: string) =>
  window.resetsAt && !expired ? formatClock(window.resetsAt * 1000, now, language) : "—";

/** One of the other windows, in a line: name, used, when it starts again. */
function WindowLine({ row, now, className }: { row: LimitRow; now: number; className?: string }) {
  const { t, i18n } = useTranslation();
  const used = usedOf(row);
  return (
    <div data-limits-window={row.window.id} className={cx("flex items-center gap-2.5 text-[12.5px] leading-[18px] tabular-nums", className)}>
      <span className="min-w-0 flex-1 truncate text-muted-foreground">{windowLabel(row.window.id, t)}</span>
      <span className={cx("shrink-0 font-medium", TEXT[windowLeft(row).level])}>
        {used === null ? "—" : used >= 100 ? t("usage.usedUp") : `${used}%`}
      </span>
      <span
        className="min-w-[62px] shrink-0 text-right whitespace-nowrap text-muted-foreground"
        title={formatResetTime(row.window.resetsAt, now, i18n.language, t) || undefined}
      >
        {resetClock(row, now, i18n.language)}
      </span>
    </div>
  );
}

export function LimitsMenu({ engine, model }: {
  /** Engine of the conversation: the ring is its plan. */
  engine?: string;
  /** Its model: some plans reserve a week to one model. */
  model?: string;
}) {
  const { t, i18n } = useTranslation();
  const { limitsStyle } = useUiPrefs();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const byEngine = useUsageLimitsStore((s) => s.byEngine);
  // Render time is "now": figures and reset times follow the row's renders,
  // never a timer.
  const now = Date.now();
  const { engines } = limitsOverview(byEngine, now);
  const show = (id: string, limits: EngineLimits | undefined): Shown => {
    const own = id === engine ? model : undefined;
    const main = mainWindow(limits);
    return {
      engine: id,
      main,
      percent: usedOf(main),
      level: main ? windowLeft(main).level : "normal",
      pressing: pressingWindow(limits, own),
      others: otherWindows(limits),
    };
  };
  // Always there, with a dash until the first answer brings the figures: a
  // ring that comes and goes left only the context gauge, taken for the limits.
  const currentLimits = engines.find((limits) => limits.engine === engine);
  const current = show(engine ?? "", currentLimits);
  const list = [
    ...(engine ? [current] : []),
    ...engines.filter((limits) => limits.engine !== engine).map((limits) => show(limits.engine, limits)),
  ];
  const shown = list.find((entry) => entry.engine === picked) ?? list[0] ?? current;

  const pressingText = (row: LimitRow) => {
    const used = usedOf(row);
    return `${windowLabel(row.window.id, t)} ${used === null || used >= 100 ? t("usage.usedUp") : `${used}%`}`;
  };
  const missing = (id: string) => t(!id || SENDS_LIMITS.has(id) ? "usage.limitsFirst" : "usage.limitsNever");
  const resets = ({ window }: LimitRow) => {
    const time = timeToReset(window.resetsAt, now);
    return time ? t("usage.resetsIn", { time }) : formatResetTime(window.resetsAt, now, i18n.language, t);
  };
  const titleOf = (row: LimitRow | null) =>
    !row || isFiveHours(row.window.id) ? t("usage.limit5h") : windowLabel(row.window.id, t);

  const label = [
    `${t("usage.planLimits")}: ${current.percent === null ? missing(current.engine) : t("usage.usedShort", { percent: current.percent })}`,
    current.pressing && pressingText(current.pressing),
  ].filter(Boolean).join(", ");

  return (
    <Dropdown
      isOpen={open}
      onOpenChange={(next) => {
        setOpen(next);
        setPicked(null);
      }}
    >
      <DropdownTrigger
        data-limits-meter
        aria-label={label}
        title={open ? undefined : label}
        className={cx(TRAY_BUTTON, "shrink-0")}
      >
        <Ring
          percent={current.percent}
          // The tray has one colour for the whole plan.
          level={currentLimits ? engineLeft(currentLimits, model).level : "normal"}
          size={16}
          box={16}
          width={2.5}
        />
      </DropdownTrigger>
      <GlassPopover aria-label={t("usage.planLimits")} width={280}>
        {limitsStyle === "ring" ? (
          <>
            <div className="flex h-[34px] shrink-0 items-center px-3 text-[13.5px] font-semibold">{titleOf(shown.main)}</div>
            <div data-limits-shown={shown.engine} className="flex flex-col items-center px-3 pt-2.5 pb-3 text-center text-[13.5px] leading-5">
              <div className="relative size-[120px]">
                <Ring percent={shown.percent} level={shown.level} size={120} box={128} width={9} />
                <span className={cx("absolute inset-0 flex items-center justify-center text-[30px] leading-[34px] font-semibold tracking-[-.02em] tabular-nums", TEXT[shown.level])}>
                  {shown.percent === null ? "—" : `${shown.percent}%`}
                </span>
              </div>
              {shown.engine && <div className="mt-3 font-medium">{engineName(shown.engine)}</div>}
              <div className="text-[12.5px] leading-[18px] text-muted-foreground first-letter:uppercase">
                {shown.main ? resets(shown.main) : missing(shown.engine)}
              </div>
            </div>
            {shown.others.length > 0 && (
              <div className="flex flex-col gap-1.5 px-3 pb-3">
                {shown.others.map((row) => <WindowLine key={row.window.id} row={row} now={now} />)}
              </div>
            )}
            {list.length > 1 && (
              <>
                <GlassDivider />
                <div className="flex flex-wrap">
                  {list.map((entry) => {
                    const figure = entry.percent === null ? "—" : `${entry.percent}%`;
                    return (
                      <button
                        key={entry.engine}
                        type="button"
                        data-limits-engine={entry.engine}
                        aria-pressed={entry.engine === shown.engine}
                        aria-label={`${engineName(entry.engine)}, ${figure}`}
                        onClick={() => setPicked(entry.engine)}
                        className={cx(
                          "flex h-[38px] min-w-[72px] flex-1 cursor-pointer items-center justify-center gap-[7px] rounded-xl text-[13.5px] leading-5 tabular-nums outline-none transition-colors duration-(--k-dur-fast) focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-inset",
                          entry.engine === shown.engine ? "bg-(--k-glass-selected)" : "hover:bg-(--k-glass-hover)",
                        )}
                      >
                        <EngineIcon engine={entry.engine} size={15} className="shrink-0" />
                        <span className={TEXT[entry.level]}>{figure}</span>
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </>
        ) : (
          <>
            <div className="flex h-[34px] shrink-0 items-center px-3 text-[13.5px] font-semibold">
              {titleOf(list.find((entry) => entry.main && isFiveHours(entry.main.window.id))?.main ?? list[0]?.main ?? null)}
            </div>
            {list.some((entry) => entry.main?.window.resetsAt) ? (
              <div className="px-3 text-right text-[12px] leading-4 text-muted-foreground">{t("usage.resetsColumn")}</div>
            ) : (
              <div className="px-3 pb-2 text-[12.5px] leading-[18px] text-muted-foreground">{missing(current.engine)}</div>
            )}
            {list.map((entry) => {
              const { main } = entry;
              return (
                <div key={entry.engine} data-limits-engine={entry.engine} className="shrink-0 pb-1.5">
                  <div className="flex min-h-9 items-center gap-2.5 px-3 text-[13.5px] leading-5">
                    <EngineIcon engine={entry.engine} size={16} className="shrink-0" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{engineName(entry.engine)}</span>
                      {main && !isFiveHours(main.window.id) && (
                        <span className="block truncate text-[12px] leading-4 text-muted-foreground">{windowLabel(main.window.id, t)}</span>
                      )}
                    </span>
                    <span className={cx("shrink-0 text-[17px] font-semibold tabular-nums", TEXT[entry.level])}>
                      {entry.percent === null ? "—" : `${entry.percent}%`}
                    </span>
                    <span className="min-w-[62px] shrink-0 text-right whitespace-nowrap text-muted-foreground tabular-nums">
                      {main ? resetClock(main, now, i18n.language) : "—"}
                    </span>
                  </div>
                  {entry.others.map((row) => <WindowLine key={row.window.id} row={row} now={now} className="pr-3 pl-[38px]" />)}
                </div>
              );
            })}
          </>
        )}
      </GlassPopover>
    </Dropdown>
  );
}
