import { useMemo } from "react";
import { useFilesStore } from "@thock/files/features/files/store";
import { resolveFilePath } from "@thock/ipc/fileLinks";
import { resolveChatFileLink } from "@thock/files/features/files/file-link-resolution";
import { sessionKey, workbenchSession } from "@thock/workbench/session";
import { isArtifactPage, useArtifacts } from "./artifact-panel/store";

/**
 * Open a path the transcript names (a file chip, a markdown file link) in the
 * center editor, or an HTML page in the artifact panel. Async on purpose: a path that only exists nested below the
 * workspace root (outer folder opened as workspace) is found through the index
 * fallback instead of dead-ending in a not-found tab.
 *
 * Resolution can reject only by returning null, so an unresolvable path is a
 * silent no-op — the same contract the markdown links already rely on.
 */
export function openChatFilePath(rawPath: string, workspacePath: string): void {
  void resolveChatFileLink(rawPath, workspacePath).then((path) => {
    if (!path) return;
    // An HTML page opens beside the chat, rendered without scripts; its
    // source is one click away in the panel.
    const { active } = workbenchSession();
    if (active && isArtifactPage(path)) {
      const key = sessionKey(active.engine, active.sessionId, active.workspacePath);
      void useArtifacts.getState().open(key, path, active.workspacePath);
      return;
    }
    void useFilesStore.getState().openFile(path);
  });
}

/** Opener bound to one session workspace, handed down to the tool chips. */
export interface ChatFileOpener {
  /** False for paths the resolver rejects outright (`~/`, `../`): a chip for
   *  them would be a button that never opens anything. */
  canOpen: (rawPath: string) => boolean;
  open: (rawPath: string) => void;
}

/** Null without a workspace root: a relative tool path has nothing to anchor
 *  on, and an affordance that always no-ops is worse than no affordance.
 *  Memoized on the root — the opener reaches memoized tool rows, and a fresh
 *  object per render would re-render every settled row on each stream flush. */
export function useChatFileOpener(workspacePath: string): ChatFileOpener | null {
  const root = workspacePath.trim();
  return useMemo(
    () =>
      root
        ? {
            canOpen: (rawPath: string) => resolveFilePath(rawPath, root) !== null,
            open: (rawPath: string) => openChatFilePath(rawPath, root),
          }
        : null,
    [root],
  );
}
