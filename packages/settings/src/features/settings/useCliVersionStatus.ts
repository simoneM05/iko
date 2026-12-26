import { useCallback, useEffect, useSyncExternalStore } from "react";
import i18n from "@thock/i18n";
import { ipc, type CliVersionStatus } from "@thock/ipc";
import { hasTerminalSession, terminalBacklog } from "@thock/terminal/features/terminal/sessions";
import { terminalInstallOutcome } from "./cliInstallMarker";
import { notifyCliConfigChanged, type EngineId } from "@thock/workbench/features/settings/providers";

/**
 * Session-local store for managed-CLI version status, one entry per engine.
 * The CLI management header and the DSH host card both read it, so probes are
 * deduped: switching engine pages repaints from cache instantly and only
 * soft-refreshes in the background, and concurrent consumers share one
 * in-flight probe. No polling — refresh happens when one engine is opened
 * (its page, its card) and on explicit user action only (each probe spawns
 * `<bin> --version` + `npm view`). The Engines page shows what is already
 * known (`useKnownCliVersions`) and probes nothing.
 */

interface Entry {
  status: CliVersionStatus | null;
  /** A probe is in flight; a cached status stays visible meanwhile. */
  loading: boolean;
  error: string | null;
  updating: boolean;
  inflight: Promise<void> | null;
}

const EMPTY: Entry = {
  status: null,
  loading: false,
  error: null,
  updating: false,
  inflight: null,
};

/** Replaced, never changed: it is also the snapshot of useKnownCliVersions. */
let entries: ReadonlyMap<string, Entry> = new Map();
const listeners = new Set<() => void>();

function patch(engine: EngineId, partial: Partial<Entry>) {
  entries = new Map(entries).set(engine, { ...(entries.get(engine) ?? EMPTY), ...partial });
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Probe (or share the in-flight probe for) an engine's version status. */
function refresh(engine: EngineId): Promise<void> {
  const current = entries.get(engine) ?? EMPTY;
  if (current.inflight) return current.inflight;
  const task = (async () => {
    try {
      const status = await ipc.cliVersionStatus(engine);
      patch(engine, { status, loading: false, error: null });
    } catch (e) {
      patch(engine, {
        loading: false,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  })();
  patch(engine, { loading: true, inflight: task });
  return task.finally(() => patch(engine, { inflight: null }));
}

/** Install/update an engine, then re-probe so badges reflect the result.
 *  `runId` scopes the streamed `cli://update-progress` events to this run. */
async function update(engine: EngineId, runId: string): Promise<void> {
  patch(engine, { updating: true, error: null });
  try {
    await ipc.cliUpdate(engine, runId);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    patch(engine, { updating: false, error: message });
    throw e;
  }
  patch(engine, { updating: false });
  // It may have just appeared on this computer: whoever lists engines rereads.
  notifyCliConfigChanged();
  await refresh(engine);
}

/** Terminal installs report through their tab's output (see
 * cliInstallTerminal.ts): poll for the completion marker. */
const TERMINAL_POLL_MS = 1000;
/** Bound the watch: an installer left sitting at a prompt must not keep a
 * timer alive for the whole session. */
const TERMINAL_WATCH_LIMIT_MS = 30 * 60 * 1000;
const terminalWatches = new Map<string, ReturnType<typeof setInterval>>();

/** Track an official installer typed into the built-in terminal: the engine
 * shows Updating… until the line's completion marker arrives, the tab goes
 * away (closed, Ctrl+C then closed, PTY lost) or the watch times out; every
 * end re-probes the version, and a non-zero exit is surfaced as an error. */
function watchTerminal(engine: EngineId, terminalId: string): void {
  const previous = terminalWatches.get(engine);
  if (previous !== undefined) clearInterval(previous);
  patch(engine, { updating: true, error: null });
  const startedAt = Date.now();
  const finish = (error: string | null) => {
    clearInterval(timer);
    if (terminalWatches.get(engine) === timer) terminalWatches.delete(engine);
    patch(engine, { updating: false, error });
    notifyCliConfigChanged();
    void refresh(engine).then(() => {
      // A successful probe clears the error; keep the failed run's.
      if (error) patch(engine, { error });
    });
  };
  const timer = setInterval(() => {
    const outcome = terminalInstallOutcome(terminalBacklog(terminalId));
    if (outcome === "succeeded") return finish(null);
    if (outcome === "failed") return finish(i18n.t("settings.cliUpdateTerminalFailed"));
    if (!hasTerminalSession(terminalId) || Date.now() - startedAt > TERMINAL_WATCH_LIMIT_MS) {
      finish(null);
    }
  }, TERMINAL_POLL_MS);
  terminalWatches.set(engine, timer);
}

/** What the hook hands to components: latest probe state + actions. */
export interface CliVersionStatusView {
  status: CliVersionStatus | null;
  loading: boolean;
  error: string | null;
  updating: boolean;
  refresh: () => void;
  update: (runId: string) => Promise<void>;
  /** Follow an official installer running in a built-in terminal tab. */
  watchTerminal: (terminalId: string) => void;
}

/** What this session already knows of every engine; starts no probe. */
export const useKnownCliVersions = (): ReadonlyMap<string, Pick<Entry, "status" | "updating">> =>
  useSyncExternalStore(subscribe, () => entries);

/** `probe: false` only follows the store; somebody else opened the engine. */
export function useCliVersionStatus(engine: EngineId, { probe = true } = {}): CliVersionStatusView {
  useEffect(() => {
    if (probe) void refresh(engine);
  }, [engine, probe]);
  const entry = useSyncExternalStore(subscribe, () => entries.get(engine) ?? EMPTY);
  return {
    status: entry.status,
    loading: entry.loading,
    error: entry.error,
    updating: entry.updating,
    refresh: useCallback(() => void refresh(engine), [engine]),
    update: useCallback((runId: string) => update(engine, runId), [engine]),
    watchTerminal: useCallback(
      (terminalId: string) => watchTerminal(engine, terminalId),
      [engine],
    ),
  };
}
