import { useChatStore } from "@thock/chat/features/chat/store";
import { defaultWorktreePath } from "@thock/git/features/worktree/pr-input";
import { useWorktreeStore } from "@thock/git/features/worktree/store";
import type { WorktreeCreateArgs } from "@thock/ipc";

/**
 * Creazione worktree per le richieste del server MCP (desktop-requests.ts).
 *
 * Passa dallo store worktree dell'app invece di chiamare direttamente
 * ipc.gitWorktreeCreate: riga di avanzamento, annulla / riprova,
 * classificazione degli errori e registrazione nella barra laterale sono
 * quelli di sempre, come quando l'utente clicca «Nuova Worktree…».
 * Usato dal server MCP del desktop (desktop-requests.ts).
 */

export interface McpWorktreeCreateDef {
  repoPath: string;
  parentWorkspaceId: string;
  branch: string;
  baseRef?: string | null;
  prNumber?: number | null;
  prTitle?: string | null;
  prUrl?: string | null;
  existingBranch?: boolean;
}

/** The kind from the terminal row goes straight into the reject message prefix; the plugin maps it to readable text. */
function creationError(kind: string | undefined, detail: string | null | undefined): Error {
  const text = (detail ?? "").trim();
  return new Error(text ? `${kind}: ${text}` : (kind ?? "unknown"));
}

/** Wait for a creation to reach a terminal state: done = gone from pending (the store's existing semantics);
 *  failed / canceled = the row stays in the sidebar for retry, and the reason is rejected back to the plugin. */
function awaitCreation(creationId: string, worktreePath: string): Promise<{ worktreePath: string }> {
  return new Promise((resolve, reject) => {
    const inspect = () => {
      const entry = useWorktreeStore.getState().pending.find((p) => p.creationId === creationId);
      if (!entry) {
        unsubscribe();
        resolve({ worktreePath });
        return true;
      }
      if (entry.stage === "failed" || entry.stage === "canceled") {
        unsubscribe();
        reject(
          creationError(
            entry.stage === "canceled" ? "canceled" : (entry.errorKind ?? "unknown"),
            entry.stage === "canceled" ? null : entry.error,
          ),
        );
        return true;
      }
      return false;
    };
    const unsubscribe = useWorktreeStore.subscribe(inspect);
    inspect();
  });
}

export function createMcpWorktree(
  ownerId: string,
  def: McpWorktreeCreateDef,
): Promise<{ worktreePath: string }> {
  const repoPath = def.repoPath?.trim();
  const branch = def.branch?.trim();
  const parentWorkspaceId = def.parentWorkspaceId?.trim();
  if (!repoPath) {
    return Promise.reject(new Error(`invalid_args: ${ownerId} worktrees.create: empty repoPath`));
  }
  if (!branch) {
    return Promise.reject(new Error(`invalid_args: ${ownerId} worktrees.create: empty branch`));
  }
  if (!parentWorkspaceId) {
    return Promise.reject(
      new Error(`invalid_args: ${ownerId} worktrees.create: empty parentWorkspaceId`),
    );
  }
  const parentKnown = useChatStore
    .getState()
    .workspaces.some((workspace) => workspace.id === parentWorkspaceId);
  if (!parentKnown) {
    return Promise.reject(
      new Error(`invalid_args: ${ownerId} worktrees.create: unknown parent workspace ${parentWorkspaceId}`),
    );
  }

  const worktreePath = defaultWorktreePath(repoPath, branch);
  const args: WorktreeCreateArgs = {
    repoPath,
    parentWorkspaceId,
    branch,
    worktreePath,
    baseRef: def.baseRef ?? null,
    prNumber: def.prNumber ?? null,
    prTitle: def.prTitle ?? null,
    prUrl: def.prUrl ?? null,
    existingBranch: def.existingBranch ?? false,
  };
  // openSessionAfter=false: the session belongs to the caller (the plugin starts agent turns in its own worktree);
  // the host does not grab it by opening an empty session here.
  const creationId = useWorktreeStore
    .getState()
    .start(args, { parentPath: repoPath, openSessionAfter: false });
  return awaitCreation(creationId, worktreePath);
}
