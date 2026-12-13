/**
 * Skills hub IPC types — mirror `src-tauri/src/skills_hub/mod.rs` (camelCase).
 *
 * The query/mutate commands are a transport detail: pages consume these
 * discriminated shapes, never `any`.
 */

/** Where a skill comes from. `managed` = the app's own copy (SSOT); the
 *  others are read-only sources the app merely displays. */
export type SkillSourceKind = "managed" | "local" | "builtin" | "system" | "plugin";

/** Sync targets the engine adapters implement: every CLI the app drives,
 *  plus the shared cross-agent root. `agents` stays hidden from the engine
 *  list but is part of the state (`~/.agents/skills` is read by several CLIs). */
export type SkillTargetId =
  | "claude"
  | "codex"
  | "kimi"
  | "grok"
  | "pi"
  | "omp"
  | "dsh"
  | "agy"
  | "gemini"
  | "opencode"
  | "qoder"
  | "qoder-cn"
  | "hermes"
  | "agents";

export type SkillTargetState = "off" | "synced" | "orphan";

export interface SkillTargetInfo {
  id: string;
  label: string;
  path: string;
  readonly: boolean;
  /** The CLI's home exists on this machine. Targets that are not installed are
   *  hidden by the UI unless a copy (or a missing copy) already lives there. */
  available: boolean;
}

export interface SkillRow {
  id: string;
  key: string;
  name: string;
  description: string;
  directory: string;
  sourceDirectory?: string | null;
  readmeUrl: string | null;
  repoOwner: string | null;
  repoName: string | null;
  repoBranch: string | null;
  installedAt: number | null;
  managed: boolean;
  sourceKind: SkillSourceKind;
  readonly: boolean;
  targets: SkillTargetId[];
  targetStates: Record<string, SkillTargetState>;
  targetPaths?: Record<string, string>;
}

export interface SkillsInstalledResult {
  targets: SkillTargetInfo[];
  skills: SkillRow[];
  generatedAt: number;
}

export interface DiscoveredSkill {
  key: string;
  name: string;
  description: string;
  directory: string;
  readmeUrl: string | null;
  repoOwner: string;
  repoName: string;
  repoBranch: string;
  installs?: number;
}

export interface SkillUpdateResult {
  updates: Record<string, boolean>;
  checkedAt: number | null;
  cached: boolean;
}

/** Per-target outcome of a multi-target operation.
 *  `kept` marks a target whose copy is the user's own source directory: the app
 *  never deletes it, so a "remove" that keeps it is a correct outcome — but the
 *  UI must not report it as "removed". */
export interface SkillTargetResult {
  target: string;
  ok: boolean;
  error: string | null;
  kept?: boolean;
}

export interface SkillMutationResult {
  ok: boolean;
  skill?: SkillRow;
  targetResults?: SkillTargetResult[];
  trashed?: boolean;
  restoreId?: string | null;
  ttlMs?: number;
}

export interface SkillContentResult {
  directory: string;
  path: string;
  markdown: string;
  truncated: boolean;
}

/** Query modes of `skills_hub_query`. */
export type SkillsQuery =
  | { mode: "installed" }
  | { mode: "updates"; force?: boolean }
  | { mode: "skill_content"; directory: string };

/** Mutation actions of `skills_hub_mutate`: the action plus everything the
 *  backend reads out of the `payload` it receives. `mutate()` in `api.ts`
 *  splits the two. */
export type SkillsMutation =
  | {
      action: "install";
      /** Acknowledges overwriting a locally modified managed copy (updates). */
      force?: boolean;
      skill: {
        name: string;
        description: string;
        directory: string;
        repoOwner: string;
        repoName: string;
        repoBranch: string;
      };
      targets: SkillTargetId[];
    }
  | { action: "uninstall"; id: string }
  | { action: "restore"; id: string }
  | { action: "set_targets"; id: string; targets: SkillTargetId[] }
  | { action: "import_local"; directory: string; targets: SkillTargetId[] }
  | { action: "delete_local"; directory: string; targets?: SkillTargetId[] };

/** Error codes the hub backend normalizes to. */
export type SkillErrorCode =
  | "rate_limited"
  | "invalid_input"
  | "not_found"
  | "conflict"
  | "readonly"
  | "permission"
  | "network"
  | "http"
  | "internal";
