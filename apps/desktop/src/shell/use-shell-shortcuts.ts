import { useEffect, useRef } from "react";
import type { AiChatRepo, AiChatRepoSection } from "@thock/chat/components/application/ai-chat/sidebar-types";
import { registerShortcutHandler, runShortcutAction } from "@thock/workbench/features/shortcuts/runtime";
import { changeZoom, readZoomPct, ZOOM_STEP } from "@thock/ipc/zoom";
import type { PaneId } from "./layout-state";
import { useSplitStore } from "@thock/chat/features/chat/split/store";
import { registerKeydownHandler } from "@thock/workbench/features/shortcuts/dispatcher";

/** 1…9 from the physical digit row (event.code, so Alt on macOS, which types symbols, still works). */
export function digitOf(event: Pick<KeyboardEvent, "code">): number | null {
  const match = /^(?:Digit|Numpad)([1-9])$/.exec(event.code ?? "");
  return match ? Number(match[1]) : null;
}

/** Conversation ids in sidebar order (projects, then their worktrees). */
export function conversationIds(sections: AiChatRepoSection[]): string[] {
  const out: string[] = [];
  const visit = (repo: AiChatRepo) => {
    for (const thread of repo.threads) if (thread.id) out.push(thread.id);
    repo.worktrees?.forEach(visit);
  };
  sections.forEach((section) => section.repos.forEach(visit));
  return out;
}

/** The conversation `step` places away from `activeId`, wrapping around the
 *  list. With no active conversation (or one not in the list) the first step
 *  forward lands on the first one and backward on the last. */
export function adjacentConversation(ids: string[], activeId: string | null, step: 1 | -1): string | null {
  if (ids.length === 0) return null;
  const at = activeId ? ids.indexOf(activeId) : -1;
  if (at === -1) return step === 1 ? ids[0]! : ids[ids.length - 1]!;
  return ids[(at + step + ids.length) % ids.length]!;
}

/**
 * Shortcut handlers the new shell owns (ticket #34). The classic page
 * registers its own; this one fills what the shell had dropped: the changes
 * pane, tabs and panes (#84), zoom (it lived in the old status bar) and the
 * sidebar-search key, which here opens the palette (search lives there).
 */
export function useShellShortcuts(input: {
  sections: AiChatRepoSection[];
  activeThreadId: string | null;
  onSelectConversation: (id: string) => void;
  onTogglePane: (id: PaneId) => void;
}) {
  // Handlers register once; they read the latest state through the ref.
  const latest = useRef(input);
  latest.current = input;

  useEffect(() => {
    const panes = () => useSplitStore.getState();
    const offs = [
      registerShortcutHandler("toggleChanges", () => latest.current.onTogglePane("changes")),
      // Ctrl+Tab / Ctrl+Shift+Tab walk tabs by last use: TabSwitcher owns them.
      registerShortcutHandler("nextTabByPosition", () => panes().stepPosition(1)),
      registerShortcutHandler("previousTabByPosition", () => panes().stepPosition(-1)),
      registerShortcutHandler("splitRight", () => {
        const { activePaneId, splitPane } = panes();
        if (activePaneId) splitPane(activePaneId, "row");
      }),
      registerShortcutHandler("moveTabLeft", () => panes().moveToSide("left")),
      registerShortcutHandler("moveTabRight", () => panes().moveToSide("right")),
      registerShortcutHandler("moveTabUp", () => panes().moveToSide("top")),
      registerShortcutHandler("moveTabDown", () => panes().moveToSide("bottom")),
      // Alt+1…9 = tab N of the active pane (9 = last), Ctrl+1…9 = pane N. Fixed digit families (#84):
      // the shortcut table has one binding per action, these are nine each.
      registerKeydownHandler((event) => {
        const n = digitOf(event);
        if (n === null || event.shiftKey || event.repeat) return;
        const primary = event.ctrlKey || event.metaKey;
        if (event.altKey && !primary) {
          event.preventDefault();
          panes().activateIndex(n);
        } else if (primary && !event.altKey && !(event.ctrlKey && event.metaKey)) {
          event.preventDefault();
          panes().activatePaneIndex(n);
        }
      }),
      registerShortcutHandler("sidebarSearch", () => {
        runShortcutAction("commandPalette");
      }),
      registerShortcutHandler("zoomIn", () => changeZoom(readZoomPct() + ZOOM_STEP)),
      registerShortcutHandler("zoomOut", () => changeZoom(readZoomPct() - ZOOM_STEP)),
      registerShortcutHandler("zoomReset", () => changeZoom(100)),
    ];
    return () => offs.forEach((off) => off());
  }, []);
}
