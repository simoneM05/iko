"use client";

import {
  memo,
  useEffect,
  useMemo,
  type MutableRefObject,
} from "react";
import { useTranslation } from "react-i18next";
import CornerDownLeft from "@thock/ui/icons/corner-down-left";
import {
  ComposerPickerMenu,
  PICKER_HEADER,
  PickerOption,
  type ComposerPickerMenuHandle,
} from "./composer-picker-menu";
import {
  matchSlashCommands,
  useSlashCommandStore,
} from "@thock/agents/features/skills/slash-commands";
import { isAppCommandName, matchAppCommands } from "./app-commands";
import { canCompactChats } from "../../../features/chat/compaction";
import { useChatStore } from "../../../features/chat/store";
import { type SlashCommandEntry } from "@thock/ipc";

/**
 * `/` picker, rendered above the composer while a `/` trigger is active.
 * As wide as the composer; app commands, slash commands, skills and the CLI's
 * own are told apart by the header of their group. Same interaction model as
 * FileMentionMenu (both are thin shells over ComposerPickerMenu): the
 * contentEditable keeps focus and owns the keyboard; the menu is
 * deliberately NOT a Radix popover (those steal focus / manage their
 * own trigger) — the composer forwards keys through `menuRef` instead.
 */

/** Imperative key handling for the composer's keydown handler. */
export type SlashCommandMenuHandle = ComposerPickerMenuHandle;

const Row = memo(function Row({
  entry,
  index,
  active,
  onSelect,
  onHover,
}: {
  entry: SlashCommandEntry;
  index: number;
  active: boolean;
  onSelect: (entry: SlashCommandEntry) => void;
  onHover: (index: number) => void;
}) {
  const description = entry.description ?? "";
  return (
    <PickerOption
      active={active}
      onSelect={() => onSelect(entry)}
      onHover={() => onHover(index)}
    >
      {/* Names in a column: what each one does starts at the same place. */}
      <span className="min-w-[150px] shrink-0 font-medium text-foreground">/{entry.name}</span>
      {description && (
        <span className="min-w-0 truncate text-muted-foreground" title={description}>
          {description}
        </span>
      )}
      {active && <CornerDownLeft aria-hidden className="ml-auto size-3.5 shrink-0 text-muted-foreground" />}
    </PickerOption>
  );
});

export function SlashCommandMenu({
  root,
  engine,
  query,
  onSelect,
  onClose,
  menuRef,
}: {
  root: string;
  /** Active session's engine; only Claude advertises `kind: "cli"` rows. */
  engine?: string;
  query: string;
  onSelect: (entry: SlashCommandEntry) => void;
  onClose: () => void;
  menuRef?: MutableRefObject<SlashCommandMenuHandle | null>;
}) {
  const { t } = useTranslation();
  const catalog = useSlashCommandStore((s) => (root ? s.byRoot[root] : undefined));
  useEffect(() => {
    if (root) useSlashCommandStore.getState().ensure(root);
  }, [root]);

  const canCompact = useChatStore((s) => canCompactChats(s.engines, engine));

  const entries = catalog?.entries;
  // The advertised list belongs to the engine that reported it. Keep it out of
  // other engines' sessions in the same workspace, and drop names the app
  // intercepts (/clear, /compact, ...): the app handler owns that behavior,
  // and the app row already sits above them.
  const showCliRows = engine === "claude";
  const catalogItems = useMemo(
    () =>
      matchSlashCommands(entries ?? [], query).filter((entry) => {
        if (entry.kind !== "cli") return true;
        return showCliRows && !isAppCommandName(entry.name);
      }),
    [entries, query, showCliRows],
  );
  const items = useMemo(
    // Built-in app commands lead the list; a catalog command of the same
    // name shadows its app row (precedence parity with submit interception).
    () => [...matchAppCommands(entries, query, engine, canCompact), ...catalogItems],
    [entries, query, engine, canCompact, catalogItems],
  );

  return (
    <ComposerPickerMenu
      left={0}
      width="w-full"
      ariaLabel={t("chat.slashCommands")}
      scope={`${root}\n${query}`}
      loading={catalog?.status === "loading" && items.length === 0}
      loadingText={t("chat.slashLoading")}
      emptyText={t("chat.slashNoMatches")}
      items={items}
      rowKey={(entry) => `${entry.kind}:${entry.source}:${entry.name}`}
      onSelect={onSelect}
      onClose={onClose}
      menuRef={menuRef}
      groupHeaderAt={(entry, i) =>
        // Group header at each kind boundary (app rows lead, then the
        // catalog's commands-then-skills).
        i === 0 || items[i - 1].kind !== entry.kind ? (
          <div className={PICKER_HEADER}>
            {entry.kind === "app"
              ? t("chat.slashGroupApp")
              : entry.kind === "cli"
                ? t("chat.slashGroupCli")
                : entry.kind === "skill"
                  ? t("chat.slashGroupSkills")
                  : t("chat.slashGroupCommands")}
          </div>
        ) : null
      }
      renderRow={(entry, i, active, { onHover }) => (
        <Row
          entry={entry}
          index={i}
          active={active}
          onSelect={onSelect}
          onHover={onHover}
        />
      )}
    />
  );
}
