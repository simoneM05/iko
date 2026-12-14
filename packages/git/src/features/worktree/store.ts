import { create } from "zustand";
import { safeRandomUUID } from "@thock/ipc/id";
import {
  ipc,
  type WorktreeRemoveResult,
  type WorktreeCreateArgs,
  type WorktreeCreateProgress,
  type WorktreeCreateStage,
  type WorktreeErrorKind,
} from "@thock/ipc";
import { listen } from "@thock/ipc/transport";
import { randomBranchSuffix, sanitizeDirName } from "./pr-input";
import { dismissCenterSurfaces } from "@thock/workbench/features/chat/center-surfaces";
import { reportActionError, workbenchSession } from "@thock/workbench/session";
import { closeWorkspaceTerminals } from "@thock/workbench/workspace-terminals";

/** Beyond the in-progress creation stages (backend validate/fetch/add/register) the frontend only cares about
 *  "still running"; failed/canceled are terminal and the row stays until the user closes it. */
export interface PendingCreation {
  creationId: string;
  parentWorkspaceId: string;
  /** Parent workspace path (for retry and "open a session after creating"). */
  parentPath: string;
  branch: string;
  stage: WorktreeCreateStage;
  /** Backend stage detail (e.g. pull/1842/head), a parameter of the progress text. */
  detail?: string;
  errorKind?: WorktreeErrorKind;
  error?: string;
  /** Retry snapshot: the arguments replayed verbatim, only with a new creationId. */
  args: WorktreeCreateArgs;
  openSessionAfter: boolean;
}

interface WorktreePrefs {
  /** Last custom location (null = use the default <repo>-worktrees layout). */
  location: string | null;
  openSessionAfter: boolean;
}

/** Retry after a name clash: swap the trailing three-digit random suffix for a new value (and the directory too if it still points at the old name),
 *  otherwise "Retry" would hit the same name again and never get out. Only for branch_exists /
 *  dir_exists — for other failure reasons the arguments are replayed verbatim. */
function renameOnConflict(entry: PendingCreation): PendingCreation {
  const kind = entry.errorKind;
  if (kind !== "branch_exists" && kind !== "dir_exists") return entry;
  const base = entry.args.branch.replace(/-\d{3}$/, "");
  let branch = `${base}-${randomBranchSuffix()}`;
  while (branch === entry.args.branch) branch = `${base}-${randomBranchSuffix()}`;
  const oldDir = sanitizeDirName(entry.args.branch);
  const nextPath =
    entry.args.worktreePath && entry.args.worktreePath.endsWith(oldDir)
      ? entry.args.worktreePath.slice(0, entry.args.worktreePath.length - oldDir.length) +
        sanitizeDirName(branch)
      : entry.args.worktreePath;
  // The top-level branch is the name shown in the sidebar row, so it must change together with args.
  return { ...entry, branch, args: { ...entry.args, branch, worktreePath: nextPath } };
}

const PREFS_KEY = "thock.worktreePrefs:v1";
const COLLAPSED_KEY = "thock.worktreeCollapsedGroups:v1";

function loadCollapsedGroups(): Record<string, true> {
  try {
    const raw = localStorage.getItem(COLLAPSED_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return Object.fromEntries(Object.keys(parsed).map((k) => [k, true]));
  } catch {
    return {};
  }
}

function loadPrefs(): WorktreePrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return { location: null, openSessionAfter: true };
    const parsed = JSON.parse(raw) as Partial<WorktreePrefs>;
    return {
      location: typeof parsed.location === "string" ? parsed.location : null,
      openSessionAfter: parsed.openSessionAfter !== false,
    };
  } catch {
    return { location: null, openSessionAfter: true };
  }
}

interface WorktreeStore {
  pending: PendingCreation[];
  prefs: WorktreePrefs;
  /** Collapsed set of the sidebar "WORKTREES · n" groups (key = parent workspace id), persisted. */
  collapsedGroups: Record<string, true>;
  toggleGroupCollapsed: (parentWorkspaceId: string) => void;
  /** Worktrees locked at the git level (path → lock reason, may be empty); the context menu
   *  uses it to disable "Delete worktree…". */
  lockedPaths: Record<string, string>;
  /** Worktrees git considers to have a missing directory (prunable); child rows render a "Directory missing" state. */
  missingPaths: Record<string, true>;
  /** One worktree list refresh updates both the locked and missing sets (same source data, one set). */
  setGitStates: (locked: Record<string, string>, missing: Record<string, true>) => void;
  /** Delete directly in the background: the confirm dialog closes at once, git worktree remove runs in the background, and on success
   *  the registration is removed from the sidebar; failures go to the chat store's actionError banner.
   *  Plugin calls pass silent + onResult: errors and non-fatal leftovers are presented by the caller itself
   *  (don't also show the host's banner), and it gets the resolved result. */
  remove: (args: {
    workspaceId: string;
    worktreePath: string;
    repoPath: string;
    branch: string | null;
    deleteBranch: boolean;
    silent?: boolean;
    onResult?: (
      outcome: { ok: true; value: WorktreeRemoveResult } | { ok: false; error: unknown },
    ) => void;
  }) => void;
  /** Follow-up actions after creation (refresh the workspace list / open a new session). Submitting the dialog returns immediately;
   *  the subsequent git progress is entirely event driven. Returns this creation's creationId: progress events,
   *  cancellation and the terminal state all key on it (the plugin bridge uses it to wait for registration). */
  start: (args: WorktreeCreateArgs, opts: { parentPath: string; openSessionAfter: boolean }) => string;
  cancel: (creationId: string) => void;
  retry: (creationId: string) => void;
  dismiss: (creationId: string) => void;
  setPrefs: (patch: Partial<WorktreePrefs>) => void;
  applyProgress: (progress: WorktreeCreateProgress) => void;
}

let eventsReady: Promise<unknown> | null = null;

/** The progress-event subscription is attached only once (module-level singleton); both the ChatPage mount and the first store use
 *  trigger it, and repeated calls reuse the same Promise. */
export function ensureWorktreeEvents(): void {
  eventsReady ??= listen<WorktreeCreateProgress>("worktree://create-progress", (e) => {
    useWorktreeStore.getState().applyProgress(e.payload);
  }).catch(() => undefined);
}

function newCreationId(): string {
  return safeRandomUUID();
}

export const useWorktreeStore = create<WorktreeStore>((set, get) => {
  const launch = (pending: PendingCreation) => {
    ensureWorktreeEvents();
    set((s) => ({ pending: [...s.pending, pending] }));
    void ipc.gitWorktreeCreate(pending.creationId, pending.args).catch(() => {
      // A failure of invoke itself (not a git failure) also arrives as a failed event; if nothing
      // arrives, fall back to an inline failure so no row spins forever.
      const current = get().pending.find((p) => p.creationId === pending.creationId);
      if (current && current.stage !== "failed" && current.stage !== "canceled" && current.stage !== "done") {
        set((s) => ({
          pending: s.pending.map((p) =>
            p.creationId === pending.creationId
              ? { ...p, stage: "failed" as const, errorKind: "unknown" as const }
              : p,
          ),
        }));
      }
    });
  };

  return {
    pending: [],
    prefs: loadPrefs(),
    collapsedGroups: loadCollapsedGroups(),

    toggleGroupCollapsed: (parentWorkspaceId) => {
      const next = { ...get().collapsedGroups };
      if (next[parentWorkspaceId]) delete next[parentWorkspaceId];
      else next[parentWorkspaceId] = true;
      set({ collapsedGroups: next });
      try {
        localStorage.setItem(COLLAPSED_KEY, JSON.stringify(next));
      } catch {
        // If it can't be written, the collapsed state just isn't persisted.
      }
    },

    lockedPaths: {},
    missingPaths: {},
    setGitStates: (locked, missing) => {
      const current = get();
      const lockedSame =
        Object.keys(locked).length === Object.keys(current.lockedPaths).length &&
        Object.entries(locked).every(([k, v]) => current.lockedPaths[k] === v);
      const missingSame =
        Object.keys(missing).length === Object.keys(current.missingPaths).length &&
        Object.keys(missing).every((k) => current.missingPaths[k]);
      if (!lockedSame || !missingSame) {
        set({ lockedPaths: locked, missingPaths: missing });
      }
    },

    remove: ({ workspaceId, worktreePath, repoPath, branch, deleteBranch, silent, onResult }) => {
      void (async () => {
        const i18n = await import("@thock/i18n");
        try {
          const result = await ipc.gitWorktreeRemove(repoPath, worktreePath, branch, deleteBranch);
          closeWorkspaceTerminals(worktreePath);
          await workbenchSession().removeWorkspace(workspaceId);
          // Non-fatal leftovers (directory not removed / reason the branch was kept) are reported without interrupting.
          const notes: string[] = [];
          if (result.orphanDirectory) notes.push(i18n.default.t("worktree.deleteOrphanNote"));
          if (result.branchKeptReason === "checked_out_elsewhere" && branch) {
            notes.push(i18n.default.t("worktree.branchKeptCheckedOut", { branch }));
          } else if (result.branchKeptReason === "unknown" && branch) {
            notes.push(i18n.default.t("worktree.branchKeptUnknown", { branch }));
          }
          if (notes.length > 0 && !silent) reportActionError(notes.join(" "));
          onResult?.({ ok: true, value: result });
        } catch (error) {
          if (!silent) reportActionError(String(error));
          onResult?.({ ok: false, error });
        }
      })();
    },

    start: (args, opts) => {
      const creationId = newCreationId();
      launch({
        creationId,
        parentWorkspaceId: args.parentWorkspaceId,
        parentPath: opts.parentPath,
        branch: args.branch,
        stage: "validate",
        args,
        openSessionAfter: opts.openSessionAfter,
      });
      return creationId;
    },

    cancel: (creationId) => {
      void ipc.gitWorktreeCreateCancel(creationId).catch(() => undefined);
    },

    retry: (creationId) => {
      const failed = get().pending.find((p) => p.creationId === creationId);
      if (!failed || (failed.stage !== "failed" && failed.stage !== "canceled")) return;
      set((s) => ({ pending: s.pending.filter((p) => p.creationId !== creationId) }));
      const next = renameOnConflict(failed);
      launch({ ...next, creationId: newCreationId(), stage: "validate", errorKind: undefined, error: undefined });
    },

    dismiss: (creationId) => {
      set((s) => ({ pending: s.pending.filter((p) => p.creationId !== creationId) }));
    },

    setPrefs: (patch) => {
      const prefs = { ...get().prefs, ...patch };
      set({ prefs });
      try {
        localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
      } catch {
        // When it can't be written (private mode etc.) the preference just isn't persisted; this session is unaffected.
      }
    },

    applyProgress: (progress) => {
      const target = get().pending.find((p) => p.creationId === progress.creationId);
      if (!target) return;
      if (progress.stage === "done") {
        set((s) => ({ pending: s.pending.filter((p) => p.creationId !== progress.creationId) }));
        // The registration is already stored by the backend: reload workspaces so the child row appears in the sidebar; if requested, open a
        // new session in that worktree (clear the stage first, then activate, per the center-surfaces contract). Dynamic import
        // avoids a module cycle with the chat store.
        {
          const store = workbenchSession();
          // When the parent workspace is archived the sidebar demotes child rows to top-level rows (auto-created plugin ones too);
          // creating a new worktree under it counts as using it again, so unarchive the parent and the child row goes back under it.
          if (store.archivedWorkspaces.includes(target.parentWorkspaceId)) {
            void store.setWorkspaceArchived(target.parentWorkspaceId, false);
          }
          void store.refreshWorkspaces().then(() => {
            if (!target.openSessionAfter) return;
            workbenchSession().startNewChat(target.args.worktreePath, undefined, dismissCenterSurfaces);
          });
        }
        return;
      }
      set((s) => ({
        pending: s.pending.map((p) =>
          p.creationId === progress.creationId
            ? {
                ...p,
                stage: progress.stage,
                detail: progress.message,
                errorKind: progress.errorKind,
                error: progress.error,
              }
            : p,
        ),
      }));
    },
  };
});
