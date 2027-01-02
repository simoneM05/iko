import { useCallback, useEffect, useState, type MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import FileText from "@thock/ui/icons/file-text";
import FolderOpen from "@thock/ui/icons/folder-open";
import Globe from "@thock/ui/icons/globe";
import History from "@thock/ui/icons/history";
import Link from "@thock/ui/icons/link";
import { ContextMenu, type ContextMenuEntry } from "@thock/ui/components/context-menu";
import { copyText } from "@thock/ipc/clipboard";
import { ipc, type GitFileEntry } from "@thock/ipc";
import { isWeb } from "@thock/ipc/platform";
import { artifactPublishEntries } from "@thock/files/features/files/artifact-publish-entry";
import { canOpenInBrowser } from "@thock/files/features/files/editor-view-mode";
import { joinPath, useFilesStore } from "@thock/files/features/files/store";

export interface ChangesFileMenuState {
  x: number;
  y: number;
  /** Repo-relative path as listed by `git status`. */
  path: string;
  /** Absolute path, resolved against the repository the row belonged to
   *  when the menu opened — a later repo switch cannot retarget it. */
  absolutePath: string;
  /** Deleted rows have nothing on disk to open, show or reveal. */
  deleted: boolean;
}

export type ChangesFileMenuOpener = (event: MouseEvent<HTMLElement>, entry: GitFileEntry) => void;

/** Menu state for changes-panel file rows. `openMenu` is stable so the
 *  memoized rows do not re-render when the panel does; hiding the panel
 *  drops an open menu instead of resurrecting it on the next show. */
export function useChangesFileMenu(repoPath: string, visible: boolean) {
  const [menu, setMenu] = useState<ChangesFileMenuState | null>(null);
  useEffect(() => {
    if (!visible) setMenu(null);
  }, [visible]);
  const openMenu = useCallback<ChangesFileMenuOpener>(
    (event, entry) => {
      event.preventDefault();
      setMenu({
        x: event.clientX,
        y: event.clientY,
        path: entry.path,
        absolutePath: joinPath(repoPath, entry.path),
        deleted: entry.status === "deleted",
      });
    },
    [repoPath],
  );
  const closeMenu = useCallback(() => setMenu(null), []);
  return { menu, openMenu, closeMenu };
}

/**
 * Right-click menu for a changes-panel file row: the read-only file actions
 * of the file tree menu, plus "Open in browser" for HTML on desktop. Native
 * failures go through `run`, the panel's header error surface.
 */
export function ChangesFileContextMenu({
  menu,
  run,
  onHistory,
  onClose,
}: {
  menu: ChangesFileMenuState;
  run: (key: string, action: () => Promise<unknown>) => void;
  /** The commits that changed the file. */
  onHistory?: (path: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const path = menu.absolutePath;

  const isMac = navigator.platform.includes("Mac");
  const isWindows = navigator.platform.includes("Win");
  const revealLabel = isMac
    ? t("files.revealInFinder")
    : isWindows
      ? t("files.revealInExplorer")
      : t("files.revealInFileManager");

  const entries: ContextMenuEntry[] = [
    {
      id: "open-file",
      label: t("files.openFile"),
      icon: <FileText className="size-4" aria-hidden />,
      disabled: menu.deleted,
      onSelect: () => void useFilesStore.getState().openFile(path),
    },
    ...(canOpenInBrowser(path, !isWeb)
      ? [
          {
            id: "open-in-browser",
            label: t("files.openInBrowser"),
            icon: <Globe className="size-4" aria-hidden />,
            disabled: menu.deleted,
            onSelect: () => run("open-in-browser", () => ipc.openInBrowser(path)),
          },
        ]
      : []),
    ...(onHistory ? [{ id: "history", label: t("gitPanel.fileHistory"), icon: <History className="size-4" aria-hidden />, onSelect: () => onHistory(menu.path) }] : []),
    ...artifactPublishEntries(path, t, { disabled: menu.deleted }),
    {
      id: "copy-path",
      label: t("files.copyPath"),
      icon: <Link className="size-4" aria-hidden />,
      onSelect: () =>
        run("copy-path", async () => {
          if (!(await copyText(path))) {
            throw new Error(t("files.opFailed", { message: t("files.copyPath") }));
          }
        }),
    },
    {
      id: "reveal",
      label: revealLabel,
      icon: <FolderOpen className="size-4" aria-hidden />,
      disabled: menu.deleted,
      onSelect: () => run("reveal", () => ipc.revealInFileManager(path)),
    },
  ];

  return (
    <ContextMenu x={menu.x} y={menu.y} ariaLabel={menu.path} entries={entries} onClose={onClose} />
  );
}
