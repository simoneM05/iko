import { describe, expect, it } from "vitest";
import type { BotConfig } from "@thock/ipc";
import {
  PROSE_LIMIT,
  SKILL_INDEX_LIMIT,
  assembleBotPrompt,
  builtInBotShell,
  duplicateProseLines,
  identityText,
  proseOverLimit,
  skillsIndexText,
} from "@thock/agents/features/bots/bot-prompt";

function makeBot(overrides: Partial<BotConfig> = {}): BotConfig {
  return {
    id: "bot-1",
    slug: "tainai",
    name: "Granny",
    title: null,
    description: null,
    avatar: { type: "generated", foldShape: "flower", hue: 181, saturation: 49, eyes: "happy" },
    soul: "",
    instructions: "",
    capabilities: { skills: [], tools: [], mcpServers: [] },
    runtime: {
      kind: "direct",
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

describe("assembleBotPrompt", () => {
  it("keeps the documented block order", () => {
    const assembled = assembleBotPrompt({
      bot: makeBot({
        soul: "Lead with the conclusion.",
        instructions: "# Process\n1. Assess the level of the question",
        title: "Patient explainer",
      }),
      user: "- User is an indie developer",
      memory: "- Project uses Tauri v2",
      skills: [{ name: "sql-explain", description: "Explain query plans" }],
      collaborators: [{ slug: "reviewer", description: "Code review" }],
    });
    expect(assembled.blocks.map((block) => block.id)).toEqual([
      "app",
      "identity",
      "soul",
      "instructions",
      "user",
      "memory",
      "skills",
      "memoryGuide",
      "collaborators",
    ]);
    // The host prompt is context, not something the bot authored.
    expect(assembled.text).not.toContain("App base system prompt");
    // Order is observable in the text itself.
    const order = ["# Your identity", "# Your personality", "# Working rules", "# About the user (USER)"];
    const positions = order.map((heading) => assembled.text.indexOf(heading));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  it("omits empty blocks whole — no empty headings", () => {
    const assembled = assembleBotPrompt({ bot: makeBot({ soul: "Personality only." }) });
    const headings = assembled.blocks
      .filter((block) => !block.omitted && !block.external)
      .map((block) => block.title);
    expect(headings).toEqual(["Your identity", "Your personality"]);
    // The empty blocks leave no trace at all.
    expect(assembled.text).not.toContain("# Working rules");
    expect(assembled.text).not.toContain("# Available skills");
    expect(assembled.text).not.toContain("# Collaborators");
    // The memory guide is a later phase, so it contributes no heading yet.
    expect(assembled.text).not.toContain("# How to use memory");
  });

  it("a v1-era bot (soul only) adds nothing but the identity block", () => {
    // The migration contract: an agent that only had a prompt behaves exactly
    // like before — the prompt still explains who it is, and no new machinery
    // sneaks in.
    const legacy = makeBot({
      soul: "You are a code reviewer; you only check whether it will break.",
      memory: { ...makeBot().memory, enabled: false },
    });
    const assembled = assembleBotPrompt({ bot: legacy });
    expect(assembled.text).toBe(
      "# Your identity\nYou are \"Granny\".\n\n# Your personality\nYou are a code reviewer; you only check whether it will break.",
    );
    expect(assembled.totalChars).toBe([...assembled.text].length);
  });

  it("keeps the memory guide out of the prompt until the tool exists", () => {
    // Memory is enabled on the bot, but this build has no `memory` tool:
    // telling the model to use one it cannot call is worse than saying
    // nothing, so the guide is listed as a later phase instead.
    const pending = assembleBotPrompt({ bot: makeBot() });
    expect(pending.text).not.toContain("`memory` tool");
    expect(pending.blocks.find((b) => b.id === "memoryGuide")).toMatchObject({
      omitted: true,
      planned: 2,
    });

    // A build that has the tool emits the guide.
    const live = assembleBotPrompt({
      bot: makeBot(),
      memoryAvailable: true,
      memory: "- User likes to see the conclusion first",
    });
    expect(live.text).toContain("# How to use memory");
    expect(live.text).toContain("memory");
    expect(live.blocks.find((b) => b.id === "memory")).toMatchObject({ omitted: false });

    // Memory switched off on the bot: nothing, and no phase badge either.
    const off = assembleBotPrompt({
      bot: makeBot({ memory: { ...makeBot().memory, enabled: false } }),
      memoryAvailable: true,
    });
    expect(off.text).not.toContain("# How to use memory");
    expect(off.blocks.find((b) => b.id === "memoryGuide")?.planned).toBeUndefined();
  });

  it("reports the memory block's limit so the editor can show a usage bar", () => {
    const assembled = assembleBotPrompt({
      bot: makeBot({ memory: { ...makeBot().memory, memoryCharLimit: 2200 } }),
      memory: "- a note",
      memoryAvailable: true,
    });
    expect(assembled.blocks.find((b) => b.id === "memory")).toMatchObject({
      limit: 2200,
      omitted: false,
      chars: 8,
      preview: "- a note",
    });
  });

  it("counts characters as code points, not UTF-16 units", () => {
    const assembled = assembleBotPrompt({ bot: makeBot({ soul: "🤖🤖" }) });
    expect(assembled.blocks.find((b) => b.id === "soul")?.chars).toBe(2);
  });
});

describe("skillsIndexText", () => {
  it("lists name and description only", () => {
    const index = skillsIndexText([
      { name: "pdf-translate", description: "Translate long documents keeping the bilingual side-by-side" },
    ]);
    expect(index.text).toBe("- pdf-translate: Translate long documents keeping the bilingual side-by-side");
    expect(index.truncated).toBe(0);
  });

  it("truncates at the budget and points at what is left", () => {
    const many = Array.from({ length: 200 }, (_, i) => ({
      name: `skill-${i}`,
      description: "x".repeat(60),
    }));
    const index = skillsIndexText(many);
    expect(index.truncated).toBeGreaterThan(0);
    expect([...index.text].length).toBeLessThanOrEqual(SKILL_INDEX_LIMIT + 40);
    expect(index.text).toContain(
      `${index.truncated} more skills are available through skill_list`,
    );
    // Everything that did fit was kept in order.
    expect(index.text.startsWith("- skill-0: ")).toBe(true);
  });

  it("keeps the counter honest when nothing was dropped", () => {
    const index = skillsIndexText([{ name: "a", description: "b" }]);
    expect(index.text).not.toContain("skill_list");
  });
});

describe("prose budget", () => {
  it("flags the shared SOUL + AGENTS budget", () => {
    expect(proseOverLimit(makeBot({ soul: "a".repeat(PROSE_LIMIT) }))).toBe(false);
    expect(proseOverLimit(makeBot({ instructions: "a".repeat(PROSE_LIMIT + 1) }))).toBe(true);
  });

  it("finds lines that live on both pages", () => {
    const bot = makeBot({
      soul: "Conclusion first, then reasoning.\n- Talk like a casual chat\nIf unsure, say so.",
      instructions: "# Process\n1. Conclusion first, then reasoning.\n2. Give examples",
    });
    expect(duplicateProseLines(bot)).toEqual(["Conclusion first, then reasoning."]);
  });

  it("ignores short lines and list markers when comparing", () => {
    const bot = makeBot({
      soul: "- Be plain.\n- State the conclusion before reasoning",
      instructions: "1. State the conclusion before reasoning\n2. Give examples",
    });
    // The bullet/number prefixes are stripped before comparing.
    expect(duplicateProseLines(bot)).toEqual(["State the conclusion before reasoning"]);
  });
});

describe("identityText", () => {
  it("lists only the parts that exist", () => {
    expect(identityText({ name: "Granny", title: null, description: null })).toBe(
      "You are \"Granny\".",
    );
    expect(
      identityText({ name: "Granny", title: "Explainer", description: "Lead with the conclusion" }),
    ).toBe("You are \"Granny\".\nTitle: Explainer\nAbout: Lead with the conclusion");
    // Whitespace-only parts count as absent.
    expect(identityText({ name: "Granny", title: "  ", description: "" })).toBe(
      "You are \"Granny\".",
    );
  });
});

describe("builtInBotShell", () => {
  it("wraps a catalog prompt as a soul-only bot with no capabilities", () => {
    const shell = builtInBotShell("UI designer", "You are a UI designer.");
    expect(shell.name).toBe("UI designer");
    expect(shell.soul).toBe("You are a UI designer.");
    expect(shell.instructions).toBe("");
    expect(shell.capabilities.skills).toEqual([]);
    expect(shell.memory.enabled).toBe(false);
    expect(assembleBotPrompt({ bot: shell }).text).toContain("You are a UI designer.");
  });
});
