/**
 * "How much you used": one big figure, a bar per day in the colours of the
 * AIs, and the rows below as its legend. A day under the pointer (or pinned)
 * takes over the figure and the rows; a row under the pointer keeps only its
 * own part of the bars lit.
 */
import { useMemo, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import ChevronDown from "@thock/ui/icons/chevron-down";
import { EngineIcon } from "@thock/ui/components/foundations/icons/engine-icon";
import { FOCUS, PILL, PILL_QUIET, Segments, Tray } from "@thock/ui/components/application/settings/page-kit";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@thock/ui/shadcn/dropdown-menu";
import { cn } from "@thock/ui/shadcn/utils";
import type { UsageRow } from "@thock/ipc/usage";
import { amountOf, changeFrom, dateOf, daysOf, MAX_PARTS, partsOf, seriesOf, sum, type Series, type UsageMetric, type UsagePeriod, type UsageSplit } from "./usage-data";
import { amountText, article, capital, dayMonth, engineName } from "./words";

export interface UsedData {
  period: UsagePeriod;
  range: { fromMs: number; toMs: number };
  /** Per day, engine and group. */
  rows: Record<UsageSplit, UsageRow[]>;
  /** The period before, per engine. */
  before: UsageRow[];
}

const METRICS: UsageMetric[] = ["spend", "equivalent", "tokens"];
const SPLITS: UsageSplit[] = ["engine", "model", "session"];
const SPLIT_LABEL = { engine: "byEngine", model: "byModel", session: "bySession" } as const;

export function UsedPanel({ data, titles }: { data: UsedData; titles: ReadonlyMap<string, string> }) {
  const { t } = useTranslation();
  const [metric, setMetric] = useState<UsageMetric>("tokens");
  const [split, setSplit] = useState<UsageSplit>("engine");
  return (
    <Tray className="[--usage-base:var(--muted)] dark:[--usage-base:oklch(0.185_0_0)]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segments<UsageMetric>
          label={t("pages.usage.used.metric")}
          value={metric}
          options={METRICS.map((value) => ({ value, label: t(`pages.usage.used.${value}`) }))}
          onChange={setMetric}
          className="bg-foreground/7 dark:bg-foreground/7"
        />
        <DropdownMenu>
          <DropdownMenuTrigger aria-label={`${t("pages.usage.used.split")}: ${t(`pages.usage.used.${SPLIT_LABEL[split]}`)}`} className={cn(PILL, "h-8 w-[126px] justify-between rounded-[10px] px-3")}>
            {t(`pages.usage.used.${SPLIT_LABEL[split]}`)}
            <ChevronDown className="size-3.5 opacity-60" aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuRadioGroup value={split} onValueChange={(next) => setSplit(next as UsageSplit)}>
              {SPLITS.map((value) => <DropdownMenuRadioItem key={value} value={value}>{t(`pages.usage.used.${SPLIT_LABEL[value]}`)}</DropdownMenuRadioItem>)}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {/* Another choice starts without a pinned day. */}
      <Chart key={`${data.period} ${metric} ${split}`} data={data} metric={metric} split={split} titles={titles} />
    </Tray>
  );
}

function Chart({ data, metric, split, titles }: { data: UsedData; metric: UsageMetric; split: UsageSplit; titles: ReadonlyMap<string, string> }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const [hovered, setHovered] = useState<number | null>(null);
  const [pinned, setPinned] = useState<number | null>(null);
  const [row, setRow] = useState<string | null>(null);
  const [all, setAll] = useState(false);

  const days = useMemo(() => daysOf(data.range.fromMs, data.range.toMs), [data.range]);
  const series = useMemo(() => seriesOf(data.rows[split], days, metric), [data.rows, split, days, metric]);
  const parts = useMemo(() => partsOf(series), [series]);
  const perDay = useMemo(() => days.map((_, i) => sum(parts.map((part) => part.days[i]!))), [days, parts]);
  const total = sum(series.map((s) => s.total));
  const max = Math.max(...perDay.map((day) => day.value)) || 1;
  const change = changeFrom(total.value, sum(data.before.map((r) => amountOf(r, metric))).value);

  const day = hovered ?? pinned;
  const shown = day === null ? total : perDay[day]!;
  const of = (s: Series) => (day === null ? s.total : s.days[day]!);
  const text = (amount: { value: number; estimated: boolean }) => amountText(amount, metric, locale);
  const last = days.length - 1;

  const periodText = data.period === "today" ? t("pages.usage.used.today") : t("pages.usage.used.days", { count: days.length });
  const caption =
    day === null
      ? `${periodText}, ${t(`pages.usage.used.what.${metric}`)}${change === null ? "" : `. ${changeText(change)}`}`
      : `${capital(new Intl.DateTimeFormat(locale, { weekday: "long", day: "numeric", month: "long" }).format(dateOf(days[day]!)))}${day === pinned ? `, ${t("pages.usage.used.unpin")}` : ""}`;

  function changeText(percent: number): string {
    const before = data.period === "today" ? t("pages.usage.used.before.today") : t("pages.usage.used.before.days", { count: days.length });
    if (percent === 0) return t("pages.usage.used.same", { before });
    if (percent >= 200) return t("pages.usage.used.times", { times: Math.round(percent / 100) + 1, before });
    const size = Math.abs(percent);
    return t(percent > 0 ? "pages.usage.used.more" : "pages.usage.used.less", { percent: `${article(size, "Il ", locale)}${size}`, before });
  }

  const nameOf = (s: Series): string => {
    if (s.engine === null) return t("pages.usage.used.others");
    if (split === "engine") return engineName(s.key);
    if (split === "model") return s.key;
    const id = s.key.slice(s.key.indexOf("/") + 1);
    return titles.get(s.key) ?? (id || t("pages.usage.used.noChat"));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, Home: -days.length, End: days.length }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    const next = Math.max(0, Math.min(last, (day ?? last) + step));
    event.currentTarget.querySelectorAll<HTMLElement>("[data-usage-day]")[next]?.focus();
  };

  if (total.turns === 0) {
    return (
      <>
        <p data-usage-figure className="mt-4 text-[44px] leading-[50px] font-semibold tracking-[-0.035em] tabular-nums">{text(total)}</p>
        <p data-usage-empty className="mt-1 text-small text-muted-foreground">{periodText}. {t("pages.usage.used.nothing")}</p>
      </>
    );
  }
  const folded = series.length > MAX_PARTS && !all;
  const rows = folded ? parts : series;
  /** Part of the bars a row lights: the folded ones share one. */
  const partOf = (id: string | null) => (id === null ? null : parts.some((p) => p.id === id) ? id : "others");
  const lit = partOf(row);
  return (
    <>
      <p data-usage-figure className="mt-4 text-[44px] leading-[50px] font-semibold tracking-[-0.035em] tabular-nums">{text(shown)}</p>
      <p data-usage-caption className="mt-1 min-h-[18px] text-small text-muted-foreground max-sm:min-h-9">{caption}</p>
      {days.length > 1 && (
        <>
          <div role="group" aria-label={t("pages.usage.used.chart")} onKeyDown={onKeyDown} onPointerLeave={() => setHovered(null)} className="mt-[22px] flex h-[150px] items-end gap-0.5">
            {days.map((key, i) => (
              <button
                key={key}
                type="button"
                data-usage-day={key}
                aria-pressed={i === pinned}
                aria-label={t("pages.usage.used.day", { day: dayMonth(dateOf(key), locale), amount: text(perDay[i]!) })}
                // One stop for Tab; the arrows go from day to day.
                tabIndex={i === (pinned ?? last) ? 0 : -1}
                onPointerEnter={() => setHovered(i)}
                onFocus={(event) => event.currentTarget.matches(":focus-visible") && setHovered(i)}
                onBlur={() => setHovered(null)}
                onClick={() => {
                  setHovered(null);
                  setPinned(i === pinned ? null : i);
                }}
                className={cn("flex h-full min-w-0 flex-1 cursor-pointer items-end justify-center rounded-[5px]", FOCUS, i === pinned && "bg-foreground/7")}
              >
                <span className={cn("flex w-full max-w-[26px] flex-col gap-0.5 transition-opacity duration-100", day !== null && day !== i && "opacity-32")} style={{ height: `${(perDay[i]!.value / max) * 100}%` }}>
                  {parts.map((part) =>
                    part.days[i]!.value > 0 ? (
                      <span
                        key={part.id}
                        data-usage-part={part.id}
                        className={cn("block min-h-[3px] transition-opacity duration-100 first:rounded-t-[5px]", lit !== null && lit !== part.id && "opacity-18")}
                        style={{ flex: `${(part.days[i]!.value / max) * 1000} 1 0`, background: part.color }}
                      />
                    ) : null,
                  )}
                </span>
              </button>
            ))}
          </div>
          <div aria-hidden className="flex justify-between border-t border-line pt-[7px] text-[12px] leading-4 text-muted-foreground">
            <span>{dayMonth(dateOf(days[0]!), locale)}</span>
            <span>{t("pages.usage.used.todayShort")}</span>
          </div>
        </>
      )}
      <ul className="mt-4 list-none" onPointerLeave={() => setRow(null)}>
        {rows.map((s) => {
          const amount = of(s);
          const unknown = metric !== "tokens" && amount.turns > 0 && amount.unpriced === amount.turns;
          return (
            <li
              key={s.id}
              data-usage-row={s.id}
              onPointerEnter={() => setRow(s.id)}
              className="-mx-2.5 grid grid-cols-[22px_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 rounded-xl px-2.5 py-[9px] transition-colors duration-150 hover:bg-foreground/5"
            >
              {s.engine === null ? <span className="size-[18px]" /> : <EngineIcon engine={s.engine} size={18} />}
              <span className="flex min-w-0 items-baseline gap-2">
                <span className="truncate text-ui font-medium" title={nameOf(s)}>{nameOf(s)}</span>
                <span className="shrink-0 text-small text-muted-foreground tabular-nums max-sm:hidden">
                  {t("pages.usage.used.answers", { count: amount.turns })}
                  {s.local && metric === "tokens" && `, ${t("pages.usage.used.local")}`}
                </span>
              </span>
              <span className="text-ui tabular-nums">{unknown ? t("pages.usage.used.noPrice") : text(amount)}</span>
              <span aria-hidden className="col-[2/-1] mt-0.5 h-1.5">
                <span className="block h-full min-w-[3px] rounded-full transition-[width] duration-200 motion-reduce:transition-none" style={{ width: `${shown.value > 0 ? (amount.value / shown.value) * 100 : 0}%`, background: s.color }} />
              </span>
            </li>
          );
        })}
      </ul>
      {series.length > MAX_PARTS && (
        <button type="button" onClick={() => setAll(!all)} className={cn(PILL, PILL_QUIET, "mt-1 -ml-2")}>
          {all ? t("pages.usage.used.showLess") : t("pages.usage.used.showAll", { count: series.length })}
        </button>
      )}
      {(total.estimated || total.unpriced > 0) && (
        <p data-usage-fine className="mt-3 text-small text-muted-foreground">
          {[total.estimated && t("pages.usage.used.estimate"), total.unpriced > 0 && t("pages.usage.used.unpriced", { count: total.unpriced })].filter(Boolean).join(" ")}
        </p>
      )}
    </>
  );
}
