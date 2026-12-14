/**
 * Ask the user to confirm before checking MCP configs that live in the workspace (`McpConfigEntry.workspaceFile`).
 *
 * These config files sit in the workspace directory (`.mcp.json`, `.codex/config.toml`,
 * `.omp/mcp.json` …) and can arrive with a cloned repo; a check really runs their commands or connects
 * to their URLs. So they are never auto-checked (probe-store's `autoProbeEligible`);
 * a manual check first fetches the full command / URL via `mcp_probe_plan` to show the user, and only runs after confirmation.
 * The confirmation is bound to the plan's fingerprint (`McpProbePlan.fingerprint`, a hash of the full target):
 * the plan is re-read before every check; an unchanged fingerprint is not asked again, a changed one (`git pull`, an agent edited
 * the file, even if the list has not refreshed yet) asks again; the check request carries the confirmed fingerprint and the backend
 * refuses to run on a mismatch (`conflict`), after which the caller calls `forgetProbeConfirm`.
 *
 * Same shape as lib/grant.ts: `McpProbeConfirmHost` renders the request and resolves on answer;
 * concurrent requests queue up serially and never overwrite each other.
 */
import { mcpApi } from "./api";
import type { McpConfigEntry, McpProbePlan } from "./types";

export interface ProbeConfirmItem {
  entry: McpConfigEntry;
  /** null: the plan could not be read; the dialog says so. */
  plan: McpProbePlan | null;
}

let pending: ((ok: boolean) => void) | null = null;
/** Stable snapshot for useSyncExternalStore (a new object only on change). */
let snapshot: { items: ProbeConfirmItem[] } | null = null;
const listeners = new Set<() => void>();
/** confirmKey → fingerprint of the plan the user confirmed. */
const confirmed = new Map<string, string>();
let chain: Promise<unknown> = Promise.resolve();

function emit() {
  for (const cb of listeners) cb();
}

function confirmKey(entry: McpConfigEntry, workspace: string | null): string {
  return `${workspace ?? ""}\u0000${entry.id}`;
}

/** The fingerprint to send with this entry's probe, if confirmed. */
export function confirmedFingerprint(
  entry: McpConfigEntry,
  workspace: string | null,
): string | undefined {
  return confirmed.get(confirmKey(entry, workspace));
}

/** Drop a confirmation the backend rejected as stale (`conflict`). */
export function forgetProbeConfirm(entry: McpConfigEntry, workspace: string | null) {
  confirmed.delete(confirmKey(entry, workspace));
}

/** useSyncExternalStore wiring for McpProbeConfirmHost. */
export function subscribeProbeConfirm(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function currentProbeConfirm(): { items: ProbeConfirmItem[] } | null {
  return snapshot;
}

export function answerProbeConfirm(ok: boolean) {
  const resolve = pending;
  pending = null;
  snapshot = null;
  emit();
  resolve?.(ok);
}

async function ask(entries: McpConfigEntry[], workspace: string | null): Promise<boolean> {
  // Re-read every plan: the list may be stale while the file changed.
  const planned = await Promise.all(
    entries.map(async (entry) => ({
      entry,
      plan: await mcpApi.probePlan(entry, workspace).catch(() => null),
    })),
  );
  const items = planned.filter(
    ({ entry, plan }) =>
      !plan?.fingerprint || confirmed.get(confirmKey(entry, workspace)) !== plan.fingerprint,
  );
  if (items.length === 0) return true;
  const ok = await new Promise<boolean>((resolve) => {
    pending = resolve;
    snapshot = { items };
    emit();
  });
  if (ok) {
    for (const { entry, plan } of items) {
      if (plan?.fingerprint) confirmed.set(confirmKey(entry, workspace), plan.fingerprint);
    }
  }
  return ok;
}

/** Resolve true once the user agreed to run these workspace servers. */
export function confirmWorkspaceProbe(
  entries: McpConfigEntry[],
  workspace: string | null,
): Promise<boolean> {
  if (entries.length === 0) return Promise.resolve(true);
  const asked = chain.catch(() => undefined).then(() => ask(entries, workspace));
  chain = asked;
  return asked;
}
