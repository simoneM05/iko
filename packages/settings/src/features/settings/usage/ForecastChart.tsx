/**
 * The curve on the limit card: used so far as a solid line, this pace as
 * dashes, the limit on top, hatched where there would be nothing left. The
 * pointer reads any moment; the reading goes to the card's own line of text.
 */
import { useTranslation } from "react-i18next";
import type { Forecast } from "@thock/chat/features/chat/limit-forecast";
import { cn } from "@thock/ui/shadcn/utils";

const HATCH = "bg-[repeating-linear-gradient(135deg,color-mix(in_oklab,var(--foreground)_13%,transparent)_0_1.5px,transparent_1.5px_7px)]";
const CARD = "bg-[color-mix(in_oklab,var(--svc)_17%,#fff)] dark:bg-[color-mix(in_oklab,var(--svc)_36%,oklch(0.2_0_0))]";
const LABEL = "absolute text-[12px] leading-4 whitespace-nowrap text-foreground/80";
export const CHART_HEIGHT = "h-[168px]";

export function ForecastChart({ curve, scale, limit, wait, hitLabel, start, end, label, cursor, onCursor }: {
  curve: Forecast;
  /** Figure at the top edge. */
  scale: number;
  /** Figure of the limit line; null = none. */
  limit: number | null;
  /** Reaching the limit means waiting (hatched to the end). */
  wait: boolean;
  hitLabel: string | null;
  start: string;
  end: string;
  /** What it says, for a screen reader. */
  label: string;
  /** Moment under the pointer, as x. */
  cursor: number | null;
  onCursor: (x: number | null) => void;
}) {
  const { t } = useTranslation();
  const y = (value: number) => 100 - Math.max(0, Math.min(100, (value / scale) * 100));
  const line = `M${curve.points.map(([x, value]) => `${x.toFixed(2)} ${y(value).toFixed(2)}`).join("L")}`;
  const { now, hit, full } = curve;
  const goal = full || curve.end === null ? null : hit !== null ? { x: hit, y: y(limit ?? 0) } : { x: 100, y: y(curve.end) };
  const top = limit === null ? null : y(limit);
  return (
    <>
      <div
        role="img"
        aria-label={label}
        data-forecast
        className={cn("relative mt-[26px] cursor-crosshair touch-pan-y", CHART_HEIGHT)}
        onPointerMove={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          if (box.width > 0) onCursor(Math.max(0, Math.min(100, ((event.clientX - box.left) / box.width) * 100)));
        }}
        onPointerLeave={() => onCursor(null)}
        onPointerCancel={() => onCursor(null)}
      >
        {top !== null && (
          <>
            <span className="absolute inset-x-0 border-t-[1.5px] border-foreground/34" style={{ top: `${top}%` }} />
            {(hitLabel === null || hit === null || hit > 20) && (
              <span className={cn(LABEL, "left-0")} style={{ top: `calc(${top}% - 20px)` }}>{t("pages.usage.limitLine")}</span>
            )}
          </>
        )}
        {wait && hit !== null && <span data-forecast-wait className={cn("absolute inset-y-0 right-0", HATCH)} style={{ left: `${hit}%` }} />}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden className="absolute inset-0 size-full overflow-visible">
          <path d={`${line}L${now} 100L0 100Z`} fill="var(--svc)" opacity=".38" />
          <path d={line} fill="none" stroke="var(--foreground)" strokeWidth="2.5" vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
          {goal && (
            <path data-forecast-ahead d={`M${now} ${y(curve.used)}L${goal.x} ${goal.y}`} fill="none" stroke="var(--foreground)" strokeWidth="2" strokeDasharray="2 6" vectorEffect="non-scaling-stroke" strokeLinecap="round" />
          )}
        </svg>
        {goal && (
          <span className={cn("absolute size-2.5 -translate-1/2 rounded-full ring-2 ring-foreground ring-inset", CARD)} style={{ left: `${goal.x}%`, top: `${goal.y}%` }} />
        )}
        <span className={cn("absolute size-5 -translate-1/2 rounded-full p-1", CARD)} style={{ left: `${now}%`, top: `${y(curve.used)}%` }}>
          <span className="block size-3 rounded-full bg-foreground" />
        </span>
        {hitLabel !== null && hit !== null && (
          <span className={cn("absolute -translate-x-1/2 text-small font-semibold whitespace-nowrap", hit > 92 && "-translate-x-full", hit < 8 && "translate-x-0")} style={{ left: `${hit}%`, top: `calc(${top ?? 0}% - 24px)` }}>
            {hitLabel}
          </span>
        )}
        {cursor !== null && <span className="pointer-events-none absolute inset-y-0 w-[1.5px] -translate-x-1/2 bg-foreground/60" style={{ left: `${cursor}%` }} />}
      </div>
      <div aria-hidden className="relative mt-2 h-[18px]">
        <span className={cn(LABEL, "left-0", now < 14 && "hidden")}>{start}</span>
        <span className={cn(LABEL, "-translate-x-1/2 font-medium text-foreground", now < 5 && "translate-x-0", now > 95 && "-translate-x-full", (now > 76 || (now >= 14 && now < 30)) && "max-sm:hidden")} style={{ left: `${now}%` }}>
          {t("pages.usage.now")}
        </span>
        <span className={cn(LABEL, "right-0", now > 88 && "hidden")}>{end}</span>
      </div>
    </>
  );
}
