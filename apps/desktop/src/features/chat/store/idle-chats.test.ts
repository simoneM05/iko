// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { SessionMeta } from "@thock/ipc";
import { idleChats } from "@thock/chat/features/chat/store/idle-chats";

const DAY = 24 * 3600 * 1000;
const NOW = 1_800_000_000_000;
const chat = (sessionId: string, daysAgo: number | null, over: Partial<SessionMeta> = {}): SessionMeta => ({
  engine: "claude", sessionId, workspacePath: "/w", filePath: "", fileSize: 0, fileMtimeMs: 0, title: "", preview: "",
  createdAt: null, updatedAt: daysAgo === null ? null : NOW - daysAgo * DAY, messageCount: 1, pinned: false,
  customTitle: null, ...over,
});
const free = { openTabs: [], isRunning: () => false };
const ids = (chats: SessionMeta[]) => chats.map((entry) => entry.sessionId);

describe("idleChats", () => {
  it("takes only the chats still for longer than the chosen days", () => {
    const chats = [chat("old", 31), chat("edge", 30), chat("new", 1), chat("undated", null)];
    expect(ids(idleChats(chats, 30, free, NOW))).toEqual(["old"]);
    expect(idleChats(chats, 0, free, NOW)).toEqual([]);
  });

  it("falls back to the creation date", () => {
    expect(ids(idleChats([chat("x", null, { createdAt: NOW - 90 * DAY })], 30, free, NOW))).toEqual(["x"]);
  });

  it("leaves pinned, open and running chats alone", () => {
    const chats = [chat("pinned", 90, { pinned: true }), chat("open", 90), chat("running", 90), chat("idle", 90)];
    const busy = {
      openTabs: [{ engine: "claude", sessionId: "open", workspacePath: "/w" }],
      isRunning: (session: SessionMeta) => session.sessionId === "running",
    };
    expect(ids(idleChats(chats, 30, busy, NOW))).toEqual(["idle"]);
  });
});
