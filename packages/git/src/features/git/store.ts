import { create } from "zustand";
import { ipc, type BranchInfo, type GitStatus } from "@thock/ipc";
import { errorText } from "@thock/ipc/errors";
import { registerCenterSurface } from "@thock/workbench/features/chat/center-surfaces";

const TTL_MS = 30_000;

/** A file whose diff is shown: staged (index vs HEAD) or unstaged/untracked. */
export interface DiffTarget {
  file: string;
  staged: boolean;
  /** Set for what a commit (or a stash) changed. */
  commit?: string;
}

function isNotARepo(err: unknown): boolean {
  return errorText(err).includes("NOT_A_REPO");
}

/** Partial state marking a workspace as a non-repo after a NOT_A_REPO error. */
function notRepoPatch(workspacePath: string) {
  return (s: GitStore) => ({
    notRepoByWorkspace: { ...s.notRepoByWorkspace, [workspacePath]: true },
    statusByWorkspace: { ...s.statusByWorkspace, [workspacePath]: undefined },
  });
}

interface GitStore {
  statusByWorkspace: Record<string, GitStatus | undefined>;
  notRepoByWorkspace: Record<string, boolean>;
  errorByWorkspace: Record<string, string | null>;
  branchesByWorkspace: Record<string, BranchInfo[] | undefined>;
  /** epoch ms of last successful/failed fetch per workspace (TTL bookkeeping) */
  fetchedAtByWorkspace: Record<string, number>;
  /** Diff open in the center area; null = center shows chat/files. */
  diffView: { workspacePath: string; target: DiffTarget } | null;
  openDiff: (workspacePath: string, target: DiffTarget) => void;
  closeDiff: () => void;
  /** Dismiss the surfaced refresh error for one workspace. */
  clearError: (workspacePath: string) => void;

  /** Refreshes status; skipped when fetched < 30s ago unless `force`. */
  refresh: (workspacePath: string, force?: boolean) => Promise<void>;
  loadBranches: (workspacePath: string) => Promise<void>;

  // Mutating actions — each force-refreshes status afterwards. Errors are
  // re-thrown so callers can surface them inline.
  stage: (workspacePath: string, files: string[]) => Promise<void>;
  unstage: (workspacePath: string, files: string[]) => Promise<void>;
  discard: (workspacePath: string, files: string[]) => Promise<void>;
  commit: (workspacePath: string, message: string) => Promise<string>;
  /** With `branch`, a branch no folder has checked out. */
  push: (workspacePath: string, branch?: string) => Promise<void>;
  /** With `branch`, a branch no folder has checked out. */
  pull: (workspacePath: string, branch?: string) => Promise<void>;
  /** Reads what is new on the remote; files and branch stay as they are. */
  fetch: (workspacePath: string) => Promise<void>;
  checkout: (workspacePath: string, branch: string) => Promise<void>;
  /** A new branch from a commit, checked out. */
  branchAt: (workspacePath: string, name: string, commit: string) => Promise<void>;
  /** A new branch from a commit; the folder stays on its own. */
  addBranch: (workspacePath: string, name: string, commit: string) => Promise<void>;
  deleteBranch: (workspacePath: string, name: string) => Promise<void>;
  /** A new commit that undoes another one. */
  revert: (workspacePath: string, commit: string) => Promise<void>;
  /** The same changes of a commit, on the branch of this folder. */
  cherryPick: (workspacePath: string, commit: string) => Promise<void>;
  /** Merges what another branch has into the one of this folder. */
  updateFrom: (workspacePath: string, branch: string) => Promise<void>;
  /** Puts these files aside, or all of them when there are none. */
  stashSave: (workspacePath: string, message: string, files: string[]) => Promise<void>;
  /** Brings a stash back; `drop` removes it once it is back. */
  stashApply: (workspacePath: string, id: string, drop: boolean) => Promise<void>;
  stashDrop: (workspacePath: string, id: string) => Promise<void>;
  /** Any other command that changes the repository. */
  change: (workspacePath: string, action: () => Promise<unknown>) => Promise<void>;
  createBranch: (workspacePath: string, name: string) => Promise<void>;
  /** `git init`; resolves once status has refreshed out of the non-repo state. */
  init: (workspacePath: string) => Promise<void>;
}

/** In-flight refresh dedup per workspace. */
const inflight = new Map<string, Promise<void>>();

export const useGitStore = create<GitStore>((set, get) => {
  const runMutation = async (
    workspacePath: string,
    action: () => Promise<unknown>,
  ) => {
    try {
      return await action();
    } catch (err) {
      if (isNotARepo(err)) {
        set(notRepoPatch(workspacePath));
      }
      throw err;
    } finally {
      // Status changed (or may have): drop the TTL and refetch.
      set((s) => ({
        fetchedAtByWorkspace: { ...s.fetchedAtByWorkspace, [workspacePath]: 0 },
      }));
      get()
        .refresh(workspacePath, true)
        .catch(() => undefined);
      // The file tree's git badges/colors are stale after any mutation
      // (commit/stage/checkout); refreshTree re-walks every loaded level.
      // Dynamic import avoids a module cycle with files/store: when a file takes the center, the diff tab must close too.
      void import("@thock/files/features/files/store")
        .then((m) => m.useFilesStore.getState().refreshTree())
        .catch(() => undefined);
    }
  };

  return {
    statusByWorkspace: {},
    notRepoByWorkspace: {},
    errorByWorkspace: {},
    branchesByWorkspace: {},
    fetchedAtByWorkspace: {},
    diffView: null,

    openDiff: (workspacePath, target) => set({ diffView: { workspacePath, target } }),
    closeDiff: () => {
      if (get().diffView === null) return;
      set({ diffView: null });
    },
    clearError: (workspacePath) =>
      set((s) => ({
        errorByWorkspace: { ...s.errorByWorkspace, [workspacePath]: null },
      })),

    refresh: (workspacePath, force = false) => {
      const last = get().fetchedAtByWorkspace[workspacePath];
      if (!force && last && Date.now() - last < TTL_MS) return Promise.resolve();
      const pending = inflight.get(workspacePath);
      if (pending) return pending;

      const task = ipc
        .gitStatus(workspacePath)
        .then((status) => {
          set((s) => ({
            statusByWorkspace: { ...s.statusByWorkspace, [workspacePath]: status },
            notRepoByWorkspace: { ...s.notRepoByWorkspace, [workspacePath]: false },
            errorByWorkspace: { ...s.errorByWorkspace, [workspacePath]: null },
            fetchedAtByWorkspace: {
              ...s.fetchedAtByWorkspace,
              [workspacePath]: Date.now(),
            },
          }));
        })
        .catch((err: unknown) => {
          set((s) => ({
            statusByWorkspace: { ...s.statusByWorkspace, [workspacePath]: undefined },
            notRepoByWorkspace: {
              ...s.notRepoByWorkspace,
              [workspacePath]: isNotARepo(err),
            },
            errorByWorkspace: {
              ...s.errorByWorkspace,
              [workspacePath]: isNotARepo(err) ? null : errorText(err),
            },
            fetchedAtByWorkspace: {
              ...s.fetchedAtByWorkspace,
              [workspacePath]: Date.now(),
            },
          }));
        })
        .finally(() => {
          inflight.delete(workspacePath);
        });
      inflight.set(workspacePath, task);
      return task;
    },

    loadBranches: async (workspacePath) => {
      if (get().notRepoByWorkspace[workspacePath]) return;
      try {
        const branches = await ipc.gitBranches(workspacePath);
        set((s) => ({
          branchesByWorkspace: { ...s.branchesByWorkspace, [workspacePath]: branches },
        }));
      } catch (err) {
        if (isNotARepo(err)) {
          set(notRepoPatch(workspacePath));
        }
      }
    },

    stage: (workspacePath, files) =>
      runMutation(workspacePath, () => ipc.gitStage(workspacePath, files)) as Promise<void>,
    unstage: (workspacePath, files) =>
      runMutation(workspacePath, () => ipc.gitUnstage(workspacePath, files)) as Promise<void>,
    discard: (workspacePath, files) =>
      runMutation(workspacePath, () => ipc.gitDiscard(workspacePath, files)) as Promise<void>,
    commit: (workspacePath, message) =>
      runMutation(workspacePath, () => ipc.gitCommit(workspacePath, message)) as Promise<string>,
    push: (workspacePath, branch) =>
      runMutation(workspacePath, () => ipc.gitPush(workspacePath, branch)) as Promise<void>,
    pull: (workspacePath, branch) =>
      runMutation(workspacePath, () => ipc.gitPull(workspacePath, branch)) as Promise<void>,
    addBranch: async (workspacePath, name, commit) => {
      await runMutation(workspacePath, () => ipc.gitAddBranch(workspacePath, name, commit));
      await get().loadBranches(workspacePath);
    },
    deleteBranch: async (workspacePath, name) => {
      await runMutation(workspacePath, () => ipc.gitDeleteBranch(workspacePath, name));
      await get().loadBranches(workspacePath);
    },
    revert: (workspacePath, commit) =>
      runMutation(workspacePath, () => ipc.gitRevert(workspacePath, commit)) as Promise<void>,
    cherryPick: (workspacePath, commit) =>
      runMutation(workspacePath, () => ipc.gitCherryPick(workspacePath, commit)) as Promise<void>,
    updateFrom: (workspacePath, branch) =>
      runMutation(workspacePath, () => ipc.gitUpdateFrom(workspacePath, branch)) as Promise<void>,
    fetch: async (workspacePath) => {
      await runMutation(workspacePath, () => ipc.gitFetch(workspacePath));
      await get().loadBranches(workspacePath);
    },
    branchAt: async (workspacePath, name, commit) => {
      await runMutation(workspacePath, () => ipc.gitBranchAt(workspacePath, name, commit));
      await get().loadBranches(workspacePath);
    },
    stashSave: (workspacePath, message, files) =>
      runMutation(workspacePath, () => ipc.gitStashSave(workspacePath, message, files)) as Promise<void>,
    stashApply: (workspacePath, id, drop) =>
      runMutation(workspacePath, () => ipc.gitStashApply(workspacePath, id, drop)) as Promise<void>,
    stashDrop: (workspacePath, id) =>
      runMutation(workspacePath, () => ipc.gitStashDrop(workspacePath, id)) as Promise<void>,
    change: async (workspacePath, action) => {
      await runMutation(workspacePath, action);
    },
    checkout: async (workspacePath, branch) => {
      await runMutation(workspacePath, () => ipc.gitCheckout(workspacePath, branch));
      await get().loadBranches(workspacePath);
    },
    createBranch: async (workspacePath, name) => {
      await runMutation(workspacePath, () => ipc.gitCreateBranch(workspacePath, name));
      await get().loadBranches(workspacePath);
    },
    init: async (workspacePath) => {
      await runMutation(workspacePath, () => ipc.gitInit(workspacePath));
      // runMutation's refresh is fire-and-forget; join it (the in-flight map
      // dedups) so the caller stays busy until the panel leaves NOT_A_REPO.
      await get().refresh(workspacePath, true);
      // The dedup can hand back a request sent before the repository existed
      // (focus / turn-end refresh); its NOT_A_REPO is stale, so ask once more.
      if (get().notRepoByWorkspace[workspacePath]) {
        await get().refresh(workspacePath, true);
      }
    },
  };
});

// Il diff è una superficie del centro: dismissCenterSurfaces (workbench) lo chiude.
registerCenterSurface("git-diff", () => useGitStore.getState().closeDiff());
