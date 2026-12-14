import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";
import TriangleAlert from "lucide-react/dist/esm/icons/triangle-alert";
import { ModalShell } from "@thock/ui/components/dialogs";
import { Button } from "@thock/ui/components/base/buttons/button";
import { Checkbox } from "@thock/ui/components/base/checkbox/checkbox";
import { useWorkspaceHasTerminals } from "@thock/workbench/workspace-terminals";
import { ipc, worktreeMetaOf, type Workspace } from "@thock/ipc";
import { useWorktreeStore } from "./store";
import { sessionKey, useWorkbenchSession, workbenchSession } from "@thock/workbench/session";

/** Pre-check result: null = still loading. */
interface Preflight {
  uncommitted: number;
  /** The first two changed file names (inline examples). */
  samples: string[];
  unpushed: number;
  /** null = undetermined (no branch info or the query failed): the unmerged line is not shown. */
  merged: boolean | null;
  /** git lock reason ("" = locked without a reason); null = not locked. */
  locked: string | null;
}

/** Preloads git status / merged state / lock state for the worktree. */
function useDeletePreflight(
  workspacePath: string,
  repoPath: string | undefined,
  branch: string | null,
  baseRef: string,
): Preflight | null {
  const [preflight, setPreflight] = useState<Preflight | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [statusRes, mergedRes, listRes] = await Promise.allSettled([
        ipc.gitStatus(workspacePath),
        branch && repoPath ? ipc.gitBranchMerged(repoPath, branch, baseRef) : Promise.resolve(null),
        repoPath ? ipc.gitWorktreeList(repoPath) : Promise.resolve(null),
      ]);
      if (cancelled) return;
      const status = statusRes.status === "fulfilled" ? statusRes.value : null;
      const files = status ? [...status.staged, ...status.unstaged, ...status.untracked] : [];
      const entry =
        listRes.status === "fulfilled" && listRes.value
          ? listRes.value.find((w) => w.path === workspacePath)
          : undefined;
      setPreflight({
        uncommitted: files.length,
        samples: files.slice(0, 2).map((f) => f.path),
        unpushed: status?.ahead ?? 0,
        merged: mergedRes.status === "fulfilled" ? mergedRes.value : null,
        locked: entry?.locked ? (entry.lockReason ?? "") : null,
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [workspacePath, repoPath, branch, baseRef]);

  return preflight;
}

/** Localized "what will be lost" warning lines for the confirmation body. */
function buildWarnings(
  t: TFunction,
  preflight: Preflight | null,
  branch: string | null,
  baseRef: string,
): string[] {
  const warnings: string[] = [];
  if (preflight) {
    if (preflight.uncommitted > 0) {
      warnings.push(
        t("worktree.deleteUncommitted", {
          count: preflight.uncommitted,
          samples: preflight.samples.join("、"),
        }),
      );
    }
    if (preflight.unpushed > 0) {
      warnings.push(t("worktree.deleteUnpushed", { count: preflight.unpushed }));
    }
    if (preflight.merged === false && branch) {
      warnings.push(t("worktree.deleteUnmerged", { branch, base: baseRef }));
    }
  }
  return warnings;
}

/** Preflight body: loading spinner, lock alert, or the warning list plus the
 *  busy-session notice. */
function DeleteStatusPanel({
  preflight,
  locked,
  warnings,
  busy,
}: {
  preflight: Preflight | null;
  locked: boolean;
  warnings: string[];
  busy: boolean;
}) {
  const { t } = useTranslation();
  if (preflight == null) {
    return (
      <div className="flex items-center gap-1.5 text-caption-1-regular text-text-tertiary">
        <Loader2 aria-hidden className="size-3.5 animate-spin motion-reduce:animate-none" />
        {t("common.loading")}
      </div>
    );
  }
  if (locked) {
    return (
      <div role="alert" className="flex items-start gap-2 rounded-lg bg-background-secondary-default p-2.5 text-body-medium text-text-error-primary">
        <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
        {preflight.locked || t("worktree.lockedDeleteDisabled")}
      </div>
    );
  }
  return (
    <>
      {warnings.length > 0 ? (
        <div className="flex items-start gap-2 rounded-lg bg-background-secondary-default p-2.5">
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-text-warning-primary" />
          <ul className="flex min-w-0 flex-col gap-0.5 text-body-medium text-text-secondary">
            {warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </div>
      ) : (
        <div className="text-body-medium text-text-secondary">{t("worktree.deleteClean")}</div>
      )}
      {busy && (
        <div className="flex items-start gap-2 rounded-lg bg-background-secondary-default p-2.5 text-body-medium text-text-secondary">
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-text-warning-primary" />
          {t("worktree.deleteBusyWarning")}
        </div>
      )}
    </>
  );
}

/** Optional "Also delete branch" checkbox; the hint line is part of its click target. */
function DeleteBranchOption({
  branch,
  baseRef,
  deleteBranch,
  onDeleteBranchChange,
  disabled,
}: {
  branch: string;
  baseRef: string;
  deleteBranch: boolean;
  onDeleteBranchChange: (value: boolean) => void;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  return (
    <Checkbox
      size="sm"
      isSelected={deleteBranch}
      onChange={onDeleteBranchChange}
      isDisabled={disabled}
      hint={t("worktree.deleteBranchHint", { base: baseRef })}
    >
      {t("worktree.deleteBranchOption", { branch })}
    </Checkbox>
  );
}

/** Confirm label: unregister-only / delete-with-branch / plain delete. */
function submitLabel(
  t: TFunction,
  hasRepo: boolean,
  deleteBranch: boolean,
  branch: string | null,
): string {
  if (!hasRepo) return t("worktree.deleteUnregisterSubmit");
  if (deleteBranch && branch) return t("worktree.deleteSubmitWithBranch");
  return t("worktree.deleteSubmit");
}

/** Footer: error line, cancel, and the danger confirm button. */
function DeleteDialogFooter({
  repoPath,
  branch,
  deleteBranch,
  canSubmit,
  submitError,
  onCancel,
  onSubmit,
}: {
  repoPath: string | undefined;
  branch: string | null;
  deleteBranch: boolean;
  canSubmit: boolean;
  submitError: string | null;
  onCancel: () => void;
  onSubmit: () => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      {submitError && (
        <div role="alert" className="text-caption-1-regular text-text-error-primary">
          {submitError}
        </div>
      )}
      <div className="mt-1 flex justify-end gap-2 border-t border-separator-border pt-3">
        <Button variant="secondary" size="small" onClick={onCancel}>
          {t("common.cancel")}
        </Button>
        <Button
          variant="danger"
          size="small"
          disabled={!canSubmit}
          onClick={onSubmit}
        >
          {submitLabel(t, repoPath != null, deleteBranch, branch)}
        </Button>
      </div>
    </>
  );
}

/** Tiered confirmation for deleting a worktree: preloads git status / merge state / lock state
 *  to spell out "what will be lost"; conservative by default (branch kept). On confirm the dialog closes at once and
 *  deletion runs in the background through store.remove. */
export function DeleteWorktreeDialog({
  workspace,
  onClose,
}: {
  workspace: Workspace;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const meta = worktreeMetaOf(workspace);
  const branch = meta?.branch ?? null;
  const baseRef = meta?.baseRef ?? "main";
  const parent = useWorkbenchSession((s) => s.workspaces.find((w) => w.id === workspace.parentId));
  const repoPath = parent?.path;

  // In-progress guard: an extra warning when the worktree has a streaming session or a live terminal tab.
  const hasStreaming = useWorkbenchSession((s) =>
    s.openTabs.some(
      (tab) =>
        tab.workspacePath === workspace.path &&
        s.streamingByKey[sessionKey(tab.engine, tab.sessionId, tab.workspacePath)],
    ),
  );
  const hasTerminals = useWorkspaceHasTerminals(workspace.path);

  const preflight = useDeletePreflight(workspace.path, repoPath, branch, baseRef);
  const [deleteBranch, setDeleteBranch] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const locked = preflight?.locked != null;
  const canSubmit = preflight != null && !locked && !submitting;
  const warnings = buildWarnings(t, preflight, branch, baseRef);

  const submit = () => {
    if (!canSubmit) return;
    setSubmitting(true);
    setSubmitError(null);
    if (!repoPath) {
      // The parent row is gone from the sidebar: the main repo can't be located, so fall back to only removing the registration (directory/branch untouched).
      void workbenchSession()
        .removeWorkspace(workspace.id)
        .then(onClose)
        .catch((error: unknown) => {
          setSubmitting(false);
          setSubmitError(String(error));
        });
      return;
    }
    useWorktreeStore.getState().remove({
      workspaceId: workspace.id,
      worktreePath: workspace.path,
      repoPath,
      branch,
      deleteBranch,
    });
    onClose();
  };

  return (
    <ModalShell
      label={t("worktree.deleteTitle", { branch: branch ?? workspace.name })}
      onClose={onClose}
      className="w-[26rem]"
    >
      <div className="flex flex-col gap-3">
        <div>
          <h3 className="text-title-3-semibold text-text-primary">
            {t("worktree.deleteTitle", { branch: branch ?? workspace.name })}
          </h3>
          <div className="mt-0.5 truncate text-caption-1-regular text-text-tertiary" title={workspace.path}>
            {workspace.path}
          </div>
        </div>

        {!repoPath && (
          <div className="flex items-start gap-2 rounded-lg bg-background-secondary-default p-2.5 text-body-medium text-text-secondary">
            <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-text-warning-primary" />
            {t("worktree.deleteParentMissing")}
          </div>
        )}

        <DeleteStatusPanel
          preflight={preflight}
          locked={locked}
          warnings={warnings}
          busy={hasStreaming || hasTerminals}
        />

        {repoPath && branch && !locked && (
          <DeleteBranchOption
            branch={branch}
            baseRef={baseRef}
            deleteBranch={deleteBranch}
            onDeleteBranchChange={setDeleteBranch}
            disabled={preflight == null}
          />
        )}

        <div className="text-caption-1-regular text-text-tertiary">
          {t("worktree.deleteSessionsKept")}
        </div>

        <DeleteDialogFooter
          repoPath={repoPath}
          branch={branch}
          deleteBranch={deleteBranch}
          canSubmit={canSubmit}
          submitError={submitError}
          onCancel={onClose}
          onSubmit={submit}
        />
      </div>
    </ModalShell>
  );
}
