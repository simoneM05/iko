import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Icon, Kbd, kx } from "@thock/ui/kit/primitives";
import { commandRegistry, useRegistry } from "@thock/ipc/registry";
import type { CommandDef } from "@thock/ipc/registry";
// Side-effect import: registers the builtin commands into commandRegistry.
import "./builtins";
import { registerShortcutHandler } from "@thock/workbench/features/shortcuts/runtime";
import { PaletteDialog } from "@thock/ui/components/palette-dialog";
import type { MessageSearchHit } from "@thock/ipc";
import { sessionTitle } from "@thock/ipc/session-title";
import { relativeTime } from "@thock/i18n/relative-time";
import { icons } from "@thock/ui/kit/icons";
import { MESSAGE_SEARCH_MIN_CHARS, useMessageSearch } from "../chat/use-message-search";
import { useMessageSearchHost } from "./message-search";

/**
 * Command palette (plan §4.2 #9). ⌘K / Ctrl+K toggles it from anywhere
 * (window-level keydown, so it works in the web build and the desktop shell);
 * Esc or a backdrop click closes it.
 *
 * Its commands are a pure projection of commandRegistry (builtin commands from
 * ./builtins), so a command appears the moment it is registered. When the
 * shell lends a message search (./message-search), it also finds the text of
 * the messages: the open conversation first, then its project, then the rest.
 * Matching is a case-insensitive substring test over title() + keywords();
 * both are thunks resolved at render time so a language flip re-titles rows.
 */

interface CommandMatch {
  def: CommandDef;
  title: string;
  keywords: string[];
  hint?: string;
  shortcut?: string;
  group: "action" | "conversation";
}

interface MessageMatch {
  hit: MessageSearchHit;
  /** "here": the hit is in the open conversation. */
  group: "here" | "message";
}

type Row = CommandMatch | MessageMatch;

const GROUP_TITLE: Record<Row["group"], string> = {
  action: "commands.groupActions",
  here: "commands.groupHere",
  conversation: "commands.groupConversations",
  message: "chat.searchMessageMatches",
};

const rowId = (row: Row) => ("def" in row ? row.def.id : `message:${row.hit.engine}/${row.hit.sessionId}`);

/** The query takes a few milliseconds: only wait for a pause in the typing. */
const MESSAGE_DEBOUNCE_MS = 120;

/** Conversations shown before the user types; typing searches all of them. */
export const IDLE_CONVERSATION_LIMIT = 5;

/** Actions first, then conversations (in registration order, which callers
 *  keep most recent first); with an empty query only the first few
 *  conversations are listed. */
export function orderMatches(
  resolved: { def: CommandDef; title: string; keywords: string[] }[],
  searching: boolean,
): CommandMatch[] {
  const withGroup = resolved.map((m) => ({
    ...m,
    hint: m.def.hint?.(),
    shortcut: m.def.shortcut,
    group: m.def.group ?? ("action" as const),
  }));
  const actions = withGroup.filter((m) => m.group === "action");
  const conversations = withGroup.filter((m) => m.group === "conversation");
  return [...actions, ...(searching ? conversations : conversations.slice(0, IDLE_CONVERSATION_LIMIT))];
}

export function CommandPalette() {
  const { t, i18n } = useTranslation();
  const commands = useRegistry(commandRegistry);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  // The row the user moved to; null = the default one. By id, because hits
  // arrive after the commands and must not slide another row under the cursor.
  const [activeId, setActiveId] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // Palette toggle key lives in the shortcut runtime (default ⌘K,
  // configurable in Settings → Shortcuts).
  useEffect(
    () => registerShortcutHandler("commandPalette", () => setOpen((v) => !v)),
    [],
  );

  // Fresh query every time the palette opens.
  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActiveId(null);
  }, [open]);

  const searchQuery = query.trim().toLowerCase();
  const matches = useMemo<CommandMatch[]>(() => {
    const resolved = commands.map((def) => ({
      def,
      title: def.title(),
      keywords: def.keywords?.() ?? [],
    }));
    const q = searchQuery;
    const hit = q
      ? resolved.filter(
          ({ title, keywords }) =>
            title.toLowerCase().includes(q) ||
            keywords.some((keyword) => keyword.toLowerCase().includes(q)),
        )
      : resolved;
    return orderMatches(hit, q !== "");
    // Titles/keywords are i18n thunks — re-resolve on language flips.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [commands, searchQuery, i18n.language]);

  const host = useMessageSearchHost((s) => s.host);
  const near = open ? host?.near() : undefined;
  const messages = useMessageSearch(open && host !== null, query.trim(), {
    debounceMs: MESSAGE_DEBOUNCE_MS,
    near,
  });
  const searchingMessages = host !== null && query.trim().length >= MESSAGE_SEARCH_MIN_CHARS;
  const rows = useMemo<Row[]>(() => {
    const isHere = (hit: MessageSearchHit) => hit.engine === near?.engine && hit.sessionId === near?.sessionId;
    const found = messages.hits.map((hit): MessageMatch => ({ hit, group: isHere(hit) ? "here" : "message" }));
    return [
      ...matches.filter((m) => m.group === "action"),
      ...found.filter((m) => m.group === "here"),
      ...matches.filter((m) => m.group === "conversation"),
      ...found.filter((m) => m.group === "message"),
    ];
  }, [matches, messages.hits, near?.engine, near?.sessionId]);

  // By default the first command or title, which is there at once: what Enter
  // does must not depend on how fast the messages arrive.
  const chosen = activeId === null ? -1 : rows.findIndex((row) => rowId(row) === activeId);
  const active = chosen >= 0 ? chosen : Math.max(0, rows.findIndex((row) => "def" in row));
  const setActiveIndex = (index: number) => setActiveId(rows[index] ? rowId(rows[index]) : null);

  const runCommand = (def: CommandDef) => {
    try {
      def.run();
    } catch (error) {
      // A broken command must never take the palette down with it.
      console.error(`[commands] "${def.id}" failed`, error);
      return;
    }
    setOpen(false);
  };

  const openMessage = (hit: MessageSearchHit) => {
    host?.onOpen(hit, messages.hitsQuery);
    setOpen(false);
  };

  const pick = (index: number) => {
    const row = rows[index];
    if ("def" in row) runCommand(row.def);
    // The hits on screen still answer the previous query: Enter waits.
    else if (!messages.loading) openMessage(row.hit);
  };

  return (
    <PaletteDialog
      open={open}
      label={t("commands.paletteTitle")}
      onClose={() => setOpen(false)}
      count={rows.length}
      active={active}
      onActiveChange={setActiveIndex}
      onPick={pick}
      listRef={listRef}
      className="w-[600px]"
    >
        <div className="flex h-12 shrink-0 items-center gap-2.5 border-b border-line-subtle px-4">
          <Icon name="search" className="text-fg-3" />
          <input
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveId(null);
            }}
            placeholder={t("commands.placeholder")}
            aria-label={t("commands.placeholder")}
            className="palette-search-field h-full w-full bg-transparent text-read text-fg-1 outline-none placeholder:text-fg-3"
          />
        </div>
        {/* 8.5 rows of 36px under one group header: the cut last row says
         *  there is more below. */}
        <div ref={listRef} role="listbox" className="max-h-[334px] overflow-y-auto p-1">
          {rows.length === 0 ? (
            <div className="px-3 py-8 text-center text-ui text-fg-3">
              {messages.loading ? t("chat.searchStatsLoading") : searchQuery ? t("commands.emptyFor", { query: query.trim() }) : t("commands.empty")}
            </div>
          ) : (
            rows.map((match, index) => {
              const isActive = index === active;
              const header = (index === 0 || rows[index - 1].group !== match.group) && (
                <div role="presentation" className="px-2 pt-2 pb-1 text-small text-fg-3">
                  {t(GROUP_TITLE[match.group])}
                </div>
              );
              if ("hit" in match) {
                return (
                  <Fragment key={rowId(match)}>
                    {header}
                    <MessageRow
                      hit={match.hit}
                      place={match.group === "here" ? "" : (host?.placeOf(match.hit) ?? "")}
                      isActive={isActive}
                      onHover={() => setActiveIndex(index)}
                      onPick={() => openMessage(match.hit)}
                    />
                  </Fragment>
                );
              }
              return (
                <Fragment key={match.def.id}>
                  {header}
                  <PlainButton
                    role="option"
                    aria-selected={isActive}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => runCommand(match.def)}
                    className={kx(
                      "flex h-9 w-full cursor-pointer items-center gap-2.5 rounded-md px-2 text-left outline-none",
                      isActive && "bg-selected",
                    )}
                  >
                    {match.def.icon ? (
                      <match.def.icon width={16} height={16} strokeWidth={1.5} className="shrink-0 text-fg-2" />
                    ) : (
                      <span aria-hidden className="size-4 shrink-0" />
                    )}
                    <span className="min-w-0 flex-1 truncate text-ui text-fg-1">
                      <HighlightedTitle title={match.title} query={searchQuery} />
                    </span>
                    {match.hint && (
                      <span className="max-w-[40%] shrink-0 truncate text-small text-fg-3">{match.hint}</span>
                    )}
                    {match.shortcut && (
                      <Kbd
                        className={kx(
                          "transition-opacity duration-(--k-dur-fast)",
                          isActive ? "opacity-100" : "opacity-60",
                        )}
                      >
                        {match.shortcut}
                      </Kbd>
                    )}
                  </PlainButton>
                </Fragment>
              );
            })
          )}
          {searchingMessages && (messages.failed || messages.pending > 0) && (
            <div
              role="status"
              className={kx("px-2 pt-2 pb-1 text-small", messages.failed ? "text-error" : "text-fg-3")}
            >
              {messages.failed ? t("commands.messagesFailed") : t("chat.searchIndexing", { count: messages.pending })}
            </div>
          )}
        </div>
        <div className="flex h-8 shrink-0 items-center gap-3 border-t border-line-subtle bg-raised px-3 text-small text-fg-3">
          <span className="inline-flex items-center gap-1.5">
            <Kbd>↑ ↓</Kbd>
            {t("commands.footerMove")}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Kbd>↵</Kbd>
            {t("commands.footerOpen")}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Kbd>Esc</Kbd>
            {t("commands.footerClose")}
          </span>
          <span className="k-tnum ml-auto" aria-live="polite">
            {t("commands.resultCount", { count: rows.length })}
          </span>
        </div>
    </PaletteDialog>
  );
}

/** A message hit: the conversation it is in, then the excerpt that matched. */
function MessageRow({ hit, place, isActive, onHover, onPick }: {
  hit: MessageSearchHit;
  place: string;
  isActive: boolean;
  onHover: () => void;
  onPick: () => void;
}) {
  const { t } = useTranslation();
  return (
    <PlainButton
      role="option"
      aria-selected={isActive}
      onMouseEnter={onHover}
      onClick={onPick}
      className={kx(
        "flex w-full cursor-pointer items-start gap-2.5 rounded-md px-2 py-1.5 text-left outline-none",
        isActive && "bg-selected",
      )}
    >
      <icons.conversation width={16} height={16} strokeWidth={1.5} className="mt-0.5 shrink-0 text-fg-2" />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2.5">
          <span className="min-w-0 flex-1 truncate text-ui text-fg-1">{sessionTitle(hit, t("chat.untitledSession"))}</span>
          <span className="max-w-[40%] shrink-0 truncate text-small text-fg-3">
            {[place, hit.updatedAt ? relativeTime(hit.updatedAt) : ""].filter(Boolean).join(" · ")}
          </span>
        </span>
        <span className="block truncate text-small text-fg-3">
          {hit.snippet.map((part, i) => (
            <span key={i} className={part.marked ? "font-semibold text-fg-1" : undefined}>{part.text}</span>
          ))}
        </span>
      </span>
    </PlainButton>
  );
}

/** Title with the matched substring in semibold; textContent stays the
 *  plain title so the row reads (and tests) the same. */
function HighlightedTitle({ title, query }: { title: string; query: string }) {
  const at = query ? title.toLowerCase().indexOf(query) : -1;
  if (at < 0) return <>{title}</>;
  return (
    <>
      {title.slice(0, at)}
      <span className="font-semibold">{title.slice(at, at + query.length)}</span>
      {title.slice(at + query.length)}
    </>
  );
}
