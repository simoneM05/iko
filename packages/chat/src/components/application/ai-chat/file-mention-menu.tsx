"use client";

import {
  memo,
  useEffect,
  useMemo,
  type MutableRefObject,
} from "react";
import { useTranslation } from "react-i18next";
import FileCode from "@thock/ui/icons/file-code";
import FileText from "@thock/ui/icons/file-text";
import ImageIcon from "@thock/ui/icons/image";
import { getFileTreeIconSvg } from "@thock/files/features/files/fileIcons";
import { joinPath } from "@thock/files/features/files/store";
import { EngineIcon } from "@thock/ui/components/foundations/icons/engine-icon";
import { pathName, type AttachmentRef } from "../../../features/chat/attachment-refs";
import { citableChats } from "../../../features/chat/handoff/cite-chat";
import { fold, type HandoffTarget } from "../../../features/chat/handoff/targets";
import { useChatStore } from "../../../features/chat/store";
import {
  ComposerPickerMenu,
  PICKER_HEADER,
  PickerOption,
  type ComposerPickerMenuHandle,
} from "./composer-picker-menu";
import {
  matchMentionEntries,
  useMentionIndexStore,
  type MentionEntry,
} from "@thock/files/features/files/mention-files";

/** An attachment as the `@` picker lists it. */
export interface ComposerReference extends AttachmentRef {
  /** Lines, pixels or folder. */
  detail: string;
}

const REFERENCE_ICONS = { text: FileText, image: ImageIcon, file: FileCode } as const;

type Item = { ref: ComposerReference } | { chat: HandoffTarget } | { entry: MentionEntry };

/** Files listed when chats match too: a few above them, the rest below, so
 *  both are in sight. */
const FILES_WITH_CHATS = 8;
const FILES_BEFORE_CHATS = 3;

const compact = (text: string) => fold(text).replace(/\s+/g, "");

function matches(ref: ComposerReference, query: string): boolean {
  return compact(ref.name).includes(compact(query));
}

/**
 * @-mention picker: what is attached to the message first, then the other
 * chats and the files of the project. Rendered above the composer while a `@` trigger is
 * active. The contentEditable keeps focus and owns the keyboard; the menu is
 * deliberately NOT a Radix popover (those steal focus / manage their
 * own trigger) — the composer forwards keys through `menuRef` instead. Thin
 * shell over ComposerPickerMenu: the store subscription, fuzzy match, and
 * row content live here.
 */

/** Imperative key handling for the composer's keydown handler. */
export type FileMentionMenuHandle = ComposerPickerMenuHandle;

const Row = memo(function Row({
  entry,
  index,
  active,
  onSelect,
  onHover,
}: {
  entry: MentionEntry;
  index: number;
  active: boolean;
  onSelect: (entry: MentionEntry) => void;
  onHover: (index: number) => void;
}) {
  const icon = useMemo(
    () => getFileTreeIconSvg(entry.name, entry.isDir),
    [entry.name, entry.isDir],
  );
  // Parent path of the entry ("" for root-level), as the dim right column.
  const dir = entry.rel.slice(0, entry.rel.length - entry.name.length);
  return (
    <PickerOption
      active={active}
      onSelect={() => onSelect(entry)}
      onHover={() => onHover(index)}
    >
      <span
        aria-hidden
        className="flex size-4 shrink-0 items-center justify-center text-foreground-icon-secondary [&>svg]:size-4"
        dangerouslySetInnerHTML={{ __html: icon }}
      />
      <span className="shrink-0 text-body-regular text-text-primary">{entry.name}</span>
      {dir && (
        <span className="truncate text-body-regular text-text-tertiary" title={entry.rel}>
          {dir}
        </span>
      )}
    </PickerOption>
  );
});

export function FileMentionMenu({
  root,
  query,
  /** Horizontal offset (px) of the `@` caret inside the composer wrapper. */
  left,
  references,
  conversationKey,
  onSelect,
  onSelectReference,
  onSelectChat,
  onReferenceHover,
  onClose,
  menuRef,
}: {
  root: string;
  query: string;
  left: number;
  references: readonly ComposerReference[];
  /** The conversation being written: it does not cite itself. */
  conversationKey?: string;
  onSelect: (entry: MentionEntry) => void;
  onSelectChat: (chat: HandoffTarget) => void;
  onSelectReference: (ref: ComposerReference) => void;
  /** The attachment under the pointer: its sheet stands out. */
  onReferenceHover?: (ref: ComposerReference | null) => void;
  onClose: () => void;
  menuRef?: MutableRefObject<FileMentionMenuHandle | null>;
}) {
  const { t } = useTranslation();
  const index = useMentionIndexStore((s) => (root ? s.byRoot[root] : undefined));
  useEffect(() => {
    if (root) useMentionIndexStore.getState().ensure(root);
  }, [root]);

  const entries = index?.entries;
  const active = useChatStore((s) => s.active);
  const sessions = useChatStore((s) => s.sessions);
  const workspaces = useChatStore((s) => s.workspaces);
  const archived = useChatStore((s) => s.archivedWorkspaces);
  const streaming = useChatStore((s) => s.streamingByKey);
  const chats = useMemo(
    () =>
      conversationKey
        ? citableChats({ active, openTabs: [], sessions, workspaces, archived, streaming }, conversationKey, query, t("chat.untitledSession"))
        : [],
    [conversationKey, active, sessions, workspaces, archived, streaming, query, t],
  );
  const items = useMemo((): Item[] => {
    const attached = new Set(references.map((ref) => ref.id));
    // A title has spaces, what is typed for a file does not.
    const spaced = /\s/.test(query);
    const cited = references.filter((ref) => matches(ref, query)).map((ref) => ({ ref }));
    const files = spaced ? [] : matchMentionEntries(entries ?? [], root, query)
      .filter((entry) => !attached.has(joinPath(root, entry.rel)))
      .map((entry) => ({ entry }));
    const isCited = (chat: HandoffTarget) =>
      references.some((ref) => ref.chat?.engine === chat.engine && ref.chat.sessionId === chat.sessionId);
    const others = chats.filter((chat) => !isCited(chat)).map((chat) => ({ chat }));
    if (query && others.length > 0) {
      // Typing a name is mostly for a file: Enter takes the best one, unless
      // only a chat has that name.
      const named = (name: string) => fold(name).includes(fold(query));
      const before = others.some(({ chat }) => named(chat.title)) && !files.some(({ entry }) => named(entry.name))
        ? 0
        : FILES_BEFORE_CHATS;
      return [...cited, ...files.slice(0, before), ...others, ...files.slice(before, FILES_WITH_CHATS)];
    }
    return [...cited, ...others, ...files];
  }, [references, entries, chats, root, query]);
  // A row removed from under the pointer never says it was left.
  useEffect(() => () => onReferenceHover?.(null), [onReferenceHover]);
  const select = (item: Item) => {
    if ("ref" in item) onSelectReference(item.ref);
    else if ("chat" in item) onSelectChat(item.chat);
    else onSelect(item.entry);
  };

  return (
    <ComposerPickerMenu
      left={left}
      width="w-[320px]"
      ariaLabel={t("chat.mentionFiles")}
      scope={`${root}\n${query}`}
      loading={index?.status === "loading" && items.length === 0}
      loadingText={t("chat.mentionIndexing")}
      emptyText={t("chat.mentionNoMatches")}
      items={items}
      preselect={!/\s/.test(query)}
      rowKey={(item) => ("ref" in item ? item.ref.token : "chat" in item ? `chat:${item.chat.key}` : item.entry.rel)}
      onSelect={select}
      onClose={onClose}
      menuRef={menuRef}
      groupHeaderAt={(item, i, all) => {
        if (chats.length === 0 || "ref" in item) return null;
        const chat = "chat" in item;
        const before = all[i - 1];
        if (before && !("ref" in before) && "chat" in before === chat) return null;
        return <div className={PICKER_HEADER}>{t(chat ? "chat.mentionGroupChats" : "chat.mentionGroupFiles")}</div>;
      }}
      renderRow={(item, i, active, { onHover }) => {
        if ("entry" in item) {
          return <Row entry={item.entry} index={i} active={active} onSelect={onSelect} onHover={onHover} />;
        }
        if ("chat" in item) {
          const { chat } = item;
          return (
            <PickerOption active={active} onSelect={() => onSelectChat(chat)} onHover={() => onHover(i)}>
              <EngineIcon engine={chat.engine} className="size-4 shrink-0" />
              <span className="min-w-0 flex-1 truncate">{chat.title}</span>
              {streaming[chat.key] ? (
                <span className="shrink-0 text-[12px] text-muted-foreground">{t("handoff.working")}</span>
              ) : chat.workspacePath !== root ? (
                <span className="max-w-[40%] shrink-0 truncate text-[12px] text-muted-foreground" title={chat.workspacePath}>{pathName(chat.workspacePath)}</span>
              ) : null}
            </PickerOption>
          );
        }
        const { ref } = item;
        const Icon = REFERENCE_ICONS[ref.kind];
        return (
          <div onMouseEnter={() => onReferenceHover?.(ref)} onMouseLeave={() => onReferenceHover?.(null)}>
            <PickerOption active={active} onSelect={() => onSelectReference(ref)} onHover={() => onHover(i)}>
              {ref.chat
                ? <EngineIcon engine={ref.chat.engine} className="size-4 shrink-0" />
                : <Icon className="size-4 shrink-0 text-foreground-icon-secondary" aria-hidden />}
              <span className="min-w-0 flex-1 truncate text-body-medium text-text-primary">{ref.name}</span>
              <span className="max-w-[55%] shrink-0 truncate text-text-tertiary" title={ref.detail}>{ref.detail}</span>
            </PickerOption>
          </div>
        );
      }}
    />
  );
}
