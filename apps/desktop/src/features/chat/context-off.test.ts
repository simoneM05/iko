import { beforeEach, describe, expect, it } from "vitest";
import { CONTEXT_OFF_STORAGE_KEY, getContextOff, migrateContextOff, NOTHING_OFF, switchContextItem } from "@thock/chat/features/chat/context-off";

const NEW = "new:claude:/w";
const KEY = "claude/s-1";

describe("what a chat leaves out", () => {
  beforeEach(() => {
    localStorage.clear();
    window.dispatchEvent(new StorageEvent("storage", { key: null }));
  });

  it("goes off and back on, and an empty choice is not kept", () => {
    switchContextItem(KEY, "skill", "pdf", false);
    switchContextItem(KEY, "skill", "pdf", false);
    switchContextItem(KEY, "mcp", "claude.ai Notion", false);
    expect(getContextOff(KEY)).toEqual({ skills: ["pdf"], mcp: ["claude.ai Notion"] });
    expect(getContextOff("claude/other")).toBe(NOTHING_OFF);
    switchContextItem(KEY, "skill", "pdf", true);
    switchContextItem(KEY, "mcp", "claude.ai Notion", true);
    expect(localStorage.getItem(CONTEXT_OFF_STORAGE_KEY)).toBe("{}");
  });

  it("follows a new chat to its session, and leaves the next new chat clean", () => {
    switchContextItem(NEW, "skill", "pdf", false);
    migrateContextOff(NEW, KEY);
    expect(getContextOff(KEY).skills).toEqual(["pdf"]);
    expect(getContextOff(NEW)).toBe(NOTHING_OFF);
  });
});
