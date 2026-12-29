import { describe, expect, it } from "vitest";
import type { SessionMeta, Workspace } from "@thock/ipc";
import type { AiChatThread } from "@thock/chat/components/application/ai-chat/sidebar-types";
import { arrangeChats, byLastMessage, moveAmong, orderAfterMove, shownThreads } from "@thock/chat/features/chat/sidebar-order";

const DAY = 86_400_000;
const NOW = 1_000 * DAY;

describe("byLastMessage", () => {
  const ws = (id: string, extra: Partial<Workspace> = {}) => ({ id, path: `/${id}`, name: id, lastOpenedAt: null, ...extra }) as Workspace;
  const chat = (workspacePath: string, updatedAt: number | null) => ({ workspacePath, updatedAt }) as SessionMeta;
  const owner = (path: string) => path;
  const ids = (list: Workspace[]) => list.map((w) => w.id);

  it("puts the project with the newest message first, wherever it was", () => {
    const list = [ws("a"), ws("b"), ws("c")];
    expect(ids(byLastMessage(list, new Map(), [chat("/a", 10), chat("/c", 30), chat("/c", 1), chat("/b", 20)], owner))).toEqual(["c", "b", "a"]);
  });

  it("keeps pinned ones on top and counts worktrees for their project", () => {
    const list = [ws("a"), ws("b"), ws("p", { pinned: true })];
    const children = new Map([["b", [ws("b-fix")]]]);
    expect(ids(byLastMessage(list, children, [chat("/a", 10), chat("/b-fix", 30), chat("/p", 1)], owner))).toEqual(["p", "b", "a"]);
  });

  it("a project just added, still empty, is not sent to the bottom", () => {
    const list = [ws("a", { lastOpenedAt: 99 }), ws("new", { lastOpenedAt: 50 })];
    expect(ids(byLastMessage(list, new Map(), [chat("/a", 10)], owner))).toEqual(["new", "a"]);
  });
});

describe("shownThreads", () => {
  const thread = (id: string, daysAgo: number, extra: Partial<AiChatThread> = {}): AiChatThread => ({
    id, label: id, time: "", updatedAt: NOW - daysAgo * DAY, ...extra,
  });
  const shown = (threads: AiChatThread[], limit: number, days: number, keep: (t: AiChatThread) => boolean = () => false) =>
    shownThreads(threads, { limit, days, now: NOW, keep }).map((t) => t.id);

  it("stops at the number chosen", () => {
    expect(shown([thread("a", 0), thread("b", 1), thread("c", 2)], 2, 0)).toEqual(["a", "b"]);
  });

  it("leaves out what is older than the days chosen, and nothing when any age is fine", () => {
    const threads = [thread("a", 1), thread("b", 29), thread("c", 31)];
    expect(shown(threads, 30, 30)).toEqual(["a", "b"]);
    expect(shown(threads, 30, 0)).toEqual(["a", "b", "c"]);
  });

  it("never leaves out one that is open, pinned, at work, unread or not sent yet", () => {
    const threads = [
      thread("a", 1),
      thread("pinned", 60, { pinned: true }),
      thread("working", 60, { streaming: true }),
      thread("unread", 60, { unseen: true }),
      { id: "draft", label: "", time: "", isDraft: true },
      thread("open", 60),
      thread("old", 60),
    ];
    expect(shown(threads, 1, 30, (t) => t.id === "open")).toEqual(["a", "pinned", "working", "unread", "draft", "open"]);
  });
});

describe("the user's order of the chats", () => {
  const chat = (id: string, updatedAt: number, pinned = false) => ({ id, updatedAt, pinned });
  const ids = (list: { id: string }[]) => list.map((c) => c.id);

  it("keeps what was placed, new messages on top, older ones below, pinned first", () => {
    const list = [chat("p", 1, true), chat("new", 90), chat("a", 80), chat("b", 70), chat("old", 5)];
    expect(ids(arrangeChats(list, null))).toEqual(["p", "new", "a", "b", "old"]);
    expect(ids(arrangeChats(list, { ids: ["b", "a"], at: 85 }))).toEqual(["p", "new", "b", "a", "old"]);
  });

  it("moves a chat among those in sight; the hidden ones stay", () => {
    expect(moveAmong(["a", "b", "c", "x"], "c", ["a", "b"], 0)).toEqual(["c", "a", "b", "x"]);
    expect(moveAmong(["a", "b", "c", "x"], "a", ["b", "c"], 2)).toEqual(["b", "c", "a", "x"]);
    expect(moveAmong(["a", "x", "b"], "a", ["gone"], 0)).toEqual(["a", "x", "b"]);
  });

  it("names the chats in sight, then the hidden ones already placed", () => {
    const open = { limit: null, kept: false };
    expect(orderAfterMove(["a", "b", "c"], "c", ["a", "b"], 0, { ...open, placed: ["b", "h"] })).toEqual(["c", "a", "b", "h"]);
  });

  it("a chat moved next to one shown only because it is open stays in sight", () => {
    // Two before "show more"; "far" is the open one.
    const at = (index: number) => orderAfterMove(["a", "b", "far"], "a", ["b", "far"], index, { placed: [], limit: 2, kept: false });
    expect(at(1)).toEqual(["b", "a", "far"]);
    expect(at(2)).toEqual(["b", "a", "far"]);
    const list = at(2).map((id) => ({ id, label: id, time: "" })) as AiChatThread[];
    expect(shownThreads(list, { limit: 2, days: 0, now: NOW, keep: (c) => c.id === "far" }).map((c) => c.id)).toEqual(["b", "a", "far"]);
  });
});
