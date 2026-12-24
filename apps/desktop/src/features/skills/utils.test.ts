// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { SkillRow, SkillTargetInfo } from "@thock/agents/features/skills/types";
import {
  copiedTargets,
  filterSkills,
  hasOrphanCopy,
  nextTargets,
  relevantTargets,
  sortSkills,
  sourceKindOf,
  summarizeTargetResults,
  syncedTargets,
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

  it("reports synced targets and orphan copies", () => {
    const row = skill({
      targets: ["claude", "codex"],
      targetStates: { claude: "synced", codex: "orphan" },
    });
    expect(syncedTargets(row)).toEqual(["claude"]);
    expect(hasOrphanCopy(row)).toBe(true);
  });

  it("shows only engines holding a copy in the row strip", () => {
    const targets = [target("claude", true), target("grok", true), target("hermes", false)];
    const row = skill({
      targetStates: { claude: "synced", grok: "off", hermes: "orphan" },
    });
    expect(copiedTargets(row, targets).map((item) => item.id)).toEqual(["claude", "hermes"]);
    expect(copiedTargets(skill({ targetStates: {} }), targets)).toEqual([]);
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
