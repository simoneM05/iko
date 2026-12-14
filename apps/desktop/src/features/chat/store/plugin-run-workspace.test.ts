/**
 * A plugin run (ctx.sessions.startRun) has no open tab. Session events must take
 * the workspace from the run's routing key: falling back to the "currently active
 * workspace" makes the new row show up first under the repo the user is looking
 * at (wrong sidebar position until a sync fixes it), and claims the foreground
 * pending tab as this session.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createStore } from "zustand/vanilla";
import type { EngineEventPayload } from "@thock/ipc/events";
import type { ChatStore } from "@thock/chat/features/chat/store";
import { handleEngineEvents, settledRuns, type EngineEventDeps } from "@thock/chat/features/chat/store/engine-events";
import { EMPTY_SESSION, runRouting } from "@thock/chat/features/chat/store/stream";

vi.mock("@thock/ipc", () => ({ ipc: { rescanSessions: vi.fn(async () => {}) } }));

const ENGINE = "claude";
const WORKTREE = "/tmp/app-worktrees/pr-1331-fix";
const REPO = "/tmp/app";
const PENDING_KEY = `new:${ENGINE}:${WORKTREE}`;

function setup() {
  const store = createStore<ChatStore>(() => ({
    pendingPlanReviewsByKey: {},
    bySession: {
      [PENDING_KEY]: {
        ...EMPTY_SESSION,
        streaming: true,
        messages: [{ role: "user", text: "Review PR #1331", ts: null }],
      },
    },
    streamingByKey: { [PENDING_KEY]: true },
    retryingByKey: {},
    models: {},
    efforts: {},
    // Foreground: the user has a new, not-yet-sent session open in the repo
    openTabs: [{ engine: ENGINE, sessionId: null, workspacePath: REPO }],
    active: { engine: ENGINE, sessionId: null, workspacePath: REPO },
    drafts: {},
    archivedSessionKeys: {},
  }) as unknown as ChatStore);
  const set = vi.fn<EngineEventDeps["set"]>((update) => store.setState(update));
  const upsertSessionMeta = vi.fn();
  const deps: EngineEventDeps = {
    set,
    get: store.getState,
    drainQueue: vi.fn(),
    markUnseenIfBackground: vi.fn(),
    upsertSessionMeta,
  };
  runRouting.set("run-plugin", PENDING_KEY);
  return { store, deps, upsertSessionMeta };
}

function sessionEvent(): EngineEventPayload {
  return {
    kind: "session",
    data: "sess-9",
    engine: ENGINE,
    sessionId: "sess-9",
    runId: "run-plugin",
    seq: 1,
  } as EngineEventPayload;
}

beforeEach(() => {
  runRouting.clear();
  settledRuns.clear();
});

describe("plugin run session announce", () => {
  it("keeps the routed workspace instead of the foreground one", () => {
    const { store, deps, upsertSessionMeta } = setup();

    handleEngineEvents([sessionEvent()], deps);

    const meta = upsertSessionMeta.mock.calls[0]?.[0];
    expect(meta).toBeTruthy();
    expect(meta.workspacePath).toBe(WORKTREE);
    expect(meta.sessionId).toBe("sess-9");
    // The run state moves to the native id (with the worktree workspace); the foreground pending tab is untouched
    expect(store.getState().bySession[`${ENGINE}/sess-9`]).toBeTruthy();
    expect(store.getState().bySession[PENDING_KEY]).toBeUndefined();
    expect(store.getState().openTabs[0].sessionId).toBeNull();
    expect(store.getState().active?.workspacePath).toBe(REPO);
  });
});
