/**
 * MCP inventory store: loads config + runtime for both engines, keyed on the
 * active workspace (project sources and runtime state are workspace-scoped;
 * user sources are not, but come in the same payload).
 *
 * Sequence-guarded: switching workspaces/engines or closing the page can
 * never be overwritten by a late response.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { mcpApi, McpHubError } from "./api";
import type {
  McpAccessLevel,
  McpConfigEntry,
  McpConfigSource,
  McpInventory,
  McpLaunchMode,
  McpServerInput,
} from "./types";

export interface McpInventoryStore {
  inventory: McpInventory | null;
  inventoryWorkspace: string | null;
  loading: boolean;
  error: McpHubError | string | null;
  reload: () => Promise<void>;
  /** Toggle one entry; reloads config after the write so the UI reflects the
   *  file, not the optimistic click. */
  setEnabled: (entry: McpConfigEntry, enabled: boolean) => Promise<unknown>;
  /** Switch the launch mode; likewise re-read after writing, sharing pendingId with the enable toggle. */
  setLaunchMode: (entry: McpConfigEntry, mode: McpLaunchMode) => Promise<unknown>;
  setAccess: (entry: McpConfigEntry, level: McpAccessLevel) => Promise<unknown>;
  /** Add a server: re-read the inventory on success; answers with the new entry. */
  createEntry: (source: McpConfigSource, input: McpServerInput, workspace: string | null) => Promise<McpConfigEntry>;
  /** Edit a server: version-checked write, re-read the inventory on success. */
  updateEntry: (entry: McpConfigEntry, input: McpServerInput, workspace: string | null) => Promise<unknown>;
  /** Delete a server: version-checked write, re-read the inventory on success. */
  deleteEntry: (entry: McpConfigEntry, workspace: string | null) => Promise<void>;
  /** Entry id currently being written (only that row is disabled). */
  pendingId: string | null;
}

export function useMcpInventory(workspacePath: string | null): McpInventoryStore {
  const [inventory, setInventory] = useState<McpInventory | null>(null);
  const [inventoryWorkspace, setInventoryWorkspace] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<McpHubError | string | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const sequence = useRef(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      sequence.current += 1;
    };
  }, []);

  const reload = useCallback(async () => {
    const current = sequence.current + 1;
    sequence.current = current;
    const canCommit = () => mounted.current && sequence.current === current;
    setLoading(true);
    setError(null);
    try {
      const payload = await mcpApi.inventory(workspacePath);
      if (!canCommit()) return;
      setInventory(payload);
      setInventoryWorkspace(workspacePath);
    } catch (loadError) {
      if (!canCommit()) return;
      setError(loadError instanceof McpHubError ? loadError : String(loadError));
    } finally {
      // Only clear this request's own loading state; the function sees the latest sequence number so an old request can't finish early.
      setLoading((value) => (canCommit() ? false : value));
    }
  }, [workspacePath]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const write = useCallback(
    async <T,>(entryId: string, apply: () => Promise<T>): Promise<T> => {
      setPendingId(entryId);
      setError(null);
      try {
        const answer = await apply();
        // Re-read: the write path merges with the live file, so the response
        // entry alone is not the whole truth after a partial external edit.
        await reload();
        return answer;
      } catch (writeError) {
        if (mounted.current) {
          setError(writeError instanceof McpHubError ? writeError : String(writeError));
        }
        throw writeError;
      } finally {
        if (mounted.current) setPendingId(null);
      }
    },
    [reload],
  );
  const setEnabled = useCallback(
    (entry: McpConfigEntry, enabled: boolean) =>
      write(entry.id, () => mcpApi.setEnabled(entry, enabled, workspacePath)),
    [write, workspacePath],
  );
  const setLaunchMode = useCallback(
    (entry: McpConfigEntry, mode: McpLaunchMode) =>
      write(entry.id, () => mcpApi.setLaunchMode(entry, mode, workspacePath)),
    [write, workspacePath],
  );
  const setAccess = useCallback(
    (entry: McpConfigEntry, level: McpAccessLevel) =>
      write(entry.id, () => mcpApi.setAccess(entry, level, workspacePath)),
    [write, workspacePath],
  );
  const createEntry = useCallback(
    (source: McpConfigSource, input: McpServerInput, workspace: string | null) =>
      write(`__create__:${source}`, () => mcpApi.createEntry(source, input, workspace)),
    [write],
  );
  const updateEntry = useCallback(
    (entry: McpConfigEntry, input: McpServerInput, workspace: string | null) =>
      write(entry.id, () => mcpApi.updateEntry(entry, input, workspace)),
    [write],
  );
  const deleteEntry = useCallback(
    (entry: McpConfigEntry, workspace: string | null) =>
      write(entry.id, () => mcpApi.deleteEntry(entry, workspace)),
    [write],
  );

  return {
    inventory,
    inventoryWorkspace,
    loading,
    error,
    reload,
    setEnabled,
    setLaunchMode,
    setAccess,
    createEntry,
    updateEntry,
    deleteEntry,
    pendingId,
  };
}
