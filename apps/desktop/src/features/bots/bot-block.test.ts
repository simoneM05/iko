/**
 * Memory block assembly regression: both ledgers enter the prompt as injected
 * lines, and the memory usage guide appears only when the tool will actually be
 * mounted (teaching the model to call a tool that doesn't exist is worse than
 * not injecting it).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BotConfig } from "@thock/ipc";

const memory = vi.hoisted(() => ({
  view: {
    memory: {
      target: "memory",
      botId: "bot-1",
      entries: [
        {
          id: "m-1",
          target: "memory",
          botId: "bot-1",
          content: "Project uses pnpm workspace",
          source: "agent",
          createdAt: 0,
          updatedAt: 0,
        },
      ],
      used: 24,
      limit: 2200,
    },
    user: {
      target: "user",
      botId: "",
      entries: [
        {
          id: "u-1",
          target: "user",
          botId: "",
          content: "User likes the conclusion first",
          source: "user",
          createdAt: 0,
          updatedAt: 0,
        },
      ],
      used: 22,
      limit: 1375,
    },
  },
  calls: 0,
  fail: false,
}));

vi.mock("@thock/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@thock/ipc")>();
  return {
    ...actual,
    ipc: {
      ...actual.ipc,
      memoryList: vi.fn(async () => {
        memory.calls += 1;
        if (memory.fail) throw new Error("db locked");
        return memory.view;
      }),
    },
  };
});

vi.mock("@thock/agents/features/skills/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@thock/agents/features/skills/api")>();
  return { ...actual, cachedInstalledSkills: vi.fn(async () => null) };
});

import { buildBotPromptBlock } from "@thock/agents/features/bots/bot-block";

function makeBot(overrides: Partial<BotConfig> = {}): BotConfig {
  return {
    id: "bot-1",
    slug: "tainai",
    name: "Granny",
    title: null,
    description: null,
    avatar: { type: "generated" },
    soul: "Conclusion first.",
    instructions: "",
    capabilities: { skills: [], tools: [], mcpServers: [] },
    runtime: {
      kind: "claude-code",
      model: null,
      cwd: null,
      extraArgs: [],
      permissionMode: "ask",
    },
    memory: {
      enabled: true,
      writeApproval: false,
      memoryCharLimit: 2200,
      reviewEnabled: true,
      reviewEveryNTurns: 5,
    },
    source: "custom",
    builtinId: null,
    pinned: false,
    hidden: false,
    schemaVersion: 1,
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  };
}

beforeEach(() => {
  memory.fail = false;
  memory.calls = 0;
});

describe("buildBotPromptBlock", () => {
  it("injects both ledgers and the guide when the tool will be mounted", async () => {
    const block = await buildBotPromptBlock(makeBot(), { memoryToolAvailable: true });
    expect(block).toContain("## Agent Role and Instructions");
    expect(block).toContain("# About the user (USER)");
    expect(block).toContain("- User likes the conclusion first");
    expect(block).toContain("# Your notes (MEMORY)");
    expect(block).toContain("- Project uses pnpm workspace");
    expect(block).toContain("# How to use memory");
  });

  it("injects the ledgers but not the guide when the engine cannot mount the tool", async () => {
    const block = await buildBotPromptBlock(makeBot());
    expect(block).toContain("# Your notes (MEMORY)");
    expect(block).toContain("- Project uses pnpm workspace");
    expect(block).not.toContain("# How to use memory");
  });

  it("skips both the ledgers and the guide when memory is off", async () => {
    const block = await buildBotPromptBlock(
      makeBot({ memory: { ...makeBot().memory, enabled: false } }),
      { memoryToolAvailable: true },
    );
    expect(block).not.toContain("# Your notes (MEMORY)");
    expect(block).not.toContain("# About the user (USER)");
    expect(block).not.toContain("# How to use memory");
    expect(memory.calls).toBe(0);
  });

  it("sends without memory when the ledger read fails", async () => {
    memory.fail = true;
    const block = await buildBotPromptBlock(makeBot(), { memoryToolAvailable: true });
    expect(block).toContain("# Your personality");
    expect(block).toContain("# How to use memory");
    expect(block).not.toContain("# Your notes (MEMORY)");
  });
});
