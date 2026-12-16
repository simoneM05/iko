import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { memo, type CSSProperties, type MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { Tooltip, TooltipContent, TooltipTrigger } from "@thock/ui/components/base/tooltip/tooltip";
import { Checkbox } from "@thock/ui/components/base/checkbox/checkbox";
import { Icon, IconButton, kx } from "@thock/ui/kit/primitives";
import type { GitFileEntry } from "@thock/ipc";
import type { GitTreeDirNode } from "./git-tree";
import { FILE_NAME_COLOR, STATUS_COLOR, statusLetter } from "./git-tree-colors";

/** Row height of every Changes pane list row (file and folder), in px. */
export const GIT_ROW_HEIGHT = 28;

export interface FileRowProps {
  entry: GitFileEntry;
  style?: CSSProperties;
  indent?: number;
  isSelected?: boolean;
  onToggleSelect?: (path: string) => void;
  /** Its diff is the one open beside the list. */
  isOpen?: boolean;
  /** Untracked: the row shows the "U" letter and says "new" to AT. */
  isNew?: boolean;
  /** Present only when there is something to discard; opens the discard confirmation. */
  discardLabel?: string;
  onDiscard?: (path: string) => void;
  onOpen: (path: string) => void;
  /** Right-click on the row (file actions menu). */
  onContextMenu?: (event: MouseEvent<HTMLElement>, entry: GitFileEntry) => void;
  actionBusy: boolean;
  displayName?: string;
}

/** File name cell: name in fg-1, then its folder in fg-3 truncated from the
 *  left, full path in the tooltip. No file-type icon: the status letter,
 *  name, folder and counts already fill the row. */
function FileNameCell({
  path,
  displayName,
  nameColor,
  isNew,
  onOpen,
}: {
  path: string;
  displayName?: string;
  nameColor: string;
  isNew: boolean;
  onOpen: (path: string) => void;
}) {
  const { t } = useTranslation();
  const sepIdx = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  const dirPart = sepIdx > 0 ? path.slice(0, sepIdx) : "";
  const filePart = sepIdx >= 0 ? path.slice(sepIdx + 1) : path;
  return (
    <Tooltip>
      <TooltipTrigger>
        <PlainButton
          onClick={() => onOpen(path)}
          aria-label={isNew ? `${path} (${t("git.newFile")})` : undefined}
          className="flex min-w-0 flex-1 cursor-pointer items-baseline gap-1.5 overflow-hidden text-left"
        >
          {/* The name keeps its width and truncates only when it alone
              overflows; the folder gives way first, cut from the left
              (…/features/git) so its deepest part stays visible. */}
          <span className={kx("min-w-0 max-w-full shrink-0 truncate text-ui", nameColor)}>
            {displayName ?? filePart}
          </span>
          {displayName === undefined && dirPart && (
            <span dir="rtl" className="min-w-0 flex-1 truncate text-left text-small text-fg-3">
              <bdo dir="ltr">{dirPart}</bdo>
            </span>
          )}
        </PlainButton>
      </TooltipTrigger>
      <TooltipContent className="break-all font-mono">{path}</TooltipContent>
    </Tooltip>
  );
}

/** Trailing +/− line counts in the diff marks' colours, tabular figures. */
function FileStats({ entry }: { entry: GitFileEntry }) {
  return (
    <span className="k-tnum flex shrink-0 items-center justify-end gap-1.5 text-small">
      {entry.additions !== undefined && (
        <span className="text-diff-add-mark">+{entry.additions}</span>
      )}
      {entry.deletions !== undefined && entry.deletions > 0 && (
        <span className="text-diff-del-mark">−{entry.deletions}</span>
      )}
    </span>
  );
}

/** The discard action, over the counts on hover or focus: its solid
 *  background hides them instead of reserving a permanent column. */
function RowDiscard({ label, busy, onDiscard }: { label?: string; busy: boolean; onDiscard?: () => void }) {
  if (label === undefined || onDiscard === undefined) return null;
  return (
    <div
      className={kx(
        "absolute inset-y-0 right-0 flex items-center rounded-r-md pr-1 pl-3",
        "bg-hover",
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
  "group relative flex h-7 items-center gap-2 rounded-md px-2 transition-colors duration-(--k-dur-instant) hover:bg-hover";

export const FileRow = memo(function FileRow({
  entry,
  style,
  indent,
  isSelected,
  onToggleSelect,
  isOpen,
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

  const statusColor = STATUS_COLOR[letter] ?? "text-fg-3";
  const nameColor = FILE_NAME_COLOR[letter] ?? "text-fg-1";

  return (
    <li
      style={{
        ...style,
        paddingLeft: indent !== undefined ? `${indent}px` : undefined,
      }}
      aria-current={isOpen || undefined}
      className={kx(ROW_CLASS, isOpen && "bg-selected")}
      onContextMenu={onContextMenu ? (event) => onContextMenu(event, entry) : undefined}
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
      <span
        data-status-letter
        className={kx("w-3 shrink-0 text-center font-code text-caption font-semibold", statusColor)}
      >
        {letter}
      </span>
      <FileNameCell
        path={entry.path}
        displayName={displayName}
        nameColor={nameColor}
        isNew={isNew}
        onOpen={onOpen}
      />
      <FileStats entry={entry} />
      <RowDiscard
        label={discardLabel}
        busy={actionBusy}
        onDiscard={onDiscard ? () => onDiscard(entry.path) : undefined}
      />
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
