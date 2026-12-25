// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionMeta, Workspace } from "@thock/ipc";
import i18n from "@thock/i18n";
import { HandoffHost } from "@thock/chat/features/chat/handoff/HandoffHost";
import { deliver } from "@thock/chat/features/chat/handoff/deliver";
import { handoffGroups } from "@thock/chat/features/chat/handoff/targets";
import { composePrompt, readPrompt, attachmentRefs } from "@thock/chat/features/chat/attachment-refs";
import { useChatStore } from "@thock/chat/features/chat/store";
import { linesItem, passToAgent, useHandoff } from "@thock/workbench/handoff";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
Element.prototype.scrollIntoView ??= () => {};

const session = (sessionId: string, workspacePath: string, updatedAt: number): SessionMeta =>
  ({ engine: "claude", sessionId, workspacePath, title: `chat ${sessionId}`, customTitle: null, updatedAt }) as SessionMeta;
const sessions = [session("a1", "/a", 1), session("a2", "/a", 5), session("a3", "/a", 4), session("b1", "/b", 9), session("b2", "/b", 2)];
const workspaces = [{ id: "b", path: "/b", name: "Beta" }, { id: "a", path: "/a", name: "Alfa" }] as Workspace[];
const active = { engine: "claude", sessionId: "a1", workspacePath: "/a" };
const base = { active, openTabs: [active], sessions, workspaces, archived: [], streaming: { "claude/a3": true as const } };
const labels = { untitled: "?", newChat: "New" };
const ids = (query = "", input: Parameters<typeof handoffGroups>[0] = base) =>
  handoffGroups(input, query, labels).map((g) => [g.name, ...g.targets.map((t) => t.sessionId)]);

describe("which conversations are listed", () => {
  it("the current project first; in it the current chat, the ones at work, then the latest", () => {
    expect(ids()).toEqual([["Alfa", "a1", "a3", "a2"], ["Beta", "b1", "b2"]]);
  });
  it("search looks at titles and projects; archived projects are left out", () => {
    expect(ids("beta b2")).toEqual([["Beta", "b2"]]);
    expect(ids("", { ...base, archived: ["b"] })).toEqual([["Alfa", "a1", "a3", "a2"]]);
  });
  it("a chat at work stays listed however many are newer", () => {
    const many = Array.from({ length: 20 }, (_, i) => session(`n${i}`, "/a", 100 + i));
    expect(ids("", { ...base, sessions: [...sessions, ...many] })[0]).toContain("a3");
  });
});

describe("what lands in the message box", () => {
  beforeEach(() => useChatStore.setState({ drafts: {}, composerAttachments: {} }));
  it("adds chips after the text already there, each with its own name", () => {
    useChatStore.setState({ drafts: { "claude/a2": "look at" } });
    const item = linesItem("src/order.ts", 13, 16, "const a = 1;");
    deliver("claude/a2", item);
    deliver("claude/a2", item);
    deliver("claude/a2", { kind: "file", path: "/a/my notes.md" });
    const { drafts, composerAttachments } = useChatStore.getState();
    expect(drafts["claude/a2"]).toBe('look at [order.ts:13-16] [order.ts:13-16 (2)] @"/a/my notes.md" ');
    const { texts = [], files = [] } = composerAttachments["claude/a2"]!;
    const refs = attachmentRefs({ images: [], texts, files }, { image: String, text: String, summary: "" });
    const sent = readPrompt(composePrompt(drafts["claude/a2"]!, refs, texts));
    expect(sent.texts[0]).toMatchObject({ name: "order.ts:13-16", text: "src/order.ts:13-16\n\nconst a = 1;" });
    expect(sent.files).toEqual(["/a/my notes.md"]);
  });
  it("a name that would break the chip is made safe", () => {
    deliver("claude/a2", { kind: "text", name: '$ echo "[x]"\nls', text: "out" });
    expect(useChatStore.getState().drafts["claude/a2"]).toBe("[$ echo x ls] ");
  });
});

describe("the list", () => {
  let root: Root;
  const open = vi.fn();
  beforeEach(async () => {
    await i18n.changeLanguage("en");
    open.mockReset();
    useChatStore.setState({ ...base, archivedWorkspaces: [], streamingByKey: base.streaming, drafts: {}, composerAttachments: {} });
    root = createRoot(document.body.appendChild(document.createElement("div")));
    await act(async () => root.render(<HandoffHost onOpenConversation={open} onShowConversation={() => {}} />));
    await act(async () => passToAgent({ kind: "file", path: "/a/x.ts" }, { x: 10, y: 10 }));
  });
  afterEach(() => {
    act(() => root.unmount());
    document.body.replaceChildren();
  });
  const key = (name: string) =>
    act(async () => void document.querySelector("[role=combobox]")!.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })));

  it("goes to the chosen conversation without leaving this one, and offers to open it", async () => {
    await key("ArrowDown");
    await key("Enter");
    expect(useHandoff.getState().request).toBeNull();
    expect(useChatStore.getState().drafts).toEqual({ "claude/a3": "@/a/x.ts " });
    expect(document.querySelector("[role=status]")?.textContent).toContain('x.ts is in "chat a3"');
    await act(async () => document.querySelector<HTMLElement>("[role=status] button")!.click());
    expect(open).toHaveBeenCalledWith("claude/a3");
  });
  it("Esc or a press elsewhere passes nothing", async () => {
    await key("Escape");
    expect(useHandoff.getState().request).toBeNull();
    await act(async () => passToAgent({ kind: "file", path: "/a/x.ts" }, { x: 10, y: 10 }));
    await act(async () => void document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })));
    expect([useHandoff.getState().request, useChatStore.getState().drafts]).toEqual([null, {}]);
  });
});
