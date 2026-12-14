/**
 * I terminali aperti in un workspace, visti dagli altri domini (biglietto #53).
 *
 * git (worktree) deve sapere se un workspace ha terminali aperti e chiuderli
 * quando lo rimuove, ma git e terminal stanno sullo stesso livello e non si
 * vedono. Lo store dei terminali si collega qui con `bindWorkspaceTerminals`
 * quando viene caricato; finché non c'è, nessun workspace ha terminali.
 */
import { useSyncExternalStore } from "react";

export interface WorkspaceTerminalsSource {
  hasTerminals(workspacePath: string): boolean;
  subscribe(listener: () => void): () => void;
  removeWorkspace(workspacePath: string): void;
}

const NONE: WorkspaceTerminalsSource = {
  hasTerminals: () => false,
  subscribe: () => () => {},
  removeWorkspace: () => {},
};

let source: WorkspaceTerminalsSource = NONE;

export function bindWorkspaceTerminals(next: WorkspaceTerminalsSource): void {
  source = next;
}

/** Hook: il workspace ha almeno un terminale aperto? */
export function useWorkspaceHasTerminals(workspacePath: string): boolean {
  const read = () => source.hasTerminals(workspacePath);
  return useSyncExternalStore((onChange) => source.subscribe(onChange), read, read);
}

/** Chiude (dimentica) i terminali di un workspace rimosso. */
export function closeWorkspaceTerminals(workspacePath: string): void {
  source.removeWorkspace(workspacePath);
}
