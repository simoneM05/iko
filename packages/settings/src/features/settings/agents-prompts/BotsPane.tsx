/**
 * Settings → Agenti: the user's agents as characters, then the ready-made ones
 * by trade. A tile grows into its card; the full editor takes the page and has
 * a way back. Card and editor work on the same draft.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { HeaderActions, PILL, PILL_QUIET, SearchField } from "@thock/ui/components/application/settings/page-kit";
import { useSettingsAnchorFlash } from "@thock/ui/components/application/settings/settings-rows";
import { cn } from "@thock/ui/shadcn/utils";
import { matchBots, useBotStore } from "@thock/agents/features/bots/bot-store";
import { forgetBotSelection } from "@thock/agents/features/bots/selected-bot";
import { useChatStore } from "@thock/chat/features/chat/store";
import type { BotConfig } from "@thock/ipc";
import { errorText } from "@thock/ipc/errors";
import { BotCard, NewBotCard } from "./bot-card";
import { BotEditor } from "./bot-editor";
import { botEngine } from "./bot-look";
import { BOT_GRID, BotTile, NewBotTile } from "./bot-tile";
import { BuiltInCatalog } from "./built-in-catalog";
import { startChatWith } from "./open-chat";
import { useBotDraft } from "./use-bot-draft";

interface OpenView {
  id: string;
  full: boolean;
  tab?: "memory";
}

function OpenBot({ bot, open, onView, onClosed, onDelete, onDuplicate, onLost }: {
  bot: BotConfig;
  open: OpenView;
  onView: (view: OpenView) => void;
  onClosed: () => void;
  onDelete: (bot: BotConfig) => void;
  onDuplicate: (bot: BotConfig) => void;
  onLost: (bot: BotConfig, message: string) => void;
}) {
  const state = useBotDraft(bot, onLost);
  const root = useChatStore((s) => s.active?.workspacePath ?? s.workspaces[0]?.path ?? null);
  const { draft, flush, forget } = state;
  const remove = () => {
    forget();
    onDelete(draft);
  };
  if (open.full) return <BotEditor bot={state} initialTab={open.tab} onBack={onClosed} onDelete={remove} />;
  return (
    <BotCard
      bot={state}
      onTalk={root ? () => {
        // The first message reads the agent as it is on disk.
        void flush().then(() => startChatWith(
          root,
          { id: draft.id, name: draft.name, title: draft.title ?? undefined, slug: draft.slug, avatar: draft.avatar, source: "custom" },
          botEngine(draft) ?? undefined,
        ));
      } : null}
      onFull={(tab) => onView({ id: bot.id, full: true, tab })}
      onDelete={remove}
      onDuplicate={() => void flush().then(() => onDuplicate(draft))}
      onClosed={onClosed}
    />
  );
}

export function BotsPane() {
  const { t } = useTranslation();
  const bots = useBotStore((s) => s.bots);
  const loaded = useBotStore((s) => s.loaded);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<OpenView | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showHidden, setShowHidden] = useState(false);
  const [catalogFound, setCatalogFound] = useState(true);
  const flashing = useSettingsAnchorFlash("custom");

  // The store's first refresh is lazy: this page starts it.
  useEffect(() => {
    if (!useBotStore.getState().loaded) void useBotStore.getState().refresh();
  }, []);

  const { visible, hidden } = useMemo(() => {
    const found = matchBots(bots, query);
    return {
      visible: found.filter((bot) => !bot.hidden).sort((a, b) => Number(b.pinned) - Number(a.pinned)),
      hidden: found.filter((bot) => bot.hidden),
    };
  }, [bots, query]);

  const fail = useCallback((reason: unknown) => setError(errorText(reason)), []);
  const onLost = useCallback((bot: BotConfig, message: string) => setError(t("pages.agents.saveFailedFor", { name: bot.name, message })), [t]);
  const openBot = (bot: BotConfig, full = false) => {
    setError(null);
    setOpen({ id: bot.id, full });
  };
  const remove = (bot: BotConfig) => {
    setOpen(null);
    useBotStore.getState().remove(bot.id).then(() => forgetBotSelection(bot.id)).catch(fail);
  };
  const duplicate = (bot: BotConfig) => {
    setOpen(null);
    useBotStore.getState().duplicate(bot.id).catch(fail);
  };

  const current = open ? bots.find((bot) => bot.id === open.id) : undefined;
  const full = current !== undefined && open?.full === true;
  const searching = query.trim() !== "";
  const tiles = (list: BotConfig[]) => list.map((bot) => <BotTile key={bot.id} bot={bot} onOpen={() => openBot(bot)} />);

  return (
    <>
      {full ? null : (
        <div className="pb-14">
          <HeaderActions><SearchField value={query} onChange={setQuery} label={t("pages.agents.search")} /></HeaderActions>
          {error ? <p role="alert" className="mb-5 text-ui wrap-anywhere">{error}</p> : null}
          <section data-setting-anchor="custom" aria-label={t("pages.agents.mine")} className={cn("rounded-[20px]", flashing && "ring-2 ring-ring")}>
            <ul className={BOT_GRID}>
              {tiles(visible)}
              {searching || !loaded ? null : <NewBotTile onOpen={() => { setError(null); setCreating(true); }} />}
            </ul>
            {hidden.length > 0 ? (
              <>
                <button type="button" aria-expanded={showHidden || searching} onClick={() => setShowHidden((now) => !now)} className={cn(PILL, PILL_QUIET, "mt-3 -ml-1 px-3 font-normal")}>
                  {t("pages.agents.hidden", { count: hidden.length })}
                </button>
                {showHidden || searching ? <ul className={cn(BOT_GRID, "mt-2")}>{tiles(hidden)}</ul> : null}
              </>
            ) : null}
          </section>
          {searching && loaded && visible.length + hidden.length === 0 && !catalogFound ? <p className="text-ui text-muted-foreground">{t("pages.agents.noMatch")}</p> : null}
          <BuiltInCatalog query={query} onMatches={setCatalogFound} onCopied={(bot) => openBot(bot, true)} />
          {creating ? <NewBotCard onClosed={() => setCreating(false)} onCreated={(bot) => openBot(bot)} /> : null}
        </div>
      )}
      {/* One place for card and editor: the draft lives through the change. */}
      {current && open ? (
        <OpenBot key={current.id} bot={current} open={open} onView={setOpen} onClosed={() => setOpen(null)} onDelete={remove} onDuplicate={duplicate} onLost={onLost} />
      ) : null}
    </>
  );
}
