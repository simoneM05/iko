import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ipc, type PlanReview, type SessionPage, type ForkPlan, type SessionMeta } from "@thock/ipc";
import { useChatStore } from "@thock/chat/features/chat/store";
import { OPEN_TABS_KEY, persistTabs, sessionKey } from "@thock/chat/features/chat/store/persistence";
import { abandonCompaction, EMPTY_SESSION, runRouting, untrackRun } from "@thock/chat/features/chat/store/stream";
import { selectActiveMonitorStatuses } from "@thock/chat/features/chat/active-monitor";
import { listenEngineEvents } from "@thock/ipc/events";
import { handleEngineEvents, settledRuns, type EngineEventDeps } from "@thock/chat/features/chat/store/engine-events";

vi.mock("@thock/ipc", () => ({
  ipc: {
    sendMessage: vi.fn(async () => ({ runId: "run-1", sessionId: null })),
    answerQuestion: vi.fn(async () => {}),
    grantRoot: vi.fn(async () => {}),
    interruptSession: vi.fn(async () => true),
    resolveEnabledBuiltInAgent: vi.fn(),
    closeIdleProcess: vi.fn(async () => {}),
    rememberSessionModel: vi.fn(async () => {}),
    rememberSessionEffort: vi.fn(async () => {}),
    listWorkspaces: vi.fn(async () => []),
    listEngines: vi.fn(async () => []),
    listPendingPlanReviews: vi.fn(async () => []),
    listSessions: vi.fn(async () => []),
    listArchivedSessions: vi.fn(async () => []),
    listPlanReviews: vi.fn(async () => []),
    archiveSession: vi.fn(async () => {}),
    restoreSession: vi.fn(async () => {}),
    loadSessionPage: vi.fn(async () => ({ messages: [], nextBefore: null, subagentHistory: [] })),
    deleteSession: vi.fn(async () => {}),
    renameSession: vi.fn(async () => {}),
    // Echo back the session that was asked to fork (the real backend returns it this way).
    forkSession: vi.fn(async (_engine: string, sessionId: string) => ({
      sourceSessionId: sessionId,
      sourceEngine: "claude",
      targetSessionId: "target-session",
      atTip: false,
      keepRecords: 6,
      sourceTitle: "Session A",
    })),
    getAppSettings: vi.fn(async () => ({})),
    updateAppSettings: vi.fn(async () => {}),
    rescanSessions: vi.fn(async () => {}),
    getCliConfig: vi.fn(async () => null),
  },
}));
vi.mock("@thock/ipc/events", () => ({
  listenEngineEvents: vi.fn(async () => () => {}),
  listenSessionsChanged: vi.fn(async () => () => {}),
}));

const WS = "/tmp/ws";

function resetStore() {
  localStorage.clear();
  // Independent tests reuse mock run ids.
  settledRuns.clear();
  vi.mocked(ipc.sendMessage).mockClear();
  vi.mocked(ipc.interruptSession).mockClear();
  vi.mocked(ipc.archiveSession).mockClear();
  vi.mocked(ipc.deleteSession).mockClear();
  vi.mocked(ipc.listArchivedSessions).mockResolvedValue([]);
  useChatStore.setState({
    initialized: false,
    openTabs: [],
    active: null,
    activeEngine: "claude",
    workspaceDefaultEngines: {},
    unavailableNewChat: null,
    models: { omp: "kimi-k3" },
    providers: {},
    efforts: {},
    archivedSessionKeys: {},
    pendingPlanReviewsByKey: {},
    bySession: {},
    streamingByKey: {},
    retryingByKey: {},
    forkingByKey: {},
    unseen: {},
    drafts: {},
  });
}

function engineDeps(): EngineEventDeps {
  return {
    set: (fn) => useChatStore.setState(fn),
    get: () => useChatStore.getState(),
    drainQueue: () => {},
    markUnseenIfBackground: () => {},
    upsertSessionMeta: () => {},
  };
}

describe("per-session composer selection", () => {
  beforeEach(resetStore);

  it("switching to an existing session retargets the picker to its engine", async () => {
    useChatStore.setState({ activeEngine: "omp" });
    await useChatStore.getState().selectSession("claude", "s-1", WS);
    expect(useChatStore.getState().activeEngine).toBe("claude");
  });

  it("setModel/setEffort stamp the active tab and persist with it", async () => {
    useChatStore.setState({ activeEngine: "omp" });
    useChatStore.getState().startNewChat(WS); // pending omp tab
    await useChatStore.getState().setModel("omp", "fufei/kimi-k3");
    await useChatStore.getState().setEffort("omp", "max");

    const s = useChatStore.getState();
    expect(s.active?.model).toBe("fufei/kimi-k3");
    expect(s.active?.effort).toBe("max");
    // Overrides persist with the tab list (survive restart).
    const persisted = JSON.parse(localStorage.getItem(OPEN_TABS_KEY) ?? "[]");
    expect(persisted[0]).toMatchObject({
      model: "fufei/kimi-k3",
      effort: "max",
    });
  });

  it("every model brings back its own effort in a new chat", async () => {
    useChatStore.setState({ activeEngine: "omp" });
    useChatStore.getState().startNewChat(WS);
    const { setModel, setEffort } = useChatStore.getState();
    await setModel("omp", "a");
    await setEffort("omp", "max");
    await setModel("omp", "b");
    // Never used before: it goes on with the current level.
    expect(useChatStore.getState().active?.effort).toBe("max");
    await setEffort("omp", "low");
    vi.mocked(ipc.updateAppSettings).mockClear();
    await setModel("omp", "a");
    expect(useChatStore.getState().active).toMatchObject({ model: "a", effort: "max" });
    expect(useChatStore.getState().efforts.omp).toBe("max");
    // Together: two writes of the whole settings would overwrite each other.
    expect(ipc.updateAppSettings).toHaveBeenCalledTimes(1);
    expect(ipc.updateAppSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        defaultModels: expect.objectContaining({ omp: "a" }),
        defaultEfforts: expect.objectContaining({ omp: "max" }),
      }),
    );
    await setModel("omp", "b");
    expect(useChatStore.getState().active?.effort).toBe("low");
  });

  it("a model never given an effort gets back the one it showed", async () => {
    useChatStore.setState({ activeEngine: "omp" });
    useChatStore.getState().startNewChat(WS);
    const { setModel, setEffort } = useChatStore.getState();
    await setModel("omp", "other");
    await setEffort("omp", "high");
    await setModel("omp", "kimi-k3");
    expect(useChatStore.getState().active?.effort).toBe("medium");
  });

  it("the effort of a model comes back inside its session only", async () => {
    localStorage.setItem("thock.chat.model-efforts:v1", JSON.stringify({ omp: { a: "high" } }));
    const tab = { engine: "omp", sessionId: "s-1", workspacePath: WS };
    useChatStore.setState({
      activeEngine: "omp",
      active: tab,
      openTabs: [tab],
      efforts: { omp: "medium" },
      bySession: { "omp/s-1": { ...EMPTY_SESSION, requestedModel: "b", activeEffort: "low" } },
    });
    vi.mocked(ipc.rememberSessionEffort).mockClear();
    await useChatStore.getState().setModel("omp", "a");
    const s = useChatStore.getState();
    expect(s.bySession["omp/s-1"].activeEffort).toBe("high");
    expect(s.active).toMatchObject({ model: "a" });
    expect(s.active?.effort).toBeUndefined();
    expect(s.efforts.omp).toBe("medium");
    expect(ipc.rememberSessionEffort).toHaveBeenCalledWith("omp", "s-1", "high");
    await useChatStore.getState().setModel("omp", "b");
    expect(useChatStore.getState().bySession["omp/s-1"].activeEffort).toBe("low");
  });

  it("damaged effort memory is ignored", async () => {
    for (const stored of ["{", "[]", '{"omp":{"a":"loud"}}', '{"omp":7}']) {
      localStorage.setItem("thock.chat.model-efforts:v1", stored);
      useChatStore.setState({ active: null, efforts: { omp: "high" }, models: { omp: "b" } });
      await useChatStore.getState().setModel("omp", "a");
      expect(useChatStore.getState().efforts.omp).toBe("high");
    }
  });

  it("re-selecting a session keeps its stamped overrides", async () => {
    useChatStore.setState({ activeEngine: "omp" });
    useChatStore.getState().startNewChat(WS);
    await useChatStore.getState().setModel("omp", "fufei/kimi-k3");
    // Simulate the tab gaining a native session id after the first turn.
    const stamped = { ...useChatStore.getState().active!, sessionId: "s-9" };
    useChatStore.setState({ openTabs: [stamped], active: null });

    await useChatStore.getState().selectSession("omp", "s-9", WS);
    expect(useChatStore.getState().active).toMatchObject({
      model: "fufei/kimi-k3",
    });
  });

  it("send uses the tab override over the engine default", async () => {
    useChatStore.setState({ activeEngine: "omp", models: { omp: "kimi-k3" } });
    useChatStore.getState().startNewChat(WS);
    await useChatStore.getState().setModel("omp", "fufei/kimi-k3");
    await useChatStore.getState().setEffort("omp", "low");

    await useChatStore.getState().send("hi", []);
    expect(vi.mocked(ipc.sendMessage)).toHaveBeenCalledWith(
      expect.objectContaining({
        engine: "omp",
        model: "fufei/kimi-k3",
        effort: "low",
      }),
    );
  });

  it("a message counts for the sidebar's order as soon as it is sent, and adds no row", async () => {
    const at = (sessionId: string) => useChatStore.getState().sessions.find((row) => row.sessionId === sessionId)?.updatedAt;
    const row = { engine: "codex", workspacePath: "/ws", title: "old", updatedAt: 1 } as SessionMeta;
    useChatStore.setState({ sessions: [{ ...row, sessionId: "other" }, { ...row, sessionId: "s1" }] });
    await useChatStore.getState().selectSession("codex", "s1", "/ws");
    await useChatStore.getState().send("again", []);
    expect(at("s1")).toBeGreaterThan(1);
    expect(at("other")).toBe(1);
    expect(useChatStore.getState().sessions.map((s) => s.title)).toEqual(["old", "old"]);
  });

  it("a tab without overrides sends with the engine default", async () => {
    useChatStore.setState({ activeEngine: "omp", models: { omp: "kimi-k3" } });
    useChatStore.getState().startNewChat(WS);

    await useChatStore.getState().send("hi", []);
    expect(vi.mocked(ipc.sendMessage)).toHaveBeenCalledWith(
      expect.objectContaining({ model: "kimi-k3", effort: null }),
    );
  });

  it("retargeting a pending tab to another engine drops the old overrides", async () => {
    useChatStore.setState({ activeEngine: "omp" });
    useChatStore.getState().startNewChat(WS);
    await useChatStore.getState().setModel("omp", "fufei/kimi-k3");
    await useChatStore.getState().setEffort("omp", "max");

    useChatStore.getState().setActiveEngine("claude");
    const s = useChatStore.getState();
    expect(s.active?.engine).toBe("claude");
    expect(s.active?.model).toBeUndefined();
    expect(s.active?.effort).toBeUndefined();
  });

});

describe.each(["codebuddy", "claude"])("closing a %s tab", (engine) => {
  it("releases only the closed session's CLI process", () => {
    resetStore();
    vi.mocked(ipc.closeIdleProcess).mockClear();
    const closing = { engine, sessionId: "closing", workspacePath: WS };
    const remaining = { engine, sessionId: "remaining", workspacePath: WS };
    useChatStore.setState({ active: remaining, openTabs: [closing, remaining] });

    useChatStore.getState().closeTab(closing.engine, closing.sessionId, WS);

    expect(ipc.closeIdleProcess).toHaveBeenCalledExactlyOnceWith("closing");
    expect(ipc.interruptSession).not.toHaveBeenCalled();
    expect(useChatStore.getState().openTabs).toEqual([remaining]);
  });
});

describe("closed history budget after asynchronous updates", () => {
  const engine = "codex";
  const sessionId = "cache-native";
  const runId = "cache-run";
  const key = sessionKey(engine, sessionId, WS);
  const event = { engine, sessionId, runId };
  const done = { ...event, seq: 1, kind: "done" as const, data: { usage: null } };
  // One tool result exceeds the entire closed-tab budget.
  const largeRow = { seq: 1, role: "tool", text: "", result: "x".repeat(8_000_000), ts: null };
  let emit: Parameters<typeof listenEngineEvents>[0];

  beforeAll(async () => {
    resetStore();
    await useChatStore.getState().init();
    emit = vi.mocked(listenEngineEvents).mock.calls.at(-1)![0];
  });
  beforeEach(resetStore);
  afterEach(() => {
    runRouting.delete(runId);
    untrackRun(runId);
    settledRuns.delete(runId);
    resetStore();
    useChatStore.setState({ sessions: [] });
  });

  it.each([false, true])("checks the tab again when history lands (reopened=%s)", async (reopened) => {
    const page = Promise.withResolvers<SessionPage>();
    vi.mocked(ipc.loadSessionPage).mockReturnValueOnce(page.promise);
    const loading = useChatStore.getState().selectSession(engine, sessionId, WS);
    useChatStore.getState().closeTab(engine, sessionId, WS);
    if (reopened) await useChatStore.getState().selectSession(engine, sessionId, WS);
    page.resolve({ messages: [largeRow], subagentHistory: [], nextBefore: null });
    await loading;
    await Promise.resolve();
    expect(useChatStore.getState().bySession[key]?.messages.length ?? 0).toBe(reopened ? 1 : 0);
  });

  async function closeRunningTab(id: string | null) {
    const tab = { engine, sessionId: id, workspacePath: WS };
    const from = sessionKey(engine, id, WS);
    runRouting.set(runId, from);
    useChatStore.setState({
      active: tab, openTabs: [tab],
      bySession: { [from]: { ...EMPTY_SESSION, streaming: true, messages: [largeRow] } },
      streamingByKey: { [from]: true },
    });
    useChatStore.getState().closeTab(engine, id, WS);
    await Promise.resolve();
    expect(useChatStore.getState().openTabs).toHaveLength(0);
    expect(useChatStore.getState().bySession[from]?.messages).toHaveLength(1);
  }

  it.each(["done", "error"] as const)("releases the closed transcript on %s without another close", async (kind) => {
    await closeRunningTab(sessionId);
    emit([kind === "done" ? done : { ...event, seq: 1, kind, data: "failed" }]);
    await Promise.resolve();
    expect(useChatStore.getState().bySession[key]?.messages.length ?? 0).toBe(0);
  });

  it("keeps a tab reopened before the terminal event's cleanup runs", async () => {
    await closeRunningTab(sessionId);
    emit([done]);
    await useChatStore.getState().selectSession(engine, sessionId, WS);
    await Promise.resolve();
    expect(useChatStore.getState().bySession[key]?.messages).toHaveLength(1);
  });

  it("keeps the transcript when a run resumes in the same batch, then releases it on the final done", async () => {
    await closeRunningTab(sessionId);
    emit([done, { ...event, seq: 2, kind: "turn_resumed", data: null }]);
    await Promise.resolve();
    expect(useChatStore.getState().streamingByKey[key]).toBe(true);
    expect(useChatStore.getState().bySession[key]?.messages).toHaveLength(1);
    emit([{ ...done, seq: 3 }]);
    await Promise.resolve();
    expect(useChatStore.getState().bySession[key]?.messages.length ?? 0).toBe(0);
  });

  it("requires an explicit resume after eviction, then budgets the follow-up too", async () => {
    await closeRunningTab(sessionId);
    emit([done]);
    await Promise.resolve();
    emit([{ ...event, seq: 2, kind: "message", data: largeRow }]);
    expect(useChatStore.getState().bySession[key]).toBeUndefined();
    emit([{ ...event, seq: 3, kind: "turn_resumed", data: null },
      { ...event, seq: 4, kind: "message", data: largeRow }]);
    const state = useChatStore.getState();
    expect(state.streamingByKey[key]).toBe(true);
    expect(state.bySession[key].historyEvicted).toBe(true);
    expect(state.bySession[key].messages).toHaveLength(1);
    emit([{ ...done, seq: 5 }]);
    await Promise.resolve();
    expect(useChatStore.getState().bySession[key]).toBeUndefined();
  });

  it("does not restore an evicted follow-up route after deletion", async () => {
    await closeRunningTab(sessionId);
    emit([done]);
    await Promise.resolve();
    await useChatStore.getState().deleteSession(engine, sessionId);
    emit([{ ...event, seq: 2, kind: "turn_resumed", data: null }]);
    expect(useChatStore.getState().bySession[key]).toBeUndefined();
    expect(runRouting.has(runId)).toBe(false);
  });

  it("does not send late events to a different engine sharing the native id", async () => {
    await closeRunningTab(sessionId);
    emit([done]);
    await Promise.resolve();
    const other = sessionKey("omp", sessionId, WS);
    useChatStore.setState({ bySession: { [other]: EMPTY_SESSION } });
    emit([{ ...event, seq: 2, kind: "warn", data: "late" },
      { ...event, seq: 3, kind: "usage", data: { input_tokens: 42 } }]);
    expect(useChatStore.getState().bySession[other]).toBe(EMPTY_SESSION);
    expect(useChatStore.getState().bySession[key]).toBeUndefined();
    emit([{ ...event, runId: "observed", seq: 4, kind: "message", data: largeRow }]);
    expect(useChatStore.getState().streamingByKey[key]).toBe(true);
    emit([{ ...done, runId: "observed", seq: 5 }]);
    await Promise.resolve();
    expect(useChatStore.getState().bySession[key]).toBeUndefined();
    expect(useChatStore.getState().bySession[other]).toBe(EMPTY_SESSION);
    settledRuns.delete("observed");
  });

  it("merges a plan arriving after eviction with the reloaded transcript", async () => {
    await closeRunningTab(sessionId);
    emit([done]);
    await Promise.resolve();
    const review: PlanReview = {
      planId: "after", revision: 1, engine, sessionId, workspacePath: WS, runId,
      title: "Plan", content: "Plan", contentHash: "hash", complete: true, reviewKind: "next_turn",
      nativePlanId: null, execPermission: "auto", status: "awaiting_review", execution: "not_started",
      decisionIntentAt: null, appliedAt: null, createdAt: 1, updatedAt: 1, supersededBy: null,
    };
    emit([{ ...event, seq: 2, kind: "plan_review", data: review }]);
    vi.mocked(ipc.loadSessionPage).mockResolvedValueOnce({
      messages: [largeRow], subagentHistory: [], nextBefore: null,
    });
    await useChatStore.getState().selectSession(engine, sessionId, WS);
    expect(useChatStore.getState().bySession[key].messages.map(m => m.role)).toEqual(["tool", "plan_review"]);
  });

  it("a history read across an explicit resume cannot erase the live follow-up", async () => {
    await closeRunningTab(sessionId);
    emit([done]);
    await Promise.resolve();
    const page = Promise.withResolvers<SessionPage>();
    vi.mocked(ipc.loadSessionPage).mockReturnValueOnce(page.promise);
    const loading = useChatStore.getState().selectSession(engine, sessionId, WS);
    emit([{ ...event, seq: 2, kind: "turn_resumed", data: null },
      { ...event, seq: 3, kind: "message", data: { ...largeRow, result: "follow-up" } }]);
    page.resolve({ messages: [largeRow], subagentHistory: [], nextBefore: null });
    await loading;
    await useChatStore.getState().selectSession(engine, sessionId, WS);
    expect(useChatStore.getState().bySession[key].messages.map(m => m.result)).toEqual(["follow-up"]);
    emit([{ ...done, seq: 4 }]);
    const messages = [largeRow, { ...largeRow, seq: 2, result: "follow-up" }];
    vi.mocked(ipc.loadSessionPage).mockResolvedValueOnce({ messages, subagentHistory: [], nextBefore: null });
    await useChatStore.getState().selectSession(engine, sessionId, WS);
    expect(useChatStore.getState().bySession[key].messages).toEqual(messages);
    expect(useChatStore.getState().bySession[key].historyEvicted).toBe(false);
  });

  it("follows a closed first turn when its session event assigns the native id", async () => {
    await closeRunningTab(null);
    emit([{ ...event, sessionId: null, seq: 1, kind: "session", data: sessionId }]);
    await Promise.resolve();
    expect(useChatStore.getState().bySession[key]?.messages).toHaveLength(1);
    emit([{ ...done, seq: 2 }]);
    await Promise.resolve();
    expect(useChatStore.getState().bySession[key]?.messages.length ?? 0).toBe(0);
  });

  it("follows a closed first turn when the send response assigns the native id", async () => {
    const tab = { engine, sessionId: null, workspacePath: WS };
    useChatStore.setState({ activeEngine: engine, active: tab, openTabs: [tab] });
    const launch = Promise.withResolvers<{ runId: string; sessionId: string | null }>();
    vi.mocked(ipc.sendMessage).mockReturnValueOnce(launch.promise);
    const sending = useChatStore.getState().send("hello", []);
    await vi.waitFor(() => expect(ipc.sendMessage).toHaveBeenCalledTimes(1));
    useChatStore.getState().closeTab(engine, null, WS);
    launch.resolve({ runId, sessionId });
    await sending;
    emit([{ ...event, seq: 1, kind: "message", data: largeRow }]);
    await Promise.resolve();
    expect(useChatStore.getState().bySession[key]?.messages).toHaveLength(2);
    emit([{ ...done, seq: 2 }]);
    await Promise.resolve();
    expect(useChatStore.getState().bySession[key]?.messages.length ?? 0).toBe(0);
  });

  it.each([true, false])("a late send response cannot revive routing (announced=%s)", async (announced) => {
    const tab = { engine, sessionId: null, workspacePath: WS };
    const pending = sessionKey(engine, null, WS);
    useChatStore.setState({ activeEngine: engine, active: tab, openTabs: [tab] });
    const launch = Promise.withResolvers<{ runId: string; sessionId: string }>();
    vi.mocked(ipc.sendMessage).mockReturnValueOnce(launch.promise);
    const sending = useChatStore.getState().send("hello", []);
    await vi.waitFor(() => expect(ipc.sendMessage).toHaveBeenCalledTimes(1));
    const id = vi.mocked(ipc.sendMessage).mock.calls[0][0].runId!;
    useChatStore.setState({ drafts: { [pending]: "next draft" } });
    useChatStore.getState().closeTab(engine, null, WS);
    if (announced) emit([{ ...event, runId: id, sessionId: null, seq: 1, kind: "session", data: sessionId }]);
    emit([{ ...event, runId: id, seq: 2, kind: "message", data: largeRow }, { ...done, runId: id, seq: 3 }]);
    await Promise.resolve();
    expect(runRouting.has(id)).toBe(false);
    launch.resolve({ runId: id, sessionId });
    await sending;
    expect(runRouting.has(id)).toBe(false);
    expect(useChatStore.getState().drafts[key]).toBe("next draft");
    expect(useChatStore.getState().bySession[pending]).toBeUndefined();
    emit([{ ...event, runId: id, seq: 4, kind: "turn_resumed", data: null }]);
    expect(runRouting.get(id)).toBe(key);
    emit([{ ...done, runId: id, seq: 5 }]);
    settledRuns.delete(id);
  });

  it.each(["draft", "sending", "rejected"] as const)(
    "a late receipt cannot claim a replacement pending tab (%s)", async (replacement) => {
      const tab = { engine, sessionId: null, workspacePath: WS };
      const pending = sessionKey(engine, null, WS);
      useChatStore.setState({ activeEngine: engine, active: tab, openTabs: [tab] });
      const original = Promise.withResolvers<{ runId: string; sessionId: string }>();
      vi.mocked(ipc.sendMessage).mockReturnValueOnce(original.promise);
      const sending = useChatStore.getState().send("first", []);
      await vi.waitFor(() => expect(ipc.sendMessage).toHaveBeenCalledTimes(1));
      const id = vi.mocked(ipc.sendMessage).mock.calls[0][0].runId!;
      useChatStore.getState().closeTab(engine, null, WS);
      emit([{ ...event, runId: id, seq: 1, kind: "message", data: largeRow }, { ...done, runId: id }]);
      await Promise.resolve();
      expect(useChatStore.getState().bySession[pending]).toBeUndefined();

      useChatStore.getState().startNewChat(WS, engine);
      if (replacement !== "draft") {
        vi.mocked(ipc.sendMessage).mockResolvedValueOnce({ runId, sessionId: null });
        await useChatStore.getState().send("second", []);
      }
      useChatStore.setState({ drafts: { [pending]: "another draft" } });
      const before = useChatStore.getState();
      if (replacement === "rejected") original.reject(new Error("late receipt"));
      else original.resolve({ runId: id, sessionId });
      await sending;
      const after = useChatStore.getState();
      expect(after.active).toEqual(before.active);
      expect(after.bySession[pending]).toBe(before.bySession[pending]);
      expect(after.drafts[pending]).toBe("another draft");
      expect(after.streamingByKey).toEqual(before.streamingByKey);
      expect(runRouting.has(id)).toBe(false);
      settledRuns.delete(id);
    },
  );
});

describe("stop during an in-flight send", () => {
  beforeEach(resetStore);

  it("kills the run when Stop is pressed before sendMessage resolves", async () => {
    // Existing resumed session: the tab already carries a native id, so the
    // send takes the run-routing branch (no id adoption).
    const tab = { engine: "omp", sessionId: "sess-42", workspacePath: WS };
    useChatStore.setState({ activeEngine: "omp", openTabs: [tab], active: tab });

    // Hold the actual launch open so Stop precedes its acknowledgement.
    const { promise, resolve: resolveSend } = Promise.withResolvers<{
      runId: string;
      sessionId: string | null;
    }>();
    vi.mocked(ipc.sendMessage).mockReturnValueOnce(promise);

    const sending = useChatStore.getState().send("hello", []);
    await vi.waitFor(() => expect(ipc.sendMessage).toHaveBeenCalledTimes(1));
    // User presses Stop mid-flight.
    await useChatStore.getState().interrupt();
    expect(useChatStore.getState().bySession["omp/sess-42"]?.interrupted).toBe(
      true,
    );
    // The stop could not have killed anything yet: no run id existed.
    expect(vi.mocked(ipc.interruptSession)).not.toHaveBeenCalledWith("run-9");

    resolveSend({ runId: "run-9", sessionId: null });
    await sending;

    // sendPrompt saw the interrupted flag once the ids materialized and
    // killed the run that Stop could not reach.
    expect(vi.mocked(ipc.interruptSession)).toHaveBeenCalledWith("run-9");
  });

  it("cancels only the old run when its acknowledgement follows a replacement launch", async () => {
    const tab = { engine: "omp", sessionId: "overlap-session", workspacePath: WS };
    const key = "omp/overlap-session";
    useChatStore.setState({ activeEngine: "omp", openTabs: [tab], active: tab });
    const oldLaunch = Promise.withResolvers<{ runId: string; sessionId: string | null }>();
    vi.mocked(ipc.sendMessage).mockReturnValueOnce(oldLaunch.promise);
    const oldSending = useChatStore.getState().send("first", []);
    try {
      await vi.waitFor(() => expect(ipc.sendMessage).toHaveBeenCalledTimes(1));
      await useChatStore.getState().interrupt();
      vi.mocked(ipc.sendMessage).mockResolvedValueOnce({ runId: "run-overlap-b", sessionId: tab.sessionId });
      await useChatStore.getState().send("replacement", []);
      vi.mocked(ipc.interruptSession).mockClear();
      oldLaunch.resolve({ runId: "run-overlap-a", sessionId: tab.sessionId });
      await oldSending;
      expect(ipc.interruptSession).toHaveBeenCalledWith("run-overlap-a");
      expect(ipc.interruptSession).not.toHaveBeenCalledWith(tab.sessionId);
      expect(ipc.interruptSession).not.toHaveBeenCalledWith("run-overlap-b");
      expect(useChatStore.getState().streamingByKey[key]).toBe(true);
      handleEngineEvents([
        { runId: "run-overlap-b", sessionId: tab.sessionId, engine: "omp", seq: 1, kind: "done", data: { usage: null } },
      ], engineDeps());
      await Promise.resolve();
      expect(useChatStore.getState().streamingByKey[key]).toBeFalsy();
    } finally {
      oldLaunch.resolve({ runId: "run-overlap-a", sessionId: tab.sessionId });
      await oldSending;
    }
  });
});

describe("compactContext and refreshSessionUsage", () => {
  beforeEach(resetStore);

  it("retries a successful but unchanged history read until the final usage is persisted", async () => {
    const key = "codex/delayed-write";
    const previous = { input_tokens: 1000, model_context_window: 200000 };
    const latest = { input_tokens: 90000, model_context_window: 1000000 };
    useChatStore.setState({ bySession: { [key]: { ...EMPTY_SESSION, usage: previous } } });
    vi.mocked(ipc.loadSessionPage)
      .mockResolvedValueOnce({ messages: [{ usage: previous }] } as any)
      .mockResolvedValueOnce({ messages: [{ usage: latest }] } as any);
    await useChatStore.getState().refreshSessionUsage(key);
    expect(useChatStore.getState().bySession[key].usage).toEqual(latest);
  });

  it("refreshes an existing session before sending without waiting for history", async () => {
    const tab = { engine: "codex", sessionId: "before-send", workspacePath: WS };
    const key = "codex/before-send";
    useChatStore.setState({ active: tab, openTabs: [tab], bySession: { [key]: { ...EMPTY_SESSION } } });
    const history = Promise.withResolvers<any>();
    vi.mocked(ipc.loadSessionPage).mockReturnValueOnce(history.promise);
    await useChatStore.getState().send("hello", []);
    expect(ipc.loadSessionPage).toHaveBeenLastCalledWith("codex", "before-send", 100);
    expect(ipc.sendMessage).toHaveBeenCalled();
    history.resolve({ messages: [], nextBefore: null, subagentHistory: [] });
  });

  it("refreshes again when a send fails before any engine event", async () => {
    const tab = { engine: "codex", sessionId: "failed-send", workspacePath: WS };
    const key = "codex/failed-send";
    useChatStore.setState({ active: tab, openTabs: [tab], bySession: { [key]: { ...EMPTY_SESSION } } });
    vi.mocked(ipc.loadSessionPage).mockClear();
    vi.mocked(ipc.sendMessage).mockRejectedValueOnce(new Error("spawn failed"));
    await useChatStore.getState().send("hello", []);
    expect(ipc.loadSessionPage).toHaveBeenCalledTimes(2);
    expect(useChatStore.getState().bySession[key].streaming).toBe(false);
  });

  it("refreshing a closed background session reads its own id, not the active tab", async () => {
    const active = { engine: "claude", sessionId: "foreground", workspacePath: WS };
    const key = "codex/background";
    useChatStore.setState({ active, openTabs: [active], bySession: { [key]: { ...EMPTY_SESSION } } });
    await useChatStore.getState().refreshSessionUsage(key);
    expect(ipc.loadSessionPage).toHaveBeenLastCalledWith("codex", "background", 100);
  });

  it("a slow refresh cannot overwrite newer live usage or lose a 1M window", async () => {
    const key = "codex/refresh-race";
    const oldUsage = { input_tokens: 1000, model_context_window: 1_000_000 };
    useChatStore.setState({ bySession: { [key]: { ...EMPTY_SESSION, usage: oldUsage } } });
    const history = Promise.withResolvers<any>();
    vi.mocked(ipc.loadSessionPage).mockReturnValueOnce(history.promise);
    const refreshing = useChatStore.getState().refreshSessionUsage(key);
    const latestUsage = { input_tokens: 90000, model_context_window: 1_000_000 };
    useChatStore.setState({ bySession: { [key]: { ...EMPTY_SESSION, usage: latestUsage } } });
    history.resolve({ messages: [{ usage: { input_tokens: 2000 } }] });
    await refreshing;
    expect(useChatStore.getState().bySession[key].usage).toBe(latestUsage);
    vi.mocked(ipc.loadSessionPage).mockResolvedValueOnce({ messages: [{ usage: { input_tokens: 91000 } }] } as any);
    await useChatStore.getState().refreshSessionUsage(key);
    expect(useChatStore.getState().bySession[key].usage).toEqual({ input_tokens: 91000, model_context_window: 1_000_000 });
  });

  it("a claude turn-sum settles down to the smaller occupancy the file holds", async () => {
    const key = "claude/turn-sum";
    // What a claude result line carries: every request of the turn added up
    // (billing), which is far past the window the meter measures against. The
    // transcript keeps the last request's prompt — the real occupancy.
    const turnSum = {
      input_tokens: 51_755,
      output_tokens: 5_713,
      cache_read_input_tokens: 4_900_000,
      model_context_window: 1_000_000,
    };
    useChatStore.setState({ bySession: { [key]: { ...EMPTY_SESSION, usage: turnSum } } });
    const occupancy = {
      input_tokens: 600,
      output_tokens: 927,
      cache_read_input_tokens: 162_176,
    };
    vi.mocked(ipc.loadSessionPage).mockResolvedValueOnce({
      messages: [{ seq: 1, role: "assistant", text: "hi", ts: "2026-09-18T00:00:00Z", usage: occupancy }],
    } as any);
    await useChatStore.getState().refreshSessionUsage(key);
    // The decrease must land — a re-read is newer than a turn sum, not staler —
    // while the window only the live report knew survives the swap.
    expect(useChatStore.getState().bySession[key]?.usage).toEqual({
      ...occupancy,
      model_context_window: 1_000_000,
    });
  });

  it("refreshSessionUsage updates session usage from session history", async () => {
    const tab = { engine: "claude", sessionId: "sess-compact", workspacePath: WS };
    const key = "claude/sess-compact";
    useChatStore.setState({
      activeEngine: "claude",
      openTabs: [tab],
      active: tab,
      bySession: {
        [key]: { ...EMPTY_SESSION },
      },
    });

    const mockUsage = { inputTokens: 1200, outputTokens: 300, totalTokens: 1500 };
    vi.mocked(ipc.loadSessionPage).mockResolvedValueOnce({
      messages: [
        {
          seq: 1,
          role: "assistant",
          text: "hello",
          ts: "2026-09-10T12:00:00Z",
          usage: mockUsage,
        },
      ] as any,
      nextBefore: null,
      subagentHistory: [],
    });

    await useChatStore.getState().refreshSessionUsage(key);

    expect(ipc.loadSessionPage).toHaveBeenCalledWith("claude", "sess-compact", 100);
    expect(useChatStore.getState().bySession[key]?.usage).toEqual(mockUsage);
  });

  it("preserves the active Claude session when native deletion or rename is refused", async () => {
    const meta: SessionMeta = {
      engine: "claude", sessionId: "busy-native", workspacePath: WS,
      filePath: "/tmp/busy-native.jsonl", fileSize: 1, fileMtimeMs: 1,
      title: "Original name", customTitle: null, preview: "", createdAt: 1, updatedAt: 1,
      messageCount: 1, pinned: false,
    };
    const key = "claude/busy-native";
    const current = { ...EMPTY_SESSION, streaming: true };
    const tab = { engine: "claude", sessionId: "busy-native", workspacePath: WS };
    useChatStore.setState({ sessions: [meta], openTabs: [tab], active: tab,
      bySession: { [key]: current }, streamingByKey: { [key]: true } });
    vi.mocked(ipc.deleteSession).mockRejectedValueOnce("THOCK_SESSION_NATIVE_BUSY: running");
    await useChatStore.getState().deleteSession("claude", "busy-native");
    expect(useChatStore.getState().sessions).toEqual([meta]);
    expect(useChatStore.getState().openTabs).toEqual([tab]);
    expect(useChatStore.getState().bySession[key]).toBe(current);
    expect(useChatStore.getState().streamingByKey[key]).toBe(true);
    expect(useChatStore.getState().actionError).toBeTruthy();
    vi.mocked(ipc.renameSession).mockRejectedValueOnce("THOCK_SESSION_NATIVE_BUSY: saving");
    await useChatStore.getState().renameSession("claude", "busy-native", "New name");
    expect(useChatStore.getState().sessions[0].title).toBe("Original name");
    expect(useChatStore.getState().actionError).toBeTruthy();
  });

  it("archiveSession hides the row, closes its tab, and remembers the key", async () => {
    const meta: SessionMeta = {
      engine: "codex",
      sessionId: "archive-1",
      workspacePath: WS,
      filePath: "/tmp/archive-1.jsonl",
      fileSize: 1,
      fileMtimeMs: 1,
      title: "archive me",
      preview: "",
      createdAt: 1,
      updatedAt: 2,
      messageCount: 1,
      pinned: false,
      customTitle: null,
    };
    const tab = { engine: meta.engine, sessionId: meta.sessionId, workspacePath: WS };
    useChatStore.setState({
      sessions: [meta],
      openTabs: [tab],
      active: tab,
      bySession: { "codex/archive-1": { ...EMPTY_SESSION } },
    });

    await useChatStore.getState().archiveSession(meta);

    expect(ipc.archiveSession).toHaveBeenCalledWith(meta);
    expect(useChatStore.getState().sessions).toEqual([]);
    expect(useChatStore.getState().openTabs).toEqual([]);
    expect(useChatStore.getState().active).toBeNull();
    expect(useChatStore.getState().archivedSessionKeys["codex/archive-1"]).toBe(true);
    expect(useChatStore.getState().bySession["codex/archive-1"]).toBeUndefined();
  });

  it("pinModels(updates, false) only updates in-memory models, leaving the persisted defaults alone", async () => {
    vi.mocked(ipc.updateAppSettings).mockClear();
    await useChatStore.getState().pinModels({ omp: "remote-only-model" }, false);
    expect(useChatStore.getState().models.omp).toBe("remote-only-model");
    expect(ipc.updateAppSettings).not.toHaveBeenCalled();
  });

  it("pinModels persists by default: writes settings.defaultModels", async () => {
    vi.mocked(ipc.updateAppSettings).mockClear();
    await useChatStore.getState().pinModels({ omp: "m1" });
    expect(useChatStore.getState().models.omp).toBe("m1");
    expect(ipc.updateAppSettings).toHaveBeenCalledWith(
      expect.objectContaining({ defaultModels: expect.objectContaining({ omp: "m1" }) }),
    );
  });

  it("compactContext sends /compact and invokes refreshSessionUsage after compaction finishes", async () => {
    const tab = { engine: "claude", sessionId: "sess-compact", workspacePath: WS };
    const key = "claude/sess-compact";
    useChatStore.setState({
      activeEngine: "claude",
      openTabs: [tab],
      active: tab,
      bySession: {
        [key]: {
          ...EMPTY_SESSION,
          usage: { inputTokens: 50000, outputTokens: 5000 },
        },
      },
      streamingByKey: {},
    });

    const newUsage = { inputTokens: 10000, outputTokens: 1000 };
    vi.mocked(ipc.loadSessionPage).mockResolvedValueOnce({
      messages: [
        {
          seq: 2,
          role: "assistant",
          text: "compacted",
          ts: "2026-09-10T12:00:00Z",
          usage: newUsage,
        },
      ] as any,
      nextBefore: null,
      subagentHistory: [],
    });

    const compactPromise = useChatStore.getState().compactContext(key, { trigger: "threshold" });
    expect(useChatStore.getState().bySession[key]?.compaction).toMatchObject({
      automatic: false,
      trigger: "threshold",
    });

    // Verify /compact message was sent
    await vi.waitFor(() => expect(ipc.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ prompt: "/compact" }),
    ));

    // Simulate completion by clearing streamingByKey
    useChatStore.setState({
      streamingByKey: {},
      bySession: {
        ...useChatStore.getState().bySession,
        [key]: {
          ...useChatStore.getState().bySession[key]!,
          streaming: false,
        },
      },
    });

    await compactPromise;

    expect(ipc.loadSessionPage).toHaveBeenCalledWith("claude", "sess-compact", 100);
    expect(useChatStore.getState().bySession[key]?.usage).toEqual(newUsage);
    expect(useChatStore.getState().bySession[key]?.compaction).toBeNull();
  });

  const compacting = (automatic: boolean) => ({
    ...EMPTY_SESSION,
    messages: [
      { seq: 1, role: "user", text: "/compact", ts: null },
      { seq: 2, role: "assistant", text: "Going on.", ts: null },
      { seq: 3, role: "user", text: "/compact keep the names", ts: null },
    ],
    compaction: { automatic, startedAt: 1 },
  });

  it("a compaction that did not end well says so on the row that asked for it, only there", () => {
    const before = compacting(false);
    const after = abandonCompaction(before, "stopped");
    expect(after.compaction).toBeNull();
    expect(after.messages.map((row) => row.notCompacted)).toEqual([undefined, undefined, "stopped"]);
    expect(after.messages[0]).toBe(before.messages[0]);
  });

  it.each([
    ["the engine reports an error", "failed"],
    ["the engine says that no summary was made", "failed"],
    ["the user presses Stop", "stopped"],
  ] as const)("when %s the line does not say that the chat was summed up", async (how, expected) => {
    const tab = { engine: "claude", sessionId: `sess-not-${expected}-${how.length}`, workspacePath: WS };
    const key = `claude/${tab.sessionId}`;
    useChatStore.setState({ activeEngine: "claude", openTabs: [tab], active: tab, bySession: { [key]: EMPTY_SESSION }, streamingByKey: {} });
    const launch = Promise.withResolvers<{ runId: string; sessionId: string }>();
    vi.mocked(ipc.sendMessage).mockClear();
    vi.mocked(ipc.sendMessage).mockReturnValueOnce(launch.promise);
    const compacted = useChatStore.getState().compactContext(key);
    await vi.waitFor(() => expect(ipc.sendMessage).toHaveBeenCalledWith(expect.objectContaining({ prompt: "/compact" })));
    const runId = vi.mocked(ipc.sendMessage).mock.calls[0][0].runId!;
    launch.resolve({ runId, sessionId: tab.sessionId });
    const event = { engine: "claude", sessionId: tab.sessionId, runId };
    if (how === "the user presses Stop") {
      await useChatStore.getState().interrupt();
    } else if (how === "the engine reports an error") {
      handleEngineEvents([{ ...event, seq: 1, kind: "error", data: "no room" }], engineDeps());
    } else {
      handleEngineEvents([
        { ...event, seq: 1, kind: "compaction", data: { active: true, reason: null, failed: false } },
        { ...event, seq: 2, kind: "compaction", data: { active: false, reason: null, failed: true } },
        { ...event, seq: 3, kind: "done", data: { usage: null } },
      ], engineDeps());
    }
    const session = useChatStore.getState().bySession[key];
    expect(session.compaction).toBeNull();
    expect(session.messages.find((row) => row.text === "/compact")?.notCompacted).toBe(expected);
    await compacted;
    runRouting.delete(runId);
  });

  it("the engine's own compaction has no row to mark", () => {
    const before = compacting(true);
    expect(abandonCompaction(before, "failed")).toEqual({ compaction: null, messages: before.messages });
  });

  it("nothing is marked when no compaction was running", () => {
    const before = { ...compacting(false), compaction: null };
    expect(abandonCompaction(before, "failed").messages).toBe(before.messages);
  });
});

describe("model selection is per session", () => {
  beforeEach(resetStore);

  const sess = (id: string) => ({
    engine: "omp",
    sessionId: id,
    workspacePath: WS,
  });

  it("picking a model inside a session leaves the engine default alone", async () => {
    // Two sessions of the SAME CLI: the complaint is that choosing a model in
    // one changed the other, because the pick was written as the engine-wide
    // default.
    const a = sess("s-a");
    const b = sess("s-b");
    useChatStore.setState({ activeEngine: "omp", openTabs: [a, b], active: a });

    await useChatStore.getState().setModel("omp", "deepseek-v4-flash");

    expect(useChatStore.getState().models.omp).toBe("kimi-k3");
    const tabA = useChatStore.getState().openTabs.find((t) => t.sessionId === "s-a");
    const tabB = useChatStore.getState().openTabs.find((t) => t.sessionId === "s-b");
    expect(tabA?.model).toBe("deepseek-v4-flash");
    expect(tabB?.model).toBeUndefined();
  });

  it("a pending new chat still edits the engine default", async () => {
    // The starting choice for future conversations is made on a new-chat tab.
    useChatStore.setState({ activeEngine: "omp", openTabs: [], active: null });
    useChatStore.getState().startNewChat(WS);
    await useChatStore.getState().setModel("omp", "glm-5.3-flash");

    expect(useChatStore.getState().models.omp).toBe("glm-5.3-flash");
    // and the pending tab carries it too
    expect(useChatStore.getState().active?.model).toBe("glm-5.3-flash");
  });

  it("continues a session on the model that session last requested", async () => {
    const a = sess("s-a");
    useChatStore.setState({
      activeEngine: "omp",
      openTabs: [a],
      active: a,
      models: { omp: "kimi-k3" },
      bySession: {
        "omp/s-a": {
          ...EMPTY_SESSION,
          requestedModel: "glm-5.3-flash",
          messages: [
            { seq: 1, role: "assistant", text: "hi", ts: null, model: "glm-5.3-flash" },
          ],
        },
      },
    });

    await useChatStore.getState().send("next", []);

    // Not the engine default: the conversation keeps its own model.
    expect(vi.mocked(ipc.sendMessage)).toHaveBeenCalledWith(
      expect.objectContaining({ model: "glm-5.3-flash" }),
    );
  });

  it("prefers the session's reported model over its history", async () => {
    const a = sess("s-a");
    useChatStore.setState({
      activeEngine: "omp",
      openTabs: [a],
      active: a,
      models: { omp: "kimi-k3" },
      bySession: {
        "omp/s-a": {
          ...EMPTY_SESSION,
          activeModel: "gpt-5.6-luna",
          requestedModel: "gpt-5.6-luna",
          messages: [
            { seq: 1, role: "assistant", text: "hi", ts: null, model: "glm-5.3-flash" },
          ],
        },
      },
    });

    await useChatStore.getState().send("next", []);
    expect(vi.mocked(ipc.sendMessage)).toHaveBeenCalledWith(
      expect.objectContaining({ model: "gpt-5.6-luna" }),
    );
  });

  it("an explicit per-session pick wins over the reported model", async () => {
    const a = sess("s-a");
    useChatStore.setState({
      activeEngine: "omp",
      openTabs: [{ ...a, model: "claude-opus-5" }],
      active: { ...a, model: "claude-opus-5" },
      models: { omp: "kimi-k3" },
      bySession: {
        "omp/s-a": { ...EMPTY_SESSION, activeModel: "gpt-5.6-luna", requestedModel: "gpt-5.6-luna" },
      },
    });

    await useChatStore.getState().send("next", []);
    expect(vi.mocked(ipc.sendMessage)).toHaveBeenCalledWith(
      expect.objectContaining({ model: "claude-opus-5" }),
    );
  });
  it("keeps an existing session's effort out of the engine default and sibling sessions", async () => {
    const a = sess("s-a");
    const b = sess("s-b");
    useChatStore.setState({
      activeEngine: "omp",
      openTabs: [a, b],
      active: a,
      efforts: { omp: "medium" },
    });

    await useChatStore.getState().setEffort("omp", "max");

    expect(useChatStore.getState().efforts.omp).toBe("medium");
    expect(vi.mocked(ipc.rememberSessionEffort)).toHaveBeenCalledWith(
      "omp",
      "s-a",
      "max",
    );
    useChatStore.setState({ active: b });
    await useChatStore.getState().send("next", []);
    expect(vi.mocked(ipc.sendMessage)).toHaveBeenLastCalledWith(
      expect.objectContaining({ effort: "medium" }),
    );
  });

  it("ignores a stale persisted tab effort for a native session", async () => {
    const stale = { ...sess("s-a"), effort: "max" as const };
    useChatStore.setState({
      activeEngine: "omp",
      openTabs: [stale],
      active: stale,
      efforts: { omp: "medium" },
      bySession: {
        "omp/s-a": { ...EMPTY_SESSION, activeEffort: "low" },
      },
    });

    await useChatStore.getState().send("next", []);

    expect(vi.mocked(ipc.sendMessage)).toHaveBeenCalledWith(
      expect.objectContaining({ effort: "low" }),
    );
  });
});

describe("refreshSessions and the not-yet-scanned session", () => {
  beforeEach(() => {
    resetStore();
    useChatStore.setState({ sessions: [], engines: [], workspaces: [] });
    vi.mocked(ipc.listSessions).mockResolvedValue([]);
  });

  const meta = (sessionId: string, title = "New session"): SessionMeta => ({
    engine: "omp",
    sessionId,
    workspacePath: WS,
    filePath: "",
    fileSize: 0,
    fileMtimeMs: 0,
    title,
    preview: "",
    createdAt: 1,
    updatedAt: 2,
    messageCount: 1,
    pinned: false,
    customTitle: null,
  });

  it.each([false, true])("joins a live reply and question to the first page once (overlap=%s)", async (overlap) => {
    const sessionId = "observed-history";
    const key = "codex/" + sessionId;
    const event = { engine: "codex", sessionId, runId: "observed-history-run" };
    const page = Promise.withResolvers<SessionPage>();
    vi.mocked(ipc.loadSessionPage).mockReturnValueOnce(page.promise);
    const loading = useChatStore.getState().selectSession("codex", sessionId, WS);
    handleEngineEvents([
      { ...event, seq: 1, kind: "delta", data: "中文🙂" },
      { ...event, seq: 2, kind: "question", data: {
        requestId: "ask-1", input: { questions: [{ question: "Which?", options: [{ label: "A" }] }] },
      } },
    ], engineDeps());
    const rows = () => useChatStore.getState().bySession[key].messages;
    expect(rows().map(m => m.text)).toEqual(["中文🙂", "Which?"]);
    const controlId = rows()[1].seq;
    const history = [{ seq: 10, role: "user", text: "past", ts: null }];
    if (overlap) history.push({ seq: 11, role: "assistant", text: "中文🙂", ts: null });
    page.resolve({ messages: history, nextBefore: 10, subagentHistory: [] });
    await loading;
    expect(rows().map(m => m.text)).toEqual(["past", "中文🙂", "Which?"]);
    expect(rows().map(m => m.seq)).toEqual([10, 11, 12]);
    await useChatStore.getState().respondToQuestion(key, controlId, { "Which?": "A" });
    expect(ipc.answerQuestion).toHaveBeenCalledWith(event.runId, "ask-1", { "Which?": "A" });
    expect(rows()[2].question?.status).toBe("answered");
    runRouting.delete(event.runId);
  });

  it("drains the pending prefix once and keeps the next delta on the same live row", async () => {
    const event = { engine: "codex", sessionId: "pending-prefix", runId: "prefix-run" };
    const page = Promise.withResolvers<SessionPage>();
    vi.mocked(ipc.loadSessionPage).mockReturnValueOnce(page.promise);
    const loading = useChatStore.getState().selectSession(event.engine, event.sessionId, WS);
    handleEngineEvents([{ ...event, seq: 1, kind: "delta", data: "中文🙂" }], engineDeps());
    page.resolve({ messages: [
      { seq: 7, role: "assistant", text: "中文🙂", ts: null },
      { seq: 8, role: "user", text: "again", ts: null },
      { seq: 9, role: "assistant", text: "中文🙂", ts: null },
    ], nextBefore: 7, subagentHistory: [] });
    await loading;
    handleEngineEvents([
      { ...event, seq: 2, kind: "delta", data: " and more" },
      { ...event, seq: 3, kind: "done", data: { usage: null } },
    ], engineDeps());
    const session = useChatStore.getState().bySession["codex/pending-prefix"];
    expect(session.messages.map(m => m.text)).toEqual(["中文🙂", "again", "中文🙂 and more"]);
    expect(session.messages.at(-1)).toMatchObject({ seq: 9, live: false });
    expect(session.nextBefore).toBe(7);
  });

  it("a late page preserves the partial reply and terminal error", async () => {
    const event = { engine: "codex", sessionId: "partial-error", runId: "partial-error-run" };
    const page = Promise.withResolvers<SessionPage>();
    vi.mocked(ipc.loadSessionPage).mockReturnValueOnce(page.promise);
    const loading = useChatStore.getState().selectSession(event.engine, event.sessionId, WS);
    handleEngineEvents([
      { ...event, seq: 1, kind: "delta", data: "partial" },
      { ...event, seq: 2, kind: "error", data: "session failed" },
    ], engineDeps());
    page.resolve({ messages: [{ seq: 1, role: "user", text: "past", ts: null }], nextBefore: null, subagentHistory: [] });
    await loading;
    const session = useChatStore.getState().bySession["codex/partial-error"];
    expect(session.messages.map(m => m.text)).toEqual(["past", "partial"]);
    expect(session).toMatchObject({ streaming: false, loading: false, error: "session failed" });
  });

  it("keeps the live tool and subsequent patches when the initial snapshot arrives", async () => {
    const event = { engine: "codex", sessionId: "observed-tool", runId: "tool-history-run" };
    const page = Promise.withResolvers<SessionPage>();
    vi.mocked(ipc.loadSessionPage).mockReturnValueOnce(page.promise);
    const loading = useChatStore.getState().selectSession(event.engine, event.sessionId, WS);
    const tool = { role: "tool", text: "Read", toolCallId: "call-1" };
    handleEngineEvents([{ ...event, seq: 1, kind: "message", data: tool }], engineDeps());
    page.resolve({ messages: [{ seq: 5, role: "user", text: "past", ts: null }], nextBefore: null, subagentHistory: [] });
    await loading;
    handleEngineEvents([{ ...event, seq: 2, kind: "message", data: { ...tool, patch: true, result: "ok" } }], engineDeps());
    const rows = useChatStore.getState().bySession["codex/observed-tool"].messages;
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({ seq: 6, ...tool, result: "ok" });
    runRouting.delete(event.runId);
  });

  it("keeps a live answer control bound to its request while history is loading", async () => {
    const key = "claude/history-race";
    const page = Promise.withResolvers<SessionPage>();
    vi.mocked(ipc.loadSessionPage).mockReturnValueOnce(page.promise);
    const loading = useChatStore.getState().selectSession("claude", "history-race", WS);
    runRouting.set("history-run", key);
    handleEngineEvents([{
      engine: "claude", sessionId: "history-race", runId: "history-run", seq: 1, kind: "question",
      data: { requestId: "live-q", input: { questions: [{ question: "Which?", options: [{ label: "A" }] }] } },
    }], engineDeps());
    const controlId = useChatStore.getState().bySession[key].messages[0].seq;
    page.resolve({ messages: [{ seq: controlId, role: "user", text: "past", ts: null }], nextBefore: null, subagentHistory: [] });
    await loading;
    expect(selectActiveMonitorStatuses(useChatStore.getState())[key]).toBe("question");
    await useChatStore.getState().respondToQuestion(key, controlId, { "Which?": "A" });
    expect(ipc.answerQuestion).toHaveBeenCalledWith("history-run", "live-q", { "Which?": "A" });
    expect(useChatStore.getState().bySession[key].messages.at(-1)?.question?.status).toBe("answered");
  });

  it.each(["success", "failure"])("ignores a late page %s after archiving", async (outcome) => {
    const item = { ...meta("archived-load"), engine: "claude" };
    const key = "claude/archived-load";
    const page = Promise.withResolvers<SessionPage>();
    useChatStore.setState({ sessions: [item] });
    vi.mocked(ipc.loadSessionPage).mockReturnValueOnce(page.promise);
    const reading = useChatStore.getState().selectSession(item.engine, item.sessionId, WS);
    await useChatStore.getState().archiveSession(item);
    if (outcome === "success") page.resolve({ messages: [], nextBefore: null, subagentHistory: [] });
    else page.reject(new Error("read failed"));
    await reading;
    expect(useChatStore.getState().bySession[key]).toBeUndefined();
    expect(selectActiveMonitorStatuses(useChatStore.getState())[key]).toBeUndefined();
  });

  it("evicts a large closed history, then reopens it and grants the original directory", async () => {
    const tab = { sessionId: "large-grant", engine: "claude", workspacePath: WS };
    const key = "claude/large-grant";
    useChatStore.setState({ sessions: [{ ...meta(tab.sessionId), ...tab }], active: tab, openTabs: [tab], bySession: {
      [key]: { ...EMPTY_SESSION, messages: [
        { role: "tool", text: "", result: "x".repeat(8_000_000), ts: null, seq: 1 },
        { role: "grant", text: "", path: "/test/grant", grant: { status: "pending" }, ts: null, seq: 2 },
      ] },
    } });
    useChatStore.getState().closeTab(tab.engine, tab.sessionId, WS);
    expect(useChatStore.getState().bySession[key].messages.map((m) => m.role)).toEqual(["grant"]);
    expect(selectActiveMonitorStatuses(useChatStore.getState())[key]).toBe("permission");
    vi.mocked(ipc.loadSessionPage).mockResolvedValueOnce({
      messages: [{ role: "user", seq: 8, text: "restored", ts: null }], nextBefore: null, subagentHistory: [],
    });
    await useChatStore.getState().selectSession(tab.engine, tab.sessionId, WS);
    expect(useChatStore.getState().bySession[key].messages.map((m) => m.role)).toEqual(["user", "grant"]);
    await useChatStore.getState().respondToGrant(key, 2, true);
    expect(ipc.grantRoot).toHaveBeenCalledWith("/test/grant");
    expect(selectActiveMonitorStatuses(useChatStore.getState())[key]).toBeUndefined();
  });

  it("restores only still-pending plans at startup, before opening any tab", async () => {
    const item = { ...meta("unopened"), engine: "codex" };
    const key = "codex/unopened";
    const pending: PlanReview = {
      planId: "open", revision: 1, engine: item.engine, sessionId: item.sessionId,
      workspacePath: WS, runId: "startup-run", title: "Plan", content: "Plan", contentHash: "hash",
      complete: true, reviewKind: "next_turn", nativePlanId: null, execPermission: "auto",
      status: "awaiting_review", execution: "not_started", decisionIntentAt: null, appliedAt: null,
      createdAt: 1, updatedAt: 1, supersededBy: null,
    };
    const snapshot = Promise.withResolvers<PlanReview[]>();
    vi.mocked(ipc.listPendingPlanReviews).mockReturnValueOnce(snapshot.promise);
    vi.mocked(ipc.listSessions).mockResolvedValueOnce([item]);
    vi.mocked(ipc.listEngines).mockResolvedValueOnce([]);
    vi.mocked(ipc.listPlanReviews).mockClear();
    const init = useChatStore.getState().init();
    const listener = vi.mocked(listenEngineEvents).mock.calls.at(-1)![0];
    listener([{ engine: "codex", sessionId: item.sessionId, runId: "startup-run", seq: 1,
      kind: "plan_review_settled", data: { planId: "already-settled", revision: 1, status: "approved" } }]);
    snapshot.resolve([pending, { ...pending, planId: "already-settled" }, { ...pending, planId: "absent", sessionId: "gone" }]);
    await init;
    expect(useChatStore.getState().openTabs).toEqual([]);
    expect(useChatStore.getState().pendingPlanReviewsByKey).toEqual({ [key]: [pending] });
    expect(ipc.listPlanReviews).not.toHaveBeenCalled();
  });

  it("reconciles a reattributed Windows Antigravity tab before reopening and sending", async () => {
    const root = "D:\\";
    const project = "D:\\Projects\\demo";
    const tab = { engine: "agy", sessionId: "agy-resume", workspacePath: root };
    const pending = { engine: "agy", sessionId: null, workspacePath: root };
    useChatStore.setState({
      active: tab,
      activeEngine: "agy",
      openTabs: [tab, pending],
      drafts: { "agy/agy-resume": "draft" },
    });
    vi.mocked(ipc.listSessions).mockResolvedValue([
      { ...meta(tab.sessionId), ...tab, workspacePath: project, filePath: "session.db" },
    ]);

    await useChatStore.getState().refreshSessions();
    expect(useChatStore.getState().active?.workspacePath).toBe(project);
    expect(useChatStore.getState().drafts["agy/agy-resume"]).toBe("draft");
    // Opening an old search result must also use the indexed project.
    await useChatStore.getState().selectSession("agy", tab.sessionId, root);
    await useChatStore.getState().selectSession("agy", tab.sessionId, project);
    expect(useChatStore.getState().openTabs).toEqual([{ ...tab, workspacePath: project }, pending]);
    await useChatStore.getState().send("continue", []);
    expect(ipc.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ engine: "agy", sessionId: tab.sessionId, workspacePath: project }),
    );
  });

  it("restores a single Windows Antigravity tab after its old workspace is removed", async () => {
    const root = "D:\\";
    const project = "D:\\Projects\\demo";
    const oldTab = { engine: "agy", sessionId: "agy-restored", workspacePath: root };
    const newTab = { ...oldTab, workspacePath: project };
    persistTabs([oldTab, newTab], oldTab);
    vi.mocked(ipc.listSessions).mockResolvedValue([
      { ...meta(newTab.sessionId), ...newTab, filePath: "session.db" },
    ]);
    vi.mocked(ipc.listWorkspaces).mockResolvedValueOnce([
      { id: "project", name: "demo", path: project, lastOpenedAt: null, sortOrder: null, groupId: null },
    ]);

    await useChatStore.getState().init();

    expect(useChatStore.getState().active).toEqual(newTab);
    expect(useChatStore.getState().openTabs).toEqual([newTab]);
    expect(JSON.parse(localStorage.getItem(OPEN_TABS_KEY) ?? "[]")).toEqual([newTab]);
  });

  it("keeps the existing POSIX and other-engine tab workspaces", async () => {
    const tabs = [
      { engine: "agy", sessionId: "posix", workspacePath: "/repo" },
      { engine: "omp", sessionId: "other", workspacePath: "D:\\" },
    ];
    useChatStore.setState({ active: tabs[0], openTabs: tabs });
    vi.mocked(ipc.listSessions).mockResolvedValue(tabs.map((tab) => ({
      ...meta(tab.sessionId), ...tab, filePath: "session.db", workspacePath: "D:\\project",
    })));

    await useChatStore.getState().refreshSessions();

    expect(useChatStore.getState().active).toBe(tabs[0]);
    expect(useChatStore.getState().openTabs).toEqual(tabs);
  });

  it("keeps the new chat's row when a refresh lands before the scanner ingests its file", async () => {
    // The reported bug: the engine announces the session id and the sidebar
    // row is upserted optimistically, but adopting the id also files the
    // model (remember_session_model → sessions_changed) and the refresh it
    // triggers replaced the list with a scan that has not seen the new file
    // yet — the row vanished until a manual sync.
    useChatStore.setState({
      sessions: [meta("s-new")],
      bySession: { "omp/s-new": { ...EMPTY_SESSION, streaming: true } },
    });

    await useChatStore.getState().refreshSessions();

    expect(
      useChatStore.getState().sessions.map((s) => s.sessionId),
    ).toContain("s-new");
  });

  it("still drops rows with no local state (external delete cleanup)", async () => {
    useChatStore.setState({ sessions: [meta("s-gone")] });

    await useChatStore.getState().refreshSessions();

    expect(useChatStore.getState().sessions).toEqual([]);
  });

  it("lets the scanned row win once the scanner ingests the file", async () => {
    useChatStore.setState({
      sessions: [meta("s-new")],
      bySession: { "omp/s-new": { ...EMPTY_SESSION, streaming: true } },
    });
    vi.mocked(ipc.listSessions).mockResolvedValue([
      { ...meta("s-new", "VPN keeps timing out"), filePath: "s.jsonl" },
    ]);

    await useChatStore.getState().refreshSessions();

    const sessions = useChatStore.getState().sessions;
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({
      sessionId: "s-new",
      title: "VPN keeps timing out",
      filePath: "s.jsonl",
    });
  });

  it("does not preserve an archived live row and closes its open tab", async () => {
    const archived = meta("s-archived");
    const tab = { engine: "omp", sessionId: "s-archived", workspacePath: WS };
    useChatStore.setState({
      sessions: [archived],
      openTabs: [tab],
      active: tab,
      bySession: { "omp/s-archived": { ...EMPTY_SESSION } },
    });
    vi.mocked(ipc.listArchivedSessions).mockResolvedValue([archived]);

    await useChatStore.getState().refreshSessions();

    expect(useChatStore.getState().sessions).toEqual([]);
    expect(useChatStore.getState().openTabs).toEqual([]);
    expect(useChatStore.getState().active).toBeNull();
    expect(useChatStore.getState().bySession["omp/s-archived"]).toBeUndefined();
  });
});

describe("reloadSession renders the edited native history", () => {
  const target: SessionMeta = {
    engine: "omp", sessionId: "edited", workspacePath: WS,
    filePath: "/home/me/.omp/agent/sessions/ws/timestamp_edited.jsonl",
    fileSize: 10, fileMtimeMs: 1, title: "Edited session", preview: "",
    createdAt: 1, updatedAt: 1, messageCount: 2, pinned: false, customTitle: null,
  };
  const key = "omp/edited";
  const row = (seq: number, text: string) => ({ seq, role: "assistant", text, ts: null });

  beforeEach(() => {
    resetStore();
    vi.mocked(ipc.loadSessionPage).mockReset();
    vi.mocked(ipc.listPlanReviews).mockResolvedValue([]);
    useChatStore.setState({ sessions: [target], actionError: null });
  });

  it("replaces edited and deleted rows across all already-visible pages without disturbing another session", async () => {
    const otherTab = { engine: "codex", sessionId: "other", workspacePath: WS };
    const other = { ...EMPTY_SESSION, messages: [row(1, "Other conversation")] };
    const oldMessages = Array.from({ length: 650 }, (_, index) => row(index + 1, "Stale reply"));
    const queue = [{ id: "q", text: "Keep queued input", images: [], queuedAt: 1 }];
    useChatStore.setState({
      active: otherTab, openTabs: [otherTab], drafts: { [key]: "Keep my draft" },
      bySession: {
        [key]: { ...EMPTY_SESSION, messages: oldMessages, nextBefore: 1, activeModel: "provider/model", activeEffort: "high", activeProvider: "channel", queue },
        "codex/other": other,
      },
    });
    const native = Array.from({ length: 720 }, (_, index) => row(index + 1, `Edited reply ${index + 1}`));
    vi.mocked(ipc.loadSessionPage).mockImplementation(async (_engine, _id, limit = 100, before) => {
      const end = before == null ? native.length : native.findIndex((message) => message.seq >= before);
      const start = Math.max(0, end - limit);
      return { messages: native.slice(start, end), nextBefore: start > 0 ? native[start].seq : null, subagentHistory: [] };
    });

    await useChatStore.getState().reloadSession(target);

    const state = useChatStore.getState();
    expect(state.bySession[key].messages.map((message) => message.text)).toEqual(native.slice(70).map((message) => message.text));
    expect(state.bySession[key].nextBefore).toBe(71);
    expect(state.bySession[key]).toMatchObject({ loading: false, activeModel: "provider/model", activeEffort: "high", activeProvider: "channel" });
    expect(state.bySession[key].queue).toBe(queue);
    expect(state.bySession["codex/other"]).toBe(other);
    expect(state.active).toBe(otherTab);
    expect(state.openTabs).toEqual([otherTab]);
    expect(state.drafts[key]).toBe("Keep my draft");
  });

  it("keeps the previous render intact while loading and after a read failure", async () => {
    const messages = [row(1, "Existing answer")];
    const usage = { input_tokens: 42 };
    const pending = Promise.withResolvers<any>();
    useChatStore.setState({ bySession: { [key]: { ...EMPTY_SESSION, messages, usage } } });
    vi.mocked(ipc.loadSessionPage).mockReturnValueOnce(pending.promise);
    const refresh = useChatStore.getState().reloadSession(target);
    expect(useChatStore.getState().bySession[key].messages).toBe(messages);
    expect(useChatStore.getState().bySession[key].loading).toBe(true);
    pending.reject(new Error("Transcript was removed"));
    await refresh;
    expect(useChatStore.getState().bySession[key].messages).toBe(messages);
    expect(useChatStore.getState().bySession[key].usage).toBe(usage);
    expect(useChatStore.getState().bySession[key].loading).toBe(false);
    expect(useChatStore.getState().actionError).toContain("Transcript was removed");
  });

  it("does not replace a live turn that starts while the file is being read", async () => {
    const pending = Promise.withResolvers<any>();
    useChatStore.setState({ bySession: { [key]: { ...EMPTY_SESSION, messages: [row(1, "Before refresh")] } } });
    vi.mocked(ipc.loadSessionPage).mockReturnValueOnce(pending.promise);
    const refresh = useChatStore.getState().reloadSession(target);
    const current = useChatStore.getState().bySession[key];
    const live = [row(1, "Before refresh"), { ...row(2, "New live answer"), live: true }];
    useChatStore.setState({ bySession: { [key]: { ...current, messages: live, streaming: true } }, streamingByKey: { [key]: true } });
    pending.resolve({ messages: [row(1, "Old disk snapshot")], nextBefore: null, subagentHistory: [] });
    await refresh;
    expect(useChatStore.getState().bySession[key].messages).toBe(live);
    expect(useChatStore.getState().bySession[key].streaming).toBe(true);
    expect(useChatStore.getState().bySession[key].loading).toBe(false);
  });

  it("does not resurrect a session removed while refresh is in flight", async () => {
    const pending = Promise.withResolvers<any>();
    useChatStore.setState({ bySession: { [key]: { ...EMPTY_SESSION, messages: [row(1, "Before deletion")] } } });
    vi.mocked(ipc.loadSessionPage).mockReturnValueOnce(pending.promise);
    const refresh = useChatStore.getState().reloadSession(target);
    useChatStore.setState({ bySession: {}, sessions: [] });
    pending.resolve({ messages: [row(1, "Deleted transcript")], nextBefore: null, subagentHistory: [] });
    await refresh;
    expect(useChatStore.getState().bySession[key]).toBeUndefined();
    expect(useChatStore.getState().sessions).toEqual([]);
  });

  it("an empty edited transcript clears the old messages and token usage", async () => {
    useChatStore.setState({ bySession: { [key]: { ...EMPTY_SESSION, messages: [row(1, "Removed answer")], usage: { input_tokens: 42 }, turnUsage: { output_tokens: 8 } } } });
    vi.mocked(ipc.loadSessionPage).mockResolvedValueOnce({ messages: [], nextBefore: null, subagentHistory: [] });
    await useChatStore.getState().reloadSession(target);
    expect(useChatStore.getState().bySession[key]).toMatchObject({ messages: [], usage: null, turnUsage: null, nextBefore: null, loading: false });
  });
});

/** The click entry point for forking a session (real-device report: after
 *  clicking branch the current window went blank).
 *
 *  A fork is **written to disk on click** (the backend writes the inherited
 *  prefix transcript and registers the `sessions` row inside `fork_session`), so
 *  the branch tab has history to read from the moment it appears. What this
 *  watches is the **tab**: if `openTabs` lacks it, the branch never shows on the
 *  tab strip, the user cannot switch back to the source session, and it looks
 *  like "the current window was wiped". */
describe("forkSession", () => {
  const SRC = "11111111-2222-4333-8444-555555555555";

  it("appends a new tab and activates it, keeping the source tab", async () => {
    useChatStore.setState({
      openTabs: [{ engine: "claude", sessionId: SRC, workspacePath: WS }],
      active: { engine: "claude", sessionId: SRC, workspacePath: WS },
      activeEngine: "claude",
      // Source of the branch title: this entry in the session index (`customTitle` wins).
      sessions: [
        {
          engine: "claude",
          sessionId: SRC,
          workspacePath: WS,
          title: "Session A",
        } as never,
      ],
      bySession: {},
    });

    await useChatStore.getState().forkSession("claude", SRC, WS);

    const s = useChatStore.getState();
    // The source session is still there (it must not be replaced, or the user cannot go back).
    expect(s.openTabs.some((t) => t.sessionId === SRC)).toBe(true);
    // The new branch tab was really added and is the active one.
    expect(s.openTabs).toHaveLength(2);
    const forkTab = s.openTabs.find((t) => t.sessionId === "target-session");
    expect(forkTab).toBeDefined();
    expect(s.active?.sessionId).toBe("target-session");
    // The backend builds the title (`<source title> (fork #N)`); the frontend no
    // longer passes a title or deduplicates it.
    expect(ipc.forkSession).toHaveBeenCalledWith("claude", SRC, null);
    expect(s.actionError).toBeFalsy();
  });

  it("opens the branch in the workspace the backend reports, not blindly the source's", async () => {
    // The backend may place the branch in a **different** workspace (Claude
    // locates files by "the directory holding the source transcript"). If the
    // frontend ignores this field, the tab points at the source session's
    // workspace while the transcript lives elsewhere, and the user sees a branch
    // with empty history. The default mock returns no `workspacePath`, so only
    // the fallback path is covered; this explicitly covers "the backend reported
    // a different workspace".
    vi.mocked(ipc.forkSession).mockResolvedValueOnce({
      sourceSessionId: SRC,
      sourceEngine: "claude",
      targetSessionId: "target-elsewhere",
      workspacePath: "D:/some/other/workspace",
      atTip: false,
      keepRecords: 6,
      sourceTitle: "Session A",
    });
    useChatStore.setState({
      openTabs: [{ engine: "claude", sessionId: SRC, workspacePath: WS }],
      active: { engine: "claude", sessionId: SRC, workspacePath: WS },
      activeEngine: "claude",
      sessions: [
        { engine: "claude", sessionId: SRC, workspacePath: WS, title: "Session A" } as never,
      ],
      bySession: {},
    });

    await useChatStore.getState().forkSession("claude", SRC, WS);

    const s = useChatStore.getState();
    const forkTab = s.openTabs.find((t) => t.sessionId === "target-elsewhere");
    expect(forkTab?.workspacePath).toBe("D:/some/other/workspace");
    expect(s.active?.workspacePath).toBe("D:/some/other/workspace");
  });

  it("reports a fork failure with the fork-specific message", async () => {
    vi.mocked(ipc.forkSession).mockRejectedValueOnce(new Error("boom"));
    useChatStore.setState({
      openTabs: [{ engine: "claude", sessionId: SRC, workspacePath: WS }],
      active: { engine: "claude", sessionId: SRC, workspacePath: WS },
      actionError: null,
    });

    await useChatStore.getState().forkSession("claude", SRC, WS);

    const s = useChatStore.getState();
    // A failure must say it was "creating the branch" that failed, not just
    // surface the raw error.
    expect(s.actionError).toContain("boom");
    expect(s.actionError).not.toBe("boom");
    // A failure leaves the source session alone and adds no tab.
    expect(s.openTabs).toHaveLength(1);
    expect(s.active?.sessionId).toBe(SRC);
  });

  it("does not report a fork failure when only reading the branch history fails", async () => {
    // The fork itself succeeded (branch file + sessions row are both on disk);
    // only the follow-up "load history into the timeline" failed. Reporting
    // "failed to create branch" here would make the user think the click was
    // wasted, while the branch already exists and its tab is open.
    useChatStore.setState({
      openTabs: [{ engine: "claude", sessionId: SRC, workspacePath: WS }],
      active: { engine: "claude", sessionId: SRC, workspacePath: WS },
      actionError: null,
      bySession: {},
      forkingByKey: {},
    });
    const selectSpy = vi
      .spyOn(useChatStore.getState(), "selectSession")
      .mockRejectedValueOnce(new Error("read failed"));
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await useChatStore.getState().forkSession("claude", SRC, WS);

    const s = useChatStore.getState();
    expect(s.actionError).toBeFalsy();
    // The branch tab is already there, proving the fork really succeeded.
    expect(s.openTabs.some((t) => t.sessionId === "target-session")).toBe(true);
    // The re-entry guard must be cleared too, or the entry stays "in progress" forever.
    expect(s.forkingByKey[`claude/${SRC}`]).toBeUndefined();
    selectSpy.mockRestore();
    errorSpy.mockRestore();
  });

  it("ignores a second fork of the same session while the first is in flight", async () => {
    vi.mocked(ipc.forkSession).mockClear();
    let releaseFork!: (plan: ForkPlan) => void;
    vi.mocked(ipc.forkSession).mockImplementationOnce(
      () =>
        new Promise<ForkPlan>((resolve) => {
          releaseFork = resolve;
        }),
    );
    useChatStore.setState({
      openTabs: [{ engine: "claude", sessionId: SRC, workspacePath: WS }],
      active: { engine: "claude", sessionId: SRC, workspacePath: WS },
      bySession: {},
      forkingByKey: {},
    });

    const first = useChatStore.getState().forkSession("claude", SRC, WS);
    const second = useChatStore.getState().forkSession("claude", SRC, WS);

    // Re-entry guard: a double click must not create two branches (the backend
    // numbers each title separately, leaving the user two sessions that look
    // alike). The second click is simply dropped.
    expect(ipc.forkSession).toHaveBeenCalledTimes(1);
    // While in flight the entry shows "in progress" (the button greys out from it).
    expect(useChatStore.getState().forkingByKey[`claude/${SRC}`]).toBe(true);

    releaseFork({
      sourceSessionId: SRC,
      sourceEngine: "claude",
      targetSessionId: "target-session",
      atTip: true,
      sourceTitle: "Session A",
    });
    await Promise.all([first, second]);

    expect(useChatStore.getState().forkingByKey[`claude/${SRC}`]).toBeUndefined();
    expect(useChatStore.getState().openTabs).toHaveLength(2);
  });

  it("clears the in-flight mark when the fork fails", async () => {
    vi.mocked(ipc.forkSession).mockClear();
    vi.mocked(ipc.forkSession).mockRejectedValueOnce(new Error("boom"));
    useChatStore.setState({
      openTabs: [{ engine: "claude", sessionId: SRC, workspacePath: WS }],
      active: { engine: "claude", sessionId: SRC, workspacePath: WS },
      forkingByKey: {},
    });

    await useChatStore.getState().forkSession("claude", SRC, WS);

    // A failure must unlock too, or the entry stays "in progress" forever.
    expect(useChatStore.getState().forkingByKey[`claude/${SRC}`]).toBeUndefined();
  });

});

describe("workspace default engine", () => {
  beforeEach(() => {
    resetStore();
    useChatStore.setState({
      workspaces: [{ id: "a", path: WS, name: "a", groupId: null, sortOrder: null, lastOpenedAt: null }],
      engines: [{ id: "codex", enabled: true, available: true, supportsImages: true, permissions: [] }],
      workspaceDefaultEngines: { a: "codex" },
    });
  });

  it("publishes workspaces with their preferences when settings load slowly", async () => {
    const { workspaces, engines } = useChatStore.getState();
    useChatStore.setState({ workspaces: [], engines: [], workspaceDefaultEngines: {} });
    const settings = Promise.withResolvers<Awaited<ReturnType<typeof ipc.getAppSettings>>>();
    vi.mocked(ipc.getAppSettings).mockReturnValueOnce(settings.promise);
    vi.mocked(ipc.listWorkspaces).mockResolvedValueOnce(workspaces);
    vi.mocked(ipc.listEngines).mockResolvedValueOnce(engines);
    const unsubscribe = useChatStore.subscribe((state, previous) => {
      if (state.workspaces.length && !previous.workspaces.length) state.startNewChat(WS);
    });
    try {
      const initialization = useChatStore.getState().init();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(useChatStore.getState().workspaces).toEqual([]);
      settings.resolve({ ...await ipc.getAppSettings(), workspaceDefaultEngines: { a: "codex" } });
      await initialization;
      expect(useChatStore.getState().active?.engine).toBe("codex");
      await useChatStore.getState().send("hello", []);
      expect(ipc.sendMessage).toHaveBeenCalledWith(expect.objectContaining({ engine: "codex" }));
    } finally {
      unsubscribe();
    }
  });

  it("uses the workspace engine for the pending tab, picker and first send", async () => {
    const store = useChatStore.getState();
    store.startNewChat(WS);
    store.startNewChat(WS);
    expect(useChatStore.getState()).toMatchObject({
      activeEngine: "codex",
      openTabs: [{ engine: "codex", sessionId: null, workspacePath: WS }],
    });
    await store.send("hello", []);
    expect(ipc.sendMessage).toHaveBeenCalledWith(expect.objectContaining({ engine: "codex" }));
  });

  it("keeps workspaces independent and permits a one-time override", () => {
    const store = useChatStore.getState();
    const workspace = store.workspaces[0]!;
    useChatStore.setState({
      workspaces: [workspace, { ...workspace, id: "b", path: "/other" }],
      workspaceDefaultEngines: { a: "codex", b: "claude" },
      engines: [...store.engines, { ...store.engines[0]!, id: "claude" }],
    });
    store.startNewChat(WS);
    expect(useChatStore.getState().active?.engine).toBe("codex");
    store.startNewChat("/other");
    expect(useChatStore.getState().active?.engine).toBe("claude");
    store.startNewChat(WS, "claude");
    expect(useChatStore.getState().active?.engine).toBe("claude");
    expect(useChatStore.getState().workspaceDefaultEngines).toEqual({ a: "codex", b: "claude" });
    store.startNewChat(WS);
    expect(useChatStore.getState().active?.engine).toBe("codex");
  });

  it.each([
    [false, true, false],
    [true, false, false],
    [true, true, true],
  ] as const)("checks availability for enabled=%s, installed=%s", (enabled, available, accepted) => {
    const store = useChatStore.getState();
    useChatStore.setState({ engines: [{ ...store.engines[0]!, enabled, available }] });
    store.startNewChat(WS);
    const next = useChatStore.getState();
    expect(next.active?.engine ?? null).toBe(accepted ? "codex" : null);
    expect(next.unavailableNewChat?.engine ?? null).toBe(accepted ? null : "codex");
    expect(next.workspaceDefaultEngines).toEqual({ a: "codex" });
    expect(ipc.sendMessage).not.toHaveBeenCalled();
  });

  it("runs new-chat cleanup only when creation succeeds", () => {
    const store = useChatStore.getState();
    const onOpened = vi.fn();
    useChatStore.setState({ engines: [] });
    store.startNewChat(WS, undefined, onOpened);
    expect(onOpened).not.toHaveBeenCalled();
    store.dismissUnavailableNewChat();
    expect(onOpened).not.toHaveBeenCalled();

    store.startNewChat(WS, undefined, onOpened);
    const request = useChatStore.getState().unavailableNewChat;
    store.startNewChat(WS, "claude", request?.onOpened);
    expect(onOpened).toHaveBeenCalledTimes(1);
  });

  it("keeps the previous tab and draft when the default cannot be used", () => {
    const store = useChatStore.getState();
    store.startNewChat("/other");
    const previous = useChatStore.getState().active;
    useChatStore.setState({ engines: [], drafts: { untouched: "draft" } });
    store.startNewChat(WS);
    expect(useChatStore.getState()).toMatchObject({
      active: previous,
      drafts: { untouched: "draft" },
      unavailableNewChat: { workspacePath: WS, engine: "codex" },
    });
    store.dismissUnavailableNewChat();
    expect(useChatStore.getState().active).toBe(previous);
  });

  it("lets a picker change on an established chat win over the default in that workspace only", () => {
    const codex = useChatStore.getState().engines[0]!;
    const established = (workspacePath: string) => ({
      active: { engine: "claude", sessionId: "old-session", workspacePath },
      activeEngine: "gemini",
    });
    useChatStore.setState({
      ...established(WS),
      engines: [codex, { ...codex, id: "claude" }, { ...codex, id: "gemini" }],
    });
    useChatStore.getState().startNewChat(WS);
    expect(useChatStore.getState().active?.engine).toBe("gemini");

    useChatStore.setState(established("/other"));
    useChatStore.getState().startNewChat(WS);
    expect(useChatStore.getState().active?.engine).toBe("codex");
  });

  it("keeps the first request's cleanup when the dialog is requested again", () => {
    const store = useChatStore.getState();
    const first = vi.fn();
    const second = vi.fn();
    useChatStore.setState({ engines: [] });
    store.startNewChat(WS, undefined, first);
    store.startNewChat(WS, undefined, second);
    store.startNewChat(WS, "claude", useChatStore.getState().unavailableNewChat?.onOpened);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();
  });

  it("runs the open callback before the new tab activates", () => {
    let activeDuringCallback: unknown = "unset";
    useChatStore.getState().startNewChat(WS, undefined, () => {
      activeDuringCallback = useChatStore.getState().active;
    });
    expect(activeDuringCallback).toBeNull();
    expect(useChatStore.getState().active?.engine).toBe("codex");
  });
});

describe("selectSession tab-switch stability", () => {
  it("preserves openTabs and stored tab references when switching between open tabs", async () => {
    const tabA = { engine: "codex", sessionId: "s-a", workspacePath: "/ws" };
    const tabB = { engine: "codex", sessionId: "s-b", workspacePath: "/ws" };
    useChatStore.setState({
      openTabs: [tabA, tabB],
      active: tabA,
      activeEngine: "codex",
      bySession: {
        "codex/s-a": {
          ...EMPTY_SESSION,
          messages: [{ seq: 1, role: "user", text: "hi A", ts: null }],
        },
        "codex/s-b": {
          ...EMPTY_SESSION,
          messages: [{ seq: 1, role: "user", text: "hi B", ts: null }],
        },
      },
    });
    const openTabsBefore = useChatStore.getState().openTabs;
    await useChatStore.getState().selectSession("codex", "s-b", "/ws");
    expect(useChatStore.getState().openTabs).toBe(openTabsBefore);
    expect(useChatStore.getState().active).toBe(tabB);
  });
});
