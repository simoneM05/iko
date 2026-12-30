import { create } from "zustand";
import { readStoredJson, writeStored } from "@thock/ipc/storage";
import { isSheet } from "@thock/files/features/files/blank-sheet";
import { useFilesStore } from "@thock/files/features/files/store";
import { terminalBusy } from "@thock/terminal/features/terminal/blocks/session";
import { useTerminalStore } from "@thock/terminal/features/terminal/store";
import { registerCenterSurface } from "@thock/workbench/features/chat/center-surfaces";
import { useChatStore } from "../store";
import { parseDraftSessionKey, sessionKey, type ActiveSession } from "../store/persistence";
import { setWatchedPredicate } from "../store/watched";
import { ownerWorkspacePath } from "../session-owner";
import { isSingleUse, setSingleUse } from "../single-use";
import { rememberCleared } from "../cleared-chats";
import { resolveLaunchModel, resolveSessionEffort, resolveSessionProvider } from "../store/stream";
import { reportActionError } from "@thock/workbench/session";
import i18n from "@thock/i18n";
import type { EffortLevel } from "../../../components/application/ai-chat/cli-menu";
import * as P from "./panes";
import {
  LEGACY_SPLIT_LAYOUT_KEY,
  migrateV1Layout,
  parseSavedLayout,
  serializeLayout,
  SPLIT_LAYOUT_KEY,
} from "./persist";
import {
  activeItem,
  canSplitPane,
  chatItem,
  fileItem,
  findPane,
  FILE_KEY_PREFIX,
  itemKey,
  lastSessionOf,
  listPanes,
  setBranchRatio,
  SOLO_PANE_ID,
  terminalItem,
  TERMINAL_KEY_PREFIX,
  type DropZone,
  type LayoutNode,
  type SplitDirection,
  type TabItem,
} from "./tree";

export { SPLIT_LAYOUT_KEY };

/**
 * Panes and tabs of the chat area (#84). The pure rules live in `panes.ts`;
 * this store holds the layout, saves it, and keeps it in step with the
 * stores that own what a tab shows:
 *
 * - the chat store owns which conversations are open (`openTabs`) and the
 *   active one (`active`). Every open conversation has exactly one tab; a tab
 *   taken out of the layout is closed there (closing never stops a running
 *   response, `store/tabs.ts`), and showing a conversation tab activates it;
 * - the files store owns open files (`openFiles`, `activeFilePath`), in the
 *   new window only (`installSplitSync({ files: true })`): the classic page
 *   still shows files over the whole chat area;
 * - the terminal store owns the terminals moved here from their panel
 *   (`mainTabs`), in the new window only: one always opens in a tab of its own,
 *   and closing its tab ends it, asking first while a command runs.
 *
 * Changes made elsewhere (the sidebar selects a conversation, the Files panel
 * opens a file, a draft gets its real id, a conversation is deleted) reach the
 * layout through `reconcile`. An item that appears without a tab opens by the
 * mode its entry point asked for (`setNextOpenMode`), else by default: a new
 * conversation in a new tab, anything else in place of the active tab.
 */

export interface SplitState extends P.Layout {
  /** Pixel size of the pane area, measured by the view; null until measured. */
  viewport: { w: number; h: number } | null;
  /** Key of a terminal asked to close while a command runs in it: the view asks the user. */
  closeAsk: string | null;
  /** Keys of single-use conversations asked to close: the view warns that they will be lost. */
  discardAsk: readonly string[];
  /** Conversation a `/clear` would take something from (a reply being
   *  written, waiting messages, a single-use chat): the view asks first. */
  clearAsk: ActiveSession | null;
}

/** A guard the shell installs: return false to keep a tab open (a file with unsaved edits asks first). */
export type CloseGuard = (item: TabItem) => boolean;

interface SplitActions {
  openItem: (item: TabItem, mode: P.OpenMode) => void;
  activateTab: (key: string) => void;
  focusPane: (paneId: string) => void;
  closeTab: (key: string) => void;
  /** The user's answer to `closeAsk`. */
  answerClose: (close: boolean) => void;
  /** The user's answer to `discardAsk`: leave them open, close and keep them, or close and delete them. */
  answerDiscard: (choice: "cancel" | "keep" | "delete") => Promise<void>;
  /** Another conversation in the tab of this one: same pane, same position, still pinned. */
  swapTab: (from: ActiveSession, to: ActiveSession) => void;
  /** `/clear`: an empty conversation takes the tab; the old one stays in the history. */
  clearChat: (session: ActiveSession) => void;
  /** The user's answer to `clearAsk`; "delete" only for a single-use chat. */
  answerClear: (choice: "cancel" | "clear" | "delete") => Promise<void>;
  closePane: (paneId: string) => void;
  closeOthers: (paneId: string, key: string) => void;
  setPinned: (key: string, pinned: boolean) => void;
  moveTab: (key: string, paneId: string, index: number) => void;
  dropItem: (item: TabItem, paneId: string, zone: DropZone) => void;
  /** The split button and Ctrl+\: a new pane on that side with a new conversation in the same project. */
  splitPane: (paneId: string, direction: SplitDirection) => void;
  setRatio: (branchId: string, ratio: number) => void;
  setViewport: (size: { w: number; h: number } | null) => void;
  stepPosition: (step: 1 | -1) => void;
  activateIndex: (n: number) => void;
  activatePaneIndex: (n: number) => void;
  moveToSide: (side: Exclude<DropZone, "center">) => void;
  /** Every tab back into one pane (classic tab strip "Unsplit"). */
  resetLayout: () => void;
}

export type SplitStore = SplitState & SplitActions;

function keyOf(session: ActiveSession | null | undefined): string | null {
  return session ? sessionKey(session.engine, session.sessionId, session.workspacePath) : null;
}

/* ------------------------------------------------------------------ */
/* Saving                                                              */
/* ------------------------------------------------------------------ */

function readSaved(): P.Layout {
  const saved = readStoredJson(SPLIT_LAYOUT_KEY, parseSavedLayout);
  if (saved) return saved;
  const legacy = readStoredJson(LEGACY_SPLIT_LAYOUT_KEY, migrateV1Layout);
  try {
    // Migrated once, or dropped when unreadable: v1 is never read again.
    localStorage.removeItem(LEGACY_SPLIT_LAYOUT_KEY);
  } catch {
    // Storage unavailable: nothing to clean.
  }
  if (legacy) save(legacy);
  return legacy ?? P.EMPTY_LAYOUT;
}

function save(layout: P.Layout): void {
  const text = serializeLayout(layout);
  if (text === null) {
    try {
      localStorage.removeItem(SPLIT_LAYOUT_KEY);
    } catch {
      // Same as writeStored: unavailable/full storage only affects saving, not the layout in memory.
    }
    return;
  }
  writeStored(SPLIT_LAYOUT_KEY, text);
}

/* ------------------------------------------------------------------ */
/* Sync state                                                          */
/* ------------------------------------------------------------------ */

let filesMode = false;
let defaultReplace = true;
let nextOpenMode: P.OpenMode | null = null;
let closeGuard: CloseGuard | null = null;
/** Set while this store writes to the chat/files stores, so their subscription does not read our own writes back. */
let applying = 0;
let lastActive: ActiveSession | null | undefined;
let lastOpenTabs: ActiveSession[] | null = null;
let lastActiveFile: string | null = null;
let lastOpenFiles: string[] | null = null;
let lastTerminals: Record<string, string> | null = null;

/** The next conversation or file that shows up without a tab opens this way (Ctrl+click = "tab", Ctrl+Alt+click = "beside"). */
export function setNextOpenMode(mode: P.OpenMode | null): void {
  nextOpenMode = mode;
}

export function setCloseGuard(guard: CloseGuard | null): () => void {
  closeGuard = guard;
  return () => {
    if (closeGuard === guard) closeGuard = null;
  };
}

function takeOpenMode(item: TabItem): P.OpenMode {
  const mode = nextOpenMode;
  nextOpenMode = null;
  if (mode) return mode;
  if (item.kind === "chat" && item.session.sessionId === null) return "tab";
  if (item.kind === "file" && isSheet(item.path)) return "tab";
  return defaultReplace ? "replace" : "tab";
}

function canSplitNow(root: LayoutNode, paneId: string, direction: SplitDirection): boolean {
  return canSplitPane(root, paneId, direction, useSplitStore.getState().viewport);
}

/** Something was asked in this conversation: closing it loses more than an empty tab. */
function started(session: ActiveSession): boolean {
  if (session.sessionId !== null) return true;
  return (useChatStore.getState().bySession[keyOf(session)!]?.messages.length ?? 0) > 0;
}

/** A new conversation that goes on with the same project, engine, model,
 *  effort and channel. */
function emptyLike(session: ActiveSession): ActiveSession {
  const { bySession, models, efforts, providers } = useChatStore.getState();
  const { engine, workspacePath } = session;
  const state = bySession[keyOf(session)!];
  return {
    engine,
    sessionId: null,
    workspacePath,
    model: resolveLaunchModel(session, state, models[engine]) || undefined,
    effort: resolveSessionEffort(session, state, efforts[engine]) as EffortLevel | undefined,
    provider: resolveSessionProvider(session, state, providers[engine]) || undefined,
  };
}

/** A dirty file is never replaced by a plain open: it would lose its edits.
 *  Nor is a single-use conversation: closing one is always the user's word. */
function safeMode(layout: P.Layout, mode: P.OpenMode): P.OpenMode {
  if (mode !== "replace") return mode;
  const pane = P.activePane(layout);
  if (!pane) return mode;
  const item = activeItem(pane);
  if (item.kind === "file" && useFilesStore.getState().dirtyPaths[item.path]) return "tab";
  if (item.kind === "chat" && isSingleUse(itemKey(item))) return "tab";
  return mode;
}

function snapshot(): void {
  const chat = useChatStore.getState();
  lastActive = chat.active;
  lastOpenTabs = chat.openTabs;
  if (filesMode) {
    const files = useFilesStore.getState();
    lastActiveFile = files.activeFilePath;
    lastOpenFiles = files.openFiles;
    lastTerminals = useTerminalStore.getState().mainTabs;
  }
}

function showChat(session: ActiveSession): void {
  const chat = useChatStore.getState();
  if (keyOf(chat.active) !== keyOf(session)) {
    chat.focusTab(session.engine, session.sessionId, session.workspacePath);
  }
}

/**
 * Write a new layout and carry it over to the chat and files stores: show the
 * active pane's tab there, close the removed items. Removed conversations are
 * closed after the new active one is set, so closing never picks a neighbour.
 */
function apply(next: P.Layout, removed: TabItem[] = []): void {
  const before = useSplitStore.getState();
  if (next.root !== before.root || next.activePaneId !== before.activePaneId) {
    useSplitStore.setState({ root: next.root, activePaneId: next.activePaneId });
    save(next);
  }
  applying += 1;
  try {
    const pane = P.activePane(next);
    const shown = pane ? activeItem(pane) : null;
    if (shown?.kind === "chat") {
      showChat(shown.session);
      if (filesMode) useFilesStore.getState().clearActiveFile();
    } else if (shown?.kind === "file" && filesMode) {
      const files = useFilesStore.getState();
      if (!files.fileStates[shown.path]) void files.openFile(shown.path);
      else if (files.activeFilePath !== shown.path) files.activateFile(shown.path);
    } else if (shown?.kind === "terminal") {
      useFilesStore.getState().clearActiveFile();
    }
    for (const item of removed) {
      if (P.locate(next, itemKey(item))) continue;
      if (item.kind === "chat") {
        const { session } = item;
        const state = useChatStore.getState();
        if (state.openTabs.some((tab) => keyOf(tab) === itemKey(item))) {
          state.closeTab(session.engine, session.sessionId, session.workspacePath);
        }
      } else if (item.kind === "terminal") {
        useTerminalStore.getState().closeMain(item.id);
      } else if (filesMode) {
        useFilesStore.getState().closeFile(item.path);
      }
    }
    // Closing the active conversation lets the chat store pick a neighbour: put back the one on screen.
    if (shown?.kind === "chat") showChat(shown.session);
    const chat = useChatStore.getState();
    if (!next.root && chat.active) {
      // Nothing left on screen: no conversation stays active behind it.
      chat.closeTab(chat.active.engine, chat.active.sessionId, chat.active.workspacePath);
    }
  } finally {
    applying -= 1;
    snapshot();
  }
}

/* ------------------------------------------------------------------ */
/* Store                                                               */
/* ------------------------------------------------------------------ */

function layoutOf(state: P.Layout): P.Layout {
  return { root: state.root, activePaneId: state.activePaneId };
}

/** Tabs the close guard lets go; the others stay. */
function closable(items: TabItem[]): TabItem[] {
  return items.filter((item) => {
    if (item.kind === "terminal" && terminalBusy(item.id)) {
      useSplitStore.setState({ closeAsk: itemKey(item) });
      return false;
    }
    if (item.kind === "chat" && isSingleUse(itemKey(item))) {
      const key = itemKey(item);
      if (started(item.session)) {
        useSplitStore.setState((s) => ({ discardAsk: s.discardAsk.includes(key) ? s.discardAsk : [...s.discardAsk, key] }));
        return false;
      }
      // Never used: the next new chat of the project starts as a normal one.
      setSingleUse(key, false);
    }
    return closeGuard?.(item) ?? true;
  });
}

export const useSplitStore = create<SplitStore>((set, get) => {
  const run = (change: P.LayoutChange) => apply(change.layout, change.removed);

  const clearNow = (session: ActiveSession, offerBack = true) => {
    const fresh = emptyLike(session);
    get().swapTab(session, fresh);
    if (offerBack) rememberCleared(keyOf(fresh)!, session);
  };

  return {
    ...readSaved(),
    viewport: null,
    closeAsk: null,
    discardAsk: [],
    clearAsk: null,

    openItem: (item, mode) => {
      const layout = layoutOf(get());
      run(P.open(layout, item, safeMode(layout, mode), canSplitNow));
    },

    activateTab: (key) => apply(P.activate(layoutOf(get()), key)),

    focusPane: (paneId) => apply(P.activatePane(layoutOf(get()), paneId)),

    closeTab: (key) => {
      const layout = layoutOf(get());
      const found = P.locate(layout, key);
      if (!found || closable([found.item]).length === 0) return;
      run(P.close(layout, key));
    },

    answerClose: (close) => {
      const key = get().closeAsk;
      set({ closeAsk: null });
      if (close && key) run(P.close(layoutOf(get()), key));
    },

    answerDiscard: async (choice) => {
      const keys = get().discardAsk;
      set({ discardAsk: [] });
      if (choice === "cancel") return;
      for (const key of keys) {
        const item = P.locate(layoutOf(get()), key)?.item;
        if (item?.kind !== "chat") continue;
        const { engine, sessionId } = item.session;
        const chat = useChatStore.getState();
        if (choice === "delete") {
          // Stopped first, or the agent would write the conversation again.
          if (chat.streamingByKey[key]) await chat.interrupt(item.session);
          if (sessionId !== null) {
            // Takes its tab with it. Refused, it says why and the tab stays.
            await chat.deleteSession(engine, sessionId);
            continue;
          }
        }
        setSingleUse(key, false);
        run(P.close(layoutOf(get()), key));
      }
    },

    swapTab: (from, to) => {
      const chat = useChatStore.getState();
      applying += 1;
      try {
        chat.replaceTab(from, to);
      } finally {
        applying -= 1;
      }
      const shown = useChatStore.getState().active;
      if (!shown || keyOf(shown) !== keyOf(to)) return;
      const item = chatItem(shown);
      const [oldKey, key] = [keyOf(from)!, keyOf(to)!];
      let layout = layoutOf(get());
      // Open elsewhere: it moves here.
      if (P.locate(layout, oldKey)) layout = P.rekey(P.close(layout, key).layout, oldKey, item);
      else layout = P.open(layout, item, "tab", canSplitNow).layout;
      apply(P.activate(layout, key));
    },

    clearChat: (session) => {
      const key = keyOf(session)!;
      if (!started(session)) return;
      const chat = useChatStore.getState();
      if (session.sessionId === null && !chat.streamingByKey[key]) {
        // The first message never got through: nothing is stored to go back to.
        useChatStore.setState(({ bySession: { [key]: _gone, ...bySession } }) => ({ bySession }));
        return;
      }
      if (session.sessionId === null || started(emptyLike(session))) {
        // One conversation a project can be without an id: that one is still taking it.
        reportActionError(i18n.t("chat.clear.starting"));
        return;
      }
      if (chat.streamingByKey[key] || chat.bySession[key]?.queue.length || isSingleUse(key)) set({ clearAsk: session });
      else clearNow(session);
    },

    answerClear: async (choice) => {
      const session = get().clearAsk;
      set({ clearAsk: null });
      if (choice === "cancel" || !session) return;
      const key = keyOf(session)!;
      const chat = useChatStore.getState();
      chat.clearQueue(key);
      if (chat.streamingByKey[key]) await chat.interrupt(session);
      if (choice === "delete") {
        clearNow(session, false);
        await chat.deleteSession(session.engine, session.sessionId!);
        return;
      }
      setSingleUse(key, false);
      clearNow(session);
    },

    closePane: (paneId) => {
      const layout = layoutOf(get());
      const pane = findPane(layout.root, paneId);
      if (!pane) return;
      const allowed = new Set(closable(pane.tabs));
      if (allowed.size === pane.tabs.length) {
        run(P.closePane(layout, paneId));
        return;
      }
      // A tab that asked to stay keeps the pane open; the others close.
      run(P.retain(layout, (item) => !allowed.has(item)));
    },

    closeOthers: (paneId, key) => {
      const layout = layoutOf(get());
      const preview = P.closeOthers(layout, paneId, key);
      const allowed = new Set(closable(preview.removed));
      if (allowed.size === preview.removed.length) {
        run(preview);
        return;
      }
      run(P.retain(layout, (item) => !allowed.has(item)));
    },

    setPinned: (key, pinned) => apply(P.setPinned(layoutOf(get()), key, pinned)),

    moveTab: (key, paneId, index) => apply(P.moveTab(layoutOf(get()), key, paneId, index)),

    dropItem: (item, paneId, zone) => {
      const layout = layoutOf(get());
      const target = paneId === SOLO_PANE_ID ? (layout.activePaneId ?? "") : paneId;
      run(P.place(layout, item, target, zone, canSplitNow));
    },

    splitPane: (paneId, direction) => {
      const layout = layoutOf(get());
      const pane = findPane(layout.root, paneId);
      if (!pane || !layout.root || !canSplitNow(layout.root, paneId, direction)) return;
      // A new pane needs a tab: a new conversation in the project of this pane's conversation.
      // A file pane uses the project that holds the file (or a conversation behind it).
      const shown = activeItem(pane);
      const chat = useChatStore.getState();
      const workspacePath =
        (shown.kind === "chat" ? shown.session.workspacePath : shown.kind === "terminal" ? shown.workspacePath : null) ??
        lastSessionOf(pane)?.workspacePath ??
        (shown.kind === "file" ? ownerWorkspacePath(shown.path, chat.workspaces.map((w) => w.path)) : null) ??
        chat.active?.workspacePath ??
        chat.workspaces[0]?.path;
      if (!workspacePath) return;
      const workspace = chat.workspaces.find((w) => w.path === workspacePath);
      const engine = (workspace && chat.workspaceDefaultEngines[workspace.id]) || chat.activeEngine;
      const draft: ActiveSession = { engine, sessionId: null, workspacePath };
      const existing = P.locate(layout, keyOf(draft)!);
      if (existing && existing.pane.id === paneId && existing.pane.tabs.length === 1) return;
      // The draft becomes the shown tab of the new pane; `apply` registers it in the chat store.
      run(P.split(layout, paneId, direction, chatItem(existing?.item.kind === "chat" ? existing.item.session : draft), canSplitNow));
    },

    setRatio: (branchId, ratio) => {
      const { root } = get();
      if (!root) return;
      const next = setBranchRatio(root, branchId, ratio);
      if (next === root) return;
      set({ root: next });
      save(layoutOf(get()));
    },

    setViewport: (size) => {
      const current = get().viewport;
      if (current?.w === size?.w && current?.h === size?.h) return;
      set({ viewport: size });
    },

    stepPosition: (step) => apply(P.stepByPosition(layoutOf(get()), step)),
    activateIndex: (n) => apply(P.activateIndex(layoutOf(get()), n)),
    activatePaneIndex: (n) => apply(P.activatePaneIndex(layoutOf(get()), n)),
    moveToSide: (side) => apply(P.moveToSide(layoutOf(get()), side, canSplitNow)),

    resetLayout: () => apply(P.mergeAll(layoutOf(get()))),
  };
});

/* ------------------------------------------------------------------ */
/* Reconcile with the chat and files stores                           */
/* ------------------------------------------------------------------ */

export interface ReconcileInput {
  layout: P.Layout;
  chat: { active: ActiveSession | null; openTabs: ActiveSession[] };
  /** null outside the new window: files are not tabs there. */
  files: { activeFilePath: string | null; openFiles: string[] } | null;
  /** Terminals of the main window, id → workspace; none outside the new window. */
  terminals?: Record<string, string>;
  previous: {
    /** undefined = first run: the active conversation counts as changed. */
    active: ActiveSession | null | undefined;
    openTabs: ActiveSession[] | null;
    activeFilePath: string | null;
    openFiles?: string[] | null;
  };
  /** How an item that shows up without a tab opens. */
  modeFor: (item: TabItem) => P.OpenMode;
  canSplit?: P.CanSplit;
}

/** A draft replaced in place (its first send got a real id): the tab follows it. Closing shortens the
 *  list, so the old tab right after it must not be taken for a promoted draft. */
function promotedDraft(
  draft: ActiveSession,
  previous: ActiveSession[] | null,
  openTabs: ActiveSession[],
  inLayout: (key: string) => boolean,
): ActiveSession | undefined {
  if (!previous || previous.length !== openTabs.length) return;
  const index = previous.findIndex((tab) => keyOf(tab) === keyOf(draft));
  const candidate = openTabs[index];
  if (!candidate || candidate.workspacePath !== draft.workspacePath) return;
  if (candidate.sessionId !== null && candidate.engine !== draft.engine) return;
  if (previous.some((tab) => keyOf(tab) === keyOf(candidate))) return;
  if (!inLayout(keyOf(candidate)!)) return candidate;
}

/** A file open under another path since the last look (renamed, moved, or a blank sheet that was saved):
 *  it keeps its place in the list. */
function renamedFile(path: string, previous: string[] | null | undefined, open: string[]): string | undefined {
  if (!previous || previous.length !== open.length) return;
  const candidate = open[previous.indexOf(path)];
  if (candidate !== undefined && !previous.includes(candidate)) return candidate;
}

/**
 * Bring the layout in line with what the chat (and files) store say, without
 * writing to them, except for the items it reports in `removed` (a tab
 * replaced by a plain open), which the caller closes.
 *
 * - a conversation whose tab the chat store closed loses its tab (a draft
 *   that got its real id keeps its tab under the new key);
 * - the active conversation changed: its tab is shown; with no tab it opens
 *   by `modeFor`;
 * - open conversations without a tab (restored lists, other entry points) join the active pane;
 * - files the same way, when `files` is given (one that changed path keeps its tab);
 * - a terminal that left the store loses its tab; a new one opens in its own.
 */
export function reconcile(input: ReconcileInput): P.LayoutChange {
  const { chat, files, terminals = {}, previous } = input;
  let layout = input.layout;
  const removed: TabItem[] = [];
  const activeKey = keyOf(chat.active);
  const tabs = new Map(chat.openTabs.map((tab) => [keyOf(tab)!, tab]));
  // Closing a tab removes it from openTabs first, then activates a neighbour; a snapshot between two
  // synchronous writes cannot decide whether a pane stays.
  if (activeKey && !tabs.has(activeKey)) return { layout, removed };
  if (chat.active && activeKey) tabs.set(activeKey, chat.active);

  for (const item of P.allItems(layout)) {
    if (item.kind !== "chat") continue;
    const key = itemKey(item);
    const tab = tabs.get(key);
    if (tab) {
      // Same key, fresher object (per-tab model or effort).
      if (tab !== item.session) layout = P.refreshItem(layout, chatItem(tab));
      continue;
    }
    const promoted =
      item.session.sessionId === null
        ? promotedDraft(item.session, previous.openTabs, chat.openTabs, (k) => P.locate(layout, k) !== null)
        : undefined;
    layout = promoted ? P.rekey(layout, key, chatItem(promoted)) : P.close(layout, key).layout;
  }

  if (files) {
    const open = new Set(files.openFiles);
    for (const item of P.allItems(layout)) {
      if (item.kind !== "file" || open.has(item.path)) continue;
      const now = renamedFile(item.path, previous.openFiles, files.openFiles);
      if (now !== undefined) layout = P.rekey(layout, itemKey(item), fileItem(now));
    }
    layout = P.retain(layout, (item) => item.kind !== "file" || open.has(item.path)).layout;
  } else {
    layout = P.retain(layout, (item) => item.kind !== "file").layout;
  }
  layout = P.retain(layout, (item) => item.kind !== "terminal" || terminals[item.id] !== undefined).layout;

  // A conversation and a file can both become active in one snapshot (startup, or two writes batched
  // together): the second never replaces a tab the first one just opened.
  const openedNow = new Set<string>();
  const openOrShow = (item: TabItem) => {
    const key = itemKey(item);
    if (P.locate(layout, key)) {
      layout = P.activate(layout, key);
      return;
    }
    let mode = input.modeFor(item);
    const shown = P.activeKey(layout);
    if (mode === "replace" && shown && openedNow.has(shown)) mode = "tab";
    const change = P.open(layout, item, mode, input.canSplit);
    layout = change.layout;
    removed.push(...change.removed);
    openedNow.add(key);
  };

  const activeChanged = previous.active === undefined || activeKey !== keyOf(previous.active);
  if (chat.active && activeChanged) openOrShow(chatItem(chat.active));
  if (files?.activeFilePath && files.activeFilePath !== previous.activeFilePath) {
    openOrShow(fileItem(files.activeFilePath));
  }

  const gone = new Set(removed.map(itemKey));
  for (const tab of chat.openTabs) {
    const key = keyOf(tab)!;
    if (!gone.has(key) && !P.locate(layout, key)) layout = P.adopt(layout, chatItem(tab));
  }
  if (files) {
    for (const path of files.openFiles) {
      const key = FILE_KEY_PREFIX + path;
      if (!gone.has(key) && !P.locate(layout, key)) layout = P.adopt(layout, fileItem(path));
    }
  }
  for (const [id, workspacePath] of Object.entries(terminals)) {
    const item = terminalItem(id, workspacePath);
    // Just moved here by the user: shown, and in place of nothing.
    if (!P.locate(layout, itemKey(item))) layout = P.open(layout, item, "tab", input.canSplit).layout;
  }
  return { layout, removed };
}

/* ------------------------------------------------------------------ */
/* Install                                                             */
/* ------------------------------------------------------------------ */

let installed = false;

function sync(): void {
  if (applying > 0) return;
  const chat = useChatStore.getState();
  const filesState = filesMode ? useFilesStore.getState() : null;
  const terminals = filesMode ? useTerminalStore.getState().mainTabs : undefined;
  const unchanged =
    chat.active === lastActive &&
    chat.openTabs === lastOpenTabs &&
    (!terminals || terminals === lastTerminals) &&
    (!filesState ||
      (filesState.activeFilePath === lastActiveFile && filesState.openFiles === lastOpenFiles));
  if (unchanged) return;
  // init marks initialized right away, but restored tabs are published only after IPC (a new array even
  // when empty). The initial placeholder array must not clear a layout restored from disk.
  if (!chat.active && chat.openTabs === useChatStore.getInitialState().openTabs) return;
  // Between two writes of the chat store the active conversation can have no tab (closing removes the tab
  // first). Wait for the next write: applying the layout now would put the old conversation back on screen.
  const activeKey = keyOf(chat.active);
  if (activeKey && !chat.openTabs.some((tab) => keyOf(tab) === activeKey)) return;
  const selectionMoved =
    keyOf(chat.active) !== keyOf(lastActive ?? null) ||
    (filesState !== null && filesState.activeFilePath !== lastActiveFile);
  const change = reconcile({
    layout: layoutOf(useSplitStore.getState()),
    chat,
    files: filesState ? { activeFilePath: filesState.activeFilePath, openFiles: filesState.openFiles } : null,
    terminals,
    previous: { active: lastActive, openTabs: lastOpenTabs, activeFilePath: lastActiveFile, openFiles: lastOpenFiles },
    modeFor: (item) => safeMode(layoutOf(useSplitStore.getState()), takeOpenMode(item)),
    canSplit: canSplitNow,
  });
  // A requested mode is for the very next selection only, even when that selection already had a tab.
  if (selectionMoved) nextOpenMode = null;
  snapshot();
  apply(change.layout, change.removed);
}

/** Somebody asks for the conversation back (a click on it in the sidebar). When
 *  it was already the active one, behind the terminal on screen, nothing else
 *  would change: its tab is shown once the caller is done. */
function leaveTerminal(): void {
  const shown = () => P.activePane(layoutOf(useSplitStore.getState()))?.activeKey;
  const key = shown();
  if (!key?.startsWith(TERMINAL_KEY_PREFIX)) return;
  queueMicrotask(() => {
    const chat = keyOf(useChatStore.getState().active);
    if (chat && shown() === key) useSplitStore.getState().activateTab(chat);
  });
}

/** Files saved with the layout are opened again at start; one that cannot be read any more goes in silence. */
function reopenFiles(): void {
  const layout = layoutOf(useSplitStore.getState());
  const paths = P.allItems(layout).flatMap((item) => (item.kind === "file" ? [item.path] : []));
  if (paths.length === 0) return;
  applying += 1;
  try {
    for (const path of paths) {
      // A sheet is back already, or its text is gone: no blank tab in its place.
      if (useFilesStore.getState().fileStates[path] || isSheet(path)) continue;
      void useFilesStore.getState().openFile(path).then(() => {
        if (useFilesStore.getState().fileStates[path]?.error) useFilesStore.getState().closeFile(path);
      });
    }
    // openFile shows each file it opens: put back what the layout shows.
    const pane = P.activePane(layout);
    const shown = pane ? activeItem(pane) : null;
    if (shown?.kind === "file") useFilesStore.getState().activateFile(shown.path);
    else useFilesStore.getState().clearActiveFile();
  } finally {
    applying -= 1;
    lastActiveFile = useFilesStore.getState().activeFilePath;
    lastOpenFiles = useFilesStore.getState().openFiles;
  }
}

/** On screen = the shown tab of every pane (only the active pane's in a narrow window). */
let narrowView = false;
export function setNarrowView(narrow: boolean): void {
  narrowView = narrow;
}

function isWatched(key: string): boolean {
  const state = useSplitStore.getState();
  const active = P.activePane(layoutOf(state));
  const panes = narrowView ? (active ? [active] : []) : listPanes(state.root);
  return panes.some((pane) => pane.activeKey === key);
}

/**
 * Subscribe to the chat (and, with `files`, the files) store and keep the
 * layout in step. Idempotent; the first call decides the mode.
 * `files: true` is the new window: files open as tabs and a plain open
 * replaces the active tab. The classic page keeps files over the chat area
 * and opens every conversation in a new tab, like its tab strip.
 */
export function installSplitSync(options: { files?: boolean } = {}): void {
  if (installed) return;
  installed = true;
  filesMode = options.files === true;
  defaultReplace = filesMode;
  setWatchedPredicate(isWatched);
  lastActive = undefined;
  lastOpenTabs = null;
  lastActiveFile = null;
  lastOpenFiles = null;
  lastTerminals = null;
  // In both windows; here before the layout is read, which may hold their tabs.
  useFilesStore.getState().restoreSheets();
  if (filesMode) reopenFiles();
  unsubscribers.push(useChatStore.subscribe(sync));
  if (filesMode) {
    unsubscribers.push(
      useFilesStore.subscribe(sync),
      useTerminalStore.subscribe(sync),
      registerCenterSurface("split-terminal", leaveTerminal),
    );
  }
  sync();
}

const unsubscribers: Array<() => void> = [];

/** Test hook: forget the installation so a test can install again in another mode. */
export function resetSplitSyncForTests(): void {
  for (const off of unsubscribers.splice(0)) off();
  installed = false;
  filesMode = false;
  defaultReplace = true;
  nextOpenMode = null;
  closeGuard = null;
  applying = 0;
  lastActive = undefined;
  lastOpenTabs = null;
  lastActiveFile = null;
  lastOpenFiles = null;
  lastTerminals = null;
  narrowView = false;
}

/* ------------------------------------------------------------------ */
/* Helpers for other modules                                           */
/* ------------------------------------------------------------------ */

/** Id of the pane holding the session; null when it has no tab. */
export function paneIdForSession(session: ActiveSession | null): string | null {
  const key = keyOf(session);
  if (!key) return null;
  return P.locate(layoutOf(useSplitStore.getState()), key)?.pane.id ?? null;
}

/** Sidebar row id (`engine/sessionId`, or a pending tab's `new:engine:path`)
 *  → a draggable/openable session; null when not found. */
export function sessionFromThreadId(threadId: string | undefined): ActiveSession | null {
  if (!threadId) return null;
  if (threadId.startsWith("new:")) {
    const draft = parseDraftSessionKey(threadId);
    return draft ? { engine: draft.engine, sessionId: null, workspacePath: draft.workspacePath } : null;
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

/** "Open beside" entry points: like dropping the conversation on that edge of the active pane. */
export function openSessionBeside(session: ActiveSession, zone: "left" | "right" | "top" | "bottom"): void {
  const store = useSplitStore.getState();
  if (!store.root) {
    // Nothing open yet: it simply opens.
    setNextOpenMode("tab");
    useChatStore.getState().focusTab(session.engine, session.sessionId, session.workspacePath);
    return;
  }
  store.dropItem(chatItem(session), store.activePaneId ?? listPanes(store.root)[0].id, zone);
}

/** Open mode from a click (#83 decision 1): Ctrl/Cmd+Alt = beside, Ctrl/Cmd or the middle button = new tab, else in place. */
export function openModeFromEvent(event: { ctrlKey: boolean; metaKey: boolean; altKey: boolean; button?: number }): P.OpenMode {
  const mod = event.ctrlKey || event.metaKey;
  if (mod && event.altKey) return "beside";
  if (mod || event.button === 1) return "tab";
  return "replace";
}

/** Open a file by the same rules as a conversation (Files panel, paths quoted in a conversation). */
export function openFileWith(path: string, mode: P.OpenMode): void {
  const store = useSplitStore.getState();
  if (filesMode && mode === "beside" && store.root) {
    store.openItem(fileItem(path), "beside");
    return;
  }
  setNextOpenMode(mode);
  void useFilesStore.getState().openFile(path);
}

export type { TabItem } from "./tree";
export type { OpenMode } from "./panes";
