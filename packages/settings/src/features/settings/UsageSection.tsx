/**
 * Settings › Usage: will the plan last (LimitsPanel), how much was used
 * (UsedPanel), how each AI is paid for (PaysCard).
 *
 * Plan limits come from the readings the app already received (the
 * `rate_limits` event and its kept history), costs from the backend's
 * `usage_turns` table through `usageSummary`: read when the page opens and
 * when the period changes. No timers, no lookups of its own.
 *
 * #113: real spend, subscription equivalent and tokens are never summed.
 */
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { orderByStoredKeys, useCliNavOrder } from "@thock/ipc/cli-nav-order";
import { usageSummary, type UsageRow } from "@thock/ipc/usage";
import { GroupTitle, Segments } from "@thock/ui/components/application/settings/page-kit";
import { useSettingsAnchorFlash } from "@thock/ui/components/application/settings/settings-rows";
import { cn } from "@thock/ui/shadcn/utils";
import { monthRange } from "@thock/chat/features/chat/cost-counter";
import { readLimitHistory } from "@thock/chat/features/chat/limit-samples";
import { useChatStore } from "@thock/chat/features/chat/store";
import { useUsageLimitsStore } from "@thock/chat/features/chat/usage-limits";
import { LimitsPanel } from "./usage/LimitsPanel";
import { PaysCard } from "./usage/PaysCard";
import { planLimits } from "./usage/plan-limits";
import { monthSpend, periodRange, previousRange, type UsagePeriod } from "./usage/usage-data";
import { UsedPanel, type UsedData } from "./usage/UsedPanel";
import { useUsageSettings } from "./usage/use-usage-settings";

/** Engines always offered in the billing choices, and the ones that send
 *  their limits: the two driven through a subscription login by default. */
const ALWAYS_LISTED_ENGINES = ["claude", "codex"];
const PERIODS: UsagePeriod[] = ["today", "7d", "30d"];
const PERIOD_LABEL = { today: "usage.periodToday", "7d": "usage.period7", "30d": "usage.period30" } as const;

/** The month's rows, once; null until they are there. */
function useMonth() {
  const [state, setState] = useState<{ rows: UsageRow[]; atMs: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const atMs = Date.now();
    usageSummary({ ...monthRange(atMs), groupBy: "engine", perDay: true })
      .then((rows) => live && setState({ rows, atMs }))
      .catch((e) => live && setError(String(e)));
    return () => { live = false; };
  }, []);
  return { state, error };
}

/** What the period holds; the last one read stays until the next is there. */
function useUsed(period: UsagePeriod) {
  const [data, setData] = useState<UsedData | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const now = Date.now();
    const range = periodRange(period, now);
    Promise.all([
      ...(["engine", "model", "session"] as const).map((groupBy) => usageSummary({ ...range, groupBy, perDay: true })),
      usageSummary({ ...previousRange(period, now), groupBy: "engine" }),
    ])
      .then(([engine, model, session, before]) => {
        if (!live) return;
        setData({ period, range, rows: { engine: engine!, model: model!, session: session! }, before: before! });
        setError(null);
      })
      .catch((e) => {
        if (!live) return;
        // The old figures would stand under the new period's name.
        setData(null);
        setError(String(e));
      });
    return () => { live = false; };
  }, [period]);
  return { data, error };
}

const FLASH = "rounded-md ring-2 ring-border-focus-ring ring-inset";

export function UsageSection() {
  const { t } = useTranslation();
  const [period, setPeriod] = useState<UsagePeriod>("30d");
  const used = useUsed(period);
  const month = useMonth();
  const settings = useUsageSettings();
  const flashPeriod = useSettingsAnchorFlash("usagePeriod");
  const flashBilling = useSettingsAnchorFlash("usageBilling");

  const sessions = useChatStore((s) => s.sessions);
  const titles = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of sessions) {
      const title = s.customTitle || s.title;
      if (title) map.set(`${s.engine}/${s.sessionId}`, title);
    }
    return map;
  }, [sessions]);

  // Engines switched off stay out; an empty list means "not known yet".
  const engines = useChatStore((s) => s.engines);
  const order = useCliNavOrder();
  const inOrder = (ids: Iterable<string>) => orderByStoredKeys([...new Set(ids)].map((id) => ({ key: `cli:${id}`, id })), order).map((item) => item.id);
  const live = useUsageLimitsStore((s) => s.byEngine);
  // Every reading passes through the store, so the history is new when it is.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const history = useMemo(readLimitHistory, [live]);
  const off = new Set(engines.filter((engine) => !engine.enabled).map((engine) => engine.id as string));
  const withLimits = inOrder([...ALWAYS_LISTED_ENGINES, ...Object.keys(live), ...Object.values(history).map((s) => s.engine)]).filter((id) => !off.has(id));
  const limits = planLimits(live, history, withLimits, Date.now());

  const spend = useMemo(
    () => month.state && monthSpend(month.state.rows.map((row) => ({ ...row, key: row.day ?? row.key })), month.state.atMs),
    [month.state],
  );
  const paid = inOrder([
    ...ALWAYS_LISTED_ENGINES,
    ...engines.filter((engine) => engine.enabled && engine.available).map((engine) => engine.id as string),
    ...(month.state?.rows ?? []).map((row) => row.engine ?? row.key),
    ...(used.data?.rows.engine ?? []).map((row) => row.engine ?? row.key),
    ...Object.keys(settings.state?.overrides ?? {}),
  ]);
  const loadError = used.error ?? month.error;

  return (
    <div className="w-full">
      <LimitsPanel limits={limits} month={spend} budget={settings.state?.budget} onBudget={settings.saveBudget} />

      {settings.error && <p role="alert" className="mt-4 text-small text-error">{t("usage.settingsFailed", { message: settings.error })}</p>}

      <div data-setting-anchor="usagePeriod" className={cn("mt-9 mb-3 flex flex-wrap items-center justify-between gap-3", flashPeriod && FLASH)}>
        <GroupTitle className="m-0">{t("pages.usage.used.title")}</GroupTitle>
        <Segments<UsagePeriod>
          label={t("usage.period")}
          value={period}
          options={PERIODS.map((value) => ({ value, label: t(PERIOD_LABEL[value]) }))}
          onChange={setPeriod}
        />
      </div>
      {loadError && <p role="alert" className="mb-3 text-small text-error">{t("usage.loadFailed", { message: loadError })}</p>}
      {used.data && <UsedPanel data={used.data} titles={titles} />}

      <GroupTitle data-setting-anchor="usageBilling" className={cn(flashBilling && FLASH)}>{t("pages.usage.pays.title")}</GroupTitle>
      {settings.state && <PaysCard engines={paid} overrides={settings.state.overrides} rows={month.state?.rows ?? []} onChange={settings.saveChoice} />}
    </div>
  );
}
