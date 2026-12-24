// @vitest-environment node
import { describe, expect, it } from "vitest";
import { buildLevels, growth, messageBlocks, pageOf } from "@thock/chat/features/chat/context-map/levels";
import { treemap, TREEMAP_GAP } from "@thock/chat/features/chat/context-map/treemap";

const item = (name: string, tokens: number, switchable = true) => ({ name, tokens, switchable });
const usage = {
  total: 60_000,
  max: 200_000,
  system: 14_000,
  messages: 40_000,
  mcp: [item("github", 3_000), item("notion", 1_000)],
  skills: [item("pdf", 1_200), item("pack:tdd", 200, false)],
  instructions: [item("/w/CLAUDE.md", 600, false)],
  projectOff: { skills: [], mcp: [] },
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
    const all = buildLevels(usage, messages, { skills: [], mcp: [] });
    expect(total(all.top)).toBe(usage.total);
    expect(total(all.messages)).toBe(usage.messages);
    const off = buildLevels(usage, messages, { skills: ["pdf"], mcp: ["github"] });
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
    const files = buildLevels({ ...usage, messages: 15_000 }, messages, { skills: [], mcp: [] }).files;
    expect(total(files)).toBe(10_000);
  });

  it("every block appears on exactly one page", () => {
    for (const count of [0, 1, 11, 13, 14, 25, 60]) {
      const blocks = Array.from({ length: count }, (_, i) => ({ id: `s${i}`, tokens: 1_000 - i }));
      const seen: string[] = [];
      for (let page = 0; ; page++) {
        const { shown, rest } = pageOf(blocks, page);
        seen.push(...shown.map((block) => block.id));
        if (rest.length === 0) break;
      }
      expect(seen).toEqual(blocks.map((block) => block.id));
    }
  });

  it("names where the last reply weighed most, and stays silent for little", () => {
    expect(growth(messages)).toEqual({ tokens: 12_000, most: "files" });
    expect(growth({ ...messages, grown: { replies: 80 } })).toBeNull();
    expect(growth(null)).toBeNull();
  });
});

describe("treemap", () => {
  it("fills the area with blocks that never overlap or leave it", () => {
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let round = 0; round < 200; round++) {
      const weights = Array.from({ length: 1 + Math.floor(random() * 13) }, () => Math.ceil(random() ** 4 * 50_000)).sort((a, b) => b - a);
      const rects = treemap(weights, 644, 392);
      expect(rects).toHaveLength(weights.length);
      for (const [i, a] of rects.entries()) {
        expect(Math.min(a.x, a.y)).toBeGreaterThanOrEqual(0);
        expect(a.x + a.w).toBeLessThanOrEqual(645);
        expect(a.y + a.h).toBeLessThanOrEqual(393);
        expect(Math.min(a.w, a.h)).toBeGreaterThan(20);
        for (const b of rects.slice(i + 1)) {
          const apart = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
          expect(apart).toBe(true);
        }
      }
      const covered = rects.reduce((sum, r) => sum + (r.w + TREEMAP_GAP) * (r.h + TREEMAP_GAP), 0);
      expect(covered / (650 * 398)).toBeCloseTo(1, 1);
    }
  });
});
