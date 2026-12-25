import type { ReactNode } from "react";
import {
  isEditableShortcutTarget,
  matchesShortcutForPlatform,
} from "@thock/workbench/features/shortcuts/shortcuts";
import { useFilesStore } from "./store";
import { useFileTreeVirtualList } from "./useFileTreeVirtualList";
import { useFileTreeOperations, type FileTreeOperations } from "./useFileTreeOperations";
import type { VisibleNode } from "./FileTreeRow";
import { FileTreeBody } from "./FileTreeBody";
import { FileTreeOverlays } from "./FileTreeOverlays";
import { COLLAPSE_ALL_SHORTCUT, EXPAND_LOADED_SHORTCUT } from "./tree-shortcuts";

/** What the glass of the Files panel draws in place of the ordinary rows. */
export type RenderTreeRow = (node: VisibleNode, openMenu: FileTreeOperations["openContextMenu"]) => ReactNode;

/** Entries of the menu on the empty part of the glass: they act on the root. */
const ROOT_MENU = ["new-file", "new-folder", "paste"];

/** The tree itself carries no chrome: its bulk actions (refresh / expand
 *  loaded / collapse all) live on the synthetic root row, revealed on that
 *  row's hover, so the list starts directly under the panel's tab strip.
 *  With `renderRow` (the glass) there is no root row. */
export function FileTree({ renderRow }: { renderRow?: RenderTreeRow }) {
  const { parentRef, virtualizer, visible, rootNode } = useFileTreeVirtualList(renderRow !== undefined);
  const ops = useFileTreeOperations();
  const expandLoadedDirs = useFilesStore((s) => s.expandLoadedDirs);
  const collapseAllDirs = useFilesStore((s) => s.collapseAllDirs);

  return (
    // tabIndex -1: WebKit (the macOS app) does not focus a clicked <button>
    // but the nearest focusable ancestor, so without it a mouse click on a
    // row leaves focus outside the tree and the keys never arrive here.
    <div
      tabIndex={-1}
      className="relative flex min-h-0 flex-1 flex-col outline-none"
      onKeyDown={(event) => {
        if (isEditableShortcutTarget(event.target)) return;
        if (matchesShortcutForPlatform(event.nativeEvent, EXPAND_LOADED_SHORTCUT)) expandLoadedDirs();
        else if (matchesShortcutForPlatform(event.nativeEvent, COLLAPSE_ALL_SHORTCUT)) collapseAllDirs();
        else return;
        event.preventDefault();
      }}
    >
      <div
        ref={parentRef}
        className={renderRow ? "k-thin-scroll min-h-0 flex-1 overflow-auto pb-1.5" : "min-h-0 flex-1 overflow-auto py-1"}
        onContextMenu={renderRow && ((event) => {
          // A row already opened its own.
          if (!event.defaultPrevented && rootNode) ops.openContextMenu(event, rootNode, ROOT_MENU);
        })}
      >
        <FileTreeBody
          virtualizer={virtualizer}
          visible={visible}
          onContextMenu={ops.openContextMenu}
          renderRow={renderRow}
        />
        <FileTreeOverlays ops={ops} glass={renderRow !== undefined} />
      </div>
    </div>
  );
}
