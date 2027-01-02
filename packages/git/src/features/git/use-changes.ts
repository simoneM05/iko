import { useCallback, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ipc, type GitStatus } from "@thock/ipc";
import { errorText } from "@thock/ipc/errors";
import type { ChangedFile } from "./changed-files";
import { useGitStore } from "./store";

/** A value of the git store, read only while the panel is on screen. */
export function useVisibleGitValue<Value>(
  visible: boolean,
  select: (state: ReturnType<typeof useGitStore.getState>) => Value,
) {
  const previous = useRef<Value>();
  const subscribe = useCallback(
    (notify: () => void) => (visible ? useGitStore.subscribe(notify) : () => {}),
    [visible],
  );
  const value = useSyncExternalStore(
    subscribe,
    () => (visible ? select(useGitStore.getState()) : previous.current),
  );
  useLayoutEffect(() => {
    previous.current = value;
  }, [value]);
  return value;
}

const VIEW_MODE_KEY = "thock.git.viewMode";

/** Persisted flat/tree preference. The read lives in the lazy initializer, so
 *  a disabled localStorage only costs one fallback on first mount. */
export function useGitViewMode() {
  const [viewMode, setViewMode] = useState<"flat" | "tree">(() => {
    try {
      return (localStorage.getItem(VIEW_MODE_KEY) as "flat" | "tree") || "tree";
    } catch {
      return "tree";
    }
  });

  const toggleViewMode = useCallback(() => {
    const next = viewMode === "tree" ? "flat" : "tree";
    setViewMode(next);
    try {
      localStorage.setItem(VIEW_MODE_KEY, next);
    } catch {
      // Private mode / quota: the session keeps the choice.
    }
  }, [viewMode]);

  return { viewMode, toggleViewMode };
}

const pathsOf = (status: GitStatus | undefined) =>
  status ? [...status.staged, ...status.unstaged, ...status.untracked].map((f) => f.path) : [];

/** Which files the commit footer's checkbox selection holds. Staged files
 *  start selected; a status refresh drops vanished paths and adopts files that
 *  became staged outside the panel (CLI, another window). The refresh adjust
 *  happens during render so a stale selection never reaches a committed frame.
 *  `everythingByDefault`: with nothing staged every file starts in, and so
 *  does each file that appears later; one the user took out stays out. */
export function useChangesSelection(
  status: GitStatus | undefined,
  { everythingByDefault = false }: { everythingByDefault?: boolean } = {},
) {
  const stagedPaths = useMemo(() => status?.staged.map((f) => f.path) ?? [], [status]);
  const [selectedFiles, setSelectedFiles] = useState<Set<string>>(
    () => new Set(everythingByDefault && stagedPaths.length === 0 ? pathsOf(status) : stagedPaths),
  );
  const [previousStaged, setPreviousStaged] = useState<string[]>(stagedPaths);
  /** Every path the choice was made on; null until a first status. */
  const [known, setKnown] = useState<ReadonlySet<string> | null>(() => (status ? new Set(pathsOf(status)) : null));

  // Without a status (it is being read again, or the read failed) that choice
  // waits for the next one instead of being lost.
  if (previousStaged !== stagedPaths && (status || !everythingByDefault)) {
    setPreviousStaged(stagedPaths);
    const current = pathsOf(status);
    setKnown(new Set(current));
    setSelectedFiles((prev) => {
      const allCurrentPaths = new Set(current);
      const next = new Set<string>();
      for (const path of prev) {
        if (allCurrentPaths.has(path)) next.add(path);
      }
      const previousStagedSet = new Set(previousStaged);
      for (const path of stagedPaths) {
        if (!previousStagedSet.has(path)) next.add(path);
      }
      // A first status with a part already staged keeps that choice.
      if (everythingByDefault && (known !== null || stagedPaths.length === 0)) {
        for (const path of current) if (!known?.has(path)) next.add(path);
      }
      return next;
    });
  }

  const toggleSelectFile = useCallback((path: string) => {
    setSelectedFiles((prev) => {
      const next = new Set(prev);
      if (next.has(path)) {
        next.delete(path);
      } else {
        next.add(path);
      }
      return next;
    });
  }, []);

  /** A folder or the whole list: all in, or all out when they already are. */
  const toggleSelectMany = useCallback((paths: string[]) => {
    setSelectedFiles((prev) => {
      const next = new Set(prev);
      const allSelected = paths.length > 0 && paths.every((p) => next.has(p));
      for (const p of paths) {
        if (allSelected) next.delete(p);
        else next.add(p);
      }
      return next;
    });
  }, []);

  return { selectedFiles, toggleSelectFile, toggleSelectMany };
}

export interface CommitPlan {
  message: string;
  toStage: string[];
  toUnstage: string[];
  /** Send it right after. */
  push: boolean;
  /** Into the last commit, and not in a new one. */
  amend: boolean;
}

/** Mutations, their busy/error bookkeeping, and the commit-confirmation flow.
 *  `draft`: where the message lives, when it must outlast the panel. */
export function useChangesActions(
  gitWorkspacePath: string,
  status: GitStatus | undefined,
  selectedFiles: ReadonlySet<string>,
  draft?: readonly [string, (message: string) => void],
) {
  const [actionError, setActionError] = useState<string | null>(null);
  const [pending, setPending] = useState<Record<string, true>>({});
  const ownDraft = useState("");
  const [commitMsg, setCommitMsg] = draft ?? ownDraft;
  /** Paths awaiting discard confirmation (one row or a whole group). */
  const [discardTarget, setDiscardTarget] = useState<string[] | null>(null);
  /** Commit waiting on confirmation because it would unstage files the user
   *  staged but left unchecked — that reshuffles the index (e.g. hunks
   *  placed with `git add -p`), so it never happens silently. */
  const [pendingCommitPlan, setPendingCommitPlan] = useState<CommitPlan | null>(null);

  /** Runs a mutating action: tracks busy state, surfaces errors inline. */
  const run = useCallback((key: string, action: () => Promise<unknown>) => {
    setPending((p) => ({ ...p, [key]: true }));
    setActionError(null);
    void action()
      .catch((err: unknown) => setActionError(errorText(err)))
      .finally(() => {
        setPending((p) => {
          const next = { ...p };
          delete next[key];
          return next;
        });
      });
  }, []);

  /** Dismiss the header error. A failed refresh clears the status, so its
   *  reason lives in the body (StatusErrorState) until a re-read succeeds;
   *  the store error is cleared here only when the header shows it, i.e.
   *  next to a status. */
  const dismissError = useCallback(() => {
    setActionError(null);
    if (status) useGitStore.getState().clearError(gitWorkspacePath);
  }, [gitWorkspacePath, status]);

  const discardRow = useCallback((file: string) => setDiscardTarget([file]), []);
  const confirmDiscard = useCallback(() => {
    if (discardTarget === null) return;
    run("discard", () => useGitStore.getState().discard(gitWorkspacePath, discardTarget));
    setDiscardTarget(null);
  }, [run, gitWorkspacePath, discardTarget]);

  const runCommitPlan = useCallback(
    (plan: CommitPlan) => {
      run("commit", async () => {
        if (plan.toUnstage.length > 0) {
          await useGitStore.getState().unstage(gitWorkspacePath, plan.toUnstage);
        }
        if (plan.toStage.length > 0) {
          await useGitStore.getState().stage(gitWorkspacePath, plan.toStage);
        }
        if (plan.amend) await useGitStore.getState().change(gitWorkspacePath, () => ipc.gitAmend(gitWorkspacePath, plan.message || undefined));
        else await useGitStore.getState().commit(gitWorkspacePath, plan.message);
        setCommitMsg("");
        // The commit is done: a push that fails says so and can be retried.
        if (plan.push) await useGitStore.getState().push(gitWorkspacePath);
      });
    },
    [run, gitWorkspacePath, setCommitMsg],
  );

  const confirmCommitPlan = useCallback(() => {
    if (pendingCommitPlan === null) return;
    const plan = pendingCommitPlan;
    setPendingCommitPlan(null);
    runCommitPlan(plan);
  }, [pendingCommitPlan, runCommitPlan]);

  const handleCommitSelected = useCallback((push: boolean, amend = false) => {
    const message = commitMsg.trim();
    if ((!message && !amend) || selectedFiles.size === 0 || !status) return;

    const stagedSet = new Set(status.staged.map((f) => f.path));
    // A checked file commits in full: anything still sitting in the
    // worktree (unstaged or untracked) gets staged too, so a partially
    // staged file never commits only its indexed half.
    const worktreePaths = new Set([
      ...status.unstaged.map((f) => f.path),
      ...status.untracked.map((f) => f.path),
    ]);
    const toStage: string[] = [];
    const toUnstage: string[] = [];
    for (const path of selectedFiles) {
      if (worktreePaths.has(path)) {
        toStage.push(path);
      }
    }
    for (const path of stagedSet) {
      if (!selectedFiles.has(path)) {
        toUnstage.push(path);
      }
    }

    const plan = { message, toStage, toUnstage, push, amend };
    if (toUnstage.length > 0) {
      setPendingCommitPlan(plan);
      return;
    }
    runCommitPlan(plan);
  }, [commitMsg, selectedFiles, status, runCommitPlan]);

  const openDiff = useCallback(
    (file: ChangedFile) =>
      useGitStore.getState().openDiff(gitWorkspacePath, { file: file.path, staged: !file.inWorktree }),
    [gitWorkspacePath],
  );

  return {
    actionError,
    pending,
    commitMsg,
    setCommitMsg,
    discardTarget,
    setDiscardTarget,
    pendingCommitPlan,
    setPendingCommitPlan,
    run,
    dismissError,
    discardRow,
    confirmDiscard,
    confirmCommitPlan,
    handleCommitSelected,
    openDiff,
  };
}

export function pickedState(paths: string[], selected: ReadonlySet<string>): "all" | "some" | "none" {
  const n = paths.filter((p) => selected.has(p)).length;
  return n === 0 ? "none" : n === paths.length ? "all" : "some";
}
