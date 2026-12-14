import { create } from "zustand";
import { readStoredJson, writeStored } from "@thock/ipc/storage";
import { useChatStore } from "../store";
import { parseDraftSessionKey, sessionKey, type ActiveSession } from "../store/persistence";
import {
  findPane,
  listPanes,
  makeBranch,
  makePane,
  movePane,
  parsePersistedLayout,
  removePane,
  setBranchRatio,
  solePane,
  SOLO_PANE_ID,
  splitPaneWith,
  swapPaneSessions,
  updatePaneSession,
  type DropZone,
  type LayoutNode,
  type SplitDirection,
} from "./tree";

/**
 * Split layout of the center area: Trellis-style recursive splitting, one pane per session.
 *
 * Two invariants:
 * 1. While split (root not null), when a session's tab is closed/deleted, its pane disappears with it;
 * 2. when the global `active` (the chat highlighted in the tab strip) changes, it either focuses its own pane
 *    or lands in the focused pane (replacing its content). So "click a sidebar session" while split means
 *    "already in the split -> focus that pane; otherwise replace the focused pane".
 *
 * Empty panes (session = null) are allowed: a freshly split pane starts empty until something is dropped in or created.
 */

export const SPLIT_LAYOUT_KEY = "thock.splitLayout:v1";

interface SplitState {
  /** null = single-pane mode (follows the global active, rendered as the pane without a title bar). */
  root: LayoutNode | null;
  focusedPaneId: string | null;
}

interface SplitActions {
  /** Session dropped on a pane: center = drop in/move in, edge = split in that direction. */
  dropSession: (targetPaneId: string, zone: DropZone, session: ActiveSession) => void;
  /** Existing pane dragged: center = swap contents, edge = move next to the target pane. */
  dropPane: (sourcePaneId: string, targetPaneId: string, zone: DropZone) => void;
  /** Split off an empty pane (the pane title bar's "split right/down" buttons). */
  splitPane: (paneId: string, direction: SplitDirection) => void;
  closePane: (paneId: string) => void;
  focusPane: (paneId: string) => void;
  setRatio: (branchId: string, ratio: number) => void;
  /** Leave split mode, back to a single pane. */
  resetLayout: () => void;
}

export type SplitStore = SplitState & SplitActions;

function keyOf(session: ActiveSession | null | undefined): string | null {
  return session ? sessionKey(session.engine, session.sessionId, session.workspacePath) : null;
}

function paneHolding(root: LayoutNode | null, session: ActiveSession | null): string | null {
  if (!session) return null;
  const key = keyOf(session);
  return listPanes(root).find((pane) => keyOf(pane.session) === key)?.id ?? null;
}

/** Activate a session: clicking a pane, dropping a session and focus changes all go through here; the tab strip follows. */
function activateSession(session: ActiveSession | null | undefined): void {
  if (!session) return;
  const chat = useChatStore.getState();
  if (chat.active && keyOf(chat.active) === keyOf(session)) return;
  chat.focusTab(session.engine, session.sessionId, session.workspacePath);
}

function readPersisted(): SplitState {
  const stored = readStoredJson(SPLIT_LAYOUT_KEY, (raw) => parsePersistedLayout(raw));
  return stored
    ? { root: stored.root, focusedPaneId: stored.focusedPaneId }
    : { root: null, focusedPaneId: null };
}

function persist(state: SplitState): void {
  if (!state.root) {
    try {
      localStorage.removeItem(SPLIT_LAYOUT_KEY);
    } catch {
      // Same as writeStored: unavailable/full storage only affects persistence, not in-memory state.
    }
    return;
  }
  writeStored(
    SPLIT_LAYOUT_KEY,
    JSON.stringify({ root: state.root, focusedPaneId: state.focusedPaneId }),
  );
}

export const useSplitStore = create<SplitStore>((set, get) => {
  /** Single write entry point: only persists on a real change (divider drags call it at high frequency). */
  const commit = (next: Partial<SplitState>) => {
    const before = get();
    const root = next.root !== undefined ? next.root : before.root;
    const focusedPaneId =
      next.focusedPaneId !== undefined ? next.focusedPaneId : before.focusedPaneId;
    if (root === before.root && focusedPaneId === before.focusedPaneId) return;
    set({ root, focusedPaneId });
    persist({ root, focusedPaneId });
  };

  const focusHold = (paneId: string) => commit({ focusedPaneId: paneId });

  /** Once split, new panes must line up with the global active (see reconcileLayout). */
  return {
    ...readPersisted(),

    dropSession: (targetPaneId, zone, session) => {
      const { root } = get();
      const sessionKeyValue = keyOf(session);

      if (!root) {
        // Single-pane mode: center = switch straight to that session; edge = split with the current session as neighbor.
        if (zone === "center") {
          activateSession(session);
          return;
        }
        const active = useChatStore.getState().active;
        const sameActive = active ? keyOf(active) === sessionKeyValue : false;
        // The dragged session is the one already shown: split off an empty pane instead of duplicating the same chat.
        const droppedPane = makePane(sameActive ? null : session);
        const soloPane = makePane(active ?? null);
        const direction: SplitDirection = zone === "left" || zone === "right" ? "row" : "col";
        const first = zone === "left" || zone === "top" ? droppedPane : soloPane;
        const second = zone === "left" || zone === "top" ? soloPane : droppedPane;
        commit({ root: makeBranch(direction, first, second), focusedPaneId: droppedPane.id });
        if (!sameActive) activateSession(session);
        return;
      }

      const sourcePaneId = paneHolding(root, session);
      if (zone === "center") {
        let nextRoot = updatePaneSession(root, targetPaneId, session);
        // The session was in another pane: take it out of that pane (move, not copy).
        if (sourcePaneId && sourcePaneId !== targetPaneId) {
          nextRoot = updatePaneSession(nextRoot, sourcePaneId, null);
        }
        commit({ root: nextRoot, focusedPaneId: targetPaneId });
        activateSession(session);
        return;
      }

      const direction: SplitDirection = zone === "left" || zone === "right" ? "row" : "col";
      const position = zone === "left" || zone === "top" ? "before" : "after";
      if (sourcePaneId) {
        // Already in some pane: move the whole pane over (dropping a pane on its own edge is a no-op).
        if (sourcePaneId === targetPaneId) {
          focusHold(targetPaneId);
          return;
        }
        const moved = movePane(root, sourcePaneId, targetPaneId, zone);
        commit({ root: moved, focusedPaneId: sourcePaneId });
        activateSession(session);
        return;
      }
      const pane = makePane(session);
      commit({
        root: splitPaneWith(root, targetPaneId, position, direction, pane),
        focusedPaneId: pane.id,
      });
      activateSession(session);
    },

    dropPane: (sourcePaneId, targetPaneId, zone) => {
      const { root } = get();
      if (!root || sourcePaneId === targetPaneId) return;
      if (zone === "center") {
        commit({ root: swapPaneSessions(root, sourcePaneId, targetPaneId), focusedPaneId: sourcePaneId });
        return;
      }
      const moved = movePane(root, sourcePaneId, targetPaneId, zone);
      if (moved === root) return;
      commit({ root: moved, focusedPaneId: sourcePaneId });
      activateSession(findPane(moved, sourcePaneId)?.session ?? null);
    },

    splitPane: (paneId, direction) => {
      const { root } = get();
      if (!root) {
        // Single pane: split left/right or top/bottom around the current session; the new pane stays empty waiting for a drop (on the right/bottom).
        const active = useChatStore.getState().active;
        const soloPane = makePane(active ?? null);
        const emptyPane = makePane(null);
        commit({
          root: makeBranch(direction, soloPane, emptyPane),
          focusedPaneId: emptyPane.id,
        });
        return;
      }
      const pane = makePane(null);
      const next = splitPaneWith(root, paneId, "after", direction, pane);
      // The target pane is no longer in the tree (stale reference): don't make an id that belongs to no pane the focused one.
      if (next === root) return;
      commit({ root: next, focusedPaneId: pane.id });
    },

    closePane: (paneId) => {
      const { root, focusedPaneId } = get();
      if (!root) return;
      const rest = removePane(root, paneId);
      if (solePane(rest)) {
        // Only one pane left: back to single-pane mode (the session stays in its tab, it is not closed).
        commit({ root: null, focusedPaneId: null });
        return;
      }
      const panes = listPanes(rest);
      const focused = panes.some((pane) => pane.id === focusedPaneId)
        ? focusedPaneId
        : (panes[0]?.id ?? null);
      commit({ root: rest, focusedPaneId: focused });
    },

    focusPane: (paneId) => {
      const { root } = get();
      const pane = findPane(root, paneId);
      if (!pane) return;
      focusHold(paneId);
      activateSession(pane.session);
    },

    setRatio: (branchId, ratio) => {
      const { root } = get();
      if (!root) return;
      const next = setBranchRatio(root, branchId, ratio);
      if (next === root) return;
      commit({ root: next });
    },

    resetLayout: () => {
      if (!get().root) return;
      commit({ root: null, focusedPaneId: null });
    },
  };
});

/* ------------------------------------------------------------------ */
/* Sync with the chat store                                           */
/* ------------------------------------------------------------------ */

export interface ReconcileInput {
  root: LayoutNode | null;
  focusedPaneId: string | null;
  lastActiveKey: string | null;
  lastOpenTabs?: ActiveSession[] | null;
}

export interface ReconcileResult {
  root: LayoutNode | null;
  focusedPaneId: string | null;
  lastActiveKey: string | null;
}

/** Drafts replaced in place (background panes included) keep their pane. Closing shortens the list, so the
 * old tab right after it must not be taken for a promoted draft; same when an engine switch merges into an existing draft. */
function draftReplacement(
  draft: ActiveSession,
  input: ReconcileInput,
  openTabs: ActiveSession[],
): ActiveSession | undefined {
  const before = input.lastOpenTabs;
  if (!before || before.length !== openTabs.length) return;
  const index = before.findIndex(tab => keyOf(tab) === keyOf(draft));
  const candidate = openTabs[index];
  if (!candidate || candidate.workspacePath !== draft.workspacePath) return;
  if (candidate.sessionId !== null && candidate.engine !== draft.engine) return;
  if (before.some(tab => keyOf(tab) === keyOf(candidate))) return;
  if (!paneHolding(input.root, candidate)) return candidate;
}

/**
 * Align the split layout with what the chat store says:
 * - a session whose tab is gone loses its pane (closing a tab = leaving a pane, the session is not closed on top of that);
 * - the active session changed: focus its pane; if it is in no pane, it lands in the focused pane;
 * - when a draft is promoted (sessionId goes from null to a real id), its pane switches to the new record;
 * - with only one pane left, back to single-pane mode.
 */
export function reconcileLayout(
  input: ReconcileInput,
  chat: { active: ActiveSession | null; openTabs: ActiveSession[] },
): ReconcileResult {
  const activeKey = keyOf(chat.active);
  if (!input.root) {
    return { root: null, focusedPaneId: null, lastActiveKey: activeKey };
  }
  const tabs = new Map(chat.openTabs.map(tab => [keyOf(tab), tab]));
  // Closing a tab removes it from openTabs first, then activates a neighbor; onSession is the opposite: it gives active
  // the native id first, then updates the tabs. A snapshot between two synchronous writes can't decide whether a pane stays.
  if (activeKey && !tabs.has(activeKey)) return input;
  if (chat.active) tabs.set(activeKey, chat.active);

  let root: LayoutNode | null = input.root;
  for (const pane of listPanes(root)) {
    const session = pane.session;
    if (!session) continue;
    const tab = tabs.get(keyOf(session)) ??
      (session.sessionId === null ? draftReplacement(session, input, chat.openTabs) : undefined);
    if (tab) {
      // Native sessions match by engine and id, so the pane follows when a scan corrects the workspace path.
      if (tab !== session) root = updatePaneSession(root, pane.id, tab);
    } else {
      root = removePane(root, pane.id);
      if (!root) return { root: null, focusedPaneId: null, lastActiveKey: activeKey };
    }
  }
  if (solePane(root)) {
    return { root: null, focusedPaneId: null, lastActiveKey: activeKey };
  }
  const panes = listPanes(root);
  let focused = panes.find(pane => pane.id === input.focusedPaneId) ?? panes[0];
  if (chat.active && activeKey !== input.lastActiveKey) {
    focused = panes.find(pane => keyOf(pane.session) === activeKey) ?? focused;
    root = updatePaneSession(root, focused.id, chat.active);
  }
  return { root, focusedPaneId: focused.id, lastActiveKey: activeKey };
}

/** Id of the pane holding the session; null when not split or not in the split. */
export function paneIdForSession(session: ActiveSession | null): string | null {
  return paneHolding(useSplitStore.getState().root, session);
}

/** Sidebar row id (`engine/sessionId`, or a pending tab's `new:engine:path`)
 *  → a draggable/droppable session; null when not found (no drag entry point). */
export function sessionFromThreadId(threadId: string | undefined): ActiveSession | null {
  if (!threadId) return null;
  if (threadId.startsWith("new:")) {
    const draft = parseDraftSessionKey(threadId);
    return draft
      ? { engine: draft.engine, sessionId: null, workspacePath: draft.workspacePath }
      : null;
  }
  const slash = threadId.indexOf("/");
  if (slash <= 0) return null;
  const engine = threadId.slice(0, slash);
  const sessionId = threadId.slice(slash + 1);
  const chat = useChatStore.getState();
  const tab = chat.openTabs.find((t) => t.engine === engine && t.sessionId === sessionId);
  if (tab) return tab;
  const meta = chat.sessions.find((s) => s.engine === engine && s.sessionId === sessionId);
  return meta ? { engine, sessionId, workspacePath: meta.workspacePath } : null;
}

/** "Open in a split to the right/below" entry points: same as dragging the session onto that edge of the focused pane. */
export function openSessionBeside(session: ActiveSession, zone: "left" | "right" | "top" | "bottom"): void {
  const { root, focusedPaneId } = useSplitStore.getState();
  const target = root
    ? (focusedPaneId ?? listPanes(root)[0]?.id ?? SOLO_PANE_ID)
    : SOLO_PANE_ID;
  useSplitStore.getState().dropSession(target, zone, session);
}

let installed = false;
let lastActive: ActiveSession | null = null;
let lastOpenTabs: ActiveSession[] | null = null;
let lastActiveKey: string | null = null;

/** Subscribe to the chat store and keep the split layout on the two invariants above. Idempotent. */
export function installSplitSync(): void {
  if (installed) return;
  installed = true;
  const sync = () => {
    const chat = useChatStore.getState();
    if (chat.active === lastActive && chat.openTabs === lastOpenTabs) return;
    // init marks initialized right away, but restoredTabs is published only after IPC (a
    // new array even when empty). The initial placeholder array must not clear a split restored from disk.
    if (!chat.active && chat.openTabs === useChatStore.getInitialState().openTabs) return;
    const previousTabs = lastOpenTabs;
    lastActive = chat.active;
    lastOpenTabs = chat.openTabs;
    const before = useSplitStore.getState();
    const next = reconcileLayout(
      { root: before.root, focusedPaneId: before.focusedPaneId, lastActiveKey, lastOpenTabs: previousTabs },
      chat,
    );
    lastActiveKey = next.lastActiveKey;
    if (next.root === before.root && next.focusedPaneId === before.focusedPaneId) return;
    useSplitStore.setState({ root: next.root, focusedPaneId: next.focusedPaneId });
    persist({ root: next.root, focusedPaneId: next.focusedPaneId });
  };
  // First alignment: treat lastActiveKey as "changed" so the restored layout focuses the current session.
  lastActive = null;
  lastOpenTabs = null;
  lastActiveKey = null;
  useChatStore.subscribe(sync);
  sync();
}
