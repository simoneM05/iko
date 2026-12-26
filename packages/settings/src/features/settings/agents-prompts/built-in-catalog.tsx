/**
 * The agents that come with the app, by trade: small icons lit when at least
 * one of their agents is on. The catalog is read-only; what is switched on is
 * in the app settings, and the composer's `#` menu follows it.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import { useTranslation } from "react-i18next";
import Activity from "@thock/ui/icons/activity";
import Boxes from "@thock/ui/icons/boxes";
import ClipboardList from "@thock/ui/icons/clipboard-list";
import Code from "@thock/ui/icons/code";
import Coins from "@thock/ui/icons/coins";
import ExternalLink from "@thock/ui/icons/external-link";
import FlaskConical from "@thock/ui/icons/flask-conical";
import Gamepad2 from "@thock/ui/icons/gamepad-2";
import GraduationCap from "@thock/ui/icons/graduation-cap";
import LayoutGrid from "@thock/ui/icons/layout-grid";
import ListChecks from "@thock/ui/icons/list-checks";
import MapIcon from "@thock/ui/icons/map";
import Palette from "@thock/ui/icons/palette";
import Power from "@thock/ui/icons/power";
import Rocket from "@thock/ui/icons/rocket";
import Search from "@thock/ui/icons/search";
import Shield from "@thock/ui/icons/shield";
import ShoppingCart from "@thock/ui/icons/shopping-cart";
import Tag from "@thock/ui/icons/tag";
import Users from "@thock/ui/icons/users";
import { GrowingCard } from "@thock/ui/components/application/settings/growing-card";
import { FOCUS, INK, MINI_GRID, MiniTile, PILL, PILL_PRIMARY, PILL_QUIET, toneStyle, Tray } from "@thock/ui/components/application/settings/page-kit";
import { useSettingsAnchorFlash } from "@thock/ui/components/application/settings/settings-rows";
import { Switch } from "@thock/ui/components/base/switch/switch";
import { DialogTitle } from "@thock/ui/shadcn/dialog";
import { cn } from "@thock/ui/shadcn/utils";
import { currentCatalogLocale, matchBuiltInAgents, useBotStore } from "@thock/agents/features/bots/bot-store";
import { ipc, type BotConfig, type BuiltInAgentCatalogView, type BuiltInAgentDivisionView, type BuiltInAgentView } from "@thock/ipc";
import { errorText } from "@thock/ipc/errors";
import { openExternal } from "@thock/ipc/platform";
import { BackTitle, CloseButton } from "./bot-card";

const ICONS: Record<string, ComponentType<{ className?: string }>> = {
  academic: GraduationCap,
  design: Palette,
  engineering: Code,
  finance: Coins,
  "game-development": Gamepad2,
  gis: MapIcon,
  healthcare: Activity,
  marketing: Rocket,
  "paid-media": Tag,
  product: ListChecks,
  "project-management": ClipboardList,
  sales: ShoppingCart,
  security: Shield,
  "spatial-computing": Boxes,
  specialized: LayoutGrid,
  support: Users,
  testing: FlaskConical,
};

const SOFT = "text-foreground/72";

/** The catalog with its switches. Every change reads the catalog again; an
 *  answer that arrives after a newer one is dropped. */
function useCatalog() {
  const { i18n } = useTranslation();
  const [catalog, setCatalog] = useState<BuiltInAgentCatalogView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  /** Agents and divisions whose switch is being written. */
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const asked = useRef(0);

  const load = useCallback(async () => {
    const turn = ++asked.current;
    try {
      const next = await ipc.listBuiltInAgents(currentCatalogLocale());
      if (turn !== asked.current) return;
      setCatalog(next);
      setError(null);
    } catch (reason) {
      if (turn === asked.current) setError(errorText(reason));
    } finally {
      if (turn === asked.current) setLoading(false);
    }
  }, []);

  // Catalog strings are localized: read again when the language changes.
  useEffect(() => { void load(); }, [load, i18n.language]);

  const change = async (id: string, work: () => Promise<unknown>) => {
    setPending((now) => new Set(now).add(id));
    setError(null);
    try {
      await work();
      await load();
      void useBotStore.getState().refresh();
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setPending((now) => new Set([...now].filter((item) => item !== id)));
    }
  };

  return {
    catalog,
    loading,
    error,
    pending,
    load,
    toggle: (agent: BuiltInAgentView, enabled: boolean) => void change(agent.id, () => ipc.setBuiltInAgentEnabled(agent.id, enabled)),
    toggleAll: (divisionId: string, enabled: boolean) => void change(divisionId, () => ipc.setBuiltInAgentDivisionEnabled(divisionId, enabled)),
  };
}

type Catalog = ReturnType<typeof useCatalog>;
const EVERY_ON = "every-on";
const tileOf = (id: string) => `division:${id}`;

/** The full text an agent is given, before switching it on or copying it. */
function PromptView({ agent, onBack, onClose, onCopied }: { agent: BuiltInAgentView; onBack: () => void; onClose: () => void; onCopied: (bot: BotConfig) => void }) {
  const { t } = useTranslation();
  const [prompt, setPrompt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copying, setCopying] = useState(false);
  useEffect(() => {
    let live = true;
    ipc.getBuiltInAgentPrompt(agent.id)
      .then((answer) => { if (live) setPrompt(answer.prompt); })
      .catch((reason: unknown) => { if (live) setError(errorText(reason)); });
    return () => { live = false; };
  }, [agent.id]);
  const copy = async () => {
    if (prompt === null) return;
    setCopying(true);
    setError(null);
    try {
      onCopied(await useBotStore.getState().create({
        name: agent.name,
        // The catalog's line is the agent's own; its text becomes the
        // personality (same mapping the v1 migration uses).
        description: agent.description,
        avatar: agent.icon ? { type: "emoji", value: agent.icon } : undefined,
        soul: prompt,
        source: "builtin",
        builtinId: agent.id,
      }));
    } catch (reason) {
      setError(errorText(reason));
      setCopying(false);
    }
  };
  return (
    <>
      <div className="flex shrink-0 items-center justify-between gap-2 px-5 pt-3.5 pb-2">
        <BackTitle label={t("pages.agents.backToList")} onBack={onBack}>{agent.name}</BackTitle>
        <CloseButton onClick={onClose} />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-2">
        <p className="text-ui">{agent.description}</p>
        {error ? <p role="alert" className="mt-3 text-small wrap-anywhere">{error}</p> : null}
        {prompt !== null ? <pre className={cn("mt-3 font-mono text-small whitespace-pre-wrap wrap-anywhere", SOFT)}>{prompt}</pre> : error ? null : <p className={cn("mt-3 text-small", SOFT)}>{t("common.loading")}</p>}
      </div>
      <div className="flex shrink-0 justify-end px-5 pt-3 pb-[18px]">
        <button type="button" disabled={prompt === null || copying} className={cn(PILL, PILL_PRIMARY)} onClick={() => void copy()}>{t("pages.agents.copy")}</button>
      </div>
    </>
  );
}

function DivisionCard({ state, division, initialQuery, onCopied, onClosed }: {
  state: Catalog;
  /** null: every agent that is on, whatever its division. */
  division: BuiltInAgentDivisionView | null;
  initialQuery: string;
  onCopied: (bot: BotConfig) => void;
  onClosed: () => void;
}) {
  const { t } = useTranslation();
  const { catalog, pending, error, toggle, toggleAll } = state;
  const agents = catalog?.agents ?? [];
  const inside = (agent: BuiltInAgentView) => (division ? agent.divisionId === division.id : agent.enabled);
  // Taken once: a row switched off stays under the pointer, and those already
  // on come first without moving around.
  const [ids] = useState(() => agents.filter(inside).sort((a, b) => Number(b.enabled) - Number(a.enabled)).map((agent) => agent.id));
  const [query, setQuery] = useState(initialQuery);
  const [reading, setReading] = useState<BuiltInAgentView | null>(null);
  const list = ids.flatMap((id) => agents.find((agent) => agent.id === id) ?? []);
  const shown = matchBuiltInAgents(list, query);
  const on = list.filter((agent) => agent.enabled).length;
  const Icon = division ? ICONS[division.id] ?? LayoutGrid : Power;
  const name = division ? t(`pages.agents.division.${division.id}`, { defaultValue: division.label }) : t("pages.agents.on");
  const busy = division !== null && pending.has(division.id);
  return (
    <GrowingCard tileId={tileOf(division?.id ?? EVERY_ON)} label={name} lit={on > 0} style={toneStyle(division?.color ?? "var(--muted-foreground)")} view={reading ? "read" : "list"} width={440} onClosed={onClosed}>
      {(close) => reading ? (
        <PromptView agent={reading} onBack={() => setReading(null)} onClose={() => close()} onCopied={(bot) => close(() => onCopied(bot))} />
      ) : (
        <>
          <div className="shrink-0 px-5 pt-4 pb-3">
            <div className="flex items-start justify-between">
              <span className={cn("mt-1 text-muted-foreground", on > 0 && INK)}><Icon className="size-6" aria-hidden /></span>
              <CloseButton onClick={() => close()} />
            </div>
            <DialogTitle className="mt-3 text-[21px] leading-[27px] font-semibold">{name}</DialogTitle>
            <p className="mt-2 text-[17px] leading-[25px] text-pretty">
              {division ? t("pages.agents.count", { count: list.length }) : t("pages.agents.onLine", { count: on })}
              <span className="text-foreground/66"> {t("pages.agents.countNote")}</span>
            </p>
            {list.length > 8 ? (
              <label className="mt-3 flex h-[38px] items-center gap-2.5 rounded-xl bg-foreground/8 px-3 focus-within:ring-[3px] focus-within:ring-ring/50">
                <Search className={cn("size-4", SOFT)} aria-hidden />
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  aria-label={t("pages.agents.searchIn", { count: list.length })}
                  placeholder={t("pages.agents.searchIn", { count: list.length })}
                  className="min-w-0 flex-1 bg-transparent text-ui outline-none placeholder:text-foreground/70"
                />
              </label>
            ) : null}
          </div>
          {error ? <p role="alert" className="shrink-0 px-5 pb-2 text-small wrap-anywhere">{error}</p> : null}
          {/* With a search the list keeps its height: the card does not shrink
              under the field. */}
          <ul className={cn("min-h-0 overflow-y-auto px-5", list.length > 8 ? "h-[300px]" : "flex-1")}>
            {shown.map((agent) => (
              <li key={agent.id} className="flex items-center gap-3">
                <button type="button" title={agent.description} aria-label={t("pages.agents.read", { name: agent.name })} onClick={() => setReading(agent)} className={cn("-ml-2 min-w-0 flex-1 cursor-pointer rounded-[10px] px-2 py-2 text-left hover:bg-foreground/6", FOCUS)}>
                  <span className="block truncate text-ui font-medium">{agent.name}</span>
                  <span className={cn("block truncate text-small", SOFT)}>{agent.description}</span>
                </button>
                <Switch
                  aria-label={t("settings.agentBuiltInToggle", { name: agent.name })}
                  isSelected={agent.enabled}
                  isDisabled={busy || pending.has(agent.id)}
                  onChange={(enabled) => toggle(agent, enabled)}
                />
              </li>
            ))}
            {shown.length === 0 ? <li className={cn("py-3 text-ui", SOFT)}>{t("pages.agents.noMatch")}</li> : null}
          </ul>
          <div className="flex shrink-0 flex-wrap items-center gap-1 px-5 pt-3.5 pb-[18px]">
            {division ? (
              <>
                <button type="button" disabled={busy || on === list.length} className={cn(PILL, PILL_QUIET, "-ml-3 font-normal")} onClick={() => toggleAll(division.id, true)}>{t("pages.agents.allOn")}</button>
                <button type="button" disabled={busy || on === 0} className={cn(PILL, PILL_QUIET, "font-normal")} onClick={() => toggleAll(division.id, false)}>{t("pages.agents.allOff")}</button>
              </>
            ) : null}
            <button type="button" className={cn(PILL, PILL_PRIMARY, "ml-auto")} onClick={() => close()}>{t("pages.agents.done")}</button>
          </div>
        </>
      )}
    </GrowingCard>
  );
}

export function BuiltInCatalog({ query, onMatches, onCopied }: {
  query: string;
  /** Whether the search found something here, for the page's "no match". */
  onMatches: (found: boolean) => void;
  onCopied: (bot: BotConfig) => void;
}) {
  const { t } = useTranslation();
  const state = useCatalog();
  const { catalog, loading, error, load } = state;
  const [openId, setOpenId] = useState<string | null>(null);
  const flashing = useSettingsAnchorFlash("builtIn");
  const needle = query.trim().toLowerCase();
  const nameOf = useCallback((division: BuiltInAgentDivisionView) => t(`pages.agents.division.${division.id}`, { defaultValue: division.label }), [t]);
  const divisions = useMemo(() => {
    if (!catalog || !needle) return catalog?.divisions ?? [];
    const found = new Set(matchBuiltInAgents(catalog.agents, needle).map((agent) => agent.divisionId));
    return catalog.divisions.filter((division) => found.has(division.id) || `${nameOf(division)} ${division.label}`.toLowerCase().includes(needle));
  }, [catalog, needle, nameOf]);
  const found = divisions.length > 0;
  useEffect(() => { onMatches(found); }, [found, onMatches]);
  const on = catalog?.agents.filter((agent) => agent.enabled).length ?? 0;
  const open = catalog?.divisions.find((division) => division.id === openId) ?? null;

  if (needle && catalog && !found && !openId) return null;
  return (
    <section>
      <h2 data-setting-anchor="builtIn" className={cn("mt-8 mb-3 rounded-md text-ui font-semibold", flashing && "ring-2 ring-ring")}>{t("pages.agents.ready")}</h2>
      <Tray data-tray="">
        {catalog ? (
          <>
            <p className="text-small text-muted-foreground">{t("pages.agents.readyLine", { count: catalog.agents.length })}</p>
            <div className={MINI_GRID}>
              {divisions.map((division) => {
                const Icon = ICONS[division.id] ?? LayoutGrid;
                return (
                  <MiniTile
                    key={division.id}
                    id={tileOf(division.id)}
                    aria-haspopup="dialog"
                    color={division.color}
                    state={division.enabledCount > 0 ? "on" : "off"}
                    mark={<Icon className="size-6" aria-hidden />}
                    name={nameOf(division)}
                    onClick={() => setOpenId(division.id)}
                  />
                );
              })}
              {/* Last, so that it comes and goes without moving the others. */}
              {on > 0 && !needle ? (
                <MiniTile id={tileOf(EVERY_ON)} aria-haspopup="dialog" state="missing" mark={<Power className="size-6" aria-hidden />} name={t("pages.agents.on")} onClick={() => setOpenId(EVERY_ON)} />
              ) : null}
            </div>
            <button type="button" onClick={() => openExternal(catalog.provider.sourceUrl)} className={cn("mt-2 -ml-1.5 inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-1.5 py-0.5 text-small text-muted-foreground hover:text-foreground", FOCUS)}>
              {t("pages.agents.source", { name: catalog.provider.displayName })} ({catalog.provider.license}, {catalog.provider.sourceRevision.slice(0, 8)})
              <ExternalLink className="size-3.5" aria-hidden />
            </button>
          </>
        ) : loading ? (
          <p className="text-small text-muted-foreground">{t("common.loading")}</p>
        ) : null}
        {(error && !openId) || (!catalog && !loading) ? (
          <div role="alert" className="flex items-center gap-3 text-ui">
            <span className="min-w-0 flex-1 wrap-anywhere">{catalog ? error : `${t("settings.agentBuiltInLoadFailed")}${error ? `: ${error}` : ""}`}</span>
            <button type="button" className={PILL} onClick={() => void load()}>{t("pages.agents.retry")}</button>
          </div>
        ) : null}
      </Tray>
      {catalog && (open || openId === EVERY_ON) ? (
        <DivisionCard
          key={openId}
          state={state}
          division={open}
          initialQuery={open && matchBuiltInAgents(catalog.agents.filter((agent) => agent.divisionId === open.id), needle).length > 0 ? query.trim() : ""}
          onCopied={onCopied}
          onClosed={() => setOpenId(null)}
        />
      ) : null}
    </section>
  );
}
