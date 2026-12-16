import { ToolButton } from "@thock/ui/components/base/buttons/tool-button";
import { useTranslation } from "react-i18next";
import CloudDownload from "lucide-react/dist/esm/icons/cloud-download";
import RefreshCw from "lucide-react/dist/esm/icons/refresh-cw";
import CloudUpload from "lucide-react/dist/esm/icons/cloud-upload";
import FolderTree from "lucide-react/dist/esm/icons/folder-tree";
import List from "lucide-react/dist/esm/icons/list";
import {
  ActionFeedbackIcon,
  useActionFeedback,
  type ActionFeedback,
} from "@thock/ui/components/base/action-feedback";
import type { ContextMenuEntry } from "@thock/ui/components/context-menu";
import { PaneHeader } from "@thock/ui/kit/pane-header";
import { Icon, IconButton } from "@thock/ui/kit/primitives";
import { ChangesMoreMenu } from "./ChangesMoreMenu";
import { useGitStore } from "./store";

interface ChangesPanelHeaderProps {
  workspacePath: string;
  /** Set when the panel follows the file tree's selection into a repository
   *  other than the workspace root: rendered as a badge so the user can see
   *  which repo stage/commit/pull/push will act on. */
  followedRepoPath?: string;
  notRepo: boolean;
  /** Commits ahead of / behind the upstream; undefined without one. */
  ahead: number | undefined;
  behind: number | undefined;
  pending: Record<string, true>;
  /** First error to surface: a failed action, else the last refresh failure. */
  error: string | null;
  run: (key: string, action: () => Promise<unknown>) => void;
  onDismissError: () => void;
  viewMode?: "flat" | "tree";
  onToggleViewMode?: () => void;
  /** Absent when there is nothing to discard. Confirmed by the panel. */
  onDiscardAll?: () => void;
}

/**
 * The panel's actions, in its title row: pull and push with the commits
 * waiting on each side, and a "…" menu with the secondary ones (refresh,
 * list/tree view, discard all). The dismissible error line sits under it.
 */
export function ChangesPanelHeader({
  workspacePath,
  followedRepoPath,
  notRepo,
  ahead,
  behind,
  pending,
  error,
  run,
  onDismissError,
  viewMode,
  onToggleViewMode,
  onDiscardAll,
}: ChangesPanelHeaderProps) {
  const { t } = useTranslation();
  // Spin → check → idle click feedback for refresh (shown on the "…" button
  // it was picked from); check flash only for pull/push (a spinning cloud
  // reads as a glitch, not progress).
  const refreshAction = useActionFeedback({ spin: true });
  const pullAction = useActionFeedback();
  const pushAction = useActionFeedback();

  const handleRefresh = () => {
    if (refreshAction.feedback === "running") return;
    run("refresh", () =>
      // refresh() reports failure through store state instead of throwing.
      refreshAction.start(
        () => useGitStore.getState().refresh(workspacePath, true),
        () => {
          const state = useGitStore.getState();
          return (
            state.errorByWorkspace[workspacePath] != null ||
            state.notRepoByWorkspace[workspacePath] === true
          );
        },
      ),
    );
  };

  const menuEntries: (ContextMenuEntry | "separator")[] = [
    {
      id: "refresh",
      label: t("common.refresh"),
      icon: <Icon name="refresh" size="inline" />,
      disabled: pending.refresh === true,
      onSelect: handleRefresh,
    },
  ];
  if (onToggleViewMode) {
    menuEntries.push({
      id: "view-mode",
      label: viewMode === "tree" ? t("git.viewAsList") : t("git.viewAsTree"),
      icon: viewMode === "tree"
        ? <List aria-hidden className="size-3.5" />
        : <FolderTree aria-hidden className="size-3.5" />,
      onSelect: onToggleViewMode,
    });
  }
  if (onDiscardAll) {
    menuEntries.push("separator", {
      id: "discard-all",
      label: t("git.discardAll"),
      icon: <Icon name="discard" size="inline" />,
      danger: true,
      onSelect: onDiscardAll,
    });
  }

  return (
    <>
      <PaneHeader>
        {followedRepoPath && (
          <span
            className="mr-auto ml-2 min-w-0 max-w-32 truncate rounded-md bg-raised px-1.5 py-0.5 text-small text-fg-2"
            title={followedRepoPath}
          >
            {followedRepoPath.split(/[\\/]/).filter(Boolean).at(-1) ?? followedRepoPath}
          </span>
        )}
          {!notRepo && (
            <>
              <SyncButton
                icon={CloudDownload}
                label={t("git.pull")}
                count={behind ?? 0}
                feedback={pullAction.feedback}
                disabled={pending.pull === true}
                onClick={() =>
                  run("pull", () =>
                    pullAction.start(() => useGitStore.getState().pull(workspacePath)),
                  )
                }
              />
              <SyncButton
                icon={CloudUpload}
                label={t("git.push")}
                count={ahead ?? 0}
                feedback={pushAction.feedback}
                disabled={pending.push === true}
                onClick={() =>
                  run("push", () =>
                    pushAction.start(() => useGitStore.getState().push(workspacePath)),
                  )
                }
              />
            </>
          )}
          <ChangesMoreMenu
            label={t("git.moreActions")}
            entries={menuEntries}
            glyph={
              refreshAction.feedback === "idle" ? undefined : (
                <ActionFeedbackIcon
                  icon={RefreshCw}
                  feedback={refreshAction.feedback}
                  spin
                  iconClassName="size-3.5"
                />
              )
            }
          />
      </PaneHeader>
      {error && <HeaderError message={error} onDismiss={onDismissError} />}
    </>
  );
}

/** Pull or push: how many commits wait, when any do, and the check flash
 *  after success. */
function SyncButton({
  icon,
  label,
  count,
  feedback,
  disabled,
  onClick,
}: {
  icon: typeof CloudDownload;
  label: string;
  count: number;
  feedback: ActionFeedback;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <ToolButton
      size="sm"
      aria-label={label}
      title={count > 0 ? `${label} (${count})` : label}
      className={count > 0 ? "w-auto gap-1 px-1.5 text-fg-1" : undefined}
      disabled={disabled}
      onClick={onClick}
    >
      <ActionFeedbackIcon icon={icon} feedback={feedback} iconClassName="size-3.5" />
      {count > 0 && <span className="k-tnum text-small">{count}</span>}
    </ToolButton>
  );
}

/** Inline dismissible error line under the header. */
function HeaderError({
  message,
  onDismiss,
}: {
  message: string;
  onDismiss: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div
      role="alert"
      className="mx-3 mb-2 flex items-start gap-2 rounded-md bg-error-bg py-1 pr-1 pl-2"
    >
      <Icon name="error" size="inline" className="mt-px text-error" />
      <p className="min-w-0 flex-1 break-words text-small text-fg-1">{message}</p>
      <IconButton icon="close" size="sm" label={t("common.close")} onClick={onDismiss} />
    </div>
  );
}
