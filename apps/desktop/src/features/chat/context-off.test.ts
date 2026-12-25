import { beforeEach, describe, expect, it } from "vitest";
import { CONTEXT_OFF_STORAGE_KEY, getContextOff, migrateContextOff, NOTHING_OFF, switchContextItems } from "@thock/chat/features/chat/context-off";

const NEW = "new:claude:/w";
const KEY = "claude/s-1";

describe("what a chat leaves out", () => {
  beforeEach(() => {
    localStorage.clear();
    window.dispatchEvent(new StorageEvent("storage", { key: null }));
  });

  it("goes off and back on, and an empty choice is not kept", () => {
    switchContextItems(KEY, [{ kind: "skill", name: "pdf" }], false);
    switchContextItems(KEY, [{ kind: "skill", name: "pdf" }], false);
    switchContextItems(KEY, [{ kind: "mcp", name: "claude.ai Notion" }], false);
    expect(getContextOff(KEY)).toEqual({ skills: ["pdf"], mcp: ["claude.ai Notion"], plugins: [] });
    expect(getContextOff("claude/other")).toBe(NOTHING_OFF);
    switchContextItems(KEY, [{ kind: "skill", name: "pdf" }], true);
    switchContextItems(KEY, [{ kind: "mcp", name: "claude.ai Notion" }], true);
    expect(localStorage.getItem(CONTEXT_OFF_STORAGE_KEY)).toBe("{}");
  });

  it("switches several at once, whole plugins included", () => {
    const items = [{ kind: "plugin", name: "pack@mkt" }, { kind: "skill", name: "pdf" }] as const;
    switchContextItems(KEY, items, false);
    expect(getContextOff(KEY)).toEqual({ skills: ["pdf"], mcp: [], plugins: ["pack@mkt"] });
    switchContextItems(KEY, items, true);
    expect(getContextOff(KEY)).toBe(NOTHING_OFF);
  });

  it("reads what an earlier version stored, and drops what is not a list of names", () => {
    localStorage.setItem(CONTEXT_OFF_STORAGE_KEY, JSON.stringify({ [KEY]: { skills: ["pdf", 3], mcp: "x" }, other: null }));
    window.dispatchEvent(new StorageEvent("storage", { key: null }));
    expect(getContextOff(KEY)).toEqual({ skills: ["pdf"], mcp: [], plugins: [] });
    expect(getContextOff("other")).toBe(NOTHING_OFF);
  });

  it("follows a new chat to its session, and leaves the next new chat clean", () => {
    switchContextItems(NEW, [{ kind: "skill", name: "pdf" }], false);
    migrateContextOff(NEW, KEY);
    expect(getContextOff(KEY).skills).toEqual(["pdf"]);
    expect(getContextOff(NEW)).toBe(NOTHING_OFF);
  });
});
