import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ipc } from "@thock/ipc";
import { useChatStore } from "@thock/chat/features/chat/store";
import {
  handleEngineEvents,
  upsertSessionMetaInto,
  type ChatEngineEvent,
  type EngineEventDeps,
} from "@thock/chat/features/chat/store/engine-events";
import { runRouting } from "@thock/chat/features/chat/store/stream";
import type { ActiveSession } from "@thock/chat/features/chat/store/persistence";
import { installSplitSync, resetSplitSyncForTests, useSplitStore } from "@thock/chat/features/chat/split/store";
import { activeItem, listPanes, type TabItem } from "@thock/chat/features/chat/split/tree";

/**
 * The first send of a new conversation, with the real chat store and the real
 * layout sync: getting the native session id must never change what is shown.
 */
vi.mock("@thock/ipc", () => ({
  ipc: {
    sendMessage: vi.fn(),
    loadSessionPage: vi.fn(async () => ({ messages: [], nextBefore: null, subagentHistory: [] })),
    listPlanReviews: vi.fn(async () => []),
    rememberSessionModel: vi.fn(async () => {}),
    rememberSessionEffort: vi.fn(async () => {}),
    listSessions: vi.fn(async () => []),
    listArchivedSessions: vi.fn(async () => []),
    rescanSessions: vi.fn(async () => {}),
    closeIdleProcess: vi.fn(async () => {}),
    liveRuns: vi.fn(async () => []),
  },
}));
vi.mock("@thock/ipc/events", () => ({
  listenEngineEvents: vi.fn(async () => () => {}),
  listenSessionsChanged: vi.fn(async () => () => {}),
}));

const WS = "/repo";
const chat = (id: string | null, engine = "claude"): ActiveSession => ({ engine, sessionId: id, workspacePath: WS });

function deps(): EngineEventDeps {
  return {
    set: useChatStore.setState,
    get: useChatStore.getState,
    drainQueue: () => {},
    markUnseenIfBackground: () => {},
    upsertSessionMeta: (meta) => upsertSessionMetaInto(useChatStore.setState, meta),
  };
}

const name = (item: TabItem | null) => (item?.kind === "chat" ? (item.session.sessionId ?? "draft") : item?.kind === "file" ? item.path : null);
function view() {
  const chatState = useChatStore.getState();
  const { root, activePaneId } = useSplitStore.getState();
  const panes = listPanes(root);
  const pane = panes.find((p) => p.id === activePaneId);
  return {
    active: chatState.active && (chatState.active.sessionId ?? "draft"),
    open: chatState.openTabs.map((t) => t.sessionId ?? "draft").sort(),
    shown: pane ? name(activeItem(pane)) : null,
    panes: panes.map((p) => p.tabs.map(name)),
  };
}

/** Start with the given conversations open, the first one shown. */
function start(ids: string[], files: boolean) {
  const openTabs = ids.map((id) => chat(id));
  useChatStore.setState({ openTabs, active: openTabs[0] ?? null });
  installSplitSync({ files });
}

/** Send from the given tab; the answer of the host is held until `settle`. */
function sendFrom(target?: ActiveSession) {
  let settle!: (sessionId?: string | null) => Promise<void>;
  let runId = "";
  vi.mocked(ipc.sendMessage).mockImplementationOnce(
    ((payload: { runId: string }) => {
      runId = payload.runId;
      return new Promise((resolve) => {
        settle = async (sessionId = null) => {
          resolve({ runId, sessionId });
          await done;
        };
      });
    }) as never,
  );
  const done = useChatStore.getState().send("hello", [], target ? ({ target } as never) : undefined);
  return { settle: (id?: string | null) => settle(id), runId: () => runId };
}
const sessionEvent = (runId: string, id: string, engine = "claude"): ChatEngineEvent =>
  ({ runId, sessionId: id, engine, seq: 1, kind: "session", data: id }) as ChatEngineEvent;

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  runRouting.clear();
  resetSplitSyncForTests();
  useSplitStore.setState({ root: null, activePaneId: null, viewport: null });
  useChatStore.setState({
    openTabs: [], active: null, activeEngine: "claude", unseen: {}, sessions: [], models: {}, bySession: {},
    streamingByKey: {}, workspaces: [], workspaceDefaultEngines: {}, engines: [], drafts: {},
  });
});
afterEach(() => resetSplitSyncForTests());

describe.each([{ files: true }, { files: false }])("first send keeps the conversation on screen ($files)", ({ files }) => {
  for (const others of [[], ["a"], ["a", "b", "c"]]) {
    for (const order of ["event first", "answer first", "id in the answer", "id in the answer, then event"]) {
      it(`${others.length} other tabs, ${order}`, async () => {
        start(others, files);
        useChatStore.getState().startNewChat(WS);
        expect(view()).toMatchObject({ active: "draft", shown: "draft" });
        const sent = sendFrom();
        await vi.waitFor(() => expect(sent.runId()).not.toBe(""));
        if (order === "event first") handleEngineEvents([sessionEvent(sent.runId(), "new")], deps());
        await sent.settle(order.startsWith("id") ? "new" : null);
        if (order === "answer first" || order.endsWith("event")) handleEngineEvents([sessionEvent(sent.runId(), "new")], deps());
        const after = view();
        expect(after).toMatchObject({ active: "new", shown: "new", open: [...others, "new"].sort() });
        expect(after.panes).toEqual([[...others.slice(0, 1), "new", ...others.slice(1)]].map((p) => expect.arrayContaining(p)));
      });
    }
  }

  it("switching to another tab while the send is in flight stays there", async () => {
    start(["a", "b"], files);
    useChatStore.getState().startNewChat(WS);
    const sent = sendFrom();
    await vi.waitFor(() => expect(sent.runId()).not.toBe(""));
    useChatStore.getState().focusTab("claude", "b", WS);
    handleEngineEvents([sessionEvent(sent.runId(), "new")], deps());
    await sent.settle();
    expect(view()).toMatchObject({ active: "b", shown: "b", open: ["a", "b", "new"] });
  });

  it("two panes: the draft of the other pane gets its id, both stay as they are", async () => {
    start(["a", "b"], files);
    const pane = useSplitStore.getState().activePaneId!;
    useSplitStore.getState().splitPane(pane, "row");
    expect(view().shown).toBe("draft");
    const sent = sendFrom();
    await vi.waitFor(() => expect(sent.runId()).not.toBe(""));
    handleEngineEvents([sessionEvent(sent.runId(), "new")], deps());
    await sent.settle();
    expect(view()).toMatchObject({ active: "new", shown: "new", panes: [["a", "b"], ["new"]] });
  });

  it("a first send in another project's tab, left before the id arrives, updates only that tab", async () => {
    start(["a"], files);
    useChatStore.getState().startNewChat("/other");
    const sent = sendFrom();
    await vi.waitFor(() => expect(sent.runId()).not.toBe(""));
    useChatStore.getState().startNewChat(WS);
    handleEngineEvents([sessionEvent(sent.runId(), "new")], deps());
    await sent.settle();
    expect(view()).toMatchObject({ active: "draft", shown: "draft", open: ["a", "draft", "new"] });
    expect(useChatStore.getState().active?.workspacePath).toBe(WS);
  });

  it("the layout never writes back while the active conversation has no tab yet", () => {
    start(["a"], files);
    useChatStore.getState().startNewChat(WS);
    useChatStore.setState({ active: chat("new") });
    expect(useChatStore.getState().active?.sessionId).toBe("new");
    useChatStore.setState((s) => ({ openTabs: s.openTabs.map((t) => (t.sessionId ? t : chat("new"))) }));
    expect(view()).toMatchObject({ active: "new", shown: "new", open: ["a", "new"] });
  });
});
