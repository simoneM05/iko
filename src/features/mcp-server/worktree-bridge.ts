import { useChatStore } from "@/features/chat/store";
import { defaultWorktreePath } from "@/features/worktree/pr-input";
import { useWorktreeStore } from "@/features/worktree/store";
import type { WorktreeCreateArgs } from "@/lib/ipc";

/**
 * Creazione worktree per le richieste del server MCP (desktop-requests.ts).
 *
 * Passa dallo store worktree dell'app invece di chiamare direttamente
 * ipc.gitWorktreeCreate: riga di avanzamento, annulla / riprova,
 * classificazione degli errori e registrazione nella barra laterale sono
 * quelli di sempre, come quando l'utente clicca «Nuova Worktree…».
 * (Spostato qui da features/plugins/runtime quando è stato tolto il sistema
 * plugin; i nomi sono rimasti quelli originali.)
 */

export interface PluginWorktreeCreateDef {
  repoPath: string;
  parentWorkspaceId: string;
  branch: string;
  baseRef?: string | null;
  prNumber?: number | null;
  prTitle?: string | null;
  prUrl?: string | null;
  existingBranch?: boolean;
}

/** 终态行里的 kind 直接进 reject message 前缀，插件据此映射可读文案。 */
function creationError(kind: string | undefined, detail: string | null | undefined): Error {
  const text = (detail ?? "").trim();
  return new Error(text ? `${kind}: ${text}` : (kind ?? "unknown"));
}

/** 等待一次创建走到终态：done = 从 pending 里消失（store 的既有语义），
 *  failed / canceled = 行留在侧栏可重试，同时把原因 reject 给插件。 */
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

export function createPluginWorktree(
  pluginId: string,
  def: PluginWorktreeCreateDef,
): Promise<{ worktreePath: string }> {
  const repoPath = def.repoPath?.trim();
  const branch = def.branch?.trim();
  const parentWorkspaceId = def.parentWorkspaceId?.trim();
  if (!repoPath) {
    return Promise.reject(new Error(`invalid_args: ${pluginId} worktrees.create: empty repoPath`));
  }
  if (!branch) {
    return Promise.reject(new Error(`invalid_args: ${pluginId} worktrees.create: empty branch`));
  }
  if (!parentWorkspaceId) {
    return Promise.reject(
      new Error(`invalid_args: ${pluginId} worktrees.create: empty parentWorkspaceId`),
    );
  }
  const parentKnown = useChatStore
    .getState()
    .workspaces.some((workspace) => workspace.id === parentWorkspaceId);
  if (!parentKnown) {
    return Promise.reject(
      new Error(`invalid_args: ${pluginId} worktrees.create: unknown parent workspace ${parentWorkspaceId}`),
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
  // openSessionAfter=false：会话交给调用方（插件在自己的 worktree 里起 agent
  // 轮次），宿主不在这里抢开一个空会话。
  const creationId = useWorktreeStore
    .getState()
    .start(args, { parentPath: repoPath, openSessionAfter: false });
  return awaitCreation(creationId, worktreePath);
}
