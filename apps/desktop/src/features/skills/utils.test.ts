// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { SkillRow, SkillTargetInfo } from "@thock/agents/features/skills/types";
import {
  byUse,
  claudeNames,
  filterSkills,
  isOnFor,
  isOwnCopy,
  nextTargets,
  relevantTargets,
  sortSkills,
  sourceKindOf,
  summarizeTargetResults,
  usageOf,
  visibleEngines,
} from "@thock/agents/features/skills/utils";

function target(id: string, available: boolean): SkillTargetInfo {
  return { id, label: id, path: `/home/u/.${id}/skills`, readonly: false, available };
}

function skill(overrides: Partial<SkillRow> = {}): SkillRow {
  return {
    id: "local:alpha",
    key: "local:alpha",
    name: "Alpha",
    description: "does things",
    directory: "alpha",
    readmeUrl: null,
    repoOwner: null,
    repoName: null,
    repoBranch: null,
    installedAt: null,
    managed: false,
    sourceKind: "local",
    readonly: false,
    targets: ["claude"],
    targetStates: { claude: "synced", codex: "off" },
    ...overrides,
  };
}

describe("skills utils", () => {
  it("classifies legacy payloads without sourceKind", () => {
    expect(sourceKindOf({ managed: true, sourceKind: undefined as never })).toBe(
      "managed",
    );
    expect(sourceKindOf({ managed: false, sourceKind: undefined as never })).toBe(
      "local",
    );
  });

  it("filters by query and target state", () => {
    const rows = [
      skill({ id: "a", name: "Alpha", sourceKind: "managed", managed: true }),
      skill({ id: "b", name: "Beta", sourceKind: "local" }),
      skill({
        id: "c",
        name: "Gamma",
        sourceKind: "builtin",
        readonly: true,
        targetStates: { claude: "off", codex: "off" },
      }),
    ];
    expect(filterSkills(rows, { query: "bet", target: "" })).toHaveLength(1);
    expect(filterSkills(rows, { query: "", target: "claude" })).toHaveLength(2);
    expect(filterSkills(rows, { query: "gamma", target: "claude" })).toHaveLength(0);
  });

  it("sorts managed first, then by name", () => {
    const rows = [
      skill({ id: "z", name: "zeta" }),
      skill({ id: "a", name: "alpha", managed: true, sourceKind: "managed" }),
      skill({ id: "m", name: "mid" }),
    ];
    expect(sortSkills(rows).map((row) => row.name)).toEqual([
      "alpha",
      "mid",
      "zeta",
    ]);
  });

  it("summarizes per-target results without hiding partial failures", () => {
    expect(summarizeTargetResults(undefined).allOk).toBe(true);
    const partial = summarizeTargetResults([
      { target: "claude", ok: true, error: null },
      { target: "codex", ok: false, error: "permission denied" },
    ]);
    expect(partial.allOk).toBe(false);
    expect(partial.failed).toEqual([{ target: "codex", error: "permission denied" }]);
  });

  it("offers installed engines plus any engine holding a copy in the detail list", () => {
    const targets = [target("claude", true), target("grok", true), target("hermes", false)];
    const row = skill({ targetStates: { claude: "synced", hermes: "orphan" } });
    // Engines that are not installed but hold a copy (or a missing copy) must still appear: the cleanup path must not disappear.
    expect(relevantTargets(row, targets).map((item) => item.id)).toEqual([
      "claude",
      "grok",
      "hermes",
    ]);
    const other = skill({ targetStates: { claude: "off", hermes: "off" } });
    expect(relevantTargets(other, targets).map((item) => item.id)).toEqual([
      "claude",
      "grok",
    ]);
  });

  it("derives engine filter chips from the whole list", () => {
    const targets = [target("claude", true), target("codex", false), target("hermes", false)];
    const skills = [
      skill({ targetStates: { claude: "synced", codex: "off", hermes: "off" } }),
      skill({ id: "b", targetStates: { claude: "off", codex: "orphan", hermes: "off" } }),
    ];
    expect(visibleEngines(skills, targets).map((item) => item.id)).toEqual([
      "claude",
      "codex",
    ]);
  });

  it("computes the next target list per engine", () => {
    const row = skill({ targets: ["claude"], targetStates: { claude: "synced", grok: "off" } });
    expect(nextTargets(row, "grok", true)).toEqual(["claude", "grok"]);
    expect(nextTargets(row, "claude", false)).toEqual([]);
    // orphan: the backend lists only synced ones in targets, so enabling adds the id back.
    const orphan = skill({
      targets: ["claude"],
      targetStates: { claude: "synced", codex: "orphan" },
    });
    expect(nextTargets(orphan, "codex", true)).toEqual(["claude", "codex"]);
  });
});

describe("what Claude Code says", () => {
  it("knows a skill by its name and by its folder", () => {
    expect(claudeNames(skill({ name: "alpha", directory: "group/alpha" }))).toEqual(["alpha"]);
    expect(claudeNames(skill({ name: "Alpha", directory: "group/alpha" }))).toEqual(["Alpha", "alpha"]);
  });

  it("counts a skill as on only where a copy is there and not switched off", () => {
    const row = skill({ targetStates: { claude: "synced", codex: "synced", grok: "orphan" } });
    const off = { off: ["alpha"] };
    expect(isOnFor(row, "claude", null)).toBe(true);
    expect(isOnFor(row, "claude", off)).toBe(false);
    // Claude Code's switch says nothing about the other engines.
    expect(isOnFor(row, "codex", off)).toBe(true);
    expect(isOnFor(row, "grok", null)).toBe(false);
  });

  it("tells the user's own folder from a copy made by the app", () => {
    const claude = target("claude", true);
    expect(isOwnCopy(skill(), claude)).toBe(true);
    const managed = skill({ managed: true, sourceKind: "managed", sourcePath: "/home/u/.claude/skills/alpha" });
    expect(isOwnCopy(managed, claude)).toBe(true);
    expect(isOwnCopy({ ...managed, sourcePath: "/home/u/.claude/skills-old/alpha" }, claude)).toBe(false);
    expect(isOwnCopy({ ...managed, sourcePath: null }, claude)).toBe(false);
  });

  it("puts the most used first, by name without a count", () => {
    const rows = [skill({ name: "c", directory: "c" }), skill({ name: "b", directory: "b" }), skill({ name: "a", directory: "a" })];
    const usage = { c: { count: 1, lastUsedAt: null }, b: { count: 9, lastUsedAt: 1 } };
    expect(byUse(rows, { usage }).map((row) => row.name)).toEqual(["b", "c", "a"]);
    expect(byUse(rows, null).map((row) => row.name)).toEqual(["a", "b", "c"]);
    expect(usageOf(["a"], { usage })).toEqual({ count: 0, lastUsedAt: null });
    expect(usageOf(["a"], { usage: null })).toBeNull();
  });
});
