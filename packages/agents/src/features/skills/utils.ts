/**
 * Pure helpers for the Skills page: source classification, filtering and
 * per-target result summaries. Kept free of React and IPC so the rules are
 * unit-testable.
 */
import type {
  ClaudeSkills,
  SkillRow,
  SkillSourceKind,
  SkillTargetId,
  SkillTargetInfo,
  SkillTargetResult,
} from "./types";

/** Legacy payloads (and manage-only entries) carry `managed` but no
 *  `sourceKind`; never show `undefined` as a source badge. */
export function sourceKindOf(skill: Pick<SkillRow, "managed" | "sourceKind">): SkillSourceKind {
  if (skill.sourceKind) return skill.sourceKind;
  return skill.managed ? "managed" : "local";
}

export interface SkillFilter {
  query: string;
  /** "" = all engines. */
  target: SkillTargetId | "";
}

export function filterSkills(skills: SkillRow[], filter: SkillFilter): SkillRow[] {
  const needle = filter.query.trim().toLowerCase();
  return skills.filter((skill) => {
    if (filter.target) {
      const state = skill.targetStates?.[filter.target] ?? "off";
      if (state === "off") return false;
    }
    if (needle) {
      const haystack = `${skill.name}\n${skill.description}\n${skill.directory}`.toLowerCase();
      if (!haystack.includes(needle)) return false;
    }
    return true;
  });
}

/** Managed entries first (the app owns them), then by name — stable across
 *  refreshes because the backend already sorts by name. */
export function sortSkills(skills: SkillRow[]): SkillRow[] {
  return [...skills].sort((a, b) => {
    const aManaged = sourceKindOf(a) === "managed" ? 0 : 1;
    const bManaged = sourceKindOf(b) === "managed" ? 0 : 1;
    if (aManaged !== bManaged) return aManaged - bManaged;
    return a.name.localeCompare(b.name);
  });
}

/** Engines the detail panel's "Sync to" list offers: installed CLIs plus any
 *  engine that already holds a copy (or a missing copy) — an uninstalled CLI
 *  must not hide the cleanup path for its stale copy. */
export function relevantTargets(
  skill: SkillRow,
  targets: SkillTargetInfo[],
): SkillTargetInfo[] {
  return targets.filter((target) => {
    if (target.available !== false) return true;
    return (skill.targetStates?.[target.id] ?? "off") !== "off";
  });
}

/** Engine filter chips: the same rule as the row strip, applied to the whole
 *  list, so filtering by an uninstalled CLI's leftovers still works. */
export function visibleEngines(
  skills: SkillRow[],
  targets: SkillTargetInfo[],
): SkillTargetInfo[] {
  const inUse = new Set<string>();
  for (const skill of skills) {
    for (const [targetId, state] of Object.entries(skill.targetStates ?? {})) {
      if (state !== "off") inUse.add(targetId);
    }
  }
  return targets.filter((target) => target.available !== false || inUse.has(target.id));
}

/** The next target list after toggling one engine. The backend only reports
 *  `synced` targets in `targets`, so an orphan engine is enabled by adding it
 *  back and disabled only when a copy actually exists. */
export function nextTargets(
  skill: SkillRow,
  targetId: SkillTargetId,
  enabled: boolean,
): SkillTargetId[] {
  const current = skill.targets ?? [];
  if (enabled) return [...new Set([...current, targetId])];
  return current.filter((target) => target !== targetId);
}

export interface TargetResultSummary {
  allOk: boolean;
  failed: { target: string; error: string | null }[];
}

/** "All synced" only when every target succeeded; a partial failure keeps
 *  the failed target visible instead of collapsing into a generic error. */
export function summarizeTargetResults(
  results: SkillTargetResult[] | undefined,
): TargetResultSummary {
  const failed = (results ?? [])
    .filter((result) => !result.ok)
    .map((result) => ({ target: result.target, error: result.error }));
  return { allOk: failed.length === 0, failed };
}

/** Longest matching root wins, so a nested root never shadows its parent.
 *  Moves an absolute directory picked by the user onto a known skills root. */
export function relativeToRoot(
  picked: string,
  targets: SkillTargetInfo[],
): { directory: string; target: SkillTargetInfo } | null {
  const normalize = (value: string) => value.replace(/\\/g, "/").replace(/\/+$/, "");
  const normalized = normalize(picked);
  let best: { directory: string; target: SkillTargetInfo } | null = null;
  for (const target of targets) {
    const root = normalize(target.path);
    if (!root) continue;
    if (normalized === root) continue;
    if (normalized.startsWith(`${root}/`)) {
      const directory = normalized.slice(root.length + 1);
      if (!best || root.length > normalize(best.target.path).length) {
        best = { directory, target };
      }
    }
  }
  return best;
}

/** Pre-selected engines for the import dialog: the two CLIs the hub has always
 *  defaulted to when they are installed, otherwise whichever installed engines
 *  exist. */
export function defaultTargets(offered: SkillTargetInfo[]): SkillTargetId[] {
  const preferred = offered
    .filter((target) => target.id === "claude" || target.id === "codex")
    .map((target) => target.id as SkillTargetId);
  if (preferred.length > 0) return preferred;
  return offered.slice(0, 1).map((target) => target.id as SkillTargetId);
}

// ---- Claude Code's own switches

/** The names a skill answers to in Claude Code: its own and its folder's. */
export function claudeNames(skill: Pick<SkillRow, "name" | "directory">): string[] {
  const folder = skill.directory.split("/").pop() ?? skill.directory;
  return [...new Set([skill.name, folder])];
}

/** The copy an engine reads is the user's own folder: never deleted from here. */
export function isOwnCopy(skill: SkillRow, target: Pick<SkillTargetInfo, "id" | "path">): boolean {
  if ((skill.targetStates?.[target.id] ?? "off") !== "synced") return false;
  if (!skill.managed) return true;
  const slashes = (path: string) => path.replace(/\\/g, "/").replace(/\/+$/, "");
  return Boolean(skill.sourcePath) && slashes(skill.sourcePath!).startsWith(`${slashes(target.path)}/`);
}

/** The engine can use the skill: it has it, and it is not switched off there. */
export function isOnFor(skill: SkillRow, targetId: string, claude: Pick<ClaudeSkills, "off"> | null): boolean {
  if ((skill.targetStates?.[targetId] ?? "off") !== "synced") return false;
  return targetId !== "claude" || !claudeNames(skill).some((name) => claude?.off.includes(name));
}

export function usageOf(names: string[], claude: Pick<ClaudeSkills, "usage"> | null): { count: number; lastUsedAt: number | null } | null {
  const found = names.map((name) => claude?.usage?.[name]).find(Boolean);
  if (found) return found;
  return claude?.usage ? { count: 0, lastUsedAt: null } : null;
}

/** Most used first; without a count, by name. */
export function byUse(skills: SkillRow[], claude: Pick<ClaudeSkills, "usage"> | null): SkillRow[] {
  const count = (skill: SkillRow) => usageOf(claudeNames(skill), claude)?.count ?? 0;
  return [...skills].sort((a, b) => count(b) - count(a) || a.name.localeCompare(b.name));
}
