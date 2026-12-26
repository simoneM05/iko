/**
 * The top of the Usage page: one sentence, the limit it is about as a card in
 * the engine's colour, and a tile per limit to choose which one. The last
 * tile is the month's real spend, whose budget is set inside its card.
 */
import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import Coins from "@thock/ui/icons/coins";
import { EngineIcon } from "@thock/ui/components/foundations/icons/engine-icon";
import { ENGINE_COLORS } from "@thock/ui/components/foundations/icons/engine-brands";
import { INK, Lead, LIT, Meter, OFF, OFF_HOVER, Quiet, toneStyle } from "@thock/ui/components/application/settings/page-kit";
import { useSettingsAnchorFlash } from "@thock/ui/components/application/settings/settings-rows";
import { clockTime } from "@thock/ui/kit/clock";
import { useUiPrefs } from "@thock/ui/kit/ui-prefs";
import { RadioGroup, RadioGroupOption } from "@thock/ui/shadcn/radio-group";
import { cn } from "@thock/ui/shadcn/utils";
import { formatUsd } from "@thock/chat/features/chat/cost-counter";
import { valueAt, type Forecast } from "@thock/chat/features/chat/limit-forecast";
import { formatResetTime, windowLabel } from "@thock/chat/features/chat/usage-limit-rules";
import { BudgetMenu } from "./BudgetMenu";
import { CHART_HEIGHT, ForecastChart } from "./ForecastChart";
import type { PlanLimit } from "./plan-limits";
import { monthForecast, type MonthSpend } from "./usage-data";
import { aroundText, article, capital, dayMonth, engineName, lastingText, shortName, weekday, wholeUsd } from "./words";

const MONEY_COLOR = "#8e98a6";
/** The tile of the month's spend. */
const MONTH = "month";
type T = ReturnType<typeof useTranslation>["t"];

/** Everything the card says about one choice. */
interface Shown {
  color: string;
  mark: (size: number) => ReactNode;
  lead: string;
  quiet: string;
  title: string;
  note: string;
  figure: string;
  curve: Forecast | null;
  scale: number;
  limit: number | null;
  wait: boolean;
  hitLabel: string | null;
  start: string;
  end: string;
  read: (x: number) => string;
}

const modelOf = (limit: PlanLimit) => capital(limit.window.id.slice("seven_day_".length));

function tileName(limit: PlanLimit, t: T): string {
  return limit.kind === "other" ? windowLabel(limit.window.id, t) : t(`pages.usage.tile.${limit.kind}`, { model: modelOf(limit) });
}

function showLimit(limit: PlanLimit, now: number, locale: string, t: T, resumes: boolean): Shown {
  const { kind, engine, curve, startMs, endMs, window } = limit;
  const percent = Math.round(limit.used);
  const what = t(`pages.usage.what.${kind}`, { ai: shortName(engine), model: modelOf(limit) });
  const verbs = kind === "five" ? "many" : "one";
  const msAt = (x: number) => startMs! + ((endMs! - startMs!) * x) / 100;
  let [lead, quiet] = [t("pages.usage.say.known", { what, percent }), ""];
  if (limit.over) [lead, quiet] = [t(`pages.usage.say.${verbs}.over`, { what }), t("pages.usage.say.over")];
  else if (curve?.full || limit.used >= 100 || window.status === "rejected") {
    lead = t(`pages.usage.say.${verbs}.full`, { what });
    quiet = endMs === null ? "" : t("pages.usage.say.again", { time: lastingText(t, endMs - now) });
  } else if (curve?.hit != null) {
    lead = t(`pages.usage.say.${verbs}.hit`, { what, when: aroundText(t, msAt(curve.hit), now, locale, kind === "five") });
    quiet = t("pages.usage.say.wait", { time: lastingText(t, endMs! - msAt(curve.hit)) });
  } else if (curve && limit.used === 0) [lead, quiet] = [t(`pages.usage.say.${verbs}.unused`, { what }), t("pages.usage.say.unused")];
  else if (curve && curve.end === null) [lead, quiet] = [t(`pages.usage.say.${verbs}.early`, { what }), t("pages.usage.say.early")];
  else if (curve) {
    const spare = Math.max(0, Math.round(100 - curve.end!));
    lead = t(`pages.usage.say.${verbs}.fits`, { what });
    quiet = spare === 0 ? t("pages.usage.say.tight") : t("pages.usage.say.left", { percent: `${article(spare, "il ", locale)}${spare}` });
  }
  // Five hours ahead is always "at 01:55", also past midnight.
  const reset =
    kind === "five" && endMs !== null && !limit.over
      ? t("usage.resetsAt", { time: clockTime(new Date(endMs), locale) })
      : formatResetTime(window.resetsAt, now, locale, t) || t("pages.usage.noReset");
  const stops = !limit.over && curve !== null && curve.hit !== null;
  const long = startMs !== null && endMs !== null && endMs - startMs > 8 * 86_400_000;
  const when = (x: number) => {
    const at = msAt(x);
    if (kind === "five" || (endMs! - startMs! < 86_400_000)) return t("pages.usage.at.clock", { time: clockTime(new Date(at), locale) });
    return long ? t("pages.usage.at.date", { day: dayMonth(at, locale) }) : capital(weekday(at, locale));
  };
  const edge = (ms: number | null) =>
    ms === null ? "" : endMs! - startMs! < 86_400_000 ? clockTime(new Date(ms), locale) : long ? dayMonth(ms, locale) : weekday(ms, locale);
  return {
    color: ENGINE_COLORS[engine] ?? MONEY_COLOR,
    mark: (size) => <EngineIcon engine={engine} size={size} />,
    lead,
    quiet,
    title: t(`pages.usage.title.${kind}`, { name: engineName(engine), model: modelOf(limit), label: windowLabel(window.id, t).toLowerCase() }),
    note: capital(stops && resumes ? t("pages.usage.andResumes", { reset }) : reset),
    figure: `${percent}%`,
    curve,
    scale: 100,
    limit: 100,
    wait: true,
    hitLabel: curve?.hit != null && !curve.full ? (kind === "five" ? clockTime(new Date(msAt(curve.hit)), locale) : weekday(msAt(curve.hit), locale)) : null,
    start: edge(startMs),
    end: edge(endMs),
    read: (x) => {
      if (!curve) return "";
      if (curve.hit !== null && x >= curve.hit && x > curve.now) return t("pages.usage.read.stopped", { when: when(x) });
      const value = valueAt(curve, x);
      if (value === null) return t("pages.usage.read.early", { when: when(x) });
      const amount = Math.round(value);
      return t(x > curve.now ? "pages.usage.read.will" : "pages.usage.read.was", { when: when(x), amount: `${article(amount, "al ", locale)}${amount}%` });
    },
  };
}

function showMonth(month: MonthSpend | null, budget: number | null, now: number, locale: string, t: T): Shown {
  const curve = month && monthForecast(month, budget, now);
  const spent = month?.total ?? { value: 0, estimated: false };
  const figure = month ? formatUsd(spent.value, spent.estimated, locale) : "—";
  const over = budget !== null && spent.value > budget;
  const [lead, quiet] =
    budget === null
      ? [
          !month || spent.value === 0 ? t("pages.usage.month.nothing") : t("pages.usage.month.spent", { amount: figure }),
          t("pages.usage.month.withBudget"),
        ]
      : over
        ? [t("pages.usage.month.over", { budget: wholeUsd(budget, locale) }), t("pages.usage.month.overNote")]
        : [
            t("pages.usage.month.of", { amount: figure, budget: wholeUsd(budget, locale) }),
            curve?.end == null
              ? t("pages.usage.month.early")
              : curve.end > budget
                ? t("pages.usage.month.willPass")
                : t("pages.usage.month.willEnd", { amount: wholeUsd(curve.end < 1 ? curve.end : Math.round(curve.end), locale) }),
          ];
  const last = month ? new Date(month.endMs - 1) : new Date(now);
  const name = new Intl.DateTimeFormat(locale, { month: "long" }).format(now);
  const when = (x: number) =>
    t("pages.usage.at.date", { day: dayMonth(Math.min(month!.endMs - 1, month!.startMs + ((month!.endMs - month!.startMs) * x) / 100), locale) });
  return {
    color: MONEY_COLOR,
    mark: (size) => <Coins style={{ width: size, height: size }} aria-hidden />,
    lead: month ? lead : "",
    quiet: month ? quiet : "",
    title: t("pages.usage.month.title", { month: name }),
    note: t("pages.usage.month.note"),
    figure,
    curve,
    scale: budget === null ? (curve?.end ?? spent.value) * 1.25 || 1 : over ? spent.value * 1.12 : budget,
    limit: budget,
    wait: !over,
    hitLabel: null,
    start: month ? dayMonth(month.startMs, locale) : "",
    end: String(last.getDate()),
    read: (x) => {
      const value = curve && valueAt(curve, x);
      if (value === null) return t("pages.usage.read.early", { when: when(x) });
      const past = x <= curve!.now;
      const amount = formatUsd(value, false, locale);
      return past
        ? t("pages.usage.read.was", { when: when(x), amount: locale.startsWith("it") ? `a ${amount}` : amount })
        : t("pages.usage.read.about", { when: when(x), amount });
    },
  };
}

export function LimitsPanel({ limits, month, budget, onBudget }: {
  limits: PlanLimit[];
  /** Null until it is read. */
  month: MonthSpend | null;
  /** Undefined until the settings are read. */
  budget: number | null | undefined;
  onBudget: (value: number | null) => void;
}) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const { resumeAtLimit } = useUiPrefs();
  const [picked, setPicked] = useState<string | null>(null);
  const [cursor, setCursor] = useState<number | null>(null);
  // The search looks for the budget: its card opens.
  const wanted = useSettingsAnchorFlash("usageBudget");
  useEffect(() => {
    if (wanted) setPicked(MONTH);
  }, [wanted]);

  // Render time is "now", like in the tray: no timer.
  const now = Date.now();
  const limit = picked === MONTH ? undefined : (limits.find((l) => l.key === picked) ?? limits[0]);
  const shown = limit ? showLimit(limit, now, locale, t, resumeAtLimit) : showMonth(month, budget ?? null, now, locale, t);
  const spent = month?.total;
  const tiles = [
    ...limits.map((l) => ({
      key: l.key,
      color: ENGINE_COLORS[l.engine] ?? MONEY_COLOR,
      mark: <EngineIcon engine={l.engine} size={16} />,
      name: tileName(l, t),
      whose: engineName(l.engine),
      figure: `${Math.round(l.used)}%`,
      share: l.used,
    })),
    {
      key: MONTH,
      color: MONEY_COLOR,
      mark: <Coins className="size-4" aria-hidden />,
      name: t("pages.usage.tile.month"),
      whose: t("pages.usage.month.name"),
      figure: spent ? formatUsd(spent.value, spent.estimated, locale) : "—",
      share: spent && budget ? (spent.value / budget) * 100 : 0,
    },
  ];

  return (
    <section>
      {/* Room for the longest sentence: another choice never moves the tiles. */}
      <Lead data-usage-lead className="min-h-[30px] max-[900px]:min-h-[60px] max-[480px]:min-h-[90px]">
        {shown.lead} <Quiet>{shown.quiet}</Quiet>
      </Lead>
      <div
        data-usage-card={limit?.key ?? MONTH}
        data-setting-anchor={limits.length === 0 ? "usageBudget" : undefined}
        style={toneStyle(shown.color)}
        className={cn("rounded-[20px] px-[22px] pt-5 pb-4 transition-colors duration-200 max-sm:px-4", LIT, limits.length === 0 && wanted && "ring-2 ring-border-focus-ring ring-inset")}
      >
        <div className="flex h-[70px] items-start gap-3">
          <span className={cn("mt-px shrink-0", INK)}>{shown.mark(22)}</span>
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-[16px] leading-[22px] font-semibold">{shown.title}</h2>
            <p data-usage-note aria-live="off" className="line-clamp-2 text-small text-foreground/80 tabular-nums">
              {cursor !== null && shown.curve ? shown.read(cursor) : shown.note}
            </p>
          </div>
          <div className="flex shrink-0 flex-col items-end text-right">
            <strong className="text-[40px] leading-[42px] font-semibold tracking-[-0.035em] tabular-nums max-sm:text-[32px] max-sm:leading-9">{shown.figure}</strong>
            {limit ? (
              <span className="text-small text-foreground/80">{t("pages.usage.usedSoFar")}</span>
            ) : budget !== undefined ? (
              <BudgetMenu budget={budget} onChange={onBudget} />
            ) : null}
          </div>
        </div>
        {shown.curve ? (
          <ForecastChart
            curve={shown.curve}
            scale={shown.scale}
            limit={shown.limit}
            wait={shown.wait}
            hitLabel={shown.hitLabel}
            start={shown.start}
            end={shown.end}
            label={t("pages.usage.chart", { title: shown.title, amount: shown.figure, note: `${shown.lead} ${shown.quiet}` })}
            cursor={cursor}
            onCursor={setCursor}
          />
        ) : (
          // No window to draw: the share alone, in the same space.
          <div className="mt-[26px] pb-[26px]">
            <div className={cn("flex items-center", CHART_HEIGHT)}>{limit && <Meter value={limit.used} className="w-full" />}</div>
          </div>
        )}
      </div>

      {limits.length === 0 ? (
        <p className="mt-3 text-small text-muted-foreground">{t("pages.usage.noLimits")}</p>
      ) : (
        <RadioGroup
          aria-label={t("pages.usage.whichLimit")}
          value={limit?.key ?? MONTH}
          onValueChange={(next) => {
            setPicked(next);
            setCursor(null);
          }}
          className="mt-2.5 flex flex-wrap gap-2"
        >
          {tiles.map((tile) => {
            const on = tile.key === (limit?.key ?? MONTH);
            return (
              <RadioGroupOption
                key={tile.key}
                value={tile.key}
                aria-label={`${tile.whose}, ${tile.name}: ${tile.figure}`}
                data-setting-anchor={tile.key === MONTH ? "usageBudget" : undefined}
                style={toneStyle(tile.color)}
                className={cn(
                  "min-w-0 flex-[1_1_132px] cursor-pointer rounded-2xl px-3.5 py-[13px] text-left transition-colors duration-200 motion-reduce:transition-none",
                  on ? LIT : [OFF, OFF_HOVER],
                  tile.key === MONTH && wanted && "ring-2 ring-border-focus-ring ring-inset",
                )}
              >
                <span className={cn("flex items-center gap-2 text-small whitespace-nowrap", on ? "text-foreground" : "text-muted-foreground")}>
                  <span className="shrink-0">{tile.mark}</span>
                  <span className="truncate">{tile.name}</span>
                </span>
                <span className="mt-2.5 block text-[19px] leading-6 font-semibold tracking-[-0.02em] tabular-nums">{tile.figure}</span>
                <Meter value={tile.share} color={on ? "var(--foreground)" : tile.color} className="mt-2 h-1" />
              </RadioGroupOption>
            );
          })}
        </RadioGroup>
      )}
    </section>
  );
}
