import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@thock/i18n";
import { ipc } from "@thock/ipc";
import { SideQuestionPanel } from "@thock/chat/features/chat/components/SideQuestionPanel";
import { useComposerActions } from "@thock/chat/features/chat/components/use-composer-actions";
import { closeSideQuestions, useSideQuestions } from "@thock/chat/features/chat/side-question";
import { useChatStore } from "@thock/chat/features/chat/store";
import { sessionKey, type ActiveSession } from "@thock/chat/features/chat/store/persistence";
import { EMPTY_SESSION } from "@thock/chat/features/chat/store/stream";

vi.mock("@thock/ipc", async (original) => ({
  ...(await original<typeof import("@thock/ipc")>()),
  ipc: { sideQuestion: vi.fn(), contextSummaryCancel: vi.fn(async () => {}) },
}));
vi.mock("@thock/chat/features/chat/components/ChatMarkdown", () => ({ ChatMarkdown: ({ text }: { text: string }) => <p>{text}</p> }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const A: ActiveSession = { engine: "claude", sessionId: "a", workspacePath: "/repo" };
const B: ActiveSession = { ...A, sessionId: "b" };
const keyOf = (s: ActiveSession) => sessionKey(s.engine, s.sessionId, s.workspacePath);
const ask = vi.mocked(ipc.sideQuestion);
const send = vi.fn(async () => {});
const queueMessage = vi.fn();

let container: HTMLDivElement;
let root: Root;
let submit: (value: string) => void;
function Chat({ session, streaming }: { session: ActiveSession; streaming: boolean }) {
  submit = useComposerActions({
    active: session,
    sessionKey: keyOf(session),
    streaming,
    images: [],
    texts: [],
    clearImages: () => {},
    importImageFiles: () => {},
    supportsImages: true,
    composerInputRef: { current: null },
    model: "opus",
    provider: "p1",
  }).submit;
  return <SideQuestionPanel session={session} />;
}
const show = (session: ActiveSession, streaming = false) => act(async () => root.render(<Chat session={session} streaming={streaming} />));
const type = (value: string) => act(async () => submit(value));
const text = () => container.textContent ?? "";
/** An answer that arrives when the test says so. */
function later() {
  const wait = Promise.withResolvers<string>();
  ask.mockReturnValueOnce(wait.promise);
  return wait;
}

beforeEach(async () => {
  await i18n.changeLanguage("en");
  localStorage.clear();
  vi.clearAllMocks();
  ask.mockReset();
  useSideQuestions.setState({ byKey: {} });
  useChatStore.setState({
    openTabs: [A, B],
    active: A,
    bySession: { "claude/a": { ...EMPTY_SESSION, messages: [{ seq: 1, role: "user", text: "hi", ts: null }] } as never },
    streamingByKey: {},
    forkingByKey: {},
    drafts: {},
    send: send as never,
    queueMessage: queueMessage as never,
  });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe("/btw", () => {
  it("in a chat of another agent says so, and sends nothing", async () => {
    const codex = { ...A, engine: "codex" };
    useChatStore.setState({ openTabs: [codex], active: codex });
    await show(codex);
    for (const typed of ["/btw why?", "/btw"]) {
      await type(typed);
      expect(text()).toContain(i18n.t("chat.btw.error.engine"));
    }
    expect(ask).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(queueMessage).not.toHaveBeenCalled();
  });

  it("leaves at once while a reply is written: no message, no queue", async () => {
    useChatStore.setState({ streamingByKey: { "claude/a": true }, drafts: { "claude/a": "/btw why?" } });
    await show(A, true);
    const answer = later();
    await type("/btw why?");
    expect(ask).toHaveBeenCalledWith({ workspacePath: "/repo", sessionId: "a", model: "opus", providerId: "p1" }, "why?", [], expect.any(String));
    expect(text()).toContain(i18n.t("chat.btw.waiting"));
    expect(useChatStore.getState().drafts["claude/a"]).toBeFalsy();
    await act(async () => answer.resolve("Because."));
    expect(text()).toContain("Because.");
    expect(send).not.toHaveBeenCalled();
    expect(queueMessage).not.toHaveBeenCalled();
    expect(useChatStore.getState().bySession["claude/a"].messages).toHaveLength(1);
  });

  it("a later question knows the earlier answers, not the failed ones", async () => {
    await show(A);
    ask.mockResolvedValueOnce("21").mockRejectedValueOnce("limit").mockResolvedValueOnce("42");
    await type("/btw 17+4?");
    await type("/btw broken?");
    expect(text()).toContain("limit");
    await type("/btw twice that?");
    expect(ask.mock.calls[2][2]).toEqual([{ question: "17+4?", response: "21" }]);
  });

  it("alone it brings the answers back, and never reaches the model", async () => {
    await show(A);
    await type("/btw");
    expect(text()).toContain(i18n.t("chat.btw.none"));
    ask.mockResolvedValueOnce("Because.");
    await type("/btw why?");
    await act(async () => closeSideQuestions("claude/a"));
    expect(text()).toBe("");
    await type("/btw");
    expect(text()).toContain("Because.");
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("closing the panel gives up the answer on its way", async () => {
    await show(A);
    const answer = later();
    await type("/btw why?");
    await act(async () => closeSideQuestions("claude/a"));
    expect(ipc.contextSummaryCancel).toHaveBeenCalledWith(ask.mock.calls[0][3]);
    await act(async () => answer.reject("cancelled"));
    await type("/btw");
    expect(text()).toContain(i18n.t("chat.btw.none"));
  });

  it("the answer stays with its own chat when another tab is shown meanwhile", async () => {
    await show(A);
    const answer = later();
    await type("/btw why?");
    await show(B);
    expect(text()).toBe("");
    await act(async () => answer.resolve("Because."));
    expect(text()).toBe("");
    await show(A);
    expect(text()).toContain("Because.");
  });

  it("a closed tab waits for nothing", async () => {
    await show(A);
    later();
    await type("/btw why?");
    await act(async () => useChatStore.setState({ openTabs: [B] }));
    expect(ipc.contextSummaryCancel).toHaveBeenCalledWith(ask.mock.calls[0][3]);
    expect(useSideQuestions.getState().byKey).toEqual({});
  });

  it("says why it cannot answer: empty chat, still starting, old CLI, too slow", async () => {
    const draft = { ...A, sessionId: null };
    useChatStore.setState({ openTabs: [draft, A] });
    await show(draft);
    await type("/btw why?");
    expect(text()).toContain(i18n.t("chat.btw.error.empty"));
    useChatStore.setState({ streamingByKey: { [keyOf(draft)]: true } });
    await type("/btw why?");
    expect(text()).toContain(i18n.t("chat.btw.error.starting"));
    expect(ask).not.toHaveBeenCalled();
    await show(A);
    ask.mockRejectedValueOnce("unsupported").mockRejectedValueOnce("the model took too long");
    await type("/btw why?");
    expect(text()).toContain(i18n.t("chat.btw.error.unsupported"));
    await type("/btw why?");
    expect(text()).toContain(i18n.t("chat.btw.error.slow"));
  });

  it("goes on in a fork, with the answer in the message being written", async () => {
    const fork = { ...A, sessionId: "f" };
    const forkSession = vi.fn(async () => useChatStore.setState({ active: fork, openTabs: [A, fork] }));
    useChatStore.setState({ forkSession: forkSession as never });
    await show(A);
    ask.mockResolvedValueOnce("Because.");
    await type("/btw why?");
    const button = () => [...container.querySelectorAll("button")].find((b) => b.textContent === i18n.t("chat.btw.goOn"))!;
    await act(async () => useChatStore.setState({ streamingByKey: { "claude/a": true } }));
    expect(button().disabled).toBe(true);
    await act(async () => useChatStore.setState({ streamingByKey: {} }));
    await act(async () => button().click());
    expect(forkSession).toHaveBeenCalledWith("claude", "a", "/repo", null);
    expect(useChatStore.getState().drafts["claude/f"]).toBe("> why?\n\nBecause.\n\n");
  });
});
