import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@thock/i18n";
import { ipc, type Message } from "@thock/ipc";
import { readPrompt, type AttachmentRef } from "@thock/chat/features/chat/attachment-refs";
import { SideQuestionPanel } from "@thock/chat/features/chat/components/SideQuestionPanel";
import { useComposerActions } from "@thock/chat/features/chat/components/use-composer-actions";
import { newPastedText, type PastedText } from "@thock/chat/features/chat/pasted-text";
import { migrateSideQuestions, useSideQuestions } from "@thock/chat/features/chat/side-question-threads";
import { useChatStore } from "@thock/chat/features/chat/store";
import { sessionKey, type ActiveSession } from "@thock/chat/features/chat/store/persistence";
import { EMPTY_SESSION } from "@thock/chat/features/chat/store/stream";

vi.mock("@thock/chat/features/chat/components/ChatMarkdown", () => ({ ChatMarkdown: ({ text }: { text: string }) => <p>{text}</p> }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const keyOf = (s: ActiveSession) => sessionKey(s.engine, s.sessionId, s.workspacePath);
const row = (seq: number, role: string, text: string) => ({ seq, role, text, ts: null }) as Message;
const TALK = [row(1, "user", "fix the icons"), row(2, "assistant", "Icons fixed"), row(3, "user", "now the menu"), row(4, "assistant", "Looking at menu.ts")];
const chat = (engine: string, sessionId: string | null = "a"): ActiveSession => ({ engine, sessionId, workspacePath: "/repo" });
const A = chat("claude");
const B = chat("claude", "b");

const ask = vi.spyOn(ipc, "sideQuestion");
const cancel = vi.spyOn(ipc, "contextSummaryCancel");
const send = vi.fn(async () => {});
const queueMessage = vi.fn();
const interrupt = vi.fn();
let container: HTMLDivElement;
let root: Root;
let submit: (value: string) => void;

function Chat({ session, streaming, texts, refs }: { session: ActiveSession; streaming: boolean; texts: PastedText[]; refs: AttachmentRef[] }) {
  submit = useComposerActions({
    active: session, sessionKey: keyOf(session), streaming, images: [], texts, refs, clearImages: () => {},
    importImageFiles: () => {}, supportsImages: true, composerInputRef: { current: null },
  }).submit;
  return <SideQuestionPanel session={session} />;
}
const show = (session: ActiveSession, { streaming = false, texts = [] as PastedText[], refs = [] as AttachmentRef[] } = {}) =>
  act(async () => root.render(<Chat session={session} streaming={streaming} texts={texts} refs={refs} />));
const type = (value: string) => act(async () => submit(value));
const text = () => container.textContent ?? "";
const button = (name: string) => [...container.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === i18n.t(name as never))!;
const click = (name: string) => act(async () => button(name).click());
const field = () => container.querySelector("textarea")!;
const press = async (key: string) => {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  await act(async () => void field().dispatchEvent(event));
  return event;
};
const write = (value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field(), value);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
/** An answer that arrives when the test says so. */
function later() {
  const wait = Promise.withResolvers<string>();
  ask.mockReturnValueOnce(wait.promise);
  return wait;
}
const talk = (session: ActiveSession, messages = TALK) => ({ [keyOf(session)]: { ...EMPTY_SESSION, messages, requestedModel: "m1", activeEffort: "high", activeProvider: "p1" } }) as never;

beforeEach(async () => {
  await i18n.changeLanguage("en");
  localStorage.clear();
  vi.clearAllMocks();
  ask.mockReset();
  cancel.mockReset().mockResolvedValue(undefined);
  useSideQuestions.setState({ byKey: {} });
  useChatStore.setState({
    openTabs: [A, B], active: A, sessions: [], bySession: talk(A), streamingByKey: {}, forkingByKey: {}, drafts: {}, composerAttachments: {},
    send: send as never, queueMessage: queueMessage as never, interrupt: interrupt as never,
  });
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe("/btw", () => {
  it.each(["claude", "codex", "pi", "opencode"])("with %s asks about this chat, which it knows, and nothing enters it", async (engine) => {
    const session = chat(engine);
    useChatStore.setState({ openTabs: [session], active: session, bySession: talk(session), streamingByKey: { [keyOf(session)]: true }, drafts: { [keyOf(session)]: "/btw why?" } });
    await show(session, { streaming: true });
    const answer = later();
    await type("/btw why?");
    const [target, aside] = ask.mock.calls[0];
    expect(target).toMatchObject({ workspacePath: "/repo", sessionId: "a", model: "m1", providerId: "p1" });
    expect(aside).toMatchObject({ engine, effort: "high", question: "why?", history: [] });
    // Also the reply being written.
    expect(aside.conversation).toMatch(/fix the icons[\s\S]*Looking at menu\.ts/);
    expect(text()).toContain(i18n.t("chat.btw.waiting"));
    await act(async () => answer.resolve("Because."));
    expect(text()).toContain("Because.");
    expect(send).not.toHaveBeenCalled();
    expect(queueMessage).not.toHaveBeenCalled();
    const state = useChatStore.getState();
    expect(state.openTabs).toEqual([session]);
    expect(state.drafts[keyOf(session)]).toBeFalsy();
    expect(state.bySession[keyOf(session)].messages).toEqual(TALK);
  });

  it("goes on inside the panel, which knows its earlier answers and not the failed ones", async () => {
    await show(A);
    ask.mockResolvedValueOnce("21").mockRejectedValueOnce("limit").mockResolvedValueOnce("42");
    await type("/btw 17+4?");
    expect(document.activeElement).toBe(field());
    await write("broken?");
    await press("Enter");
    expect(text()).toContain("limit");
    await write("twice that?");
    await press("Enter");
    expect(field().value).toBe("");
    expect(ask.mock.calls[2][1]).toMatchObject({ question: "twice that?", history: [{ question: "17+4?", response: "21" }] });
  });

  it("a failed question can be asked again, in its place", async () => {
    await show(A);
    ask.mockRejectedValueOnce("the model took too long").mockResolvedValueOnce("Because.");
    await type("/btw why?");
    expect(text()).toContain(i18n.t("chat.btw.error.slow"));
    await click("chat.btw.retry");
    expect(text()).toContain("Because.");
    expect(text()).not.toContain(i18n.t("chat.btw.error.slow"));
    expect(ask.mock.calls[1][1].question).toBe("why?");
    expect(ask.mock.calls[1][2]).not.toBe(ask.mock.calls[0][2]);
  });

  it("alone it opens the panel with the answers so far, and asks no model", async () => {
    await show(A);
    await type("/btw");
    expect(text()).toContain(i18n.t("chat.btw.none"));
    expect(document.activeElement).toBe(field());
    ask.mockResolvedValueOnce("Because.");
    await type("/btw why?");
    await press("Escape");
    expect(container.querySelector("[data-side-question]")).toBeNull();
    await type("/btw");
    expect(text()).toContain("Because.");
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("Esc closes it and gives up the answer on its way, and never stops the reply", async () => {
    await show(A, { streaming: true });
    const answer = later();
    await type("/btw why?");
    const event = await press("Escape");
    expect(event.defaultPrevented).toBe(true);
    expect(cancel).toHaveBeenCalledWith(ask.mock.calls[0][2]);
    expect(interrupt).not.toHaveBeenCalled();
    await act(async () => answer.reject("cancelled"));
    await type("/btw");
    expect(text()).toContain(i18n.t("chat.btw.none"));
  });

  it("the answer stays with its own chat when another one is shown meanwhile", async () => {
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

  it("follows a new chat that gets its session, also with an answer on its way", async () => {
    const fresh = chat("codex", null);
    const real = chat("codex", "x");
    useChatStore.setState({ openTabs: [fresh], active: fresh, bySession: talk(fresh) });
    await show(fresh);
    const answer = later();
    await type("/btw why?");
    await act(async () => {
      // The tab changes first, as in the store.
      useChatStore.setState({ openTabs: [real], active: real, bySession: talk(real) });
      migrateSideQuestions(keyOf(fresh), keyOf(real));
    });
    await show(real);
    await act(async () => answer.resolve("Because."));
    expect(text()).toContain("Because.");
    expect(cancel).not.toHaveBeenCalled();
  });

  it("a closed tab waits for nothing", async () => {
    await show(A);
    later();
    await type("/btw why?");
    await act(async () => useChatStore.setState({ openTabs: [B] }));
    expect(cancel).toHaveBeenCalledWith(ask.mock.calls[0][2]);
    expect(useSideQuestions.getState().byKey).toEqual({});
  });

  it("in a chat with nothing in it says so and keeps what was written", async () => {
    const fresh = chat("claude", null);
    const key = keyOf(fresh);
    useChatStore.setState({ openTabs: [fresh], active: fresh, bySession: talk(fresh, []), drafts: { [key]: "/btw why?" } });
    await show(fresh);
    await type("/btw why?");
    expect(ask).not.toHaveBeenCalled();
    expect(useChatStore.getState().bySession[key].error).toBe(i18n.t("chat.btw.empty"));
    expect(useChatStore.getState().drafts[key]).toBe("/btw why?");
  });

  it("takes the pasted text with the question; files and images stay for the next message", async () => {
    const log = { ...newPastedText("boom"), name: "Log" };
    const refs: AttachmentRef[] = [
      { kind: "text", id: log.id, name: "Log", token: "[Log]" },
      { kind: "file", id: "/repo/a.ts", name: "a.ts", token: "[a.ts]" },
    ];
    useChatStore.setState({ composerAttachments: { [keyOf(A)]: { images: ["/i.png"], previews: {}, error: null, texts: [log], files: ["/repo/a.ts"] } } });
    ask.mockResolvedValueOnce("ok");
    await show(A, { texts: [log], refs });
    await type("/btw what is this?");
    const sent = readPrompt(ask.mock.calls[0][1].question);
    expect(sent).toMatchObject({ text: "what is this?", files: [] });
    expect(sent.texts[0].text).toBe("boom");
    expect(text()).not.toContain("boom");
    expect(useChatStore.getState().composerAttachments[keyOf(A)]).toMatchObject({ images: ["/i.png"], texts: [], files: ["/repo/a.ts"] });
  });

  it("goes on in a new chat, with the answer in the message being written", async () => {
    const copy = chat("claude", "f");
    const forkSession = vi.fn(async () => {
      useChatStore.setState({ active: copy, openTabs: [A, copy] });
      return copy;
    });
    useChatStore.setState({ forkSession: forkSession as never });
    await show(A);
    ask.mockResolvedValueOnce("Because.");
    await type("/btw why?");
    await act(async () => useChatStore.setState({ streamingByKey: { "claude/a": true } }));
    expect(button("chat.btw.goOnBusy").disabled).toBe(true);
    await act(async () => useChatStore.setState({ streamingByKey: {} }));
    await click("chat.btw.goOn");
    expect(forkSession).toHaveBeenCalledWith("claude", "a", "/repo", null);
    expect(useChatStore.getState().drafts["claude/f"]).toBe("> why?\n\nBecause.\n\n");
  });

  it("does so also with an agent that cannot copy a chat", async () => {
    const session = chat("pi");
    useChatStore.setState({ openTabs: [session], active: session, bySession: talk(session) });
    await show(session);
    ask.mockResolvedValueOnce("Because.");
    await type("/btw why?");
    await click("chat.btw.goOn");
    const { active, drafts, composerAttachments } = useChatStore.getState();
    expect(active).toMatchObject({ engine: "pi", sessionId: null });
    expect(drafts[keyOf(active!)]).toContain("Because.");
    expect(composerAttachments[keyOf(active!)].texts?.[0].text).toContain("fix the icons");
  });
});
