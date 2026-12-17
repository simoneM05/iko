import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ipc, type AppSettings } from "@thock/ipc";
import {
  BILLINGS,
  usageSummary,
  type Billing,
  type UsageGroupBy,
  type UsageRow,
} from "@thock/ipc/usage";
import {
  SettingsCard,
  SettingsRow,
  SettingsSectionLabel,
} from "@thock/ui/components/application/settings/settings-rows";
import { CLI_DISPLAY_NAMES } from "@thock/ui/components/foundations/icons/engine-brands";
import { Input } from "@thock/ui/components/base/input/input";
import { formatTokens } from "@thock/ui/utils/format-tokens";
import { useChatStore } from "@thock/chat/features/chat/store";
import {
  billingLabel,
  formatPart,
  formatUsd,
  headlineBilling,
  partsFromRows,
  rowTokens,
  type CostPart,
} from "@thock/chat/features/chat/cost-counter";
import { normalizeBudget } from "@thock/chat/features/chat/cost-budget";
import { SegmentedControl } from "./ThemePicker";

/**
 * Settings › General › Usage and costs (ticket #7): what every recorded turn
 * cost, from the backend's `usage_turns` table through `usageSummary`. Read
 * when the page opens and when the period changes; no timers. Costs the
 * engine reported are shown as is, our price-list estimates with "~".
 *
 * #113: three totals that are never summed (real spend, subscription
 * equivalent, local tokens), a "type" column in every table, the per-engine
 * billing choice and the optional monthly budget on real spend.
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

function partOf(row: UsageRow): CostPart {
  return {
    usd: row.reportedCostUsd + row.estimatedCostUsd,
    estimated: row.estimatedCostUsd > 0,
    turns: row.turns,
    tokens: rowTokens(row),
    unpriced: row.unpricedTurns,
  };
}

type BillingChoice = "auto" | "subscription" | "api";

/** Settings writes run one after another, each on the newest saved copy. */
let writeChain: Promise<void> = Promise.resolve();
function saveSettings(patch: (current: AppSettings) => Partial<AppSettings>): Promise<void> {
  const write = writeChain.then(async () => {
    const current = await ipc.getAppSettings();
    await ipc.updateAppSettings({ ...current, ...patch(current) });
  });
  writeChain = write.catch(() => {});
  return write;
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

/** One table row: name (and an optional second line), type, turns, tokens, cost. */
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
  const { t } = useTranslation();
  const nf = new Intl.NumberFormat(locale);
  return (
    <div
      data-usage-row
      data-billing={row.billing}
      className="relative flex min-h-10 items-center gap-4 px-4 py-2 after:absolute after:right-0 after:bottom-0 after:left-4 after:h-px after:bg-line-subtle last:after:hidden"
    >
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-ui text-fg-1" title={name}>
          {name}
        </span>
        {detail && <span className="truncate text-small text-fg-3">{detail}</span>}
      </div>
      <span className="w-24 shrink-0 truncate text-right text-small text-fg-3">{billingLabel(row.billing, t)}</span>
      <span className="w-14 shrink-0 text-right text-ui text-fg-2 tabular-nums">{nf.format(row.turns)}</span>
      <span className="w-16 shrink-0 text-right text-ui text-fg-2 tabular-nums">{formatTokens(rowTokens(row))}</span>
      <span
        className={
          row.billing === "equivalent"
            ? "w-24 shrink-0 text-right text-ui text-fg-3 tabular-nums"
            : "w-24 shrink-0 text-right text-ui text-fg-1 tabular-nums"
        }
      >
        {formatPart(row.billing, partOf(row), locale, t)}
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
          <span className="w-24 text-right">{t("usage.colType")}</span>
          <span className="w-14 text-right">{t("usage.colTurns")}</span>
          <span className="w-16 text-right">{t("usage.colTokens")}</span>
          <span className="w-24 text-right">{t("usage.colCost")}</span>
        </div>
        {rows.map((row) => (
          <UsageTableRow key={`${row.key}|${row.billing}`} row={row} locale={locale} {...label(row)} />
        ))}
      </SettingsCard>
    </>
  );
}

/** Day-by-day bars, built from divs. They measure one billing, the period's
 * main one (real spend, else the subscription equivalent, else local
 * tokens), so a bar never adds money of different kinds. */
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
  const kind: Billing = headlineBilling(partsFromRows(rows)) ?? "local";
  const byDay = new Map<string, CostPart>();
  for (const row of rows) if (row.billing === kind) byDay.set(row.key, partOf(row));
  const days = daysOf(range.fromMs, range.toMs);
  const measure = (part: CostPart | undefined) => (!part ? 0 : kind === "local" ? part.tokens : part.usd);
  const max = Math.max(...days.map((day) => measure(byDay.get(day))), 0);
  const dayFmt = new Intl.DateTimeFormat(locale, { weekday: "short", day: "numeric", month: "short" });
  return (
    <>
      <SettingsSectionLabel className="mt-4">
        {t("usage.byDay")} · {billingLabel(kind, t)}
      </SettingsSectionLabel>
      <SettingsCard className="gap-1 px-4 py-3">
        {days.map((day) => {
          const part = byDay.get(day);
          const [y, m, d] = day.split("-").map(Number);
          const value = measure(part);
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
              <span className="w-24 shrink-0 text-right text-small text-fg-1 tabular-nums">
                {part ? formatPart(kind, part, locale, t) : "—"}
              </span>
            </div>
          );
        })}
      </SettingsCard>
    </>
  );
}

/** Settings › Usage: the monthly budget on real spend. Empty = off. */
function BudgetRow({ budget, onSave }: { budget: number | null; onSave: (value: number | null) => void }) {
  const { t } = useTranslation();
  const [text, setText] = useState(budget === null ? "" : String(budget));
  useEffect(() => setText(budget === null ? "" : String(budget)), [budget]);
  const commit = () => {
    const raw = text.trim().replace(",", ".");
    if (!raw) {
      if (budget !== null) onSave(null);
      return;
    }
    const next = normalizeBudget(Number(raw));
    if (next === null) {
      setText(budget === null ? "" : String(budget));
      return;
    }
    if (next !== budget) onSave(next);
  };
  return (
    <SettingsRow anchor="usageBudget" label={t("usage.budget")} description={t("usage.budgetDesc")}>
      <div className="flex shrink-0 items-center gap-2">
        <span className="text-body-regular text-text-secondary">$</span>
        <Input
          aria-label={t("usage.budget")}
          type="number"
          size="small"
          className="w-24"
          placeholder={t("usage.budgetOff")}
          value={text}
          onChange={setText}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              (event.target as HTMLInputElement).blur();
            } else if (event.key === "Escape") {
              setText(budget === null ? "" : String(budget));
            }
          }}
        />
      </div>
    </SettingsRow>
  );
}

/** Settings › Usage: how each engine is paid. "Automatico" lets the engine's
 *  own stream decide; a choice applies to new turns only. */
function BillingChoices({
  engines,
  overrides,
  onChange,
}: {
  engines: string[];
  overrides: Record<string, "subscription" | "api">;
  onChange: (engine: string, choice: BillingChoice) => void;
}) {
  const { t } = useTranslation();
  const engineName = (id: string) => CLI_DISPLAY_NAMES[id] ?? id;
  return (
    <>
      <SettingsSectionLabel className="mt-4">{t("usage.billingTitle")}</SettingsSectionLabel>
      <p className="px-1 text-small text-fg-3">{t("usage.billingDesc")}</p>
      <SettingsCard>
        {engines.map((engine, index) => (
          <SettingsRow key={engine} anchor={index === 0 ? "usageBilling" : undefined} label={engineName(engine)}>
            <SegmentedControl<BillingChoice>
              label={`${t("usage.billingTitle")} · ${engineName(engine)}`}
              value={overrides[engine] ?? "auto"}
              options={[
                { value: "auto", label: t("usage.billingAuto") },
                { value: "subscription", label: t("usage.billingSubscription") },
                { value: "api", label: t("usage.billingApi") },
              ]}
              onChange={(choice) => onChange(engine, choice)}
            />
          </SettingsRow>
        ))}
      </SettingsCard>
    </>
  );
}

/** The budget and billing choices as saved, with their writers. Read when
 *  the page opens; a failed write rolls the shown value back. */
function useUsageSettings() {
  const [state, setState] = useState<{
    budget: number | null;
    overrides: Record<string, "subscription" | "api">;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    ipc
      .getAppSettings()
      .then((settings) => {
        if (cancelled) return;
        setState({
          budget: normalizeBudget(settings.monthlyBudgetUsd),
          overrides: { ...(settings.billingOverrides ?? {}) },
        });
      })
      .catch((e) => !cancelled && setError(String(e)));
    return () => {
      cancelled = true;
    };
  }, []);
  const saveBudget = useCallback(
    (budget: number | null) => {
      const before = state;
      setState((prev) => (prev ? { ...prev, budget } : prev));
      saveSettings(() => ({ monthlyBudgetUsd: budget })).catch((e) => {
        setError(String(e));
        setState(before);
      });
    },
    [state],
  );
  const saveChoice = useCallback(
    (engine: string, choice: BillingChoice) => {
      const before = state;
      const apply = (overrides: Record<string, "subscription" | "api">) => {
        const next = { ...overrides };
        if (choice === "auto") delete next[engine];
        else next[engine] = choice;
        return next;
      };
      setState((prev) => (prev ? { ...prev, overrides: apply(prev.overrides) } : prev));
      saveSettings((current) => ({ billingOverrides: apply(current.billingOverrides ?? {}) })).catch((e) => {
        setError(String(e));
        setState(before);
      });
    },
    [state],
  );
  return { state, error, saveBudget, saveChoice };
}

/** Engines always offered in the billing choices: the two Thock drives
 *  through a subscription login by default. */
const ALWAYS_LISTED_ENGINES = ["claude", "codex"];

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
  const parts = summary ? partsFromRows(summary.engine) : null;
  const turns = parts ? BILLINGS.reduce((sum, b) => sum + parts[b].turns, 0) : 0;
  const unpriced = parts ? parts.spend.unpriced + parts.equivalent.unpriced : 0;
  const nf = new Intl.NumberFormat(locale);
  const settings = useUsageSettings();
  const engines = useMemo(() => {
    const seen = new Set(ALWAYS_LISTED_ENGINES);
    for (const row of summary?.engine ?? []) seen.add(row.key);
    for (const engine of Object.keys(settings.state?.overrides ?? {})) seen.add(engine);
    return [...seen];
  }, [summary, settings.state]);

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
        {settings.state && <BudgetRow budget={settings.state.budget} onSave={settings.saveBudget} />}
      </SettingsCard>

      {settings.error && (
        <p role="alert" className="px-1 text-small text-error">
          {t("usage.settingsFailed", { message: settings.error })}
        </p>
      )}

      {data?.error && (
        <p role="alert" className="px-1 text-small text-error">
          {t("usage.loadFailed", { message: data.error })}
        </p>
      )}

      {summary && parts && turns === 0 && (
        <p data-usage-empty className="px-1 py-6 text-center text-ui text-fg-3">
          {t("usage.empty")}
        </p>
      )}

      {summary && parts && turns > 0 && data && (
        <>
          <div data-usage-total className="flex flex-wrap items-baseline gap-x-6 gap-y-1 px-1 pt-2">
            <span className="text-ui text-fg-2">
              {t("usage.colTurns")}{" "}
              <span className="text-headline text-fg-1 tabular-nums">{nf.format(turns)}</span>
            </span>
            {BILLINGS.map((billing) => (
              <span key={billing} data-usage-total-billing={billing} className="text-ui text-fg-2">
                {t(`usage.total.${billing}`)}{" "}
                <span
                  className={
                    billing === "equivalent"
                      ? "text-headline text-fg-3 tabular-nums"
                      : "text-headline text-fg-1 tabular-nums"
                  }
                >
                  {billing === "local"
                    ? formatTokens(parts.local.tokens)
                    : formatUsd(parts[billing].usd, parts[billing].estimated, locale)}
                </span>
              </span>
            ))}
            {unpriced > 0 && (
              <span className="text-small text-waiting">
                {t("usage.unpricedTurns", { count: unpriced })}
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

      {settings.state && (
        <BillingChoices engines={engines} overrides={settings.state.overrides} onChange={settings.saveChoice} />
      )}
    </div>
  );
}
