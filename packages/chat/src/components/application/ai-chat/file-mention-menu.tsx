"use client";

import {
  memo,
  useEffect,
  useMemo,
  type MutableRefObject,
} from "react";
import { useTranslation } from "react-i18next";
import FileCode from "lucide-react/dist/esm/icons/file-code";
import FileText from "lucide-react/dist/esm/icons/file-text";
import ImageIcon from "lucide-react/dist/esm/icons/image";
import { getFileTreeIconSvg } from "@thock/files/features/files/fileIcons";
import { joinPath } from "@thock/files/features/files/store";
import type { AttachmentRef } from "../../../features/chat/attachment-refs";
import {
  ComposerPickerMenu,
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

type Item = { ref: ComposerReference } | { entry: MentionEntry };

function matches(ref: ComposerReference, query: string): boolean {
  return ref.name.toLowerCase().replace(/\s+/g, "").includes(query.toLowerCase());
}

/**
 * @-mention picker: what is attached to the message first, then the files of
 * the project. Rendered above the composer while a `@` trigger is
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
  onSelect,
  onSelectReference,
  onReferenceHover,
  onClose,
  menuRef,
}: {
  root: string;
  query: string;
  left: number;
  references: readonly ComposerReference[];
  onSelect: (entry: MentionEntry) => void;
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
  const items = useMemo((): Item[] => {
    const attached = new Set(references.map((ref) => ref.id));
    return [
      ...references.filter((ref) => matches(ref, query)).map((ref) => ({ ref })),
      ...matchMentionEntries(entries ?? [], root, query)
        .filter((entry) => !attached.has(joinPath(root, entry.rel)))
        .map((entry) => ({ entry })),
    ];
  }, [references, entries, root, query]);
  // A row removed from under the pointer never says it was left.
  useEffect(() => () => onReferenceHover?.(null), [onReferenceHover]);
  const select = (item: Item) => ("ref" in item ? onSelectReference(item.ref) : onSelect(item.entry));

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
      rowKey={(item) => ("ref" in item ? item.ref.token : item.entry.rel)}
      onSelect={select}
      onClose={onClose}
      menuRef={menuRef}
      renderRow={(item, i, active, { onHover }) => {
        if ("entry" in item) {
          return <Row entry={item.entry} index={i} active={active} onSelect={onSelect} onHover={onHover} />;
        }
        const { ref } = item;
        const Icon = REFERENCE_ICONS[ref.kind];
        return (
          <div onMouseEnter={() => onReferenceHover?.(ref)} onMouseLeave={() => onReferenceHover?.(null)}>
            <PickerOption active={active} onSelect={() => onSelectReference(ref)} onHover={() => onHover(i)}>
              <Icon className="size-4 shrink-0 text-foreground-icon-secondary" aria-hidden />
              <span className="min-w-0 flex-1 truncate text-body-medium text-text-primary">{ref.name}</span>
              <span className="max-w-[55%] shrink-0 truncate text-text-tertiary" title={ref.detail}>{ref.detail}</span>
            </PickerOption>
          </div>
        );
      }}
    />
  );
}
