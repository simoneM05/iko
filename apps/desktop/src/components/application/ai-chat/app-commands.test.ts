import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@thock/i18n";
import { ipc } from "@thock/ipc";
import { matchAppCommand, matchCompact, matchSideQuestion } from "@thock/chat/components/application/ai-chat/app-commands";
import { useChatStore } from "@thock/chat/features/chat/store";
import { handleEngineEvents, type EngineEventDeps } from "@thock/chat/features/chat/store/engine-events";
import { sessionKey } from "@thock/chat/features/chat/store/persistence";
import { createMessagingActions } from "@thock/chat/features/chat/store/messaging";
import { EMPTY_SESSION } from "@thock/chat/features/chat/store/stream";
import { compactRequest } from "@thock/chat/features/chat/compaction";
import { composePrompt } from "@thock/chat/features/chat/attachment-refs";
import { useUsageLimitsStore } from "@thock/chat/features/chat/usage-limits";
import { setUiPref } from "@thock/ui/kit/ui-prefs";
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
    interruptSession: vi.fn(async () => true),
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

  it("matches bare /new, /clear and /mcp only", () => {
    expect(matchAppCommand("/new", WS)).toBe("new");
    expect(matchAppCommand("/clear", WS)).toBe("clear");
    expect(matchAppCommand("  /mcp  ", WS)).toBe("mcp");
    expect(matchAppCommand("/mcp", WS)).toBe("mcp");
    expect(matchAppCommand("/mcp args", WS)).toBeNull();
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
          ],
          status: "ready",
          fetchedAt: Date.now(),
        },
      },
    });
    expect(matchAppCommand("/new", WS)).toBeNull();
    expect(matchAppCommand("/mcp", WS)).toBe("mcp");
  });
});

describe("matchCompact", () => {
  beforeEach(() => useSlashCommandStore.setState({ byRoot: {} }));

  it("takes what to keep, and nothing else that starts alike", () => {
    expect(matchCompact("  /compact  ", WS)).toBe("");
    expect(matchCompact("/compact focus on\nthe changes", WS)).toBe("focus on\nthe changes");
    for (const other of ["/compactor", "say /compact", "compact"]) expect(matchCompact(other, WS)).toBeNull();
  });

  it("gives way to a command of the user with the same name", () => {
    useSlashCommandStore.setState({
      byRoot: { [WS]: { entries: [{ name: "compact", description: null, source: "global", kind: "command" }], status: "ready", fetchedAt: Date.now() } },
    });
    expect(matchCompact("/compact", WS)).toBeNull();
  });
});

describe("matchSideQuestion", () => {
  beforeEach(() => useSlashCommandStore.setState({ byRoot: {} }));

  it("takes the question, over several lines too", () => {
    expect(matchSideQuestion("/btw why this file?", WS)).toBe("why this file?");
    expect(matchSideQuestion("  /btw\nwhy\nthis?  ", WS)).toBe("why\nthis?");
    expect(matchSideQuestion("/btw", WS)).toBe("");
    for (const other of ["/btwx why", "say /btw why", "btw why"]) expect(matchSideQuestion(other, WS)).toBeNull();
  });


  it("gives way to a command of the user with the same name", () => {
    useSlashCommandStore.setState({
      byRoot: { [WS]: { entries: [{ name: "btw", description: null, source: "global", kind: "command" }], status: "ready", fetchedAt: Date.now() } },
    });
    expect(matchSideQuestion("/btw why?", WS)).toBeNull();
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

  const engine = (id: string, over: object) =>
    ({ id, available: true, enabled: true, supportsImages: false, permissions: [], ...over }) as never;
  const chat = (over: object = {}) => {
    const tab = { engine: "omp", sessionId: "s-1" as string | null, workspacePath: WS, ...over };
    useChatStore.setState({ active: tab, openTabs: [tab], engines: [] });
    return tab;
  };

  it("asks nothing of an agent that cannot do it, and says why", async () => {
    chat();
    const refused = async (keep?: string) => {
      await useChatStore.getState().compactContext(undefined, { keep });
      return useChatStore.getState().bySession[KEY];
    };
    useChatStore.setState({ engines: [engine("omp", { supportsCompact: false })] });
    expect(await refused()).toMatchObject({ error: i18n.t("chat.compactUnsupported"), compaction: null });
    useChatStore.setState({ engines: [engine("omp", { supportsCompact: true, supportsCompactInstructions: false })] });
    expect((await refused("the names")).error).toBe(i18n.t("chat.compactPlainOnly"));
    chat({ sessionId: null });
    await useChatStore.getState().compactContext();
    expect(useChatStore.getState().bySession[sessionKey("omp", null, WS)].error).toBe(i18n.t("chat.compactEmpty"));
    expect(ipc.sendMessage).not.toHaveBeenCalled();
  });

  it("typed as a message, it is still a compaction", async () => {
    const tab = chat();
    await useChatStore.getState().send("/compact the names", [], undefined, tab);
    expect(ipc.sendMessage).toHaveBeenCalledWith(expect.objectContaining({ prompt: "/compact the names", nativeCompact: true }));
    expect(useChatStore.getState().bySession[KEY].compaction).toMatchObject({ automatic: false, trigger: "manual" });
  });

  const sent = () => vi.mocked(ipc.sendMessage).mock.calls.map(([request]) => request as { prompt: string; nativeCompact?: boolean });
  const row = (id: string, text: string, images: string[] = []) => ({ id, text, images, queuedAt: 1 });
  const waiting = (key: string, queue: ReturnType<typeof row>[], streaming = false) =>
    useChatStore.setState({
      bySession: { [key]: { ...EMPTY_SESSION, streaming, queue } },
      streamingByKey: streaming ? { [key]: true } : {},
    });
  const withFile = "/compact\n\n" + composePrompt("x", [{ kind: "file", id: "/tmp/a.txt", name: "a.txt", token: "@a.txt" }], []).split("\n\n").slice(1).join("\n\n");

  it("sent from the queue, it is still a compaction", async () => {
    chat();
    waiting(KEY, [row("q-1", "/compact the names")]);
    useChatStore.getState().resumeQueue(KEY);
    await vi.waitFor(() => expect(sent()).toMatchObject([{ prompt: "/compact the names", nativeCompact: true }]));
    expect(useChatStore.getState().bySession[KEY].queue).toEqual([]);
  });

  it("refused when its turn comes, it stays in the queue and the others go past", async () => {
    chat();
    useChatStore.setState({ engines: [engine("omp", { supportsCompact: false })] });
    waiting(KEY, [row("q-1", "/compact the names"), row("q-2", "go on")]);
    useChatStore.getState().resumeQueue(KEY);
    await vi.waitFor(() => expect(sent()).toMatchObject([{ prompt: "go on" }]));
    expect(useChatStore.getState().bySession[KEY].queue).toMatchObject([
      { id: "q-1", text: "/compact the names", refused: "chat.compactUnsupported" },
    ]);
  });

  it("changed after a refusal, it leaves", async () => {
    chat();
    waiting(KEY, [{ ...row("q-1", "/compact"), refused: "chat.compactUnsupported" } as never]);
    useChatStore.getState().rewriteQueued("q-1", "go on");
    await vi.waitFor(() => expect(sent()).toMatchObject([{ prompt: "go on" }]));
  });

  it("asked for now and refused, it stops nothing", async () => {
    chat();
    useChatStore.setState({ engines: [engine("omp", { supportsCompact: false })] });
    waiting(KEY, [row("q-1", "/compact")], true);
    await useChatStore.getState().sendQueuedNow("q-1", KEY);
    expect(useChatStore.getState().bySession[KEY]).toMatchObject({
      streaming: true, error: i18n.t("chat.compactUnsupported"), queue: [{ refused: "chat.compactUnsupported" }],
    });
    expect(ipc.interruptSession).not.toHaveBeenCalled();
  });

  it("asked for before the first answer has begun, it stops nothing", async () => {
    const tab = { ...chat(), sessionId: null };
    const key = sessionKey("omp", null, WS);
    useChatStore.setState({ active: tab, openTabs: [tab] });
    waiting(key, [row("q-1", "/compact")], true);
    await useChatStore.getState().sendQueuedNow("q-1", key);
    expect(ipc.interruptSession).not.toHaveBeenCalled();
    expect(useChatStore.getState().bySession[key]).toMatchObject({ streaming: true, queue: [{ refused: "chat.compactEmpty" }] });
  });

  it("with messages that interrupt, it waits for the answer that opens the chat", async () => {
    const tab = { ...chat(), sessionId: null };
    const key = sessionKey("omp", null, WS);
    useChatStore.setState({ active: tab, openTabs: [tab] });
    waiting(key, [], true);
    setUiPref("whileRunning", "interrupt");
    useChatStore.getState().queueMessage("/compact", [], tab);
    setUiPref("whileRunning", "queue");
    expect(ipc.interruptSession).not.toHaveBeenCalled();
    const [item] = useChatStore.getState().bySession[key].queue;
    expect([item.text, item.refused]).toEqual(["/compact", undefined]);
  });

  it("refused by hand in a chat at rest, it does not hold those behind", async () => {
    chat();
    useChatStore.setState({ engines: [engine("omp", { supportsCompact: false })] });
    waiting(KEY, [{ ...row("q-1", "/compact"), waits: "slot" } as never, row("q-2", "go on")]);
    await useChatStore.getState().sendQueuedNow("q-1", KEY);
    await vi.waitFor(() => expect(sent()).toMatchObject([{ prompt: "go on" }]));
  });

  it("at the usage limit it gets no time to leave, unlike the others", () => {
    chat();
    setUiPref("resumeAtLimit", true);
    const resetsAt = Math.floor(Date.now() / 1000) + 3600;
    useUsageLimitsStore.setState({
      byEngine: { omp: { engine: "omp", receivedAt: Date.now(), windows: [{ id: "five_hour", usedPercent: 100, status: "rejected", resetsAt }] } } as never,
    });
    waiting(KEY, [{ ...row("q-1", "/compact"), refused: "chat.compactUnsupported" } as never, row("q-2", "go on")]);
    const { resumeAfterLimit } = createMessagingActions({
      set: useChatStore.setState, get: useChatStore.getState, subscribe: useChatStore.subscribe, loadHistoryPage: vi.fn(),
    } as never);
    expect(resumeAfterLimit(KEY, "omp")).toBe(true);
    const [resume, refused, other] = useChatStore.getState().bySession[KEY].queue;
    expect([refused.id, refused.sendAt]).toEqual(["q-1", undefined]);
    expect([other.id, other.sendAt]).toEqual(["q-2", resume.sendAt]);
    setUiPref("resumeAtLimit", false);
    useUsageLimitsStore.setState({ byEngine: {} });
  });

  it("never takes an attachment for what to keep", async () => {
    const tab = chat();
    expect(compactRequest(withFile, [], WS)).toEqual({ keep: "", attached: true });
    for (const [text, images] of [[withFile, []], ["/compact", ["/tmp/a.png"]]] as [string, string[]][]) {
      waiting(KEY, []);
      await useChatStore.getState().send(text, images, undefined, tab);
      expect(useChatStore.getState().bySession[KEY].error).toBe(i18n.t("chat.compactNoAttachments"));
    }
    expect(ipc.sendMessage).not.toHaveBeenCalled();
  });

  it("never enters the turn at work as a message", async () => {
    const tab = chat({ engine: "claude" });
    const key = sessionKey("claude", "s-1", WS);
    const item = { id: "q-1", text: "/compact", images: [], queuedAt: 1 };
    useChatStore.setState({
      bySession: { [key]: { ...EMPTY_SESSION, streaming: true, queue: [item] } },
      streamingByKey: { [key]: true },
    });
    // True: the caller stops the turn for what the engine cannot take.
    expect(await useChatStore.getState().steerQueued("q-1", key)).toBe(true);
    expect(useChatStore.getState().bySession[key].queue).toEqual([item]);
    expect(tab.engine).toBe("claude");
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
