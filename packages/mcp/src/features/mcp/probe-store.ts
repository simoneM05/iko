/**
 * MCP connection check results (in memory, not persisted, module-level singleton shared by the settings page and the `/mcp` panel).
 *
 * Not the same as `useMcpInventory`'s runtime section: runtime is the connection state a CLI session reports
 * itself, while this is a check **started by this app**. Three policies:
 *
 * - **Check on open**: runs once automatically when the panel/tab appears, but only for entries in the user's own config that are "enabled +
 *   checkable + without a fresh result" (`useAutoProbe` / `autoProbeEligible`), so
 *   reopening just reuses the cache;
 * - **Workspace configs confirm first**: entries whose config file is in the workspace (`workspaceFile`, possibly arriving with
 *   a repo) are never auto-checked; before a manual check `probe-confirm.ts` shows the user the full command to confirm;
 * - **Cache**: results are keyed by "entry id + config hash", so a config change invalidates old results immediately; within the freshness
 *   window `PROBE_TTL_MS` auto-checks reuse results, and only a manual "Check all" forces a rerun;
 * - **Bounded parallelism**: at most `PROBE_CONCURRENCY` checks in flight (stdio startup is I/O wait,
 *   serial is too slow, fully parallel would spawn a pile of npx at once); a failure only affects its own entry.
 */
import { useEffect, useMemo, useRef } from "react";
import { create } from "zustand";
import i18n from "@thock/i18n";
import { mcpApi } from "./api";
import {
  confirmWorkspaceProbe,
  confirmedFingerprint,
  forgetProbeConfirm,
} from "./probe-confirm";
import type { McpConfigEntry, McpProbeState } from "./types";

/** Window in which auto-checks reuse a result: past it, a recheck is needed. */
export const PROBE_TTL_MS = 3 * 60_000;
/** Maximum number of concurrent checks. */
export const PROBE_CONCURRENCY = 4;

interface McpProbeStore {
  /** Entry id → check result; entries in `pending` are being checked. */
  results: Record<string, McpProbeState>;
  pending: Record<string, true>;
  /** Whether "Check all" is running (queue included). */
  runningAll: boolean;
  error: string | null;
  probe: (entry: McpConfigEntry, workspace: string | null) => Promise<void>;
  probeAll: (
    entries: McpConfigEntry[],
    workspace: string | null,
    options?: { force?: boolean },
  ) => Promise<void>;
  clear: () => void;
}

/** Only old results with a matching config version are valid. */
export function probeStateFor(
  results: Record<string, McpProbeState>,
  entry: McpConfigEntry,
): McpProbeState | null {
  const state = results[entry.id];
  if (!state || state.version !== entry.version) return null;
  return state;
}

/** Checkable when the config actually has a command or URL. */
export function probeable(entry: McpConfigEntry): boolean {
  return Boolean(entry.command || entry.url);
}

/** Does it need a (re)check: skip disabled ones, ones without a command/URL, and ones with a fresh result. */
export function needsProbe(
  entry: McpConfigEntry,
  results: Record<string, McpProbeState>,
  now = Date.now(),
): boolean {
  if (!entry.enabled || !probeable(entry)) return false;
  const state = probeStateFor(results, entry);
  if (!state) return true;
  return now - state.checkedAt > PROBE_TTL_MS;
}

export const useMcpProbeStore = create<McpProbeStore>((set, get) => {
  /** One probe, no confirmation: callers have already cleared workspace
   *  entries through `confirmWorkspaceProbe`. */
  const run = async (entry: McpConfigEntry, workspace: string | null): Promise<void> => {
    set((state) => ({ pending: { ...state.pending, [entry.id]: true }, error: null }));
    try {
      // Workspace servers carry the fingerprint of the plan the user
      // confirmed; the backend refuses anything else.
      const result = entry.workspaceFile
        ? await mcpApi.probe(entry, workspace, confirmedFingerprint(entry, workspace))
        : await mcpApi.probe(entry, workspace);
      // Boundary validation: a response with missing fields must not be stored as "connected", or one bad response
      // would break the whole list (counts depend on `toolCount`; missing, it would show NaN).
      if (!result || typeof result.status !== "string" || typeof result.toolCount !== "number") {
        throw new Error(i18n.t("mcp.probe.invalidResult"));
      }
      set((state) => ({
        results: {
          ...state.results,
          [entry.id]: { result, checkedAt: Date.now(), version: entry.version },
        },
      }));
    } catch (probeError) {
      // The file changed after it was confirmed: forget that answer so the
      // next click shows the new command.
      if (entry.workspaceFile && (probeError as { code?: unknown })?.code === "conflict") {
        forgetProbeConfirm(entry, workspace);
      }
      set({
        error: probeError instanceof Error ? probeError.message : String(probeError),
      });
    } finally {
      set((state) => {
        const pending = { ...state.pending };
        delete pending[entry.id];
        return { pending };
      });
    }
  };

  return {
    results: {},
    pending: {},
    runningAll: false,
    error: null,

    probe: async (entry, workspace) => {
      if (!probeable(entry)) return;
      if (entry.workspaceFile && !(await confirmWorkspaceProbe([entry], workspace))) return;
      await run(entry, workspace);
    },

    probeAll: async (entries, workspace, options) => {
      const force = options?.force ?? false;
      let targets = entries.filter((entry) =>
        force ? entry.enabled && probeable(entry) : needsProbe(entry, get().results),
      );
      if (targets.length === 0 || get().runningAll) return;
      set({ runningAll: true, error: null });
      try {
        // Workspace servers: one confirmation for all of them; declining
        // still checks the user's own servers.
        const fromWorkspace = targets.filter((entry) => entry.workspaceFile);
        if (fromWorkspace.length > 0 && !(await confirmWorkspaceProbe(fromWorkspace, workspace))) {
          targets = targets.filter((entry) => !entry.workspaceFile);
        }
        // Bounded parallelism: each worker shifts tasks one by one and exits when the queue is empty.
        const queue = [...targets];
        const worker = async (): Promise<void> => {
          const next = queue.shift();
          if (!next) return;
          await run(next, workspace);
          await worker();
        };
        await Promise.all(
          Array.from({ length: Math.min(PROBE_CONCURRENCY, queue.length) }, worker),
        );
      } finally {
        set({ runningAll: false });
      }
    },

    clear: () => set({ results: {}, error: null }),
  };
});

/**
 * Auto-checks are limited to user-level configs that have write operations available, are enabled, checkable and launched with the session.
 */
export function autoProbeEligible(entries: McpConfigEntry[]): McpConfigEntry[] {
  return entries.filter(
    (entry) =>
      (entry.writable || entry.updatable === true || entry.deletable === true) &&
      entry.enabled &&
      probeable(entry) &&
      entry.launchMode !== "onDemand" &&
      !entry.workspaceFile,
  );
}

/**
 * On open (or when switching to an engine) auto-check the `autoProbeEligible` entries: the fingerprint is built from
 * those entries' "id + config hash"; an unchanged fingerprint skips the run (reopening only uses the cache), and among
 * changed entries only those without a fresh result are filled in.
 */
export function useAutoProbe(
  entries: McpConfigEntry[] | undefined,
  workspacePath: string | null,
  enabled = true,
): void {
  const probeAll = useMcpProbeStore((state) => state.probeAll);
  const runningAll = useMcpProbeStore((state) => state.runningAll);
  const eligible = useMemo(() => autoProbeEligible(entries ?? []), [entries]);
  const fingerprint = useMemo(
    () => eligible.map((entry) => `${entry.id}@${entry.version}`).join("|"),
    [eligible],
  );
  const probed = useRef<string | null>(null);
  useEffect(() => {
    if (!enabled || runningAll) return;
    if (probed.current === fingerprint) return;
    probed.current = fingerprint;
    void probeAll(eligible, workspacePath);
  }, [enabled, fingerprint, runningAll, eligible, probeAll, workspacePath]);
}

/** Time of the latest check among the visible entries (for "Status updated …"). */
export function latestCheckedAt(
  entries: McpConfigEntry[],
  results: Record<string, McpProbeState>,
): number | null {
  let latest: number | null = null;
  for (const entry of entries) {
    const state = probeStateFor(results, entry);
    if (!state) continue;
    latest = latest === null ? state.checkedAt : Math.max(latest, state.checkedAt);
  }
  return latest;
}
