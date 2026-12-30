import * as fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useChatStore } from "@thock/chat/features/chat/store";
import { ipc } from "@thock/ipc";
import { sessionKey, type ActiveSession } from "@thock/chat/features/chat/store/persistence";
import { useFilesStore } from "@thock/files/features/files/store";
import { terminalBusy } from "@thock/terminal/features/terminal/blocks/session";
import { useTerminalStore } from "@thock/terminal/features/terminal/store";
import { dismissCenterSurfaces } from "@thock/workbench/features/chat/center-surfaces";
import {
  installSplitSync,
  openSessionBeside,
  reconcile,
  resetSplitSyncForTests,
  setCloseGuard,
  setNextOpenMode,
  SPLIT_LAYOUT_KEY,
  useSplitStore,
} from "@thock/chat/features/chat/split/store";
import * as P from "@thock/chat/features/chat/split/panes";
import { chatItem, fileItem, itemKey, listPanes, terminalItem } from "@thock/chat/features/chat/split/tree";

vi.mock("@thock/terminal/features/terminal/blocks/session", async (original) => ({
  ...(await original<typeof import("@thock/terminal/features/terminal/blocks/session")>()),
  terminalBusy: vi.fn(() => false),
}));

function session(id: string | null, workspacePath = "/repo", engine = "claude"): ActiveSession {
  return { engine, sessionId: id, workspacePath };
}
const key = (s: ActiveSession) => sessionKey(s.engine, s.sessionId, s.workspacePath);

/** Tabs per pane, by session id (files by path). */
function panes() {
  return listPanes(useSplitStore.getState().root).map((pane) =>
    pane.tabs.map((tab) => (tab.kind === "chat" ? (tab.session.sessionId ?? "draft") : tab.kind === "file" ? tab.path : tab.id)),
  );
}

/**
 * A small stand-in for the chat store's tab actions, with the same effects on
 * `openTabs` / `active` (the real ones also load history over IPC). Closing
 * never interrupts: `interrupt` must never be called by the layout.
 */
const calls = { close: [] as string[], interrupt: 0 };
function fakeChat(openTabs: ActiveSession[], active: ActiveSession | null) {
  calls.close = [];
  calls.interrupt = 0;
  const activate = (tab: ActiveSession) => {
    const { openTabs: tabs } = useChatStore.getState();
    const has = tabs.some((t) => key(t) === key(tab));
    useChatStore.setState({ active: tab, openTabs: has ? tabs : [...tabs, tab] });
  };
  useChatStore.setState({
    openTabs,
    active,
    focusTab: ((engine: string, id: string | null, path: string) => activate(session(id, path, engine))) as never,
    selectSession: (async (engine: string, id: string, path: string) => activate(session(id, path, engine))) as never,
    closeTab: ((engine: string, id: string | null, path: string) => {
      const k = sessionKey(engine, id, path);
      calls.close.push(k);
      const { openTabs: tabs, active: current } = useChatStore.getState();
      const at = tabs.findIndex((t) => key(t) === k);
      if (at < 0) return;
      const rest = tabs.filter((_, i) => i !== at);
      const nextActive = current && key(current) === k ? (rest[Math.min(at, rest.length - 1)] ?? null) : current;
      useChatStore.setState({ openTabs: rest, active: nextActive });
    }) as never,
    interrupt: (async () => {
      calls.interrupt += 1;
    }) as never,
  });
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  useFilesStore.setState({ openFiles: [], activeFilePath: null, fileStates: {}, dirtyPaths: {} });
  resetSplitSyncForTests();
  useTerminalStore.setState({ tabsByWorkspace: {}, activeByWorkspace: {}, mainTabs: {} });
  useSplitStore.setState({ root: null, activePaneId: null, viewport: null, closeAsk: null });
});

afterEach(() => {
  resetSplitSyncForTests();
  vi.restoreAllMocks();
});

describe("reconcile", () => {
  const base = (layout: P.Layout, chat: { active: ActiveSession | null; openTabs: ActiveSession[] }, previousActive?: ActiveSession | null) =>
    reconcile({
      layout,
      chat,
      files: null,
      previous: { active: previousActive, openTabs: null, activeFilePath: null },
      modeFor: (item) => (item.kind === "chat" && item.session.sessionId === null ? "tab" : "replace"),
    });

  it("a conversation selected elsewhere replaces the shown tab and reports it for closing", () => {
    const layout = P.open(P.EMPTY_LAYOUT, chatItem(session("a")), "tab").layout;
    const change = base(layout, { active: session("b"), openTabs: [session("a"), session("b")] }, session("a"));
    expect(P.allItems(change.layout).map(itemKey)).toEqual(["claude/b"]);
    expect(change.removed.map(itemKey)).toEqual(["claude/a"]);
  });

  it("a new conversation always gets a new tab", () => {
    const layout = P.open(P.EMPTY_LAYOUT, chatItem(session("a")), "tab").layout;
    const change = base(layout, { active: session(null), openTabs: [session("a"), session(null)] }, session("a"));
    expect(P.allItems(change.layout).map(itemKey)).toEqual(["claude/a", key(session(null))]);
    expect(change.removed).toEqual([]);
  });

  it("an open conversation is shown in its own pane", () => {
    let layout = P.open(P.EMPTY_LAYOUT, chatItem(session("a")), "tab").layout;
    layout = P.open(layout, chatItem(session("b")), "beside").layout;
    layout = P.activatePaneIndex(layout, 2);
    const change = base(layout, { active: session("a"), openTabs: [session("a"), session("b")] }, session("b"));
    expect(change.layout.activePaneId).toBe(listPanes(layout.root)[0].id);
    expect(change.removed).toEqual([]);
  });

  it("a tab whose conversation was closed or deleted goes, an emptied pane closes", () => {
    let layout = P.open(P.EMPTY_LAYOUT, chatItem(session("a")), "tab").layout;
    layout = P.open(layout, chatItem(session("b")), "beside").layout;
    const change = base(layout, { active: session("a"), openTabs: [session("a")] }, session("a"));
    expect(listPanes(change.layout.root)).toHaveLength(1);
  });

  it("open conversations without a tab join the active pane (restored tab list)", () => {
    const change = base(P.EMPTY_LAYOUT, { active: session("b"), openTabs: [session("a"), session("b"), session("c")] });
    expect(P.allItems(change.layout).map(itemKey)).toEqual(["claude/b", "claude/a", "claude/c"]);
    expect(P.activeKey(change.layout)).toBe("claude/b");
  });

  it("files open and close with the files store", () => {
    const layout = P.open(P.EMPTY_LAYOUT, chatItem(session("a")), "tab").layout;
    const opened = reconcile({
      layout,
      chat: { active: session("a"), openTabs: [session("a")] },
      files: { activeFilePath: "/repo/x.ts", openFiles: ["/repo/x.ts"] },
      previous: { active: session("a"), openTabs: [session("a")], activeFilePath: null },
      modeFor: () => "tab",
    });
    expect(P.activeKey(opened.layout)).toBe("file:/repo/x.ts");
    const closed = reconcile({
      layout: opened.layout,
      chat: { active: session("a"), openTabs: [session("a")] },
      files: { activeFilePath: null, openFiles: [] },
      previous: { active: session("a"), openTabs: [session("a")], activeFilePath: "/repo/x.ts" },
      modeFor: () => "tab",
    });
    expect(P.allItems(closed.layout).map(itemKey)).toEqual(["claude/a"]);
  });

  it("a file that changed path keeps its tab, its place and its pin, and takes the place of nothing", () => {
    let layout = P.open(P.EMPTY_LAYOUT, fileItem("/repo/x.ts"), "tab").layout;
    layout = P.open(layout, chatItem(session("a")), "tab").layout;
    layout = P.setPinned(P.activate(layout, "file:/repo/x.ts"), "file:/repo/x.ts", true);
    const change = reconcile({
      layout,
      chat: { active: session("a"), openTabs: [session("a")] },
      files: { activeFilePath: "/repo/y.ts", openFiles: ["/repo/y.ts"] },
      previous: { active: session("a"), openTabs: [session("a")], activeFilePath: "/repo/x.ts", openFiles: ["/repo/x.ts"] },
      modeFor: () => "replace",
    });
    expect(change.removed).toEqual([]);
    expect(P.allItems(change.layout).map(itemKey)).toEqual(["file:/repo/y.ts", "claude/a"]);
    expect(P.activeKey(change.layout)).toBe("file:/repo/y.ts");
    expect(P.activePane(change.layout)?.pinned).toEqual(["file:/repo/y.ts"]);
  });
});

describe("installed sync", () => {
  it("restores the saved layout once the tab list arrives, and drops tabs of conversations gone since", () => {
    let layout = P.open(P.EMPTY_LAYOUT, chatItem(session("a")), "tab").layout;
    layout = P.open(layout, chatItem(session("gone")), "tab").layout;
    layout = P.open(layout, chatItem(session("b")), "beside").layout;
    useSplitStore.setState(layout);
    fakeChat(useChatStore.getInitialState().openTabs, null);
    installSplitSync();
    // The placeholder list must not clear the restored layout.
    expect(panes()).toEqual([["a", "gone"], ["b"]]);
    useChatStore.setState({ openTabs: [session("a"), session("b")], active: session("b") });
    expect(panes()).toEqual([["a"], ["b"]]);
    expect(useSplitStore.getState().activePaneId).toBe(listPanes(useSplitStore.getState().root)[1].id);
    expect(localStorage.getItem(SPLIT_LAYOUT_KEY)).toContain('"version":2');
  });

  it("plain, Ctrl and Ctrl+Alt opens from the sidebar follow #83", () => {
    fakeChat([session("a")], session("a"));
    installSplitSync({ files: true });
    expect(panes()).toEqual([["a"]]);
    // Plain click: in place of the shown tab.
    useChatStore.getState().focusTab("claude", "b", "/repo");
    expect(panes()).toEqual([["b"]]);
    expect(calls.close).toEqual(["claude/a"]);
    // Ctrl+click: a new tab.
    setNextOpenMode("tab");
    useChatStore.getState().focusTab("claude", "c", "/repo");
    expect(panes()).toEqual([["b", "c"]]);
    // Ctrl+Alt+click: beside.
    setNextOpenMode("beside");
    useChatStore.getState().focusTab("claude", "d", "/repo");
    expect(panes()).toEqual([["b", "c"], ["d"]]);
    // Already open: go there.
    useChatStore.getState().focusTab("claude", "b", "/repo");
    expect(useSplitStore.getState().activePaneId).toBe(listPanes(useSplitStore.getState().root)[0].id);
    expect(calls.interrupt).toBe(0);
  });

  it("a pinned tab is never replaced by a plain open", () => {
    fakeChat([session("a")], session("a"));
    installSplitSync({ files: true });
    useSplitStore.getState().setPinned("claude/a", true);
    useChatStore.getState().focusTab("claude", "b", "/repo");
    expect(panes()).toEqual([["a", "b"]]);
    expect(calls.close).toEqual([]);
  });

  it("closing a tab closes the conversation's tab in the chat store, never interrupts it", () => {
    fakeChat([session("a"), session("b")], session("a"));
    useChatStore.setState({ streamingByKey: { "claude/a": true } });
    installSplitSync();
    useSplitStore.getState().closeTab("claude/a");
    expect(calls.close).toEqual(["claude/a"]);
    expect(calls.interrupt).toBe(0);
    expect(panes()).toEqual([["b"]]);
    expect(useChatStore.getState().active?.sessionId).toBe("b");
  });

  it("a guarded tab stays open", () => {
    fakeChat([session("a")], session("a"));
    installSplitSync({ files: true });
    useSplitStore.getState().openItem(fileItem("/repo/x.ts"), "tab");
    const guard = vi.fn(() => false);
    setCloseGuard(guard);
    useSplitStore.getState().closeTab("file:/repo/x.ts");
    expect(guard).toHaveBeenCalled();
    expect(panes()).toEqual([["a", "/repo/x.ts"]]);
  });

  it("a conversation and a file shown in the same snapshot both get a tab; splitting a file pane uses its project", () => {
    fakeChat([session("a")], session("a"));
    useFilesStore.setState({ openFiles: ["/repo/x.ts"], activeFilePath: "/repo/x.ts" });
    useChatStore.setState({ activeEngine: "claude", workspaces: [], workspaceDefaultEngines: {} });
    installSplitSync({ files: true });
    expect(panes()).toEqual([["a", "/repo/x.ts"]]);
    expect(calls.close).toEqual([]);
    useSplitStore.getState().splitPane(useSplitStore.getState().activePaneId!, "row");
    expect(panes()).toEqual([["a", "/repo/x.ts"], ["draft"]]);
    expect(useChatStore.getState().openTabs.map(key)).toContain("claude/a");
  });

  it("split opens a new conversation in the same project beside", () => {
    fakeChat([session("a")], session("a"));
    useChatStore.setState({ activeEngine: "claude", workspaces: [], workspaceDefaultEngines: {} });
    installSplitSync({ files: true });
    useSplitStore.getState().splitPane(useSplitStore.getState().activePaneId!, "row");
    expect(panes()).toEqual([["a"], ["draft"]]);
    expect(useChatStore.getState().active).toEqual(session(null));
  });

  it("open beside moves an open conversation instead of duplicating it", () => {
    fakeChat([session("a"), session("b")], session("a"));
    installSplitSync();
    openSessionBeside(session("b"), "right");
    expect(panes()).toEqual([["a"], ["b"]]);
  });

  it("keeps every open conversation in exactly one tab through any sequence (property)", () => {
    const ids = ["a", "b", "c", "d", null] as const;
    type Step =
      | { kind: "select"; id: (typeof ids)[number]; mode: P.OpenMode | null }
      | { kind: "closeChat"; id: (typeof ids)[number] }
      | { kind: "closeTab"; id: (typeof ids)[number] }
      | { kind: "pin"; id: (typeof ids)[number] }
      | { kind: "split" }
      | { kind: "closePane"; at: number }
      | { kind: "side"; side: "left" | "right" | "top" | "bottom" };
    const id = fc.constantFrom(...ids);
    const stepArb: fc.Arbitrary<Step> = fc.oneof(
      fc.record({ kind: fc.constant("select" as const), id, mode: fc.constantFrom<P.OpenMode | null>(null, "replace", "tab", "beside") }),
      fc.record({ kind: fc.constant("closeChat" as const), id }),
      fc.record({ kind: fc.constant("closeTab" as const), id }),
      fc.record({ kind: fc.constant("pin" as const), id }),
      fc.record({ kind: fc.constant("split" as const) }),
      fc.record({ kind: fc.constant("closePane" as const), at: fc.nat({ max: 5 }) }),
      fc.record({ kind: fc.constant("side" as const), side: fc.constantFrom("left" as const, "right" as const, "top" as const, "bottom" as const) }),
    );
    fc.assert(
      fc.property(fc.array(stepArb, { maxLength: 40 }), (steps) => {
        resetSplitSyncForTests();
        useSplitStore.setState({ root: null, activePaneId: null, viewport: null });
        fakeChat([session("a")], session("a"));
        useChatStore.setState({ activeEngine: "claude", workspaces: [], workspaceDefaultEngines: {} });
        installSplitSync({ files: true });
        for (const s of steps) {
          const split = useSplitStore.getState();
          const k = (i: string | null) => key(session(i));
          switch (s.kind) {
            case "select":
              setNextOpenMode(s.mode);
              useChatStore.getState().focusTab("claude", s.id, "/repo");
              break;
            case "closeChat":
              useChatStore.getState().closeTab("claude", s.id, "/repo");
              break;
            case "closeTab":
              split.closeTab(k(s.id));
              break;
            case "pin":
              split.setPinned(k(s.id), true);
              break;
            case "split":
              if (split.activePaneId) split.splitPane(split.activePaneId, "row");
              break;
            case "closePane": {
              const list = listPanes(split.root);
              if (list.length) split.closePane(list[s.at % list.length].id);
              break;
            }
            case "side":
              split.moveToSide(s.side);
              break;
          }
          const layout = useSplitStore.getState();
          expect(P.layoutProblems(layout)).toEqual([]);
          const tabKeys = P.allItems(layout).map(itemKey).sort();
          const open = useChatStore.getState().openTabs.map(key).sort();
          // Every open conversation has exactly one tab, and every tab an open conversation.
          expect(tabKeys).toEqual(open);
          // The chat store's active conversation is the one on screen in the active pane.
          const shown = P.activeKey(layout);
          const active = useChatStore.getState().active;
          expect(active ? key(active) : null).toBe(shown);
          expect(calls.interrupt).toBe(0);
        }
      }),
      { numRuns: 150 },
    );
  });
});

describe("terminals", () => {
  const T1 = itemKey(terminalItem("t1", "/repo"));
  function start() {
    vi.spyOn(ipc, "terminalClose").mockResolvedValue(undefined);
    fakeChat([session("a"), session("b")], session("a"));
    useTerminalStore.setState({ tabsByWorkspace: { "/repo": [{ id: "t1" }] }, activeByWorkspace: { "/repo": "t1" } });
    installSplitSync({ files: true });
    useTerminalStore.getState().moveToMain("/repo", "t1");
  }

  it("one moved from its panel gets a tab of its own, and is in one place only", () => {
    start();
    expect(panes()).toEqual([["a", "t1", "b"]]);
    expect(P.activeKey(useSplitStore.getState())).toBe(T1);
    expect(useTerminalStore.getState().tabsByWorkspace["/repo"]).toEqual([]);
    // The conversation stays open behind it, and a plain open does not end the terminal.
    useChatStore.getState().focusTab("claude", "c", "/repo");
    expect(panes()[0]).toEqual(expect.arrayContaining(["a", "b", "c", "t1"]));
    expect(calls.close).toEqual([]);
  });

  it("asking for the conversation behind it shows that conversation", async () => {
    start();
    dismissCenterSurfaces();
    await Promise.resolve();
    expect(P.activeKey(useSplitStore.getState())).toBe(key(session("a")));
    expect(useTerminalStore.getState().mainTabs).toEqual({ t1: "/repo" });
  });

  it("closing its tab ends it, after asking while a command runs", () => {
    start();
    vi.mocked(terminalBusy).mockReturnValue(true);
    const split = useSplitStore.getState();
    split.closeTab(T1);
    expect(useSplitStore.getState().closeAsk).toBe(T1);
    split.answerClose(false);
    expect(useTerminalStore.getState().mainTabs).toEqual({ t1: "/repo" });
    split.closeTab(T1);
    split.answerClose(true);
    expect(useTerminalStore.getState().mainTabs).toEqual({});
    expect(panes()).toEqual([["a", "b"]]);
    vi.mocked(terminalBusy).mockReturnValue(false);
  });

  it("one that ended elsewhere (its project was removed) loses its tab", () => {
    start();
    useTerminalStore.getState().removeWorkspace("/repo");
    expect(panes()).toEqual([["a", "b"]]);
  });
});

describe("files store", () => {
  it("is left alone outside the new window", () => {
    fakeChat([session("a")], session("a"));
    const open = vi.spyOn(useFilesStore.getState(), "openFile");
    installSplitSync();
    expect(open).not.toHaveBeenCalled();
  });

  it("a blank sheet opens beside what is shown and becomes the saved file in place", async () => {
    fakeChat([session("a"), session("b")], session("a"));
    installSplitSync({ files: true });
    useSplitStore.getState().activateTab("claude/a");
    useFilesStore.getState().newSheet();
    expect(calls.close).toEqual([]);
    const before = panes()[0];
    expect(before).toHaveLength(3);
    expect(before).toContain("untitled:1");
    useFilesStore.getState().setDraft("untitled:1", "1;2");
    // No host here: the way of a browser.
    vi.spyOn(window, "prompt").mockReturnValue("/repo/values.txt");
    vi.spyOn(ipc, "createFile").mockResolvedValue();
    vi.spyOn(ipc, "writeFile").mockResolvedValue("v1");
    await useFilesStore.getState().saveFile("untitled:1", "1;2");
    expect(panes()[0]).toEqual(before!.map((id) => (id === "untitled:1" ? "/repo/values.txt" : id)));
    expect(P.activeKey(useSplitStore.getState() as P.Layout)).toBe("file:/repo/values.txt");
    expect(calls.close).toEqual([]);
  });

  it("a sheet whose text was not kept leaves no blank tab at the next start", () => {
    fakeChat([session("a")], session("a"));
    installSplitSync({ files: true });
    useFilesStore.getState().newSheet();
    expect(panes()[0]).toContain("untitled:1");
    resetSplitSyncForTests();
    sessionStorage.clear();
    useFilesStore.setState({ openFiles: [], activeFilePath: null, fileStates: {}, drafts: {}, dirtyPaths: {} });
    installSplitSync({ files: true });
    expect(useFilesStore.getState().openFiles).toEqual([]);
    expect(panes()).toEqual([["a"]]);
  });

  it.each([true, false])("the kept sheets come back at start without taking the screen (files: %s)", (files) => {
    // No host here: a browser keeps them in its own tab.
    sessionStorage.setItem("thock.sheet:2", "a;b");
    fakeChat([session("a")], session("a"));
    installSplitSync({ files });
    expect(useFilesStore.getState()).toMatchObject({ openFiles: ["untitled:2"], activeFilePath: null, drafts: { "untitled:2": "a;b" } });
    if (files) expect(panes()).toEqual([["a", "untitled:2"]]);
    expect(P.activeKey(useSplitStore.getState() as P.Layout)).toBe("claude/a");
  });
});
