import { describe, expect, it } from "vitest";
import type { Artifact, Message } from "@thock/ipc";
import { placePages } from "@thock/chat/features/chat/artifact-panel/page-places";
import { buildRows } from "@thock/chat/features/chat/components/timeline-rows";
import { createThreadViewBuilder, withPages } from "@thock/chat/features/chat/components/thread-view";

const PATH = "/ws/moon.html";
const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 10, minute)).toISOString();
const ms = (minute: number) => Date.parse(at(minute));
const say = (seq: number, role: string, text: string, ts: string | null = null, path?: string): Message => ({ seq, role, text, ts, path });
const page = (versions: number[], over: Partial<Artifact> = {}): Artifact => ({
  path: PATH, name: "moon.html", title: "Moon", session: "claude/s1", workspace: "/ws", createdAt: 0, updatedAt: 0,
  versions: versions.map((when, i) => ({ n: i + 1, at: when })), current: versions.length,
  hasScripts: true, made: true, placeholder: false, missing: false, publishedUrl: null, ...over,
});
const chat = [
  say(1, "user", "Show me the moon", at(0)), say(2, "tool", "Write", null, "moon.html"), say(3, "assistant", "Here."),
  say(4, "user", `Warmer @${PATH}`, at(10)), say(5, "tool", "Edit", null, PATH), say(6, "assistant", "Done."),
  say(7, "user", "Why are the tests slow?", at(20)), say(8, "assistant", "Because."),
];

describe("which answer holds a page", () => {
  it("the last one that changed it; earlier ones keep the version they made", () => {
    const { placed, versions } = placePages(chat, [page([ms(1), ms(11), ms(12)])], "/ws");
    expect(placed).toEqual([
      { path: PATH, turn: 1, live: false, version: 1 },
      { path: PATH, turn: 4, live: true, version: null },
    ]);
    // Named by the request, without the page's own path.
    expect(versions[PATH].map(({ request }) => request)).toEqual(["Show me the moon", "Warmer", "Warmer"]);
  });

  it("without times, the last answer that edited the file", () => {
    const untimed = chat.map((message) => ({ ...message, ts: null }));
    expect(placePages(untimed, [page([ms(1)])], "/ws").placed).toEqual([{ path: PATH, turn: 4, live: true, version: null }]);
  });

  it("nowhere when that part is not loaded, unless the user opened it", () => {
    const tail = chat.slice(6);
    expect(placePages(tail, [page([ms(1)])], "/ws").placed).toEqual([]);
    expect(placePages(tail, [page([ms(1)])], "/ws", { opened: PATH }).placed).toEqual([{ path: PATH, turn: null, live: true, version: null }]);
  });

  it("a page being written is in the answer that is arriving", () => {
    expect(placePages(chat, [], "/ws", { writing: PATH }).placed).toEqual([{ path: PATH, turn: 7, live: true, version: null }]);
  });
});

describe("the timeline with its pages", () => {
  const build = (messages: Message[], placed: ReturnType<typeof placePages>["placed"]) => {
    const rows = buildRows(messages);
    const thread = createThreadViewBuilder()(rows, { streaming: false, autoFold: true, folds: new Map(), opened: new Set(), following: true });
    return { rows, thread, view: withPages(thread, rows, placed) };
  };

  it("puts each at the end of its answer and keeps every row reachable", () => {
    const { placed } = placePages(chat, [page([ms(1), ms(11)])], "/ws");
    const { rows, thread, view } = build(chat, placed);
    const kinds = view.rows.map((entry) => {
      if (entry.kind === "page") return entry.page.live ? "page" : "card";
      const row = entry.kind === "row" ? rows[entry.index] : undefined;
      return row?.kind === "msg" ? row.message.seq : entry.kind;
    });
    expect(kinds).toEqual([1, "head", 3, "card", 4, "head", 6, "page", 7, 8]);
    rows.forEach((_, index) => expect(view.rows[view.places[index]]).toBe(thread.rows[thread.places[index]]));
  });

  it("is the same view when there are none", () => {
    const { thread, view } = build(chat, []);
    expect(view).toBe(thread);
  });
});
