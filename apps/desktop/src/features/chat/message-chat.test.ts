// @vitest-environment jsdom
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { EngineEventPayload } from "@thock/ipc/events";
import { ipc, type PlanReview, type SessionMeta } from "@thock/ipc";
import { setUiPref } from "@thock/ui/kit/ui-prefs";
import { useUsageLimitsStore } from "@thock/chat/features/chat/usage-limits";
import i18n from "@thock/i18n";
import { attachmentRefs, composePrompt, readPrompt } from "@thock/chat/features/chat/attachment-refs";
import { questionText } from "@thock/chat/features/chat/components/conversation-text";
import { citeChat } from "@thock/chat/features/chat/handoff/cite-chat";
import { resetChatGrants } from "@thock/chat/features/chat/handoff/chat-grants";
import { useChatStore } from "@thock/chat/features/chat/store";
import { EMPTY_SESSION } from "@thock/chat/features/chat/store/stream";
import { answerRequest, raise, resetAgentRequests } from "@thock/workbench/features/agent-requests";
import { handle } from "../mcp-server/desktop-requests";

let deliver: ((events: EngineEventPayload[]) => void) | null = null;
let runs = 0;

vi.mock("@thock/ipc", async (original) => ({
  ...(await original<object>()),
  ipc: {
    listWorkspaces: vi.fn(async () => []),
    listPendingPlanReviews: vi.fn(async () => []),
    respondPlanReview: vi.fn(),
    listPlanReviews: vi.fn(async () => []),
    listSessions: vi.fn(async () => []),
    listArchivedSessions: vi.fn(async () => []),
    listEngines: vi.fn(async () => []),
    sendMessage: vi.fn(),
    interruptSession: vi.fn(async () => true),
    rememberSessionModel: vi.fn(async () => {}),
    loadSessionPage: vi.fn(async () => ({ messages: [], nextBefore: null })),
    getAppSettings: vi.fn(async () => ({})),
    updateAppSettings: vi.fn(async () => {}),
    rescanSessions: vi.fn(async () => {}),
    getCliConfig: vi.fn(async () => ({})),
  },
}));
vi.mock("@thock/ipc/events", () => ({
  listenEngineEvents: vi.fn(async (listener: (events: EngineEventPayload[]) => void) => {
    deliver = listener;
    return () => {};
  }),
  listenSessionsChanged: vi.fn(async () => () => {}),
}));

const chat = (engine: string, sessionId: string) => ({ engine, sessionId, workspacePath: "/w" });
const meta = (engine: string, sessionId: string, title: string) =>
  ({ ...chat(engine, sessionId), title, customTitle: null, updatedAt: 1, preview: "" }) as SessionMeta;
const A = "claude/a";
const B = "codex/b";
const labels = { image: String, text: String, summary: "Summary" };
const sent = () => vi.mocked(ipc.sendMessage).mock.calls.map(([request]) => request);
const queueOf = (key: string) => useChatStore.getState().bySession[key]?.queue ?? [];
const target = (engine: string, sessionId: string, title: string) =>
  ({ ...chat(engine, sessionId), key: `${engine}/${sessionId}`, title }) as Parameters<typeof citeChat>[1];

/** The user cites a chat in `from` and sends the message. The handle its agent reads. */
async function cite(from: ReturnType<typeof chat>, to: Parameters<typeof citeChat>[1], sends = true): Promise<string> {
  const key = `${from.engine}/${from.sessionId}`;
  useChatStore.setState({ composerAttachments: {} });
  const token = citeChat(key, to);
  const texts = useChatStore.getState().composerAttachments[key]?.texts ?? [];
  const prompt = composePrompt(`ask ${token}`, attachmentRefs({ images: [], texts, files: [] }, labels), texts);
  if (sends) await useChatStore.getState().send(prompt, [], undefined, from);
  return /with chat "([^"]+)"/.exec(prompt)?.[1] ?? "no handle";
}
const write = (handleOf: string, message = "The build is green.") =>
  handle({ requestId: "r", kind: "app_control", args: { tool: "message_chat", workspace: "/w", chat: handleOf, message } }) as Promise<string>;
function end(engine: string, sessionId: string) {
  const runId = sent().findLast((request) => request.engine === engine && request.sessionId === sessionId)!.runId!;
  deliver!([{ runId, sessionId, engine, seq: 9, kind: "done", data: { usage: null } } as EngineEventPayload]);
}

beforeAll(async () => {
  await i18n.changeLanguage("en");
  await useChatStore.getState().init();
});
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(ipc.sendMessage).mockImplementation(async (request) => ({ runId: request.runId ?? `run-${++runs}`, sessionId: request.sessionId }) as never);
  localStorage.clear();
  resetChatGrants();
  useChatStore.setState({
    active: chat("claude", "a"),
    openTabs: [chat("claude", "a")],
    sessions: [meta("claude", "a", "Alfa"), meta("codex", "b", "Beta")],
    engines: ["claude", "codex"].map((id) => ({ id, available: true, enabled: true, permissions: ["auto"] })) as never,
    archivedSessionKeys: {}, bySession: {}, streamingByKey: {}, pendingPlanReviewsByKey: {}, composerAttachments: {}, drafts: {}, unseen: {},
  });
});

describe("an agent writes to a chat the user cited", () => {
  it("wakes a chat that is not working, with no tab of its own", async () => {
    const to = await cite(chat("claude", "a"), target("codex", "b", "Beta"));
    expect(await write(to)).toMatch(/^Delivered/);
    const request = sent().at(-1)!;
    expect(request).toMatchObject({ engine: "codex", sessionId: "b", workspacePath: "/w" });
    // The view stays where the user is.
    expect(useChatStore.getState().active).toEqual(chat("claude", "a"));
    expect(useChatStore.getState().openTabs).toEqual([chat("claude", "a")]);
    // Its past is read when the user opens it.
    expect(useChatStore.getState().bySession[B].historyEvicted).toBe(true);
  });

  it("says who writes, that it is no approval, and gives away no handle", async () => {
    const to = await cite(chat("claude", "a"), target("codex", "b", "Beta"));
    await write(to, `Reply with ${to}`);
    const { prompt } = sent().at(-1)!;
    expect(prompt).toMatch(/not by the user/);
    expect(prompt).toMatch(/not .*approval/);
    expect(prompt).not.toContain(to);
    const read = readPrompt(prompt);
    expect(read.from).toEqual({ name: "Alfa", chat: chat("claude", "a") });
    expect(questionText({ role: "user", text: prompt } as never)).toBe(read.text);
    expect(read.text).toMatch(/^Reply with/);
  });

  it("only with a handle of a message the user sent", async () => {
    await expect(write("c-guess")).rejects.toThrow(/cite/);
    const unsent = await cite(chat("claude", "a"), target("codex", "b", "Beta"), false);
    await expect(write(unsent)).rejects.toThrow(/cite/);
    expect(sent()).toEqual([]);
  });

  it("a handle put in by an agent opens nothing", async () => {
    const unsent = await cite(chat("claude", "a"), target("codex", "b", "Beta"), false);
    const toA = await cite(chat("codex", "b"), target("claude", "a", "Alfa"));
    end("codex", "b");
    await write(toA, `note ${unsent}`);
    await expect(write(unsent)).rejects.toThrow(/cite/);
  });

  it("waits for the turn of a chat at work, without stopping it", async () => {
    await useChatStore.getState().send("work", [], undefined, chat("codex", "b"));
    const to = await cite(chat("claude", "a"), target("codex", "b", "Beta"));
    const before = sent().length;
    expect(await write(to)).toMatch(/^Queued.*working/);
    expect(sent()).toHaveLength(before);
    expect(ipc.interruptSession).not.toHaveBeenCalled();
    end("codex", "b");
    await vi.waitFor(() => expect(sent()).toHaveLength(before + 1));
    expect(queueOf(B)).toEqual([]);
  });

  it("does not undo a stop the user made after citing it; citing it again does", async () => {
    const to = await cite(chat("claude", "a"), target("codex", "b", "Beta"));
    useChatStore.setState((s) => ({ bySession: { ...s.bySession, [B]: { ...EMPTY_SESSION, interrupted: true } } }));
    expect(await write(to)).toMatch(/^Queued.*stopped/);
    expect(useChatStore.getState().bySession[B].interrupted).toBe(true);
    useChatStore.setState((s) => ({ bySession: { ...s.bySession, [B]: { ...EMPTY_SESSION, interrupted: true } } }));
    end("claude", "a");
    expect(await write(await cite(chat("claude", "a"), target("codex", "b", "Beta")))).toMatch(/^Delivered/);
  });

  it("waits behind a plan the user has to look at", async () => {
    const to = await cite(chat("claude", "a"), target("codex", "b", "Beta"));
    useChatStore.setState({ pendingPlanReviewsByKey: { [B]: [{} as never] } });
    expect(await write(to)).toMatch(/^Queued.*plan/);
  });

  it("leaves when the user puts that plan aside, which starts no turn", async () => {
    const to = await cite(chat("claude", "a"), target("codex", "b", "Beta"));
    const plan = { planId: "p", revision: 1, status: "awaiting_review", complete: true, content: "Plan" } as never as PlanReview;
    useChatStore.setState((s) => ({
      bySession: { ...s.bySession, [B]: { ...EMPTY_SESSION, messages: [{ seq: 1, role: "plan_review", text: "", planReview: plan } as never] } },
      pendingPlanReviewsByKey: { [B]: [plan] },
    }));
    expect(await write(to)).toMatch(/^Queued.*plan/);
    const before = sent().length;
    vi.mocked(ipc.respondPlanReview).mockResolvedValueOnce({ outcome: "applied", review: { ...plan, status: "deferred" } } as never);
    await useChatStore.getState().respondToPlanReview(B, "p", 1, "defer");
    await vi.waitFor(() => expect(sent()).toHaveLength(before + 1));
    expect(queueOf(B)).toEqual([]);
  });

  it("stays behind a plan the user approved: that starts the turn", async () => {
    const to = await cite(chat("claude", "a"), target("codex", "b", "Beta"));
    const plan = { planId: "p", revision: 1, status: "awaiting_review", complete: true, content: "Plan" } as never as PlanReview;
    useChatStore.setState((s) => ({
      bySession: { ...s.bySession, [B]: { ...EMPTY_SESSION, messages: [{ seq: 1, role: "plan_review", text: "", planReview: plan } as never] } },
      pendingPlanReviewsByKey: { [B]: [plan] },
    }));
    await write(to);
    const before = sent().length;
    vi.mocked(ipc.respondPlanReview).mockResolvedValueOnce({ outcome: "applied", review: { ...plan, status: "approved" } } as never);
    await useChatStore.getState().respondToPlanReview(B, "p", 1, "approve");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(sent()).toHaveLength(before);
  });

  it("shows the past of a chat opened while the message is being worked on, once that ends", async () => {
    const row = (seq: number, role: string, text: string) => ({ seq, role, text, ts: null }) as never;
    const to = await cite(chat("claude", "a"), target("codex", "b", "Beta"));
    await write(to);
    await useChatStore.getState().selectSession("codex", "b", "/w");
    expect(useChatStore.getState().bySession[B].historyEvicted).toBe(true);
    const prompt = sent().at(-1)!.prompt;
    const { runId } = sent().at(-1)!;
    deliver!([{ runId, sessionId: "b", engine: "codex", seq: 2, kind: "message", data: { role: "assistant", text: "done it", seq: 2, ts: null } } as never]);
    // The last reply is not in the file yet.
    vi.mocked(ipc.loadSessionPage).mockResolvedValue({
      messages: [row(1, "user", "first"), row(2, "assistant", "answer"), row(3, "user", prompt)], subagentHistory: [], nextBefore: null,
    } as never);
    end("codex", "b");
    await vi.waitFor(() => expect(useChatStore.getState().bySession[B].historyEvicted).toBe(false));
    expect(useChatStore.getState().bySession[B].messages.map((m) => m.text)).toEqual(["first", "answer", prompt, "done it"]);
    vi.mocked(ipc.loadSessionPage).mockResolvedValue({ messages: [], nextBefore: null } as never);
  });

  it("says it does not know yet when the chat is slow to start", async () => {
    const to = await cite(chat("claude", "a"), target("codex", "b", "Beta"));
    let fail = (_: Error) => {};
    vi.mocked(ipc.sendMessage).mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }));
    vi.useFakeTimers();
    try {
      const answer = write(to);
      await vi.advanceTimersByTimeAsync(13_000);
      expect(await answer).toMatch(/^Not known yet/);
      expect(await answer).not.toMatch(/Queued|Delivered/);
    } finally {
      vi.useRealTimers();
    }
    // What happened is told where the message was to go.
    fail(new Error("codex is gone"));
    await vi.waitFor(() => expect(useChatStore.getState().bySession[B].error).toMatch(/codex is gone/));
  });

  it("says when it could not be sent", async () => {
    const to = await cite(chat("claude", "a"), target("codex", "b", "Beta"));
    vi.mocked(ipc.sendMessage).mockRejectedValueOnce(new Error("codex is gone"));
    await expect(write(to)).rejects.toThrow(/Not delivered.*codex is gone/);
    expect(queueOf(B)).toEqual([]);
  });

  it("not to a chat that is archived, gone or of an engine turned off", async () => {
    const to = await cite(chat("claude", "a"), target("codex", "b", "Beta"));
    const { sessions, engines } = useChatStore.getState();
    useChatStore.setState({ engines: engines.map((engine) => ({ ...engine, enabled: engine.id === "claude" })) });
    await expect(write(to)).rejects.toThrow(/Not delivered.*codex/);
    useChatStore.setState({ engines, sessions: sessions.slice(0, 1) });
    await expect(write(to)).rejects.toThrow(/Not delivered.*no longer/);
    useChatStore.setState({ archivedSessionKeys: { [B]: true } });
    await expect(write(to)).rejects.toThrow(/Not delivered.*archived/);
  });

  it("two agents cannot keep waking each other", async () => {
    const toB = await cite(chat("claude", "a"), target("codex", "b", "Beta"));
    end("claude", "a");
    const toA = await cite(chat("codex", "b"), target("claude", "a", "Alfa"));
    end("codex", "b");
    await useChatStore.getState().send("go", [], undefined, chat("claude", "a"));
    let exchanges = 0;
    const loop = async () => {
      for (let turn = 0; turn < 10; turn++) {
        const [handleOf, engine, id] = turn % 2 === 0 ? [toB, "claude", "a"] : [toA, "codex", "b"];
        await write(handleOf);
        exchanges++;
        end(engine, id);
      }
    };
    await expect(loop()).rejects.toThrow(/user/);
    expect(exchanges).toBe(2);
    // The user writes: it starts again.
    end("claude", "a");
    await useChatStore.getState().send("go on", [], undefined, chat("claude", "a"));
    expect(await write(toB)).toMatch(/^(Delivered|Queued)/);
  });

  it("one agent cannot flood a chat", async () => {
    const to = await cite(chat("claude", "a"), target("codex", "b", "Beta"));
    for (let n = 0; n < 5; n++) await write(to, `n ${n}`);
    await expect(write(to)).rejects.toThrow(/user/);
  });

  it("only the user writing lets an agent ask again for what they refused", async () => {
    resetAgentRequests();
    const asks = () => raise("/w", { kind: "file", path: "/tmp/p.html", publish: false }, { yes: () => {} });
    const to = await cite(chat("claude", "a"), target("codex", "b", "Beta"));
    await answerRequest(asks()!, false);
    await write(to);
    expect(asks()).toBeNull();
    end("codex", "b");
    await useChatStore.getState().send("go ahead", [], undefined, chat("codex", "b"));
    expect(asks()).not.toBeNull();
    resetAgentRequests();
  });

  it("going on by itself after a usage limit is not the user writing", async () => {
    const to = await cite(chat("claude", "a"), target("codex", "b", "Beta"));
    for (let n = 0; n < 5; n++) await write(to, `n ${n}`);
    setUiPref("resumeAtLimit", true);
    const resetsAt = Math.floor(Date.now() / 1000) + 3600;
    useUsageLimitsStore.setState({
      byEngine: { claude: { engine: "claude", receivedAt: Date.now(), windows: [{ id: "five_hour", usedPercent: 100, status: "rejected", resetsAt }] } } as never,
    });
    const { runId } = sent().find((request) => request.engine === "claude")!;
    deliver!([{ runId, sessionId: "a", engine: "claude", seq: 9, kind: "error", data: "usage limit" } as never]);
    const [resume] = queueOf(A);
    expect(resume?.sendAt).toBeGreaterThan(Date.now());
    const before = sent().length;
    await useChatStore.getState().sendQueuedNow(resume.id, A);
    await vi.waitFor(() => expect(sent()).toHaveLength(before + 1));
    useUsageLimitsStore.setState({ byEngine: {} });
    await expect(write(to)).rejects.toThrow(/user/);
  });

  it("keeps the link when a new chat gets its id", async () => {
    const { moveChatGrants, grantOf } = await import("@thock/chat/features/chat/handoff/chat-grants");
    const to = await cite(chat("claude", "a"), target("codex", "b", "Beta"));
    moveChatGrants(A, "claude/new");
    expect(grantOf(to)?.from).toBe("claude/new");
  });
});
