// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { HashRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ipc, type SessionMeta, type Workspace } from "@thock/ipc";
import i18n from "@thock/i18n";
import { Composer } from "@thock/chat/components/application/ai-chat/ai-chat-composer";
import { attachmentRefs, composePrompt, readPrompt } from "@thock/chat/features/chat/attachment-refs";
import { questionText } from "@thock/chat/features/chat/components/conversation-text";
import { MessageAttachments } from "@thock/chat/features/chat/components/MessageAttachments";
import { openCitedChat, useCitedChat } from "@thock/chat/features/chat/handoff/cited-chat";
import { MessageQueue } from "@thock/chat/components/application/ai-chat/message-queue";
import { useComposerActions } from "@thock/chat/features/chat/components/use-composer-actions";
import { rowSearchText } from "@thock/chat/features/chat/components/timeline-search";
import { citableChats, citeChat, namesChat } from "@thock/chat/features/chat/handoff/cite-chat";
import { useChatStore } from "@thock/chat/features/chat/store";
import { useMentionIndexStore } from "@thock/files/features/files/mention-files";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
Element.prototype.scrollIntoView ??= () => {};

const session = (sessionId: string, workspacePath: string, updatedAt: number): SessionMeta =>
  ({ engine: "claude", sessionId, workspacePath, title: `chat ${sessionId}`, customTitle: null, updatedAt, preview: "first ask" }) as SessionMeta;
const sessions = [session("a1", "/a", 1), session("a2", "/a", 5), session("a3", "/a", 4), session("b1", "/b", 9)];
const workspaces = [{ id: "a", path: "/a", name: "Alfa" }, { id: "b", path: "/b", name: "Beta" }] as Workspace[];
const active = { engine: "claude", sessionId: "a1", workspacePath: "/a" };
const input = { active, openTabs: [active], sessions, workspaces, archived: [], streaming: { "claude/b1": true as const } };
const KEY = "claude/a1";
const ids = (query = "", key = KEY) => citableChats(input, key, query, "?").map((chat) => chat.sessionId);
const message = (role: string, text: string) => ({ role, text, seq: 1 }) as never;
const page = (nextBefore: number | null) => ({ messages: [message("user", "fix the icons"), message("assistant", "Done, all smooth")], nextBefore }) as never;
const attached = () => useChatStore.getState().composerAttachments[KEY]?.texts ?? [];
const target = () => citableChats(input, KEY, "a2", "?")[0];

beforeEach(async () => {
  await i18n.changeLanguage("en");
  useChatStore.setState({ ...input, archivedWorkspaces: [], streamingByKey: input.streaming, bySession: {}, drafts: {}, composerAttachments: {} });
});
afterEach(() => vi.restoreAllMocks());

describe("which chats can be cited", () => {
  it("those at work first, never the one being written", () => {
    expect(ids()).toEqual(["b1", "a2", "a3"]);
    expect(ids("", "claude/a2")).toEqual(["b1", "a1", "a3"]);
    expect(ids("a3")).toEqual(["a3"]);
  });
  it("not by the name of their project, and once in the list when the message has it", () => {
    expect(ids("alfa")).toEqual([]);
    expect(namesChat(KEY, "alfa")).toBe(false);
    expect(citableChats(input, KEY, "", "?", [{ engine: "claude", sessionId: "a2", workspacePath: "/a" }]).map((chat) => chat.sessionId)).toEqual(["b1", "a3"]);
  });
});

describe("finding a chat by its title", () => {
  const titled = (id: string, title: string, path = "/a") => ({ ...session(id, path, 1), title });
  const find = (query: string, chats: SessionMeta[], streaming = {}) =>
    citableChats({ ...input, sessions: chats, streaming }, KEY, query, "?").map((chat) => chat.sessionId);
  it("in any case, with or without accents, by a word in the middle", () => {
    const chats = [titled("x", "Perché la Città è lenta"), titled("y", "Other")];
    for (const query of ["perche", "PERCHÉ LA", "citta", "città è l"]) expect(find(query, chats)).toEqual(["x"]);
  });
  it("those that start with it come first, then those at work", () => {
    const chats = [titled("mid", "the icons"), titled("start", "Icons left"), titled("busy", "icons right", "/b")];
    expect(find("icons", chats, { "claude/busy": true })).toEqual(["busy", "start", "mid"]);
  });
  it("by the name it was given", () => {
    expect(find("new", [{ ...titled("x", "old"), customTitle: "New name" }])).toEqual(["x"]);
  });
});

describe("a cited chat, sent", () => {
  const labels = { image: (n: number) => `Photo ${n}`, text: (n: number) => `Text ${n}`, summary: "Summary" };
  const refsOf = (texts = attached()) => attachmentRefs({ images: [], texts, files: [] }, labels);
  beforeEach(() => void vi.spyOn(ipc, "loadSessionPage").mockResolvedValue(page(null)));

  it("carries which chat it is, whatever its id and folder hold", () => {
    citeChat(KEY, { ...target(), sessionId: 'a/"2>%', workspacePath: "/my <work>/100%" });
    const prompt = composePrompt("see [chat a2]", refsOf(), attached());
    const { text, texts } = readPrompt(prompt);
    expect(text).toBe("see [chat a2]");
    expect(texts[0].chat).toEqual({ engine: "claude", sessionId: 'a/"2>%', workspacePath: "/my <work>/100%" });
    expect(texts[0].text).toContain("Another chat of the user");
  });
  it("leaves nothing behind once its name is taken away", () => {
    citeChat(KEY, target());
    expect(composePrompt("never mind", refsOf(), attached())).toBe("never mind");
    expect(composePrompt("", refsOf(), attached())).toBe("");
    const summary = [...attached(), { id: "s", text: "where it got", summary: true }];
    expect(composePrompt("", refsOf(summary), summary, "Go on")).not.toContain("Another chat of the user");
  });
  it("is searched by what shows of it", () => {
    citeChat(KEY, target());
    const row = { kind: "msg", message: message("user", composePrompt("see [chat a2]", refsOf(), attached())) } as never;
    expect(rowSearchText(row)).toBe("see chat a2");
  });
  it("two chats with one title stay apart, and pastes keep their numbers", () => {
    citeChat(KEY, target());
    citeChat(KEY, { ...target(), sessionId: "a3" });
    const refs = refsOf([...attached(), { id: "p", text: "pasted" }]);
    expect(refs.map((ref) => ref.name)).toEqual(["chat a2", "chat a2 (2)", "Text 1"]);
  });
  it("copies as its name", () => {
    citeChat(KEY, target());
    const texts = [...attached(), { id: "p", text: "pasted" }];
    const text = composePrompt("see [chat a2] and [Text 1]", refsOf(texts), texts);
    expect(questionText(message("user", text))).toBe("see chat a2 and [Text 1]\n\npasted");
  });

  describe("in the bubble", () => {
    let root: Root;
    beforeEach(() => { root = createRoot(document.body.appendChild(document.createElement("div"))); });
    afterEach(() => {
      act(() => root.unmount());
      document.body.replaceChildren();
      useCitedChat.setState({ gone: null });
    });
    const show = async (typed: string, texts = attached()) =>
      act(async () => root.render(<MessageAttachments sent={readPrompt(composePrompt(typed, refsOf(texts), texts))} workspacePath="/a" />));
    const chip = () => document.querySelector<HTMLElement>("[data-chat]")!;

    it("is one name, with no sheet beside it", async () => {
      citeChat(KEY, target());
      await show("see [chat a2]");
      expect(document.body.textContent).toBe("see chat a2");
      expect(document.querySelector(".k-pile")).toBeNull();
      expect(chip().title).toContain("Claude Code · Alfa");
    });
    it("a paste beside it keeps its sheet", async () => {
      citeChat(KEY, target());
      await show("see [chat a2] [Text 1]", [...attached(), { id: "p", text: "pasted" }]);
      expect(document.querySelectorAll(".k-pile [aria-label], .k-pile button").length).toBeGreaterThan(0);
      expect(document.querySelector(".k-pile")!.textContent).not.toContain("Another chat");
    });
    it("says when the agent got only its name", async () => {
      vi.spyOn(ipc, "loadSessionPage").mockReturnValue(new Promise(() => {}));
      citeChat(KEY, target());
      await show("see [chat a2]");
      expect(chip().dataset.unread).toBe("not read");
    });
    it("a click goes to it, or says it is gone", async () => {
      const selectSession = vi.fn(async () => {});
      useChatStore.setState({ selectSession });
      citeChat(KEY, target());
      await show("see [chat a2]");
      await act(async () => chip().click());
      expect(selectSession).toHaveBeenCalledWith("claude", "a2", "/a");
      useChatStore.setState({ sessions: [] });
      await act(async () => chip().click());
      expect(selectSession).toHaveBeenCalledTimes(1);
      expect(useCitedChat.getState().gone).toEqual({ name: "chat a2", archived: false });
      useChatStore.setState({ archivedSessionKeys: { "claude/a2": true } });
      await act(async () => chip().click());
      expect(useCitedChat.getState().gone).toEqual({ name: "chat a2", archived: true });
      useChatStore.setState({ archivedSessionKeys: {} });
    });
  });
  it("opens any engine's chat", () => {
    const selectSession = vi.fn(async () => {});
    useChatStore.setState({ selectSession, sessions: [{ ...session("k", "/b", 1), engine: "kimi" }] });
    openCitedChat({ engine: "kimi", sessionId: "k", workspacePath: "/b" }, "k");
    expect(selectSession).toHaveBeenCalledWith("kimi", "k", "/b");
  });
});

describe("what the agent reads", () => {
  it("who the chat is at once, then where it got", async () => {
    vi.spyOn(ipc, "loadSessionPage").mockResolvedValue(page(7));
    expect(citeChat(KEY, target())).toBe("[chat a2]");
    expect(attached()[0].text).toContain("Session id: a2");
    await vi.waitFor(() => expect(attached()[0].text).toContain("Done, all smooth"));
    const { text } = attached()[0];
    expect(text).toContain("State: not working");
    expect(text).toContain("- first ask\n- fix the icons");
    expect(text).not.toContain("not been read");
  });
  it("says so when the messages cannot be read", async () => {
    vi.spyOn(ipc, "loadSessionPage").mockRejectedValue(new Error("gone"));
    citeChat(KEY, target());
    await vi.waitFor(() => expect(attached()[0].text).toContain("could not be read"));
  });
  it("a late answer does not bring back what was sent or removed", async () => {
    let answer!: (value: never) => void;
    vi.spyOn(ipc, "loadSessionPage").mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    citeChat(KEY, target());
    useChatStore.setState({ composerAttachments: {} });
    await act(async () => answer(page(null)));
    expect(attached()).toEqual([]);
  });
});

describe("from the message box", () => {
  let root: Root;
  let value = "";
  beforeEach(async () => {
    vi.spyOn(ipc, "loadSessionPage").mockResolvedValue(page(null));
    useMentionIndexStore.setState({
      ensure: () => {},
      byRoot: { "/a": { status: "ready", entries: [{ rel: "chat.ts", name: "chat.ts", isDir: false, key: "chat.ts" }] } },
    } as never);
    root = createRoot(document.body.appendChild(document.createElement("div")));
  });
  afterEach(() => {
    act(() => root.unmount());
    document.body.replaceChildren();
  });
  const onSubmit = vi.fn();
  const type = async (text: string) => {
    await act(async () =>
      root.render(<HashRouter><Composer value="" onValueChange={(v) => { value = v; }} onSubmit={onSubmit} workspacePath="/a" conversationKey={KEY} /></HashRouter>));
    const field = document.querySelector<HTMLElement>(".composer-editable")!;
    await act(async () => {
      field.focus();
      field.textContent = text;
      window.getSelection()!.collapse(field.firstChild, text.length);
      field.dispatchEvent(new InputEvent("input", { bubbles: true }));
    });
  };
  const rows = () => [...document.querySelectorAll<HTMLElement>("[role=option]")];

  it("@ lists the other chats, and choosing one cites and attaches it", async () => {
    await type("ask @");
    expect(rows().map((row) => row.textContent)).toEqual(["chat b1working", "chat a2", "chat a3", "TSchat.ts"]);
    await act(async () => rows()[1].click());
    expect(value).toBe("ask [chat a2] ");
    expect(attached().map((text) => text.name)).toEqual(["chat a2"]);
  });
  const key = async (name: string) =>
    act(async () => {
      document.querySelector(".composer-editable")!.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }));
    });
  const files = (...names: string[]) =>
    useMentionIndexStore.setState({
      byRoot: { "/a": { status: "ready", entries: names.map((name) => ({ rel: name, name, isDir: false, key: name })) } },
    } as never);
  const title = (id: string, text: string) =>
    useChatStore.setState({ sessions: sessions.map((s) => (s.sessionId === id ? { ...s, title: text } : s)) });
  const names = () => rows().map((row) => row.textContent);

  it("the chat stays listed at every letter of its title", async () => {
    title("a2", "Fix the icons");
    const full = "Fix the icons";
    for (let n = 1; n <= full.length; n += 1) {
      await type(`ask @${full.slice(0, n)}`);
      expect(names(), full.slice(0, n)).toContain("Fix the icons");
    }
    await key("ArrowDown");
    await key("Enter");
    expect(value).toBe("ask [Fix the icons] ");
    expect(onSubmit).not.toHaveBeenCalled();
  });
  it("many files that match do not push the chat out of sight", async () => {
    files(...Array.from({ length: 20 }, (_, i) => `chat${i}.ts`));
    await type("ask @chat");
    expect(names().findIndex((name) => name?.startsWith("chat b1"))).toBe(3);
  });
  it("comes first when only a chat has that name", async () => {
    files("i-c-o-n-s.ts");
    title("a2", "icons");
    await type("ask @icons");
    expect(names()[0]).toBe("icons");
  });
  it("after a space Enter sends, and cites nothing by itself", async () => {
    title("a2", "Fix the icons");
    onSubmit.mockClear();
    await type("ask @fix the");
    expect(document.querySelector('[role=option][aria-selected="true"]')).toBeNull();
    await key("Enter");
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(attached()).toEqual([]);
  });
  it("words after a file, an address or a path open nothing", async () => {
    for (const text of ["hi @chat.ts look here", "me@chat a2", "@../chat a", "@/tmp/chat a2", "@chat\na2 b"]) {
      await type(text);
      expect(rows(), text).toHaveLength(0);
    }
  });
  it("Esc closes it for good, until another @", async () => {
    await type("ask @chat");
    await key("Escape");
    expect(rows()).toHaveLength(0);
    await type("ask @chat a");
    expect(rows()).toHaveLength(0);
    await type("ask ");
    await type("ask @");
    expect(rows()).not.toHaveLength(0);
  });
  it("closed with Esc, it stays closed after words no chat has", async () => {
    title("a2", "Fix the icons");
    await type("ask @fix the");
    await key("Escape");
    await type("ask @fix the zebra");
    await type("ask @fix the");
    expect(rows()).toHaveLength(0);
  });
  it("while typing a file name the file stays first", async () => {
    await type("ask @chat");
    expect(rows()[0].textContent).toContain("chat.ts");
    expect(rows()).toHaveLength(4);
  });
});

describe("a cited chat that is nowhere in the text", () => {
  const labels = { image: (n: number) => `Photo ${n}`, text: (n: number) => `Text ${n}`, summary: "Summary" };
  const refs = () => attachmentRefs({ images: [], texts: attached(), files: [] }, labels);
  let root: Root;
  beforeEach(() => {
    vi.spyOn(ipc, "loadSessionPage").mockResolvedValue(page(null));
    root = createRoot(document.body.appendChild(document.createElement("div")));
    citeChat(KEY, target());
  });
  afterEach(() => {
    act(() => root.unmount());
    document.body.replaceChildren();
  });
  const submit = async (text: string) => {
    let actions!: ReturnType<typeof useComposerActions>;
    const Probe = () => {
      actions = useComposerActions({
        active, sessionKey: KEY, streaming: false, images: [], texts: attached(), refs: refs(), clearImages: () => {},
        importImageFiles: () => {}, supportsImages: true, composerInputRef: { current: null },
      });
      return null;
    };
    await act(async () => root.render(<HashRouter><Probe /></HashRouter>));
    await act(async () => actions.submit(text));
  };

  it("sends nothing by itself, and commands stay commands", async () => {
    const send = vi.fn(async () => {});
    const startNewChat = vi.fn();
    useChatStore.setState({ send, startNewChat } as never);
    await submit(" ");
    await submit("/new");
    expect(startNewChat).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
  });
  it("goes away with a /btw that cites it", async () => {
    const send = vi.fn(async (_prompt: string) => {});
    useChatStore.setState({ send, bySession: { [KEY]: { messages: [message("user", "hi")] } } } as never);
    vi.spyOn(ipc, "forkSession").mockRejectedValue(new Error("no"));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await submit("/btw what is [chat a2]?");
    expect(attached()).toEqual([]);
    expect(readPrompt(send.mock.calls[0][0]).texts.map((text) => text.chat?.sessionId)).toEqual(["a1", "a2"]);
  });
  it("does not make an emptied waiting message worth saving", async () => {
    const onRewrite = vi.fn();
    const text = composePrompt("[chat a2]", refs(), attached());
    await act(async () => root.render(
      <MessageQueue queue={[{ id: "q", text, images: [], queuedAt: 0, editing: "" }]} onRemove={() => {}} onEdit={() => {}} onRewrite={onRewrite} />,
    ));
    const save = [...document.querySelectorAll("button")].find((button) => button.textContent?.startsWith("Save"))!;
    expect(save.disabled).toBe(true);
    await act(async () => document.querySelector("textarea")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
    expect(onRewrite).not.toHaveBeenCalled();
  });
});
