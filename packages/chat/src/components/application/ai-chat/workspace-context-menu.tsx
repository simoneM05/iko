import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import Archive from "@thock/ui/icons/archive";
import ArchiveRestore from "@thock/ui/icons/archive-restore";
import Clock from "@thock/ui/icons/clock";
import FolderOpen from "@thock/ui/icons/folder-open";
import FolderPlus from "@thock/ui/icons/folder-plus";
import GitBranchPlus from "@thock/ui/icons/git-branch-plus";
import Link from "@thock/ui/icons/link";
import ListChecks from "@thock/ui/icons/list-checks";
import Cpu from "@thock/ui/icons/cpu";
import Pencil from "@thock/ui/icons/pencil";
import Smile from "@thock/ui/icons/smile-plus";
import Pin from "@thock/ui/icons/pin";
import PinOff from "@thock/ui/icons/pin-off";
import Trash2 from "@thock/ui/icons/trash-2";
import { ContextMenu, type ContextMenuEntry, type ContextMenuItems } from "@thock/ui/components/context-menu";
import { EngineIcon } from "@thock/ui/components/foundations/icons/engine-icon";
import { PROJECT_ICON_NAMES, ProjectIcon } from "@thock/ui/kit/project-icons";
import { useCliNavOrder } from "@thock/ipc/cli-nav-order";
import RefreshCw from "@thock/ui/icons/refresh-cw";
import { filterEngineOptions, orderEngineOptions } from "../../../features/chat/components/engine-options";
import { useChatStore } from "../../../features/chat/store";
import { useWorktreeStore } from "@thock/git/features/worktree/store";
import { ipc, worktreeMetaOf, type Workspace } from "@thock/ipc";
import { copyText } from "@thock/ipc/clipboard";

export interface WorkspaceMenuState {
  x: number;
  y: number;
  workspaceId: string;
  /** Row lives in the Archived section: the archive entry flips to Unarchive. */
  archived: boolean;
}

export interface BlankMenuState {
  x: number;
  y: number;
}

/** Platform-appropriate label for the worktree's "reveal in file manager" row. */
function revealLabel(t: TFunction): string {
  const platform = navigator.platform;
  if (platform.includes("Mac")) return t("files.revealInFinder");
  if (platform.includes("Win")) return t("files.revealInExplorer");
  return t("files.revealInFileManager");
}

interface WorkspaceMenuEntriesOptions {
  menu: WorkspaceMenuState;
  workspace: Workspace | undefined;
  isWorktree: boolean;
  /** git-level lock reason; `undefined` = deletable, `""` = locked, no reason. */
  lockReason: string | undefined;
  /** The AIs new conversations can start with; empty = not offered. */
  engines: ContextMenuItems;
  t: TFunction;
  onSetAlias?: (workspaceId: string) => void;
  onSetArchived?: (workspaceId: string, archived: boolean) => void;
  onSetPinned?: (workspaceId: string, pinned: boolean) => void;
  onSetIcon?: (workspaceId: string, icon: string | null) => void;
  onNewWorktree?: (workspaceId: string) => void;
  onDeleteWorktree?: (workspaceId: string) => void;
  /** Starts choosing many conversations. */
  onSelectMany?: () => void;
  /** Given only while the user's own order is in use. */
  onSortChats?: (workspaceId: string) => void;
  onSortProjects?: () => void;
}

/** The row menu in three groups: how the project looks and starts, its
 *  folder, and the way out (archive, or delete for a worktree). */
function buildWorkspaceMenuEntries({
  menu,
  workspace,
  isWorktree,
  lockReason,
  engines,
  t,
  onSetAlias,
  onSetArchived,
  onSetPinned,
  onSetIcon,
  onNewWorktree,
  onDeleteWorktree,
  onSelectMany,
  onSortChats,
  onSortProjects,
}: WorkspaceMenuEntriesOptions): ContextMenuItems {
  const id = menu.workspaceId;
  const project: ContextMenuEntry[] = [];
  const folder: ContextMenuEntry[] = [];
  const last: ContextMenuEntry[] = [];
  if (onSetAlias) {
    project.push({
      id: "set-alias",
      label: t("chat.setWorkspaceAlias"),
      icon: <Pencil className="size-4" aria-hidden />,
      onSelect: () => onSetAlias(id),
    });
  }
  if (onSetIcon && workspace && !isWorktree) {
    const current = workspace.icon ?? "folder";
    project.push({
      id: "set-icon",
      label: t("chat.setWorkspaceIcon"),
      icon: <Smile className="size-4" aria-hidden />,
      submenu: {
        as: "icons",
        items: PROJECT_ICON_NAMES.map((name) => ({
          id: name,
          label: t(`projectIcon.names.${name}`),
          icon: <ProjectIcon icon={name} size={18} className="text-current" />,
          checked: name === current,
          onSelect: () => onSetIcon(id, name === "folder" ? null : name),
        })),
      },
    });
  }
  if (onSetPinned && workspace && !isWorktree && !menu.archived) {
    project.push({
      id: "toggle-pin",
      label: t(workspace.pinned ? "chat.unpinWorkspace" : "chat.pinWorkspace"),
      icon: workspace.pinned ? <PinOff className="size-4" aria-hidden /> : <Pin className="size-4" aria-hidden />,
      onSelect: () => onSetPinned(id, !workspace.pinned),
    });
  }
  if (workspace && !menu.archived && engines.length > 0) {
    project.push({
      id: "workspace-default-engine",
      label: t("chat.workspaceDefaultEngine"),
      icon: <Cpu className="size-4" aria-hidden />,
      submenu: { items: engines },
    });
  }
  if (onSelectMany && !menu.archived) {
    project.push({
      id: "select-many",
      label: t("chat.select.startMany"),
      icon: <ListChecks className="size-4" aria-hidden />,
      onSelect: onSelectMany,
    });
  }
  if (onSortChats && !menu.archived) {
    project.push({
      id: "sort-chats",
      label: t("shell.sortChats"),
      icon: <Clock className="size-4" aria-hidden />,
      onSelect: () => onSortChats(id),
    });
  }
  if (onSortProjects && !menu.archived) {
    project.push({
      id: "sort-projects",
      label: t("shell.sortProjects"),
      icon: <Clock className="size-4" aria-hidden />,
      onSelect: onSortProjects,
    });
  }
  if (onNewWorktree && workspace) {
    folder.push({
      id: "new-worktree",
      label: t("worktree.newWorktree"),
      icon: <GitBranchPlus className="size-4" aria-hidden />,
      onSelect: () => onNewWorktree(id),
    });
  }
  if (workspace) {
    folder.push({
      id: "copy-path",
      label: t("files.copyPath"),
      icon: <Link className="size-4" aria-hidden />,
      onSelect: () => void copyText(workspace.path),
    });
  }
  if (isWorktree && workspace) {
    folder.push({
      id: "reveal-worktree",
      label: revealLabel(t),
      icon: <FolderOpen className="size-4" aria-hidden />,
      onSelect: () => void ipc.revealInFileManager(workspace.path).catch(() => undefined),
    });
    if (onDeleteWorktree) {
      last.push({
        id: "delete-worktree",
        label: t("worktree.deleteWorktree"),
        icon: <Trash2 className="size-4" aria-hidden />,
        danger: true,
        disabled: lockReason !== undefined,
        title:
          lockReason !== undefined
            ? lockReason || t("worktree.lockedDeleteDisabled")
            : undefined,
        onSelect: () => onDeleteWorktree(id),
      });
    }
  }
  if (onSetArchived && !isWorktree) {
    last.push({
      id: "toggle-archive",
      label: menu.archived ? t("chat.unarchiveWorkspace") : t("chat.archiveWorkspace"),
      icon: menu.archived ? (
        <ArchiveRestore className="size-4" aria-hidden />
      ) : (
        <Archive className="size-4" aria-hidden />
      ),
      onSelect: () => onSetArchived(id, !menu.archived),
    });
  }
  return [project, folder, last]
    .filter((group) => group.length > 0)
    .flatMap((group, i): ContextMenuItems => (i === 0 ? group : ["separator", ...group]));
}

/** The AIs a project's new conversations can start with. */
function useEngineItems(workspaceId: string): ContextMenuItems {
  const { t } = useTranslation();
  const engines = useChatStore((s) => s.engines);
  const configured = useChatStore((s) => s.workspaceDefaultEngines[workspaceId] ?? "");
  const options = orderEngineOptions(filterEngineOptions(engines, t), useCliNavOrder());
  const choose = (engine: string) =>
    void useChatStore
      .getState()
      .setWorkspaceDefaultEngine(workspaceId, engine)
      .catch(() => useChatStore.setState({ actionError: t("chat.workspaceEngineSaveFailed") }));
  const item = (id: string, label: string): ContextMenuEntry => ({
    id: id || "follow",
    label,
    icon: id ? <EngineIcon engine={id} size={16} /> : <RefreshCw className="size-4" aria-hidden />,
    checked: configured === id,
    onSelect: () => choose(id),
  });
  const gone = configured !== "" && !options.some((option) => option.id === configured);
  return [
    item("", t("chat.workspaceFollowEngine")),
    // The one chosen before is off or no longer installed: shown, not offered.
    ...(gone
      ? [{ ...item(configured, t(`settings.engines.${configured}`, { defaultValue: configured })), disabled: true, title: t("chat.workspaceEngineGone") }]
      : []),
    ...options.map((option) => item(option.id, option.label)),
  ];
}

/**
 * Right-click menu for sidebar workspace rows. Chrome (portal anchoring,
 * viewport clamping, Escape/outside dismissal) comes from the shared
 * ContextMenu; this component only owns the workspace action entries.
 */
export function WorkspaceContextMenu({
  menu,
  onClose,
  onSetAlias,
  onSetArchived,
  onSetPinned,
  onSetIcon,
  onNewWorktree,
  onDeleteWorktree,
  onSelectMany,
  onSortChats,
  onSortProjects,
}: {
  menu: WorkspaceMenuState;
  onClose: () => void;
  onSetAlias?: (workspaceId: string) => void;
  onSetArchived?: (workspaceId: string, archived: boolean) => void;
  onSetPinned?: (workspaceId: string, pinned: boolean) => void;
  /** null = the plain folder. */
  onSetIcon?: (workspaceId: string, icon: string | null) => void;
  onNewWorktree?: (workspaceId: string) => void;
  onDeleteWorktree?: (workspaceId: string) => void;
  /** Starts choosing many conversations. */
  onSelectMany?: () => void;
  /** Back to the order by last message. */
  onSortChats?: (workspaceId: string) => void;
  onSortProjects?: () => void;
}) {
  const { t } = useTranslation();
  // Worktree child rows share this menu with regular rows: worktree rows add
  // "Show in Finder" and "Delete Worktree…" and hide Archive (child rows don't
  // support archive/grouping/drag).
  const workspace = useChatStore((s) => s.workspaces.find((w) => w.id === menu.workspaceId));
  const isWorktree = workspace != null && (worktreeMetaOf(workspace) != null || workspace.parentId != null);
  // A worktree locked at the git level cannot be deleted (the reason goes in
  // the title; never pretend it is clickable).
  const lockReason = useWorktreeStore((s) =>
    workspace ? s.lockedPaths[workspace.path] : undefined,
  );

  const entries = buildWorkspaceMenuEntries({
    menu,
    workspace,
    isWorktree,
    lockReason,
    engines: useEngineItems(menu.workspaceId),
    t,
    onSetAlias,
    onSetArchived,
    onSetPinned,
    onSetIcon,
    onNewWorktree,
    onDeleteWorktree,
    onSelectMany,
    onSortChats,
    onSortProjects,
  });
  // Nothing to show: close instead of leaving an empty popover.
  useEffect(() => {
    if (entries.length === 0) onClose();
  }, [entries.length, onClose]);
  if (entries.length === 0) return null;

  return (
    <ContextMenu
      x={menu.x}
      y={menu.y}
      ariaLabel={menu.workspaceId}
      entries={entries}
      onClose={onClose}
    />
  );
}

/**
 * Right-click menu for the workspace section's blank area: create a group
 * without a trip to Settings → Workspaces. Selecting the entry opens the
 * sidebar's inline name composer (owned by the sidebar component).
 */
export function WorkspaceBlankContextMenu({
  menu,
  onClose,
  onCreateGroup,
}: {
  menu: BlankMenuState;
  onClose: () => void;
  onCreateGroup?: () => void;
}) {
  const { t } = useTranslation();

  const entries: ContextMenuEntry[] = [];
  if (onCreateGroup) {
    entries.push({
      id: "create-group",
      label: t("chat.newGroup"),
      icon: <FolderPlus className="size-4" aria-hidden />,
      onSelect: onCreateGroup,
    });
  }

  return (
    <ContextMenu
      x={menu.x}
      y={menu.y}
      ariaLabel={t("chat.workspaces")}
      entries={entries}
      onClose={onClose}
    />
  );
}
