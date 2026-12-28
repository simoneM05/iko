import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ipc } from "@thock/ipc";
import { matchAppCommand, matchSideQuestion } from "@thock/chat/components/application/ai-chat/app-commands";
import { useChatStore } from "@thock/chat/features/chat/store";
import { handleEngineEvents, type EngineEventDeps } from "@thock/chat/features/chat/store/engine-events";
import { sessionKey } from "@thock/chat/features/chat/store/persistence";
import { EMPTY_SESSION } from "@thock/chat/features/chat/store/stream";
import { useSlashCommandStore } from "./slash-commands";

vi.mock("@thock/ipc", () => ({
  ipc: {
    sendMessage: vi.fn(async () => ({ runId: "run-1", sessionId: null })),
    rememberSessionModel: vi.fn(async () => {}),
    rememberSessionEffort: vi.fn(async () => {}),
    loadSessionPage: vi.fn(async () => ({ messages: [], nextBefore: null, subagentHistory: [] })),
    getAppSettings: vi.fn(async () => ({})),
    updateAppSettings: vi.fn(async () => {}),
    rescanSessions: vi.fn(async () => {}),
    listSessionMessages: vi.fn(async () => []),
    refreshSessionUsage: vi.fn(async () => null),
  },
}));
vi.mock("@thock/ipc/events", () => ({
  listenEngineEvents: vi.fn(async () => () => {}),
  listenSessionsChanged: vi.fn(async () => () => {}),
}));

const WS = "/tmp/ws";
const KEY = sessionKey("omp", "s-1", WS);

function deps(): EngineEventDeps {
  return {
    set: useChatStore.setState,
    get: useChatStore.getState,
    drainQueue: () => {},
    markUnseenIfBackground: () => {},
    upsertSessionMeta: () => {},
  };
}

function compactionEvent(active: boolean) {
  return {
    runId: "run-1",
    sessionId: "s-1",
    engine: "omp",
    seq: 1,
    kind: "compaction" as const,
    data: { active, reason: active ? "threshold" : null },
  };
}

describe("matchAppCommand", () => {
  beforeEach(() => {
    useSlashCommandStore.setState({ byRoot: {} });
  });

  it("matches bare /new, /compact and /mcp only", () => {
    expect(matchAppCommand("/new", WS)).toBe("new");
    expect(matchAppCommand("/clear", WS)).toBe("clear");
    expect(matchAppCommand("  /compact  ", WS)).toBe("compact");
    expect(matchAppCommand("/mcp", WS)).toBe("mcp");
    expect(matchAppCommand("/mcp args", WS)).toBeNull();
    expect(matchAppCommand("/compact focus on the changes", WS)).toBeNull();
    expect(matchAppCommand("/news", WS)).toBeNull();
    expect(matchAppCommand("hello /new", WS)).toBeNull();
    expect(matchAppCommand("/new", null)).toBe("new");
  });

  it("defers to user-defined catalog commands of the same name", () => {
    useSlashCommandStore.setState({
      byRoot: {
        [WS]: {
          entries: [
            { name: "new", description: null, source: "workspace", kind: "command" },
            { name: "compact", description: null, source: "workspace", kind: "command" },
          ],
          status: "ready",
          fetchedAt: Date.now(),
        },
      },
    });
    expect(matchAppCommand("/new", WS)).toBeNull();
    expect(matchAppCommand("/compact", WS)).toBeNull();
    expect(matchAppCommand("/mcp", WS)).toBe("mcp");
  });
});

describe("matchSideQuestion", () => {
  beforeEach(() => useSlashCommandStore.setState({ byRoot: {} }));

  it("takes the question of a Claude chat, over several lines too", () => {
    expect(matchSideQuestion("/btw why this file?", "claude", WS)).toBe("why this file?");
    expect(matchSideQuestion("  /btw\nwhy\nthis?  ", "claude", WS)).toBe("why\nthis?");
    expect(matchSideQuestion("/btw", "claude", WS)).toBe("");
    for (const other of ["/btwx why", "say /btw why", "btw why"]) expect(matchSideQuestion(other, "claude", WS)).toBeNull();
  });

  it("is a message like any other for the engines that cannot answer it", () => {
    expect(matchSideQuestion("/btw why?", "codex", WS)).toBeNull();
  });

  it("gives way to a command of the user with the same name", () => {
    useSlashCommandStore.setState({
      byRoot: { [WS]: { entries: [{ name: "btw", description: null, source: "global", kind: "command" }], status: "ready", fetchedAt: Date.now() } },
    });
    expect(matchSideQuestion("/btw why?", "claude", WS)).toBeNull();
  });
});

describe("matchAppCommand without an argument form", () => {
  beforeEach(() => {
    useSlashCommandStore.setState({ byRoot: {} });
  });

  it("no longer intercepts the removed /thock-cua command", () => {
    expect(matchAppCommand("/thock-cua", WS)).toBeNull();
    expect(matchAppCommand("/thock-cua open the calculator", WS)).toBeNull();
  });
});

describe("compaction progress", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    useChatStore.setState({ bySession: {}, streamingByKey: {} });
  });
  afterEach(() => useChatStore.setState({ bySession: {}, streamingByKey: {} }));

  it("engine compaction events set and clear an automatic flag", () => {
    useChatStore.setState({ bySession: { [KEY]: { ...EMPTY_SESSION, streaming: true } } });
    handleEngineEvents([compactionEvent(true)], deps());
    expect(useChatStore.getState().bySession[KEY].compaction).toMatchObject({ automatic: true });
    handleEngineEvents([compactionEvent(false)], deps());
    expect(useChatStore.getState().bySession[KEY].compaction).toBeNull();
  });

  it("a done event clears a lingering compaction flag", () => {
    useChatStore.setState({
      bySession: {
        [KEY]: {
          ...EMPTY_SESSION,
          streaming: true,
          compaction: { automatic: true, startedAt: Date.now() },
        },
      },
    });
    handleEngineEvents(
      [{ runId: "run-1", sessionId: "s-1", engine: "omp", seq: 2, kind: "done" as const, data: { usage: null } }],
      deps(),
    );
    expect(useChatStore.getState().bySession[KEY].compaction).toBeNull();
  });

  it("an engine end event does not clear a manual compact flag", () => {
    useChatStore.setState({
      bySession: {
        [KEY]: {
          ...EMPTY_SESSION,
          streaming: true,
          compaction: { automatic: false, startedAt: Date.now() },
        },
      },
    });
    handleEngineEvents([compactionEvent(false)], deps());
    expect(useChatStore.getState().bySession[KEY].compaction).toMatchObject({ automatic: false });
  });

  it("compactContext flags the session and sends /compact", async () => {
    useChatStore.setState({
      activeEngine: "omp",
      active: { engine: "omp", sessionId: "s-1", workspacePath: WS },
      openTabs: [{ engine: "omp", sessionId: "s-1", workspacePath: WS }],
    });
    const compacting = useChatStore.getState().compactContext();
    await vi.waitFor(() => {
      expect(useChatStore.getState().bySession[KEY]?.compaction).toMatchObject({ automatic: false });
    });
    // compactContext sets the flag synchronously, then sendPrompt awaits plugin
    // turn contributions before the send — /compact reaches ipc a few microtasks
    // after the flag, so await the call rather than assuming it is synchronous.
    await vi.waitFor(() => {
      expect(vi.mocked(ipc.sendMessage)).toHaveBeenCalledWith(
        expect.objectContaining({
          engine: "omp",
          sessionId: "s-1",
          prompt: "/compact",
          nativeCompact: true,
        }),
      );
    });
    // The store routes events by its own requested run id, not the mocked
    // response — replay the id sendMessage actually received.
    const runId = vi.mocked(ipc.sendMessage).mock.calls[0][0].runId!;
    // The run settles: done event clears streaming, the store drains the flag.
    handleEngineEvents(
      [{ runId, sessionId: "s-1", engine: "omp", seq: 9, kind: "done" as const, data: { usage: null } }],
      deps(),
    );
    await compacting;
    expect(useChatStore.getState().bySession[KEY].compaction).toBeNull();
  });
});
