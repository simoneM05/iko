import { create } from "zustand";
import { ipc } from "@thock/ipc";
import { readStoredNumber, writeStored } from "@thock/ipc/storage";
import { newId } from "@thock/ipc/id";
import { clearTerminalSessionState } from "./sessions";
import { bindWorkspaceTerminals } from "@thock/workbench/workspace-terminals";

const HEIGHT_KEY = "thock.terminalHeight";
export const TERMINAL_MIN_HEIGHT = 120;
export const TERMINAL_MAX_HEIGHT = 600;
export const TERMINAL_DEFAULT_HEIGHT = 240;

export interface TerminalTab {
  /** Globally unique; doubles as the backend PTY session key. */
  id: string;
}

interface TerminalState {
  open: boolean;
  height: number;
  /** Tabs per workspace; each workspace's shells run in its own cwd. */
  tabsByWorkspace: Record<string, TerminalTab[]>;
  activeByWorkspace: Record<string, string>;
  /** Terminals moved to a tab of the main window (id → workspace): the panel
   *  no longer lists them, the chat's layout shows them (chat/split/store.ts). */
  mainTabs: Record<string, string>;
  toggle: (workspacePath: string) => void;
  closePanel: () => void;
  newTab: (workspacePath: string) => void;
  selectTab: (workspacePath: string, id: string) => void;
  closeTab: (workspacePath: string, id: string) => void;
  /** From the panel to the main window; the shell goes on. */
  moveToMain: (workspacePath: string, id: string) => void;
  /** Ends a terminal of the main window. */
  closeMain: (id: string) => void;
  removeWorkspace: (workspacePath: string) => void;
  setHeight: (height: number) => void;
}

/** Kill the backend session and drop its frontend buffer. */
function destroySession(id: string): void {
  clearTerminalSessionState(id);
  void ipc.terminalClose(id).catch(() => {});
}

function clampHeight(height: number): number {
  return Math.min(TERMINAL_MAX_HEIGHT, Math.max(TERMINAL_MIN_HEIGHT, height));
}
// Drags call setHeight per animation frame; the localStorage write waits for
// the drag to settle so storage isn't touched 60+ times per second.
let heightWriteTimer: number | undefined;

/** The state without the tab `id` of a workspace; the last tab is shown next. */
function withoutTab(s: TerminalState, workspacePath: string, id: string) {
  const tabs = (s.tabsByWorkspace[workspacePath] ?? []).filter((tab) => tab.id !== id);
  const active = s.activeByWorkspace[workspacePath];
  return {
    tabsByWorkspace: { ...s.tabsByWorkspace, [workspacePath]: tabs },
    activeByWorkspace: { ...s.activeByWorkspace, [workspacePath]: active === id ? (tabs[tabs.length - 1]?.id ?? "") : active },
    // Closing the last tab closes the panel; sessions stay per workspace.
    open: tabs.length > 0 ? s.open : false,
  };
}

export const useTerminalStore = create<TerminalState>((set, get) => ({
  open: false,
  height: clampHeight(readStoredNumber(HEIGHT_KEY, TERMINAL_DEFAULT_HEIGHT)),
  tabsByWorkspace: {},
  activeByWorkspace: {},
  mainTabs: {},

  toggle: (workspacePath) => {
    const { open } = get();
    if (open) {
      set({ open: false });
      return;
    }
    // Opening with no tabs in this workspace creates the first shell.
    if (!(get().tabsByWorkspace[workspacePath]?.length)) {
      get().newTab(workspacePath);
    }
    set({ open: true });
  },

  closePanel: () => {
    set({ open: false });
  },

  newTab: (workspacePath) => {
    const id = newId();
    set((s) => ({
      tabsByWorkspace: {
        ...s.tabsByWorkspace,
        [workspacePath]: [...(s.tabsByWorkspace[workspacePath] ?? []), { id }],
      },
      activeByWorkspace: { ...s.activeByWorkspace, [workspacePath]: id },
    }));
  },

  selectTab: (workspacePath, id) =>
    set((s) => ({
      activeByWorkspace: { ...s.activeByWorkspace, [workspacePath]: id },
    })),

  closeTab: (workspacePath, id) => {
    destroySession(id);
    set((s) => withoutTab(s, workspacePath, id));
  },

  moveToMain: (workspacePath, id) => {
    if (!get().tabsByWorkspace[workspacePath]?.some((tab) => tab.id === id)) return;
    set((s) => ({ ...withoutTab(s, workspacePath, id), mainTabs: { ...s.mainTabs, [id]: workspacePath } }));
  },

  closeMain: (id) => {
    if (get().mainTabs[id] === undefined) return;
    destroySession(id);
    set((s) => {
      const { [id]: _closed, ...mainTabs } = s.mainTabs;
      return { mainTabs };
    });
  },

  removeWorkspace: (workspacePath) => {
    for (const tab of get().tabsByWorkspace[workspacePath] ?? []) {
      destroySession(tab.id);
    }
    const mainTabs = Object.entries(get().mainTabs);
    for (const [id, workspace] of mainTabs) {
      if (workspace === workspacePath) destroySession(id);
    }
    set((s) => {
      const tabsByWorkspace = { ...s.tabsByWorkspace };
      const activeByWorkspace = { ...s.activeByWorkspace };
      delete tabsByWorkspace[workspacePath];
      delete activeByWorkspace[workspacePath];
      return {
        tabsByWorkspace,
        activeByWorkspace,
        mainTabs: Object.fromEntries(mainTabs.filter(([, workspace]) => workspace !== workspacePath)),
      };
    });
  },

  setHeight: (height) => {
    const next = clampHeight(height);
    set({ height: next });
    clearTimeout(heightWriteTimer);
    heightWriteTimer = window.setTimeout(() => {
      heightWriteTimer = undefined;
      writeStored(HEIGHT_KEY, next);
    }, 300);
  },
}));

// I terminali di un workspace, visti da git/worktree tramite @thock/workbench.
bindWorkspaceTerminals({
  hasTerminals: (workspacePath) => {
    const { tabsByWorkspace, mainTabs } = useTerminalStore.getState();
    return (tabsByWorkspace[workspacePath] ?? []).length > 0 || Object.values(mainTabs).includes(workspacePath);
  },
  subscribe: (listener) => useTerminalStore.subscribe(listener),
  removeWorkspace: (workspacePath) => useTerminalStore.getState().removeWorkspace(workspacePath),
});
