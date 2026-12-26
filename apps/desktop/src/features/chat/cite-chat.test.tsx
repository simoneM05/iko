// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { HashRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ipc, type SessionMeta, type Workspace } from "@thock/ipc";
import i18n from "@thock/i18n";
import { Composer } from "@thock/chat/components/application/ai-chat/ai-chat-composer";
import { citableChats, citeChat } from "@thock/chat/features/chat/handoff/cite-chat";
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
  const type = async (text: string) => {
    await act(async () =>
      root.render(<HashRouter><Composer value="" onValueChange={(v) => { value = v; }} workspacePath="/a" conversationKey={KEY} /></HashRouter>));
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
  it("while typing a file name the file stays first", async () => {
    await type("ask @chat");
    expect(rows()[0].textContent).toContain("chat.ts");
    expect(rows()).toHaveLength(4);
  });
});
