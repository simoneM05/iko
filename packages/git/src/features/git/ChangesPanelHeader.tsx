import { useTranslation } from "react-i18next";
import RefreshCw from "lucide-react/dist/esm/icons/refresh-cw";
import FolderTree from "lucide-react/dist/esm/icons/folder-tree";
import List from "lucide-react/dist/esm/icons/list";
import {
  ActionFeedbackIcon,
  useActionFeedback,
} from "@thock/ui/components/base/action-feedback";
import type { ContextMenuEntry } from "@thock/ui/components/context-menu";
import { PaneHeader } from "@thock/ui/kit/pane-header";
import { Icon, IconButton } from "@thock/ui/kit/primitives";
import { Tabs, TabsList, TabsTrigger } from "@thock/ui/shadcn/tabs";
import { ChangesMoreMenu } from "./ChangesMoreMenu";
import { useGitStore } from "./store";

export type GitTab = "changes" | "history" | "stash";

interface ChangesPanelHeaderProps {
  workspacePath: string;
  /** Set when the panel follows the file tree's selection into a repository
   *  other than the workspace root: rendered as a badge so the user can see
   *  which repo stage/commit/pull/push will act on. */
  followedRepoPath?: string;
  notRepo: boolean;
  tab: GitTab;
  onTabChange: (tab: GitTab) => void;
  /** Changed files, beside the name of their tab. */
  changeCount: number;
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
 * The panel's title row: its tabs, and a "…" menu with the secondary actions
 * (refresh, list/tree view, discard all). The dismissible error line sits
 * under it.
 */
export function ChangesPanelHeader({
  workspacePath,
  followedRepoPath,
  notRepo,
  tab,
  onTabChange,
  changeCount,
  pending,
  error,
  run,
  onDismissError,
  viewMode,
  onToggleViewMode,
  onDiscardAll,
}: ChangesPanelHeaderProps) {
  const { t } = useTranslation();
  // Spin → check → idle click feedback, shown on the "…" button refresh was
  // picked from.
  const refreshAction = useActionFeedback({ spin: true });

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
      <PaneHeader className="flex-1">
        {!notRepo && <GitTabs tab={tab} onTabChange={onTabChange} changeCount={changeCount} />}
        {followedRepoPath && (
          <span
            className="ml-2 min-w-0 max-w-32 truncate rounded-md bg-raised px-1.5 py-0.5 text-small text-fg-2"
            title={followedRepoPath}
          >
            {followedRepoPath.split(/[\\/]/).filter(Boolean).at(-1) ?? followedRepoPath}
          </span>
        )}
        <ChangesMoreMenu
          label={t("git.moreActions")}
          className="ml-auto"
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

const TABS: { id: GitTab; label: string }[] = [
  { id: "changes", label: "git.changes" },
  { id: "history", label: "git.history" },
  { id: "stash", label: "git.stash" },
];

/** What the panel shows. Its tabs are also its title. */
function GitTabs({ tab, onTabChange, changeCount }: { tab: GitTab; onTabChange: (tab: GitTab) => void; changeCount: number }) {
  const { t } = useTranslation();
  return (
    <Tabs value={tab} onValueChange={(next) => onTabChange(next as GitTab)}>
      <TabsList variant="line" className="h-7! gap-0 p-0">
        {TABS.map(({ id, label }) => (
          <TabsTrigger key={id} value={id} className="h-7 flex-none gap-1 px-2 text-ui first:-ml-2 after:bottom-0! after:inset-x-2!">
            {t(label)}
            {id === "changes" && changeCount > 0 && <span className="k-tnum text-small text-fg-3">{changeCount}</span>}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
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
