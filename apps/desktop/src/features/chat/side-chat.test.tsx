import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@thock/i18n";
import { ipc, type Message } from "@thock/ipc";
import { sha256Hex } from "@thock/ipc/sha256";
import { readPrompt } from "@thock/chat/features/chat/attachment-refs";
import { useComposerActions } from "@thock/chat/features/chat/components/use-composer-actions";
import { isSingleUse, resetSingleUse } from "@thock/chat/features/chat/single-use";
import { installSplitSync, resetSplitSyncForTests, useSplitStore } from "@thock/chat/features/chat/split/store";
import { listPanes } from "@thock/chat/features/chat/split/tree";
import { useChatStore } from "@thock/chat/features/chat/store";
import { sessionKey, type ActiveSession } from "@thock/chat/features/chat/store/persistence";
import { EMPTY_SESSION } from "@thock/chat/features/chat/store/stream";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const keyOf = (s: ActiveSession) => sessionKey(s.engine, s.sessionId, s.workspacePath);
const row = (seq: number, role: string, text: string) => ({ seq, role, text, ts: null }) as Message;
const TALK = [row(1, "user", "fix the icons"), row(2, "assistant", "Icons fixed"), row(3, "user", "now the menu"), row(4, "assistant", "Looking at menu.ts")];

const send = vi.fn(async (..._: unknown[]) => {});
const queueMessage = vi.fn();
let root: Root;
let container: HTMLDivElement;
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
  }).submit;
  return null;
}

/** The chat `engine/a` on screen, and `value` written in it. */
async function type(engine: string, value: string, { streaming = false, messages = TALK, sessionId = "a" as string | null } = {}) {
  const session: ActiveSession = { engine, sessionId, workspacePath: "/repo" };
  await act(async () => useChatStore.setState({
    openTabs: [session],
    active: session,
    activeEngine: engine,
    sessions: [{ engine, sessionId: "a", workspacePath: "/repo", title: "Icons", customTitle: null, preview: "fix the icons", updatedAt: 1 }] as never,
    bySession: { [keyOf(session)]: { ...EMPTY_SESSION, messages, requestedModel: "m1" } as never },
    streamingByKey: streaming ? { [keyOf(session)]: true } : {},
    composerAttachments: {},
    drafts: {},
  }));
  await act(async () => root.render(<Chat session={session} streaming={streaming} />));
  await act(async () => submit(value));
}
const sent = () => {
  const [prompt, , , target] = send.mock.calls[0] as unknown as [string, string[], unknown, ActiveSession];
  return { ...readPrompt(prompt), target };
};
const fork = vi.spyOn(ipc, "forkSession");

beforeEach(async () => {
  await i18n.changeLanguage("en");
  localStorage.clear();
  resetSingleUse();
  resetSplitSyncForTests();
  vi.clearAllMocks();
  fork.mockResolvedValue({ sourceEngine: "claude", targetSessionId: "copy", workspacePath: "/repo" } as never);
  vi.spyOn(ipc, "loadSessionPage").mockResolvedValue({ messages: TALK.slice(0, 2), nextBefore: null } as never);
  useChatStore.setState({ send: send as never, queueMessage: queueMessage as never, forkingByKey: {}, actionError: null });
  installSplitSync({ files: true });
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  resetSplitSyncForTests();
});

describe("/btw", () => {
  it("asks in a copy of the chat, beside it, which may be thrown away", async () => {
    await type("claude", "/btw why icons?");
    expect(fork).toHaveBeenCalledWith("claude", "a", null);
    const { text, texts, target } = sent();
    expect(target).toMatchObject({ engine: "claude", sessionId: "copy" });
    expect(text).toBe("why icons? [Icons]");
    expect(texts[0].chat).toMatchObject({ engine: "claude", sessionId: "a" });
    expect(texts[0].text).toContain("side chat");
    // The copy has it already.
    expect(texts[0].text).not.toContain("Icons fixed");
    expect(listPanes(useSplitStore.getState().root)).toHaveLength(2);
    expect(isSingleUse("claude/copy")).toBe(true);
    expect(isSingleUse("claude/a")).toBe(false);
  });

  it("does not wait for the reply being written: the copy ends before it, and is told what it is about", async () => {
    await type("claude", "/btw why icons?", { streaming: true });
    expect(fork).toHaveBeenCalledWith("claude", "a", { userTextSha256: sha256Hex("fix the icons"), seqHint: 1, tailOccurrence: 0 });
    expect(queueMessage).not.toHaveBeenCalled();
    expect(sent().texts[0].text).toMatch(/now the menu[\s\S]*Looking at menu\.ts/);
  });

  it("with an agent that cannot copy a chat opens a new one that knows where this got", async () => {
    await type("pi", "/btw why icons?");
    expect(fork).not.toHaveBeenCalled();
    const { text, texts, target } = sent();
    expect(target).toMatchObject({ engine: "pi", sessionId: null, workspacePath: "/repo", model: "m1" });
    expect(text).toBe("why icons? [Icons]");
    expect(texts[0].text).toMatch(/side chat[\s\S]*fix the icons[\s\S]*Looking at menu\.ts/);
    expect(listPanes(useSplitStore.getState().root)).toHaveLength(2);
    expect(isSingleUse(keyOf(target))).toBe(true);
  });

  it("does the same when the copy fails, without an error", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    fork.mockRejectedValue(new Error("no end marker"));
    await type("codex", "/btw why icons?");
    expect(sent().target).toMatchObject({ engine: "codex", sessionId: null });
    expect(useChatStore.getState().actionError).toBeNull();
  });

  it("when the copy fails and the project's new chat is starting, touches neither and gives back what was written", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    fork.mockImplementation(async () => {
      useChatStore.setState((s) => ({
        bySession: { ...s.bySession, "new:claude:/repo": { ...EMPTY_SESSION, messages: [row(1, "user", "mine")] } },
        streamingByKey: { "new:claude:/repo": true },
      }));
      throw new Error("no end marker");
    });
    await type("claude", "/btw why icons?");
    expect(send).not.toHaveBeenCalled();
    expect(isSingleUse("new:claude:/repo")).toBe(false);
    expect(useChatStore.getState().bySession["claude/a"].error).toBe(i18n.t("chat.btw.starting"));
    expect(useChatStore.getState().drafts["claude/a"]).toBe("/btw why icons?");
    expect(listPanes(useSplitStore.getState().root)).toHaveLength(1);
  });

  it("does not take the cursor from where the user went meanwhile", async () => {
    const field = container.appendChild(document.createElement("textarea"));
    const other = document.body.appendChild(document.createElement("textarea"));
    fork.mockImplementation(async () => {
      other.focus();
      return { sourceEngine: "claude", targetSessionId: "copy", workspacePath: "/repo" } as never;
    });
    field.focus();
    await type("claude", "/btw why icons?");
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(document.activeElement).toBe(other);
    other.remove();
  });

  it("alone opens the chat and sends nothing", async () => {
    await type("pi", "/btw");
    expect(send).not.toHaveBeenCalled();
    const { active, drafts, composerAttachments } = useChatStore.getState();
    expect(active).toMatchObject({ engine: "pi", sessionId: null });
    expect(drafts[keyOf(active!)]).toBe("[Icons] ");
    expect(composerAttachments[keyOf(active!)].texts?.[0].text).toContain("fix the icons");
  });

  it("in a chat with nothing in it says so and keeps what was written", async () => {
    await type("claude", "/btw why?", { sessionId: null, messages: [] });
    expect(send).not.toHaveBeenCalled();
    expect(useChatStore.getState().bySession["new:claude:/repo"].error).toBe(i18n.t("chat.btw.empty"));
  });
});
