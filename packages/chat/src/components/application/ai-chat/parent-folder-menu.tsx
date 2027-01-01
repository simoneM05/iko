"use client";

import { useEffect, useMemo, useState, type MutableRefObject } from "react";
import { useTranslation } from "react-i18next";
import FolderLock from "@thock/ui/icons/folder-lock";
import FolderOpen from "@thock/ui/icons/folder-open";
import { ipc, type DirEntry } from "@thock/ipc";
import { isOutsideError } from "@thock/ipc/grant";
import { isWeb } from "@thock/ipc/transport";
import { getFileTreeIconSvg } from "@thock/files/features/files/fileIcons";
import { joinPath } from "@thock/files/features/files/store";
import { pathName } from "../../../features/chat/attachment-refs";
import {
  ComposerPickerMenu,
  PICKER_HEADER,
  PickerOption,
  type ComposerPickerMenuHandle,
} from "./composer-picker-menu";
import { escapeName, filterEntries, type ParentQuery } from "./parent-folders";

type Listing =
  | { state: "ready"; dir: string; entries: DirEntry[] }
  /** Outside what Kitsubi may read, until the user allows it. */
  | { state: "outside" | "failed"; dir: string };

type Item = { kind: "allow" } | { kind: "this" } | { kind: "entry"; entry: DirEntry };

/** The end of a long path is what tells where one is. */
function shortPath(dir: string): string {
  const parts = dir.split("/").filter(Boolean);
  return parts.length > 3 ? `…/${parts.slice(-3).join("/")}` : dir;
}

/**
 * The `@` picker on the folders above the project (`@../`). Choosing a folder
 * goes into it, its first row cites the folder itself, a file is cited at once.
 * A folder nobody allowed yet is only named: asking is a row to choose, never
 * the effect of typing.
 */
export function ParentFolderMenu({
  place,
  left,
  onEnter,
  onSelectPath,
  onAskAccess,
  onClose,
  menuRef,
}: {
  place: ParentQuery;
  left: number;
  /** Go on in this folder: the text the trigger takes. */
  onEnter: (query: string) => void;
  onSelectPath: (path: string) => void;
  /** Ask for access; true once it was given. */
  onAskAccess: (dir: string) => Promise<boolean>;
  onClose: () => void;
  menuRef?: MutableRefObject<ComposerPickerMenuHandle | null>;
}) {
  const { t } = useTranslation();
  const { base, dir, filter } = place;
  const [listing, setListing] = useState<Listing | null>(null);
  const [allowed, setAllowed] = useState(0);
  useEffect(() => {
    let stale = false;
    ipc.listAllowedDir(dir).then(
      (entries) => !stale && setListing({ state: "ready", dir, entries }),
      (error) => !stale && setListing({ state: isOutsideError(error) ? "outside" : "failed", dir }),
    );
    return () => {
      stale = true;
    };
  }, [dir, allowed]);

  const current = listing?.dir === dir ? listing : null;
  const items = useMemo((): Item[] => {
    if (current?.state === "outside") return isWeb ? [] : [{ kind: "allow" }];
    if (current?.state !== "ready") return [];
    const entries = filterEntries(current.entries, filter).map((entry): Item => ({ kind: "entry", entry }));
    return filter ? entries : [{ kind: "this" }, ...entries];
  }, [current, filter]);

  const select = (item: Item) => {
    if (item.kind === "this") onSelectPath(dir);
    else if (item.kind === "allow") void onAskAccess(dir).then((ok) => ok && setAllowed((n) => n + 1));
    else if (item.entry.isDir) onEnter(`${escapeName(base + item.entry.name)}/`);
    else onSelectPath(joinPath(dir, item.entry.name));
  };

  return (
    <ComposerPickerMenu
      left={left}
      width="w-[320px]"
      ariaLabel={t("chat.mentionParents")}
      scope={`${dir}\n${filter}\n${current?.state}`}
      loading={current === null}
      holdEnter={current === null}
      loadingText={t("chat.mentionOpening")}
      emptyText={t(
        current?.state === "outside" ? "chat.mentionOnlyDesktop" : current?.state === "failed" ? "chat.mentionUnreadable" : "chat.mentionNothingHere",
      )}
      items={items}
      rowKey={(item) => (item.kind === "entry" ? `/${item.entry.name}` : item.kind)}
      onSelect={select}
      onClose={onClose}
      menuRef={menuRef}
      groupHeaderAt={(_, i) =>
        i === 0 ? <div className={`${PICKER_HEADER} truncate`} title={dir}>{shortPath(dir)}</div> : null
      }
      renderRow={(item, i, active, { onHover }) => (
        <PickerOption active={active} onSelect={() => select(item)} onHover={() => onHover(i)}>
          {item.kind === "entry" ? (
            <EntryRow entry={item.entry} />
          ) : (
            <>
              {item.kind === "this" ? (
                <FolderOpen className="size-4 shrink-0 text-foreground-icon-secondary" aria-hidden />
              ) : (
                <FolderLock className="size-4 shrink-0 text-foreground-icon-secondary" aria-hidden />
              )}
              <span className="min-w-0 truncate text-body-medium text-text-primary">
                {t(item.kind === "this" ? "chat.mentionThisFolder" : "chat.mentionAllowFolder", { name: pathName(dir) })}
              </span>
            </>
          )}
        </PickerOption>
      )}
    />
  );
}

function EntryRow({ entry }: { entry: DirEntry }) {
  const icon = useMemo(() => getFileTreeIconSvg(entry.name, entry.isDir), [entry.name, entry.isDir]);
  return (
    <>
      <span
        aria-hidden
        className="flex size-4 shrink-0 items-center justify-center text-foreground-icon-secondary [&>svg]:size-4"
        dangerouslySetInnerHTML={{ __html: icon }}
      />
      <span className="min-w-0 flex-1 truncate text-body-regular text-text-primary" title={entry.name}>{entry.name}</span>
      {entry.isDir && <span aria-hidden className="shrink-0 text-text-tertiary">/</span>}
    </>
  );
}
