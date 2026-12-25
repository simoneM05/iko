// @vitest-environment node
import { describe, expect, it } from "vitest";
import { buildLevels, growth, messageBlocks, offBlocks, searchSkills } from "@thock/chat/features/chat/context-map/levels";
import type { ContextOff } from "@thock/chat/features/chat/context-off";
import { layout, MIN_HEIGHT, MIN_WIDTH } from "@thock/chat/features/chat/context-map/treemap";

const item = (name: string, tokens: number, switchable = true, plugin?: string) => ({ name, tokens, switchable, ...(plugin ? { plugin } : {}) });
const none: ContextOff = { skills: [], mcp: [], plugins: [] };
const usage = {
  total: 60_000,
  max: 200_000,
  system: 14_000,
  messages: 40_000,
  mcp: [item("github", 3_000), item("notion", 1_000)],
  skills: [item("pdf", 1_200), item("pack:tdd", 200, false)],
  instructions: [item("/w/CLAUDE.md", 600, false)],
  projectOff: none,
  pending: 0,
};
const messages = {
  groups: { files: 20_000, replies: 10_000 },
  files: { "/w/a.ts": 15_000, "/w/b.ts": 5_000 },
  grown: { files: 11_000, replies: 1_000 },
};
const total = (blocks: { tokens: number }[]) => blocks.reduce((sum, block) => sum + block.tokens, 0);

describe("context map levels", () => {
  it("adds up to what the CLI measured, less what is off", () => {
    const all = buildLevels(usage, messages, none);
    expect(total(all.top)).toBe(usage.total);
    expect(total(all.messages)).toBe(usage.messages);
    const off = buildLevels(usage, messages, { ...none, skills: ["pdf"], mcp: ["github"] });
    expect(total(off.top)).toBe(usage.total - 4_200);
    expect(off.mcp.map((block) => block.id)).toEqual(["notion"]);
  });

  it("puts what the estimate does not explain under other, and shrinks an estimate too high", () => {
    expect(messageBlocks(40_000, messages).map((b) => [b.id, b.tokens])).toEqual([
      ["files", 20_000],
      ["replies", 10_000],
      ["other", 10_000],
    ]);
    const fitted = messageBlocks(15_000, messages);
    expect(fitted.map((b) => [b.id, b.tokens])).toEqual([["files", 10_000], ["replies", 5_000]]);
    expect(messageBlocks(0, null)).toEqual([]);
    const files = buildLevels({ ...usage, messages: 15_000 }, messages, none).files;
    expect(total(files)).toBe(10_000);
  });

  describe("packages", () => {
    const PACK = "pack@mkt";
    const full = {
      ...usage,
      mcp: [...usage.mcp, item("plugin:pack:search", 500)],
      skills: [
        item("pdf", 1_200),
        item("pack:tdd", 200, true, PACK),
        item("pack:pr", 100, true, PACK),
        item("pack:fixed", 50, false, PACK),
        item("synced:docs", 90),
        item("synced:xlsx", 80),
        item("alone:one", 70, true, "alone@mkt"),
      ],
    };
    const skills = (off: Partial<ContextOff>, from = full) => buildLevels(from, null, { ...none, ...off });

    it("are one block that opens, and count what is still on", () => {
      const all = skills({});
      expect(all.skill.map((block) => block.id)).toEqual(["pdf", "pack:", "synced:", "alone:one"]);
      expect(all.skill[1]).toMatchObject({ label: "pack", tokens: 350, count: 3, total: 3, off: [{ kind: "plugin", name: PACK }] });
      // No plugin behind it: its skills go off one by one.
      expect(all.skill[2].off).toEqual([{ kind: "skill", name: "synced:docs" }, { kind: "skill", name: "synced:xlsx" }]);
      const less = skills({ skills: ["pack:tdd"] });
      expect(less.skill.find((block) => block.id === "pack:")).toMatchObject({ tokens: 150, count: 2, total: 3 });
      expect(total(less.skill)).toBe(total(less.skills));
    });

    it("go off whole, with the servers they bring", () => {
      const off = { ...none, plugins: [PACK], skills: ["pack:tdd"] };
      const less = skills(off);
      expect(less.skills.some((block) => block.pack === "pack")).toBe(false);
      expect(less.mcp.map((block) => block.id)).toEqual(["github", "notion"]);
      // One entry, not the package and its skill.
      expect(offBlocks(full, off, "skill")).toEqual([
        { id: PACK, label: "pack", tokens: 350, count: 3, total: 3, off: [{ kind: "plugin", name: PACK }], chat: true, project: false },
      ]);
    });

    it("never hide a skill that is really in", () => {
      // It cannot go off any more, whatever was chosen before.
      const stale = { ...none, skills: ["pack:fixed"] };
      expect(skills(stale).skills.some((block) => block.id === "pack:fixed")).toBe(true);
      expect(offBlocks(full, stale, "skill")).toEqual([]);
      // The project's list of skills has no say on those of a plugin.
      const project = { ...full, projectOff: { ...none, skills: ["pack:tdd", "synced:docs", "old"] } };
      expect(skills({}, project).skills.map((block) => block.id)).toContain("pack:tdd");
      expect(offBlocks(project, none, "skill").map((block) => [block.id, block.tokens, block.project])).toEqual([
        ["synced:docs", 90, true],
        ["old", 0, true],
      ]);
    });

    it("are found by their name and by the one of a skill", () => {
      expect(searchSkills(skills({}), "PACK").map((block) => block.id)).toEqual(["pack:"]);
      expect(searchSkills(skills({}), "td").map((block) => block.id)).toEqual(["pack:tdd"]);
      expect(searchSkills(skills({}), "nothing")).toEqual([]);
    });
  });

  it("names where the last reply weighed most, and stays silent for little", () => {
    expect(growth(messages)).toEqual({ tokens: 12_000, most: "files" });
    expect(growth({ ...messages, grown: { replies: 80 } })).toBeNull();
    expect(growth(null)).toBeNull();
  });
});

describe("layout", () => {
  it("keeps every block readable, apart from the others and inside the width", () => {
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (const width of [706, 500, 300, 150]) {
      for (let round = 0; round < 80; round++) {
        const weights = Array.from({ length: 1 + Math.floor(random() * 70) }, () => Math.ceil(random() ** 4 * 50_000)).sort((a, b) => b - a);
        const { rects, height } = layout(weights, width, 476);
        expect(rects).toHaveLength(weights.length);
        // It fills the room there is, and grows past it only when it must.
        expect(height).toBeGreaterThanOrEqual(475);
        for (const [i, a] of rects.entries()) {
          expect(Math.min(a.x, a.y)).toBeGreaterThanOrEqual(0);
          expect(a.x + a.w).toBeLessThanOrEqual(width + 1);
          expect(a.y + a.h).toBeLessThanOrEqual(height + 1);
          expect(a.w).toBeGreaterThanOrEqual(MIN_WIDTH - 1);
          expect(a.h).toBeGreaterThanOrEqual(MIN_HEIGHT - 1);
          // One assertion for all the pairs: one each took seconds.
          const touching = rects.slice(i + 1).filter((b) => !(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y));
          expect(touching).toEqual([]);
        }
      }
    }
  });

  it("stays in the room for few blocks, and scrolls for a hundred", () => {
    expect(layout([28_300, 13_600, 9_200, 5_600, 2_700], 706, 476).height).toBe(476);
    expect(layout(Array.from({ length: 100 }, (_, i) => 500 - i), 706, 476).height).toBeGreaterThan(900);
    expect(layout([], 706, 476)).toEqual({ rects: [], height: 0 });
  });
});
