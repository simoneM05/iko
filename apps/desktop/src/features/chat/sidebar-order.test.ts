import { describe, expect, it } from "vitest";
import type { SessionMeta, Workspace } from "@thock/ipc";
import type { AiChatRepo, AiChatThread } from "@thock/chat/components/application/ai-chat/sidebar-types";
import { byLastMessage, chatPart, chatsOf, chatState, moveAmong, newestFirst, shownChats, type ListedChat } from "@thock/chat/features/chat/sidebar-order";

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

describe("the one list of all the chats", () => {
  const thread = (id: string, daysAgo: number, extra: Partial<AiChatThread> = {}): AiChatThread => ({ id, label: id, time: "", updatedAt: NOW - daysAgo * DAY, ...extra });
  const repo = (id: string, threads: AiChatThread[], extra: Partial<AiChatRepo> = {}) => ({ id, label: id, threads, ...extra }) as AiChatRepo;
  const ids = (chats: ListedChat[]) => chats.map((chat) => chat.thread.id);

  it("takes the worktrees' chats too, and knows whose they are", () => {
    const all = chatsOf([repo("a", [thread("1", 0)], { worktrees: [repo("fix", [thread("2", 0)])] }), repo("b", [thread("3", 0)])]);
    expect(ids(all)).toEqual(["1", "2", "3"]);
    expect(all.map((chat) => chat.parent?.id)).toEqual([undefined, "a", undefined]);
  });

  it("what a chat is doing: asking wins over working, working over a new reply", () => {
    const state = (extra: Partial<AiChatThread>, waiting: string[] = []) => chatState(thread("a", 0, extra), new Set(waiting));
    expect(state({ streaming: true, unseen: true }, ["a"])).toBe("waiting");
    expect(state({ streaming: true, unseen: true })).toBe("working");
    expect(state({ retrying: true })).toBe("working");
    expect(state({ unseen: true, pinned: true })).toBe("unread");
    expect(state({}, ["b"])).toBe("idle");
  });

  it("the days are those of the calendar, not the last 24 hours", () => {
    const now = new Date(2026, 5, 10, 0, 30).getTime();
    const part = (at: Date, extra: Partial<AiChatThread> = {}) => chatPart(thread("a", 0, { updatedAt: at.getTime(), ...extra }), now);
    expect(part(new Date(2026, 5, 10, 0, 1))).toBe("today");
    expect(part(new Date(2026, 5, 9, 23, 59))).toBe("yesterday");
    expect(part(new Date(2026, 5, 9, 0, 0))).toBe("yesterday");
    expect(part(new Date(2026, 5, 8, 23, 59))).toBe("week");
    expect(part(new Date(2026, 5, 4, 0, 0))).toBe("week");
    expect(part(new Date(2026, 5, 3, 23, 59))).toBe("older");
    expect(chatPart(thread("a", 0, { updatedAt: undefined }), now)).toBe("older");
    expect(part(new Date(2026, 5, 1), { pinned: true })).toBe("pinned");
    expect(part(new Date(2026, 5, 1), { pinned: true, isDraft: true })).toBe("draft");
  });

  it("before show more, the last ones of every project; never hides those kept, recent, pinned or not sent", () => {
    const chats = newestFirst(chatsOf([
      repo("busy", [thread("1", 3), thread("2", 4), thread("3", 5), thread("4", 6)]),
      repo("quiet", [thread("5", 20)]),
    ]));
    const shown = (extra: Partial<Parameters<typeof shownChats>[1]> = {}, list = chats) => ids(shownChats(list, { perProject: () => 2, days: 0, now: NOW, keep: () => false, extra: 0, ...extra }));
    expect(shown()).toEqual(["1", "2", "5"]);
    expect(shown({ keep: ({ id }) => id === "4" })).toEqual(["1", "2", "4", "5"]);
    expect(shown({ days: 7 })).toEqual(["1", "2"]);
    expect(shown({ extra: 1 })).toEqual(["1", "2", "3", "5"]);
    expect(shown({ extra: 50 })).toEqual(["1", "2", "3", "4", "5"]);
    const today = newestFirst(chatsOf([repo("a", [thread("n1", 0), thread("n2", 0), thread("n3", 0), thread("n4", 0), thread("old", 30), thread("pin", 40, { pinned: true }), thread("new", 50, { isDraft: true })])]));
    expect(shown({}, today)).toEqual(["n1", "n2", "n3", "n4", "pin", "new"]);
  });
});

describe("moveAmong", () => {
  it("moves a project among those in sight; the hidden ones stay", () => {
    expect(moveAmong(["a", "b", "c", "x"], "c", ["a", "b"], 0)).toEqual(["c", "a", "b", "x"]);
    expect(moveAmong(["a", "b", "c", "x"], "a", ["b", "c"], 2)).toEqual(["b", "c", "a", "x"]);
    expect(moveAmong(["a", "x", "b"], "a", ["gone"], 0)).toEqual(["a", "x", "b"]);
  });
});
