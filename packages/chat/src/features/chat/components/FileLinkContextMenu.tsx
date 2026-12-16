import { useTranslation } from "react-i18next";
import FileText from "lucide-react/dist/esm/icons/file-text";
import FolderOpen from "lucide-react/dist/esm/icons/folder-open";
import Globe from "lucide-react/dist/esm/icons/globe";
import Link2 from "lucide-react/dist/esm/icons/link-2";
import { ContextMenu, type ContextMenuEntry } from "@thock/ui/components/context-menu";
import { copyText } from "@thock/ipc/clipboard";
import { ipc } from "@thock/ipc";
import { isWeb } from "@thock/ipc/platform";
import { artifactPublishEntries } from "@thock/files/features/files/artifact-publish-entry";
import { canOpenInBrowser } from "@thock/files/features/files/editor-view-mode";
import { useFilesStore } from "@thock/files/features/files/store";
import { resolveChatFileLink } from "@thock/files/features/files/file-link-resolution";
import {
  OPEN_APP_ICONS,
  OPEN_APP_TARGETS,
  openPathInTarget,
  readSelectedOpenAppId,
} from "@thock/terminal/features/open-app/open-app";

export interface FileLinkMenuState {
  x: number;
  y: number;
  /** Path as written in the message (may be workspace-relative). */
  path: string;
  /** Absolute path, or null when unresolvable (`~/`, `../`, empty). */
  resolvedPath: string | null;
  /** Session workspace root — anchors the async existence/index fallback
   *  (see resolveChatFileLink). */
  workspacePath: string;
}

/**
 * Right-click menu for chat file links (the green dotted-underline paths in
 * markdown). Chrome (portal anchoring, viewport clamping, Escape/outside
 * dismissal) comes from the shared ContextMenu; this component only owns the
 * file-link entry list:
 *
 * - Open file → center-area editor tab (same as left-click)
 * - Open in browser → default web browser; HTML links on desktop only, the
 *   same gate the file tree and changes panel menus use
 * - Open in <app> → the header's selected "open with" target (VS Code,
 *   Cursor, IDEA); when that target is the file manager this entry *is* the
 *   reveal action, matching the reference app
 * - Reveal in Finder/Explorer → OS file manager
 * - Copy link → file:// URL for absolute paths, raw path otherwise
 *
 * Failures are silent (console only), mirroring HeaderOpenActions: a missing
 * editor binary isn't worth an error surface in the chat timeline.
 */
export function FileLinkContextMenu({
  menu,
  onClose,
}: {
  menu: FileLinkMenuState;
  onClose: () => void;
}) {
  const { t } = useTranslation();

  const target =
    OPEN_APP_TARGETS.find((candidate) => candidate.id === readSelectedOpenAppId()) ??
    OPEN_APP_TARGETS[0];

  const isMac = navigator.platform.includes("Mac");
  const isWindows = navigator.platform.includes("Win");
  const revealLabel = isMac
    ? t("files.revealInFinder")
    : isWindows
      ? t("files.revealInExplorer")
      : t("files.revealInFileManager");

  const resolved = menu.resolvedPath;
  // Gate on the resolved path when there is one: a message may write
  // `page.html:12` and resolveFilePath strips the source location before the
  // extension check. With no resolution the entry stays visible-but-disabled,
  // like Open file / Reveal in Finder.
  const canBrowse = canOpenInBrowser(resolved ?? menu.path, !isWeb);
  // The sync `resolved` gates an entry (instant feedback); the async resolver
  // upgrades it to the path actually on disk before the action runs — a link
  // whose file sits nested below the workspace root would otherwise open
  // nothing. Resolving can reject only by returning null, so `act` is total.
  const act = (run: (path: string) => void) => {
    void resolveChatFileLink(menu.path, menu.workspacePath).then((path) => {
      if (path) run(path);
    });
  };
  const revealEntry: ContextMenuEntry = {
    id: "reveal",
    label: revealLabel,
    icon: <FolderOpen className="size-4" aria-hidden />,
    disabled: !resolved,
    onSelect: () =>
      act((path) => {
        void ipc.revealInFileManager(path).catch(() => {});
      }),
  };

  const entries: ContextMenuEntry[] = [
    {
      id: "open-file",
      label: t("files.openFile"),
      icon: <FileText className="size-4" aria-hidden />,
      disabled: !resolved,
      onSelect: () =>
        act((path) => {
          void useFilesStore.getState().openFile(path);
        }),
    },
    // Silent on failure like the other entries here: the backend re-validates
    // the (canonical) file, and the chat timeline has no per-action error row.
    ...(canBrowse
      ? [
          {
            id: "open-in-browser",
            label: t("files.openInBrowser"),
            icon: <Globe className="size-4" aria-hidden />,
            disabled: !resolved,
            onSelect: () =>
              act((path) => {
                void ipc.openInBrowser(path).catch(() => {});
              }),
          },
        ]
      : []),
    ...artifactPublishEntries(resolved ?? menu.path, t, { disabled: !resolved, run: act }),
    target.kind === "finder"
      ? revealEntry
      : {
          id: "open-in-app",
          label: t("files.openInApp", { app: target.label }),
          icon: <img src={OPEN_APP_ICONS[target.id]} alt="" className="size-4 rounded-[3px]" />,
          disabled: !resolved,
          onSelect: () =>
            act((path) => {
              void openPathInTarget(path, target).catch(() => {});
            }),
        },
    ...(target.kind === "finder" ? [] : [revealEntry]),
    {
      id: "copy-link",
      label: t("files.copyLink"),
      icon: <Link2 className="size-4" aria-hidden />,
      onSelect: () =>
        act((path) => {
          const link = path.startsWith("/") ? `file://${path}` : path;
          void copyText(link);
        }),
    },
  ];

  return (
    <ContextMenu
      x={menu.x}
      y={menu.y}
      ariaLabel={menu.path}
      entries={entries}
      onClose={onClose}
    />
  );
}
