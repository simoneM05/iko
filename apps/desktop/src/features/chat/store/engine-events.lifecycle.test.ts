import { afterEach, describe, expect, it, vi } from "vitest";
import { EMPTY_SESSION, routeRun } from "@thock/chat/features/chat/store/stream";
import {
  bindRunLifecycle,
  handleEngineEvents,
  registerPendingRunLifecycle,
  replayBufferedEngineEvents,
  settleOrphanedRuns,
  settledRuns,
  unregisterRunLifecycle,
} from "@thock/chat/features/chat/store/engine-events";

vi.mock("@thock/ipc", () => ({
  ipc: {
    rescanSessions: vi.fn(async () => undefined),
    usageRecord: vi.fn(async () => undefined),
  },
}));

const workspace = { path: "/tmp/workspace" };
const fixtureDisposers: Array<() => void> = [];
afterEach(() => {
  while (fixtureDisposers.length) fixtureDisposers.pop()?.();
});

describe("binding a run that outran the send result", () => {
  function pending(placeholder: string, engine = "claude") {
    registerPendingRunLifecycle(placeholder, {
      engine,
      sessionId: null,
      workspacePath: workspace.path,
    });
  }

  afterEach(() => {
    unregisterRunLifecycle("run-early");
    unregisterRunLifecycle("run-late");
    unregisterRunLifecycle("run-x");
    unregisterRunLifecycle("run-y");
    unregisterRunLifecycle("placeholder-1");
    unregisterRunLifecycle("placeholder-2");
    unregisterRunLifecycle("placeholder-a");
    unregisterRunLifecycle("placeholder-b");
  });

  it.each([
    [0, "done", "delta"],
    [255, "done", "delta"],
    [256, "done", "delta"],
    [600, "done", "delta"],
    [600, "done", "mixed"],
    [256, "error", "message"],
    [256, "done", "message"],
    [257, "done", "message"],
  ] as const)("settles after %i early events, %s, %s", async (count, kind, mode) => {
    const runId = `early-burst-${count}-${kind}-${mode}`;
    const snapshots = mode === "message";
    pending("placeholder-a");
    pending("placeholder-b");
    const key = "new:claude:/tmp/workspace";
    const state = {
      bySession: {
        [key]: {
          messages: [],
          queue: [],
          streaming: true,
          interrupted: false,
          error: null,
          turnStartedAt: null,
          activeModel: null,
          activeEffort: null,
          usage: null,
          turnUsage: null,
          nextBefore: null,
          loading: false,
        },
      },
      openTabs: [{ engine: "claude", sessionId: null, workspacePath: workspace.path }],
      active: { engine: "claude", sessionId: null, workspacePath: workspace.path },
      models: {},
      efforts: {},
      streamingByKey: { [key]: true },
      retryingByKey: {},
    };
    const deps = {
      set: (update: (current: typeof state) => Partial<typeof state>) => Object.assign(state, update(state)),
      get: () => state,
      drainQueue: vi.fn(),
      markUnseenIfBackground: vi.fn(),
      upsertSessionMeta: vi.fn(),
    };
    handleEngineEvents(
      [
        ...Array.from({ length: count }, (_, i) => ({
          runId, sessionId: null, engine: "claude", seq: i + 1,
          kind: snapshots ? "message" as const : mode === "mixed" && i % 2 ? "thinking" as const : "delta" as const,
          data: snapshots ? { role: "assistant", text: String(i) + "🙂" } : String(i) + "🙂",
        })),
        { runId, sessionId: null, engine: "claude", seq: count + 1, kind, data: kind === "done" ? { usage: null } : "failed" },
      ],
      deps as never,
    );
    // Ambiguous: buffered, the turn is still running.
    expect(state.bySession[key].streaming).toBe(true);

    bindRunLifecycle("placeholder-a", runId);
    routeRun(runId, key);
    fixtureDisposers.push(() => {
      if (state.bySession[key].streaming) {
        handleEngineEvents(
          [{ runId, sessionId: null, engine: "claude", seq: count + 2, kind: "done", data: { usage: null } }],
          deps as never,
        );
      }
      unregisterRunLifecycle(runId);
    });
    replayBufferedEngineEvents(runId, deps as never);
    await Promise.resolve();

    expect(state.bySession[key].streaming).toBe(false);
    const session = state.bySession[key];
    const expected = Array.from({ length: snapshots ? Math.min(count, 256) : count }, (_, i) => String(i) + "🙂");
    if (mode === "mixed") {
      // Text and reasoning each form one continuous row during a live message.
      expect(session.messages).toMatchObject([
        { role: "assistant", text: expected.filter((_, i) => i % 2 === 0).join("") },
        { role: "thinking", text: expected.filter((_, i) => i % 2 === 1).join("") },
      ]);
    } else {
      expect(session.messages.map((row: { text: string }) => row.text).join("")).toBe(expected.join(""));
    }
    if (kind === "error") expect(session.error).toBe("failed");
    else if (snapshots && count > 256) expect(session.error).toBeTruthy();
    else expect(session.error).toBeNull();
  });

  it("settles a run swept as orphaned", async () => {
    // The orphan sweep reaps runs whose done/error never arrive (a hung or
    // dead engine): it must release the lifecycle and the streaming state.
    pending("placeholder-a");
    bindRunLifecycle("placeholder-a", "run-x");
    const key = "claude/session-1";
    const state = {
      bySession: {
        [key]: {
          messages: [],
          queue: [],
          streaming: true,
          interrupted: false,
          error: null,
          turnStartedAt: 123,
          activeModel: null,
          activeEffort: null,
          usage: null,
          turnUsage: null,
          nextBefore: null,
          loading: false,
          retry: null,
          compaction: null,
        },
      },
      streamingByKey: { [key]: true },
      retryingByKey: {},
    };
    settleOrphanedRuns(
      ((update: (current: typeof state) => Partial<typeof state>) =>
        Object.assign(state, update(state))) as never,
      [["run-x", key]],
    );
    await Promise.resolve();

    expect(state.bySession[key].streaming).toBe(false);
    expect(state.streamingByKey[key]).toBeFalsy() /* setSessionFlag drops the key when the flag clears */;
  });

  it("drains the buffered prefix when ownership resolves before the send result", async () => {
    pending("placeholder-a");
    pending("placeholder-b");
    const key = "new:claude:/tmp/workspace";
    const state = {
      bySession: {
        [key]: {
          messages: [] as Array<{ role: string; text: string }>,
          queue: [],
          streaming: true,
          interrupted: false,
          error: null,
          turnStartedAt: null,
          activeModel: null,
          activeEffort: null,
          usage: null,
          turnUsage: null,
          nextBefore: null,
          loading: false,
        },
      },
      openTabs: [{ engine: "claude", sessionId: null, workspacePath: workspace.path }],
      active: { engine: "claude", sessionId: null, workspacePath: workspace.path },
      models: {},
      efforts: {},
      streamingByKey: { [key]: true },
      retryingByKey: {},
    };
    const deps = {
      set: (update: (current: typeof state) => Partial<typeof state>) =>
        Object.assign(state, update(state)),
      get: () => state,
      drainQueue: vi.fn(),
      markUnseenIfBackground: vi.fn(),
      upsertSessionMeta: vi.fn(),
    };
    const snapshot = (seq: number, text: string) => ({
      runId: "run-y",
      sessionId: null,
      engine: "claude",
      seq,
      kind: "message" as const,
      data: { role: "assistant", text },
    });

    // Two same-engine sends make the first snapshot ambiguous: it is buffered.
    handleEngineEvents([snapshot(1, "first")], deps as never);
    // The other send resolves, leaving exactly one owner candidate.
    bindRunLifecycle("placeholder-b", "run-late");
    // The next snapshot identifies the owner by itself and must not leapfrog
    // the buffered prefix.
    handleEngineEvents([snapshot(2, "second")], deps as never);
    // A terminal event settles the turn and cleans the run's lifecycle; the
    // buffered prefix must already be part of the transcript.
    handleEngineEvents(
      [{ runId: "run-y", sessionId: null, engine: "claude", seq: 3, kind: "done", data: { usage: null } }],
      deps as never,
    );
    await Promise.resolve();
    unregisterRunLifecycle("run-y");

    expect(state.bySession[key].messages.map((row) => row.text)).toEqual(["first", "second"]);
  });
});

describe("subagent status refresh lifecycle", () => {
  function statusDeps(streaming = true) {
    const key = "omp/status-session";
    const state = {
      bySession: { [key]: { ...EMPTY_SESSION, streaming } },
      openTabs: [{ engine: "omp", sessionId: "status-session", workspacePath: workspace.path }],
      models: {},
      efforts: {},
      streamingByKey: streaming ? { [key]: true } : {},
      retryingByKey: {},
    };
    return {
      key: key as keyof typeof state.bySession,
      state,
      deps: {
        set: (update: (current: typeof state) => Partial<typeof state>) => {
          Object.assign(state, update(state));
        },
        get: () => state,
        drainQueue: vi.fn(),
        markUnseenIfBackground: vi.fn(),
        upsertSessionMeta: vi.fn(),
        refreshSubagentStatus: vi.fn((sessionKey: string) => {
          expect(sessionKey).toBe(key);
          expect(state.bySession[key].streaming).toBe(false);
          expect(state.streamingByKey[key]).toBeFalsy();
        }),
        cancelSubagentStatusRefresh: vi.fn(),
      },
    };
  }

  it.each(["done", "error"] as const)("refreshes after %s settles streaming, but not for duplicate terminal events", (kind) => {
    const { key, state, deps } = statusDeps();
    const runId = `status-refresh-${kind}`;
    routeRun(runId, key);
    fixtureDisposers.push(() => settledRuns.delete(runId));
    const event = {
      runId, sessionId: "status-session", engine: "omp", seq: 1, kind,
      data: kind === "done" ? { usage: null } : "Engine failed",
    };

    handleEngineEvents([event, event], deps as never);

    expect(state.bySession[key].streaming).toBe(false);
    expect(deps.refreshSubagentStatus).toHaveBeenCalledTimes(1);
    expect(deps.refreshSubagentStatus).toHaveBeenCalledWith(key);
    expect(deps.drainQueue).toHaveBeenCalledTimes(1);
  });

  it("cancels pending status work as soon as an observed run starts", () => {
    const { key, state, deps } = statusDeps(false);
    const runId = "status-refresh-observed";
    routeRun(runId, key);
    fixtureDisposers.push(() => settledRuns.delete(runId));
    try {
      handleEngineEvents([
        { runId, sessionId: "status-session", engine: "omp", seq: 1, kind: "model", data: "omp-test" },
      ], deps as never);

      expect(deps.cancelSubagentStatusRefresh).toHaveBeenCalledWith(key);
      expect(state.bySession[key].streaming).toBe(true);
      expect(state.streamingByKey[key]).toBe(true);
      expect(deps.refreshSubagentStatus).not.toHaveBeenCalled();
    } finally {
      handleEngineEvents([
        { runId, sessionId: "status-session", engine: "omp", seq: 2, kind: "done", data: { usage: null } },
      ], deps as never);
    }
  });
});
