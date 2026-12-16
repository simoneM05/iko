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

/**
 * Command palette (plan §4.2 #9). ⌘K / Ctrl+K toggles it from anywhere
 * (window-level keydown, so it works in the web build and the desktop shell);
 * Esc or a backdrop click closes it.
 *
 * The palette is a pure projection of commandRegistry (builtin commands from
 * ./builtins), so a command appears the moment it is registered.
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
  const [activeIndex, setActiveIndex] = useState(0);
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
    setActiveIndex(0);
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

  // The filtered list can shrink under the cursor; clamp the active row.
  const active = Math.min(activeIndex, Math.max(0, matches.length - 1));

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

  return (
    <PaletteDialog
      open={open}
      label={t("commands.paletteTitle")}
      onClose={() => setOpen(false)}
      count={matches.length}
      active={active}
      onActiveChange={setActiveIndex}
      onPick={(index) => runCommand(matches[index].def)}
      listRef={listRef}
      className="w-[600px]"
    >
        <div className="flex h-12 shrink-0 items-center gap-2.5 border-b border-line-subtle px-4">
          <Icon name="search" className="text-fg-3" />
          <input
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            placeholder={t("commands.placeholder")}
            aria-label={t("commands.placeholder")}
            className="palette-search-field h-full w-full bg-transparent text-read text-fg-1 outline-none placeholder:text-fg-3"
          />
        </div>
        {/* 8.5 rows of 36px under one group header: the cut last row says
         *  there is more below. */}
        <div ref={listRef} role="listbox" className="max-h-[334px] overflow-y-auto p-1">
          {matches.length === 0 ? (
            <div className="px-3 py-8 text-center text-ui text-fg-3">
              {searchQuery ? t("commands.emptyFor", { query: query.trim() }) : t("commands.empty")}
            </div>
          ) : (
            matches.map((match, index) => {
              const isActive = index === active;
              return (
                <Fragment key={match.def.id}>
                  {(index === 0 || matches[index - 1].group !== match.group) && (
                    <div role="presentation" className="px-2 pt-2 pb-1 text-small text-fg-3">
                      {t(match.group === "conversation" ? "commands.groupConversations" : "commands.groupActions")}
                    </div>
                  )}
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
            {t("commands.resultCount", { count: matches.length })}
          </span>
        </div>
    </PaletteDialog>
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
