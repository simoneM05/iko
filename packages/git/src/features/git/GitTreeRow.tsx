import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { memo, useMemo, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Tooltip, TooltipContent, TooltipTrigger } from "@thock/ui/components/base/tooltip/tooltip";
import { Checkbox } from "@thock/ui/components/base/checkbox/checkbox";
import { Icon, IconButton, kx } from "@thock/ui/kit/primitives";
import { getFileTreeIconSvg } from "@thock/files/features/files/fileIcons";
import type { GitFileEntry } from "@thock/ipc";
import type { GitTreeDirNode } from "./git-tree";
import { FILE_NAME_COLOR, STATUS_BADGE, statusLetter } from "./git-tree-colors";

/** Row heights, in px: one line in the tree, name over folder in the list. */
export const TREE_ROW_HEIGHT = 32;
export const LIST_ROW_HEIGHT = 46;

export interface FileRowProps {
  entry: GitFileEntry;
  style?: CSSProperties;
  indent?: number;
  isSelected?: boolean;
  onToggleSelect?: (path: string) => void;
  /** Its diff is the one open beside the list. */
  isOpen?: boolean;
  /** Its preview, under the row; absent while folded. */
  peek?: ReactNode;
  /** Untracked: the row shows the "U" letter and says "new" to AT. */
  isNew?: boolean;
  /** Present only when there is something to discard; opens the discard confirmation. */
  discardLabel?: string;
  onDiscard?: (path: string) => void;
  /** Shows or folds the preview. */
  onOpen: (path: string) => void;
  /** Right-click on the row (file actions menu). */
  onContextMenu?: (event: MouseEvent<HTMLElement>, entry: GitFileEntry) => void;
  actionBusy: boolean;
  displayName?: string;
}

/** The row's main button: name in fg-1, its folder under it in fg-3 (cut from
 *  the left, so the deepest part stays), full path in the tooltip. */
function FileNameCell({
  path,
  displayName,
  nameColor,
  isNew,
  expanded,
  onOpen,
}: {
  path: string;
  displayName?: string;
  nameColor: string;
  isNew: boolean;
  expanded: boolean;
  onOpen: (path: string) => void;
}) {
  const { t } = useTranslation();
  const sepIdx = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  const dirPart = sepIdx > 0 ? path.slice(0, sepIdx) : "";
  const filePart = sepIdx >= 0 ? path.slice(sepIdx + 1) : path;
  const iconSvg = useMemo(() => getFileTreeIconSvg(filePart, false), [filePart]);
  return (
    <Tooltip>
      <TooltipTrigger>
        <PlainButton
          onClick={() => onOpen(path)}
          aria-expanded={expanded}
          aria-label={isNew ? `${path} (${t("git.newFile")})` : undefined}
          className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 overflow-hidden text-left"
        >
          {/* Static SVG constants, as in the file tree. */}
          <span aria-hidden className="size-4 shrink-0 text-fg-3 [&>svg]:size-full" dangerouslySetInnerHTML={{ __html: iconSvg }} />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className={kx("truncate text-ui", nameColor)}>{displayName ?? filePart}</span>
            {displayName === undefined && dirPart && (
              <span dir="rtl" className="truncate text-left text-caption text-fg-3">
                <bdo dir="ltr">{dirPart}</bdo>
              </span>
            )}
          </span>
        </PlainButton>
      </TooltipTrigger>
      <TooltipContent className="break-all font-mono">{path}</TooltipContent>
    </Tooltip>
  );
}

/** Trailing +/− line counts in the diff marks' colours, tabular figures. They
 *  give their place to the row's action while it shows. */
function FileStats({ entry, yields }: { entry: GitFileEntry; yields: boolean }) {
  return (
    <span
      className={kx(
        "k-tnum flex shrink-0 items-center justify-end gap-1.5 text-small",
        yields && "group-hover:opacity-0 group-has-[[data-row-action]:focus-within]:opacity-0",
      )}
    >
      {entry.additions !== undefined && entry.additions > 0 && (
        <span className="text-diff-add-mark">+{entry.additions}</span>
      )}
      {entry.deletions !== undefined && entry.deletions > 0 && (
        <span className="text-diff-del-mark">−{entry.deletions}</span>
      )}
    </span>
  );
}

/** The discard action, in the place of the counts on hover or focus instead of
 *  a permanent column. The state badge on its right stays in sight. */
function RowDiscard({ label, busy, onDiscard }: { label?: string; busy: boolean; onDiscard?: () => void }) {
  if (label === undefined || onDiscard === undefined) return null;
  return (
    <div
      data-row-action
      className={kx(
        "absolute inset-y-0 right-8 flex items-center",
        "pointer-events-none opacity-0",
        "group-hover:pointer-events-auto group-hover:opacity-100",
        "focus-within:pointer-events-auto focus-within:opacity-100",
      )}
    >
      <IconButton icon="discard" size="sm" label={label} disabled={busy} onClick={onDiscard} />
    </div>
  );
}

const ROW_CLASS =
  "group relative flex items-center gap-2 rounded-lg px-2 transition-colors duration-(--k-dur-instant) hover:bg-hover";

export const FileRow = memo(function FileRow({
  entry,
  style,
  indent,
  isSelected,
  onToggleSelect,
  isOpen,
  peek,
  isNew = false,
  discardLabel,
  onDiscard,
  onOpen,
  onContextMenu,
  actionBusy,
  displayName,
}: FileRowProps) {
  const isUntracked = entry.status.includes("?") || isNew;
  const letter = statusLetter(entry.status, isUntracked);

  const statusColor = STATUS_BADGE[letter] ?? "bg-raised text-fg-3";
  const nameColor = FILE_NAME_COLOR[letter] ?? "text-fg-1";

  return (
    <li
      style={style}
      aria-current={isOpen || undefined}
      onContextMenu={onContextMenu ? (event) => onContextMenu(event, entry) : undefined}
    >
      <div
        style={{
          height: displayName === undefined ? LIST_ROW_HEIGHT : TREE_ROW_HEIGHT,
          paddingLeft: indent !== undefined ? `${indent}px` : undefined,
        }}
        className={kx(ROW_CLASS, isOpen && "bg-selected")}
      >
        {onToggleSelect !== undefined && (
          <div className="flex shrink-0 items-center justify-center">
            <Checkbox
              size="sm"
              isSelected={isSelected}
              onChange={() => onToggleSelect(entry.path)}
              aria-label={entry.path}
            />
          </div>
        )}
        <FileNameCell
          path={entry.path}
          displayName={displayName}
          nameColor={nameColor}
          isNew={isNew}
          expanded={peek !== undefined}
          onOpen={onOpen}
        />
        <FileStats entry={entry} yields={onDiscard !== undefined} />
        <span
          data-status-letter
          className={kx("flex size-4.5 shrink-0 items-center justify-center rounded font-code text-caption font-semibold", statusColor)}
        >
          {letter}
        </span>
        <RowDiscard
          label={discardLabel}
          busy={actionBusy}
          onDiscard={onDiscard ? () => onDiscard(entry.path) : undefined}
        />
      </div>
      {peek}
    </li>
  );
});

export interface DirectoryRowProps {
  node: GitTreeDirNode;
  style?: CSSProperties;
  indent?: number;
  isOpen: boolean;
  onToggleOpen: (id: string) => void;
  selectedState: "all" | "some" | "none";
  onToggleSelect: (paths: string[]) => void;
  discardLabel?: string;
  onDiscard?: (paths: string[]) => void;
  actionBusy: boolean;
}

export const DirectoryRow = memo(function DirectoryRow({
  node,
  style,
  indent,
  isOpen,
  onToggleOpen,
  selectedState,
  onToggleSelect,
  discardLabel,
  onDiscard,
  actionBusy,
}: DirectoryRowProps) {
  const { t } = useTranslation();

  return (
    <li
      style={{
        ...style,
        height: TREE_ROW_HEIGHT,
        paddingLeft: indent !== undefined ? `${indent}px` : undefined,
      }}
      className={ROW_CLASS}
    >
      <PlainButton
        onClick={() => onToggleOpen(node.id)}
        className="-mx-1 flex size-4 shrink-0 cursor-pointer items-center justify-center text-fg-3 hover:text-fg-1"
        aria-expanded={isOpen}
        aria-label={
          isOpen
            ? t("git.collapseFolder", { name: node.name })
            : t("git.expandFolder", { name: node.name })
        }
      >
        <Icon name={isOpen ? "collapse" : "expand"} size="inline" />
      </PlainButton>

      <div className="flex shrink-0 items-center justify-center">
        <Checkbox
          size="sm"
          isSelected={selectedState === "all"}
          isIndeterminate={selectedState === "some"}
          onChange={() => onToggleSelect(node.allPaths)}
          aria-label={node.path}
        />
      </div>

      <span data-folder-icon className="shrink-0 text-fg-3">
        <Icon name={isOpen ? "projectOpen" : "project"} size="inline" />
      </span>

      <PlainButton
        onClick={() => onToggleOpen(node.id)}
        className="flex min-w-0 flex-1 cursor-pointer items-baseline gap-1.5 overflow-hidden text-left"
      >
        <span className="truncate text-ui text-fg-1">{node.name}</span>
        <span className="k-tnum shrink-0 text-small text-fg-3">{node.allPaths.length}</span>
      </PlainButton>

      <RowDiscard
        label={discardLabel}
        busy={actionBusy}
        onDiscard={onDiscard ? () => onDiscard(node.allPaths) : undefined}
      />
    </li>
  );
});
