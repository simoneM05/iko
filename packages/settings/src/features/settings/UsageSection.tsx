import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { usageSummary, type UsageGroupBy, type UsageRow } from "@thock/ipc/usage";
import {
  SettingsCard,
  SettingsRow,
  SettingsSectionLabel,
} from "@thock/ui/components/application/settings/settings-rows";
import { CLI_DISPLAY_NAMES } from "@thock/ui/components/foundations/icons/engine-brands";
import { formatTokens } from "@thock/ui/utils/format-tokens";
import { useChatStore } from "@thock/chat/features/chat/store";
import { formatUsd, rowCost } from "@thock/chat/features/chat/usage-limits";
import { SegmentedControl } from "./ThemePicker";

/**
 * Settings › General › Usage and costs (ticket #7): what every recorded turn
 * cost, from the backend's `usage_turns` table through `usageSummary`. Read
 * when the page opens and when the period changes; no timers. Costs the
 * engine reported are shown as is, our price-list estimates with "~".
 */

export type UsagePeriod = "today" | "7d" | "30d";

/** [from, to) in Unix ms: whole local days ending with today. */
export function periodRange(period: UsagePeriod, nowMs: number): { fromMs: number; toMs: number } {
  const start = new Date(nowMs);
  start.setHours(0, 0, 0, 0);
  const days = period === "today" ? 1 : period === "7d" ? 7 : 30;
  const from = new Date(start);
  from.setDate(from.getDate() - (days - 1));
  const to = new Date(start);
  to.setDate(to.getDate() + 1);
  return { fromMs: from.getTime(), toMs: to.getTime() };
}

/** Local "YYYY-MM-DD" keys of every day in the range, oldest first. */
function daysOf(fromMs: number, toMs: number): string[] {
  const out: string[] = [];
  const d = new Date(fromMs);
  while (d.getTime() < toMs) {
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    out.push(`${d.getFullYear()}-${mm}-${dd}`);
    d.setDate(d.getDate() + 1);
  }
  return out;
}

const GROUPS: UsageGroupBy[] = ["day", "engine", "model", "session"];

type Summary = Record<UsageGroupBy, UsageRow[]>;

function tokensOf(row: UsageRow): number {
  return row.inputTokens + row.outputTokens + row.cacheReadTokens + row.cacheWriteTokens;
}

/** Totals over every turn of the period (each turn has exactly one engine). */
function totalOf(rows: UsageRow[]) {
  return rows.reduce(
    (acc, row) => {
      const cost = rowCost(row);
      return {
        turns: acc.turns + row.turns,
        tokens: acc.tokens + tokensOf(row),
        usd: acc.usd + cost.usd,
        estimated: acc.estimated || cost.estimated,
        unpriced: acc.unpriced + row.unpricedTurns,
      };
    },
    { turns: 0, tokens: 0, usd: 0, estimated: false, unpriced: 0 },
  );
}

function useUsageSummary(period: UsagePeriod) {
  const [state, setState] = useState<{
    period: UsagePeriod;
    range: { fromMs: number; toMs: number };
    summary: Summary | null;
    error: string | null;
  } | null>(null);
  useEffect(() => {
    let cancelled = false;
    const range = periodRange(period, Date.now());
    Promise.all(GROUPS.map((groupBy) => usageSummary({ ...range, groupBy })))
      .then((results) => {
        if (cancelled) return;
        const summary = Object.fromEntries(GROUPS.map((g, i) => [g, results[i] ?? []])) as Summary;
        setState({ period, range, summary, error: null });
      })
      .catch((error) => {
        if (!cancelled) setState({ period, range, summary: null, error: String(error) });
      });
    return () => {
      cancelled = true;
    };
  }, [period]);
  return state && state.period === period ? state : null;
}

/** One table row: name (and an optional second line), turns, tokens, cost. */
function UsageTableRow({
  name,
  detail,
  row,
  locale,
}: {
  name: string;
  detail?: string;
  row: UsageRow;
  locale: string;
}) {
  const cost = rowCost(row);
  const nf = new Intl.NumberFormat(locale);
  return (
    <div
      data-usage-row
      className="relative flex min-h-10 items-center gap-4 px-4 py-2 after:absolute after:right-0 after:bottom-0 after:left-4 after:h-px after:bg-line-subtle last:after:hidden"
    >
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-ui text-fg-1" title={name}>
          {name}
        </span>
        {detail && <span className="truncate text-small text-fg-3">{detail}</span>}
      </div>
      <span className="w-14 shrink-0 text-right text-ui text-fg-2 tabular-nums">{nf.format(row.turns)}</span>
      <span className="w-16 shrink-0 text-right text-ui text-fg-2 tabular-nums">{formatTokens(tokensOf(row))}</span>
      <span className="w-20 shrink-0 text-right text-ui text-fg-1 tabular-nums">
        {formatUsd(cost.usd, cost.estimated, locale)}
      </span>
    </div>
  );
}

function UsageTable({
  title,
  rows,
  label,
  locale,
}: {
  title: string;
  rows: UsageRow[];
  label: (row: UsageRow) => { name: string; detail?: string };
  locale: string;
}) {
  const { t } = useTranslation();
  if (rows.length === 0) return null;
  return (
    <>
      <SettingsSectionLabel className="mt-4">{title}</SettingsSectionLabel>
      <SettingsCard>
        <div className="flex items-center gap-4 px-4 pt-2 pb-1 text-caption text-fg-3">
          <span className="flex-1" />
          <span className="w-14 text-right">{t("usage.colTurns")}</span>
          <span className="w-16 text-right">{t("usage.colTokens")}</span>
          <span className="w-20 text-right">{t("usage.colCost")}</span>
        </div>
        {rows.map((row) => (
          <UsageTableRow key={row.key} row={row} locale={locale} {...label(row)} />
        ))}
      </SettingsCard>
    </>
  );
}

/** Day-by-day bars, built from divs: length by cost, or by tokens when the
 *  period has no priced turn. */
function DayBars({
  rows,
  range,
  locale,
}: {
  rows: UsageRow[];
  range: { fromMs: number; toMs: number };
  locale: string;
}) {
  const { t } = useTranslation();
  const byKey = new Map(rows.map((row) => [row.key, row]));
  const days = daysOf(range.fromMs, range.toMs);
  const byCost = rows.some((row) => rowCost(row).usd > 0);
  const measure = (row: UsageRow | undefined) =>
    row ? (byCost ? rowCost(row).usd : tokensOf(row)) : 0;
  const max = Math.max(...days.map((day) => measure(byKey.get(day))), 0);
  const dayFmt = new Intl.DateTimeFormat(locale, { weekday: "short", day: "numeric", month: "short" });
  return (
    <>
      <SettingsSectionLabel className="mt-4">{t("usage.byDay")}</SettingsSectionLabel>
      <SettingsCard className="gap-1 px-4 py-3">
        {days.map((day) => {
          const row = byKey.get(day);
          const [y, m, d] = day.split("-").map(Number);
          const value = measure(row);
          const cost = row ? rowCost(row) : null;
          return (
            <div key={day} data-usage-day={day} className="flex items-center gap-3">
              <span className="w-28 shrink-0 text-small text-fg-2">
                {dayFmt.format(new Date(y!, m! - 1, d!))}
              </span>
              <span className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-hover">
                <span
                  className="block h-full rounded-full bg-accent-solid"
                  style={{ width: `${max > 0 ? (value / max) * 100 : 0}%` }}
                />
              </span>
              <span className="w-20 shrink-0 text-right text-small text-fg-1 tabular-nums">
                {row ? (byCost && cost ? formatUsd(cost.usd, cost.estimated, locale) : formatTokens(tokensOf(row))) : "—"}
              </span>
            </div>
          );
        })}
      </SettingsCard>
    </>
  );
}

export function UsageSection() {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const [period, setPeriod] = useState<UsagePeriod>("7d");
  const data = useUsageSummary(period);
  const sessions = useChatStore((s) => s.sessions);
  const titles = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of sessions) {
      const title = s.customTitle || s.title;
      if (title) map.set(`${s.engine}/${s.sessionId}`, title);
    }
    return map;
  }, [sessions]);
  const engineName = (id: string) => CLI_DISPLAY_NAMES[id] ?? id;

  const summary = data?.summary ?? null;
  const total = summary ? totalOf(summary.engine) : null;
  const nf = new Intl.NumberFormat(locale);

  return (
    <div className="flex w-full flex-col gap-2">
      <SettingsCard>
        <SettingsRow anchor="usagePeriod" label={t("usage.period")}>
          <SegmentedControl<UsagePeriod>
            label={t("usage.period")}
            value={period}
            options={[
              { value: "today", label: t("usage.periodToday") },
              { value: "7d", label: t("usage.period7") },
              { value: "30d", label: t("usage.period30") },
            ]}
            onChange={setPeriod}
          />
        </SettingsRow>
      </SettingsCard>

      {data?.error && (
        <p role="alert" className="px-1 text-small text-error">
          {t("usage.loadFailed", { message: data.error })}
        </p>
      )}

      {summary && total && total.turns === 0 && (
        <p data-usage-empty className="px-1 py-6 text-center text-ui text-fg-3">
          {t("usage.empty")}
        </p>
      )}

      {summary && total && total.turns > 0 && data && (
        <>
          <div data-usage-total className="flex flex-wrap items-baseline gap-x-6 gap-y-1 px-1 pt-2">
            <span className="text-ui text-fg-2">
              {t("usage.colTurns")}{" "}
              <span className="text-headline text-fg-1 tabular-nums">{nf.format(total.turns)}</span>
            </span>
            <span className="text-ui text-fg-2">
              {t("usage.colTokens")}{" "}
              <span className="text-headline text-fg-1 tabular-nums">{formatTokens(total.tokens)}</span>
            </span>
            <span className="text-ui text-fg-2">
              {t("usage.colCost")}{" "}
              <span className="text-headline text-fg-1 tabular-nums">
                {formatUsd(total.usd, total.estimated, locale)}
              </span>
            </span>
            {total.unpriced > 0 && (
              <span className="text-small text-waiting">
                {t("usage.unpricedTurns", { count: total.unpriced })}
              </span>
            )}
          </div>
          <p className="px-1 text-small text-fg-3">{t("usage.estimateNote")}</p>

          <DayBars rows={summary.day} range={data.range} locale={locale} />
          <UsageTable
            title={t("usage.byEngine")}
            rows={summary.engine}
            locale={locale}
            label={(row) => ({ name: engineName(row.key) })}
          />
          <UsageTable
            title={t("usage.byModel")}
            rows={summary.model}
            locale={locale}
            label={(row) => ({ name: row.key })}
          />
          <UsageTable
            title={t("usage.bySession")}
            rows={summary.session}
            locale={locale}
            label={(row) => {
              const slash = row.key.indexOf("/");
              const engine = slash < 0 ? "" : row.key.slice(0, slash);
              const id = slash < 0 ? row.key : row.key.slice(slash + 1);
              return {
                name: titles.get(row.key) ?? id,
                detail: engine ? engineName(engine) : undefined,
              };
            }}
          />
        </>
      )}
    </div>
  );
}
