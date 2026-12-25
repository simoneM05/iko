import { memo } from "react";
import { useTranslation } from "react-i18next";
import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { Icon, IconButton, kx } from "@thock/ui/kit/primitives";
import { passToAgent } from "@thock/workbench/handoff";
import { getFileTreeIconSvg } from "../fileIcons";
import type { VisibleNode } from "../FileTreeRow";
import { useFilesStore } from "../store";
import type { FileTreeOperations } from "../useFileTreeOperations";
import { GitLetterMark } from "./GitLetterMark";
import type { GitLetter } from "./git-marks";

/** What "…" offers; the right click has the rest of the tree's menu too. */
const ROW_MENU = ["new-file", "new-folder", "rename", "duplicate", "copy-path", "trash"];
const ON_HOVER = "hidden group-focus-within:inline-flex group-hover:inline-flex";

/** A row of the tree in the glass: its Git letter, or a dot on a closed folder
 *  with changes inside, and "@" and "…" on hover. */
export const GlassTreeRow = memo(function GlassTreeRow({ node, letter, changed, openMenu }: {
  node: VisibleNode;
  letter?: GitLetter;
  changed: boolean;
  openMenu: FileTreeOperations["openContextMenu"];
}) {
  const { t } = useTranslation();
  const selected = useFilesStore((s) => s.selectedPath === node.path);
  const open = () => {
    const files = useFilesStore.getState();
    if (!node.isDir) return void files.openInGlass(node.path);
    files.selectPath(node.path, true);
    void files.toggleCompactDir(node.compactPaths ?? [node.path]);
  };
  return (
    <div
      onContextMenu={(event) => openMenu(event, node)}
      className={kx(
        "group flex h-8 items-center gap-0.5 rounded-[11px] pr-1.5",
        selected ? "bg-(--k-glass-selected)" : "hover:bg-(--k-glass-hover)",
      )}
      // Depth 1 is the first level: the project itself has no row.
      style={{ paddingLeft: 10 + (node.depth - 1) * 18 }}
    >
      <PlainButton
        onClick={open}
        aria-expanded={node.isDir ? node.expanded : undefined}
        title={node.path}
        className={kx("flex h-full min-w-0 flex-1 items-center gap-2.5 rounded-lg text-left", node.ignored && "opacity-50")}
      >
        {node.loading ? (
          <Icon name="working" className="animate-spin text-muted-foreground" />
        ) : (
          <span
            aria-hidden
            className="size-4 shrink-0 text-muted-foreground [&>svg]:size-4"
            dangerouslySetInnerHTML={{ __html: getFileTreeIconSvg(node.name, node.isDir, node.expanded) }}
          />
        )}
        <span className="truncate">{node.name}</span>
      </PlainButton>
      <IconButton
        icon="mention"
        size="sm"
        label={t("handoff.pass")}
        className={ON_HOVER}
        onClick={(event) => passToAgent({ kind: "file", path: node.path }, event.currentTarget)}
      />
      <IconButton
        icon="more"
        size="sm"
        label={t("filesPanel.more")}
        className={ON_HOVER}
        onClick={(event) => openMenu(event, node, ROW_MENU)}
      />
      <span className="flex w-4 shrink-0 items-center justify-center">
        {letter && <GitLetterMark letter={letter} />}
        {changed && !node.expanded && (
          <span
            role="img"
            aria-label={t("filesPanel.folderChanged")}
            title={t("filesPanel.folderChanged")}
            className="size-1.5 rounded-full bg-(--k-low)"
          />
        )}
      </span>
    </div>
  );
});
