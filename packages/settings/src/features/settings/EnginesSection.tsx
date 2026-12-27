/**
 * Settings › Engines: the engine new chats start with, large; the others that
 * are on, two per row, each with what is left of its plan or what it cost this
 * month; the rest as small icons. Pressing one grows it into its card
 * (EngineCard.tsx).
 *
 * The page shows what the app already knows. It looks for no program, version
 * or credential: an engine is asked about when it is opened.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import LoaderCircle from "@thock/ui/icons/loader-circle";
import { Switch } from "@thock/ui/components/base/switch/switch";
import {
  FOCUS, GroupTitle, HeaderActions, INK, LIT, LIT_HOVER, Meter, MINI_GRID, MiniTile, OFF, OFF_HOVER, ON_TONE, PILL, SearchField, SWITCH, toneStyle, Tray,
} from "@thock/ui/components/application/settings/page-kit";
import { CLI_DISPLAY_NAMES, ENGINE_COLORS } from "@thock/ui/components/foundations/icons/engine-brands";
import { EngineIcon } from "@thock/ui/components/foundations/icons/engine-icon";
import { cn } from "@thock/ui/shadcn/utils";
import { useUiPrefs } from "@thock/ui/kit/ui-prefs";
import { ipc, type CliConfig } from "@thock/ipc";
import { orderByStoredKeys, useCliNavOrder, writeCliNavOrder } from "@thock/ipc/cli-nav-order";
import { errorText } from "@thock/ipc/errors";
import { usageSummary } from "@thock/ipc/usage";
import { useMonthlyBudget } from "@thock/chat/features/chat/cost-budget";
import { formatUsd, monthRange } from "@thock/chat/features/chat/cost-counter";
import { useChatStore } from "@thock/chat/features/chat/store";
import { formatResetTime, limitsOverview, mainWindow, otherWindows, useUsageLimitsStore, type LimitRow } from "@thock/chat/features/chat/usage-limits";
import { CLI_CONFIG_CHANGED_EVENT, ENGINE_IDS, notifyCliConfigChanged, PSEUDO_DISABLED, providerEntries, type EngineId } from "@thock/workbench/features/settings/providers";
import { placeGroup, useDragOrder } from "../../components/application/settings/use-drag-order";
import { EngineCard, limitName, percentText } from "./EngineCard";
import { monthByEngine, payOf, SENDS_LIMITS, type EngineMonth } from "./engine-state";
import { useKnownCliVersions } from "./useCliVersionStatus";

/** "Codex CLI" → "Codex": the name under a small icon. */
const miniName = (id: EngineId) => CLI_DISPLAY_NAMES[id]!.replace(/ (CLI|Harness|Code)\b/, "");

/** Every engine's section, read again whenever anyone changes one. */
function useCliSections() {
  const [config, setConfig] = useState<CliConfig | null>(null);
  const reads = useRef(0);
  const reload = useCallback(async () => {
    const turn = ++reads.current;
    const next = await ipc.getCliConfig();
    // An older answer never covers a newer one.
    if (turn === reads.current && next) setConfig(next);
  }, []);
  useEffect(() => {
    const read = () => void reload().catch((error) => console.warn("[engines] reading the channels failed", error));
    read();
    window.addEventListener(CLI_CONFIG_CHANGED_EVENT, read);
    return () => {
      window.removeEventListener(CLI_CONFIG_CHANGED_EVENT, read);
      reads.current += 1;
    };
  }, [reload]);
  return { config, reload };
}

/** This month's turns from the app's own ledger, read once per visit. */
function useMonth(): Record<string, EngineMonth> {
  const [month, setMonth] = useState<Record<string, EngineMonth>>({});
  useEffect(() => {
    let live = true;
    usageSummary({ ...monthRange(Date.now()), groupBy: "engine" })
      .then((rows) => { if (live) setMonth(monthByEngine(rows ?? [])); })
      .catch((error) => console.warn("[engines] reading the month's cost failed", error));
    return () => { live = false; };
  }, []);
  return month;
}

interface EngineView {
  id: EngineId;
  /** null: nobody knows yet. */
  available: boolean | null;
  on: boolean;
  /** Name of the channel it works with, when it is not its own settings. */
  channel: string | null;
  limits: LimitRow[];
  month: EngineMonth | undefined;
  busy: boolean;
  update: boolean;
}

function LimitMeter({ row, now }: { row: LimitRow; now: number }) {
  const { t, i18n } = useTranslation();
  return (
    <Figure
      name={limitName(row, t)}
      value={percentText(row)}
      percent={row.percent ?? 0}
      line={formatResetTime(row.window.resetsAt, now, i18n.language, t)}
    />
  );
}

function Figure({ name, value, percent, line }: { name: string; value: string; percent: number | null; line: string }) {
  return (
    <span className="block min-w-0">
      <span className="flex items-baseline justify-between gap-3 text-ui">
        <span className="truncate">{name}</span>
        <strong className="text-[22px] leading-[26px] font-semibold tracking-[-0.02em] tabular-nums">{value}</strong>
      </span>
      {percent === null ? null : <Meter value={percent} className="mt-[9px] mb-[7px]" />}
      <span className={cn("block truncate text-small first-letter:uppercase", ON_TONE)}>{line || "\u00a0"}</span>
    </span>
  );
}

function BigTile({ engine, first, line, held, onOpen, onToggle, onUpdate, face }: {
  engine: EngineView;
  /** The large one on top. */
  first: boolean;
  line: string;
  held: boolean;
  onOpen: () => void;
  onToggle: (on: boolean) => void;
  onUpdate: () => void;
  /** What makes it movable. */
  face?: object;
}) {
  const { t, i18n } = useTranslation();
  const budget = useMonthlyBudget();
  const { id, on, limits, month, channel } = engine;
  const name = CLI_DISPLAY_NAMES[id]!;
  const now = Date.now();
  const main = mainWindow({ engine: id, rows: limits });
  const windows = channel || !main ? [] : [main, ...(first ? otherWindows({ engine: id, rows: limits }).slice(0, 1) : [])];
  const spend = month?.spend;
  const spends = spend && spend.usd > 0 && (channel !== null || payOf(limits, month) === "api") ? spend : null;
  const waits = SENDS_LIMITS.has(id) && !channel && payOf(limits, month) !== "api";
  return (
    <li
      data-tile={id}
      data-lit={on}
      style={toneStyle(ENGINE_COLORS[id]!)}
      className={cn("relative rounded-[20px] transition-[background-color,opacity] duration-200 motion-reduce:transition-none", on ? [LIT, LIT_HOVER] : [OFF, OFF_HOVER], held && "opacity-60")}
    >
      <button type="button" aria-haspopup="dialog" onClick={onOpen} {...face} className={cn("flex h-full w-full cursor-pointer flex-col rounded-[20px] p-5 text-left", FOCUS)}>
        <span className={cn("flex w-full items-center gap-3.5", engine.update || engine.busy ? "pr-[150px]" : "pr-[60px]")}>
          <span className={cn("shrink-0 text-muted-foreground", on && INK)}><EngineIcon engine={id} size={first ? 34 : 28} /></span>
          <span className="min-w-0">
            <span className={cn("block truncate font-semibold tracking-[-0.01em]", first ? "text-[21px] leading-[27px]" : "text-[17px] leading-[22px]")}>{name}</span>
            <span className={cn("block truncate text-small", ON_TONE)}>{line}</span>
          </span>
        </span>
        <span className={cn("mt-[22px] grid w-full gap-x-7 gap-y-4", windows.length > 1 && "@min-[460px]:grid-cols-2")}>
          {windows.map((row) => <LimitMeter key={row.window.id} row={row} now={now} />)}
          {windows.length === 0 && spends ? (
            <Figure
              name={t("pages.engines.thisMonth")}
              value={formatUsd(spends.usd, spends.estimated, i18n.language)}
              percent={budget === null ? null : (spends.usd / budget) * 100}
              line={budget === null ? t("pages.engines.withKey") : t("pages.engines.ofBudget", { amount: formatUsd(budget, false, i18n.language) })}
            />
          ) : null}
          {windows.length === 0 && !spends ? <span className={cn("block text-small", ON_TONE)}>{t(id === "local" ? "pages.engines.local.onMore" : waits ? "pages.engines.limitsLater" : "pages.engines.ready")}</span> : null}
        </span>
      </button>
      <div className="absolute top-5 right-[18px] flex items-center gap-2">
        {engine.busy ? <LoaderCircle className="size-4 animate-spin" aria-hidden /> : null}
        {engine.update && !engine.busy ? <button type="button" className={PILL} aria-label={t("pages.engines.updateName", { name })} onClick={onUpdate}>{t("pages.engines.update")}</button> : null}
        <Switch aria-label={t("pages.engines.toggle", { name })} isSelected={on} onChange={onToggle} className={SWITCH} />
      </div>
    </li>
  );
}

/** Which engine is where. */
interface Places {
  first: EngineId | null;
  on: EngineId[];
  rest: EngineId[];
}

export function EnginesSection() {
  const { t } = useTranslation();
  const engines = useChatStore((s) => s.engines);
  const lastUsed = useChatStore((s) => s.activeEngine);
  const favourite = useUiPrefs().newChatEngine;
  const limitsByEngine = useUsageLimitsStore((s) => s.byEngine);
  const versions = useKnownCliVersions();
  const navOrder = useCliNavOrder();
  const month = useMonth();
  const { config, reload } = useCliSections();
  const [query, setQuery] = useState("");
  /** What the switch was just asked for, until it is so. */
  const [asked, setAsked] = useState<Partial<Record<EngineId, boolean>>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [open, setOpen] = useState<{ id: EngineId; width: number; places: Places } | null>(null);
  /** Cards that exist: the open one and the ones whose install still runs. */
  const [cards, setCards] = useState<{ id: EngineId; startUpdate: boolean }[]>([]);

  const views = useMemo(() => {
    const known = new Map(engines.map((engine) => [engine.id, engine]));
    const overview = new Map(limitsOverview(limitsByEngine, Date.now()).engines.map((entry) => [entry.engine, entry.rows]));
    return new Map(ENGINE_IDS.map((id): [EngineId, EngineView] => {
      const info = known.get(id);
      const section = config?.[id];
      const available = engines.length === 0 ? null : info?.available === true;
      const enabled = asked[id] ?? (section ? section.current !== PSEUDO_DISABLED : info?.enabled ?? true);
      const version = versions.get(id);
      return [id, {
        id,
        available,
        on: available === true && enabled,
        channel: providerEntries(id, section).find((entry) => entry.id === section?.current)?.name ?? null,
        limits: (overview.get(id) ?? []).filter((row) => row.window.id !== "overage"),
        month: month[id],
        busy: version?.updating === true,
        update: version?.status?.updateAvailable === true && version.status.updateKind !== null,
      }];
    }));
  }, [engines, config, asked, versions, limitsByEngine, month]);

  const ordered = useMemo(
    () => orderByStoredKeys(ENGINE_IDS.map((id) => ({ key: `cli:${id}`, id })), navOrder).map((item) => item.id),
    [navOrder],
  );
  const current = useMemo((): Places => {
    const on = ordered.filter((id) => views.get(id)!.on);
    // The same rule as a new chat: the chosen one while it is on, else the
    // last one used.
    const first = on.find((id) => id === favourite) ?? on.find((id) => id === lastUsed) ?? null;
    const off = ordered.filter((id) => !views.get(id)!.on);
    return {
      first,
      on: on.filter((id) => id !== first),
      rest: [...off.filter((id) => views.get(id)!.available !== false), ...off.filter((id) => views.get(id)!.available === false)],
    };
  }, [ordered, views, favourite, lastUsed]);
  // Behind an open card nothing changes place, or the card would jump after
  // its tile when its own switch is pressed.
  const places = open?.places ?? current;

  const reorder = (group: EngineId[]) => writeCliNavOrder(placeGroup(ordered, group).map((id) => `cli:${id}`));
  const drag = useDragOrder(places.on, reorder);
  const restDrag = useDragOrder(places.rest, reorder);

  const needle = query.trim().toLowerCase();
  const matches = (id: EngineId) => !needle || `${CLI_DISPLAY_NAMES[id]} ${t(`pages.engines.makers.${id}`)}`.toLowerCase().includes(needle);
  const first = places.first && matches(places.first) ? places.first : null;
  const on = drag.order.filter(matches);
  const rest = restDrag.order.filter(matches);

  const openCard = (id: EngineId, startUpdate = false) => {
    setOpen({ id, width: views.get(id)!.on ? 480 : 400, places: current });
    setCards((list) => [...list.filter((card) => card.id !== id || !startUpdate), ...(list.some((card) => card.id === id) && !startUpdate ? [] : [{ id, startUpdate }])]);
  };

  const toggle = async (id: EngineId, enabled: boolean) => {
    setProblem(null);
    setAsked((now) => ({ ...now, [id]: enabled }));
    try {
      await ipc.setEngineEnabled(id, enabled);
      notifyCliConfigChanged();
      await reload();
    } catch (error) {
      setProblem(errorText(error));
    } finally {
      setAsked(({ [id]: _done, ...now }) => now);
    }
  };

  const lineOf = (view: EngineView): string => {
    if (view.busy) return t("pages.engines.busy.update");
    if (view.id === places.first && view.on) return t(`pages.engines.line.${view.id === favourite ? "first" : "last"}`);
    if (view.id === "local") return t("pages.engines.local.line");
    if (view.channel) return t("pages.engines.line.channel", { name: view.channel });
    return t(`pages.engines.line.${payOf(view.limits, view.month) ?? "own"}`);
  };

  const tile = (id: EngineId) => {
    const movable = id !== places.first;
    return (
      <BigTile
        key={id}
        engine={views.get(id)!}
        first={!movable}
        line={lineOf(views.get(id)!)}
        held={drag.held === id}
        onOpen={drag.unlessDragged(() => openCard(id))}
        onToggle={(next) => void toggle(id, next)}
        onUpdate={() => openCard(id, true)}
        face={movable ? drag.bind(id) : undefined}
      />
    );
  };

  const missing = rest.filter((id) => views.get(id)!.available === false).length;
  const off = rest.length - missing;
  const counts = engines.length === 0
    ? t("pages.engines.unknown")
    : `${[off > 0 ? t("pages.engines.off", { count: off }) : "", missing > 0 ? t("pages.engines.missing", { count: missing }) : ""].filter(Boolean).join(", ")}. ${t("pages.engines.pressOne")}`;
  const best = first ?? on[0] ?? rest[0];

  return (
    <div className="@container pb-14">
      <HeaderActions>
        <SearchField value={query} onChange={setQuery} label={t("pages.engines.search")} onEnter={() => { if (needle && best) openCard(best); }} />
      </HeaderActions>

      {problem ? <p role="alert" className="mb-6 text-ui wrap-anywhere">{problem}</p> : null}
      {first ? <ul>{tile(first)}</ul> : null}
      {on.length > 0 ? <ul className="mt-2.5 grid grid-cols-1 gap-2.5 first:mt-0 @min-[560px]:grid-cols-2">{on.map(tile)}</ul> : null}

      {rest.length > 0 ? (
        <>
          <GroupTitle>{t(first || on.length > 0 ? "pages.engines.others" : "pages.engines.all")}</GroupTitle>
          <Tray data-tray>
            <p className="text-small text-muted-foreground">{counts}</p>
            <div className={MINI_GRID}>
              {rest.map((id) => {
                const view = views.get(id)!;
                return (
                  <MiniTile
                    key={id}
                    id={id}
                    color={ENGINE_COLORS[id]}
                    state={view.on ? "on" : view.available === false ? "missing" : "off"}
                    mark={view.busy ? <LoaderCircle className="size-5 animate-spin" aria-label={t("pages.engines.busy.install")} /> : <EngineIcon engine={id} size={24} />}
                    name={miniName(id)}
                    aria-haspopup="dialog"
                    onClick={restDrag.unlessDragged(() => openCard(id))}
                    className={cn(restDrag.held === id && "opacity-60")}
                    {...restDrag.bind(id)}
                  />
                );
              })}
            </div>
          </Tray>
        </>
      ) : null}
      {!best ? <p className="text-ui text-muted-foreground">{t("pages.engines.noMatch")}</p> : null}

      {cards.map(({ id, startUpdate }) => {
        const view = views.get(id)!;
        return (
          <EngineCard
            key={id}
            engine={id}
            open={open?.id === id}
            startUpdate={startUpdate}
            width={open?.width ?? 400}
            available={view.available}
            enabled={view.on}
            limits={view.limits}
            month={view.month}
            starts={favourite === id}
            onClosed={(keep) => {
              setOpen(null);
              if (!keep) setCards((list) => list.filter((card) => card.id !== id));
            }}
          />
        );
      })}
    </div>
  );
}
