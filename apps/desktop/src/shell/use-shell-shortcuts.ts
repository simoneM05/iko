import { useEffect, useRef } from "react";
import type { AiChatRepo, AiChatRepoSection } from "@thock/chat/components/application/ai-chat/sidebar-types";
import { registerShortcutHandler, runShortcutAction } from "@thock/workbench/features/shortcuts/runtime";
import { changeZoom, readZoomPct, ZOOM_STEP } from "@thock/ipc/zoom";
import type { PaneId } from "./layout-state";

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
 * pane, conversation cycling, zoom (it lived in the old status bar) and the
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
    const cycle = (step: 1 | -1) => () => {
      const { sections, activeThreadId, onSelectConversation } = latest.current;
      const next = adjacentConversation(conversationIds(sections), activeThreadId, step);
      if (next && next !== activeThreadId) onSelectConversation(next);
    };
    const offs = [
      registerShortcutHandler("toggleChanges", () => latest.current.onTogglePane("changes")),
      registerShortcutHandler("nextConversation", cycle(1)),
      registerShortcutHandler("previousConversation", cycle(-1)),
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
