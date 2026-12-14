"use client";

import { type ComponentType } from "react";
import { useTranslation } from "react-i18next";
import MessageSquarePlus from "lucide-react/dist/esm/icons/message-square-plus";
import PanelLeft from "lucide-react/dist/esm/icons/panel-left";
import ScanSearch from "lucide-react/dist/esm/icons/scan-search";
import Settings from "lucide-react/dist/esm/icons/settings";
import {
  WorkspaceBlankContextMenu,
  WorkspaceContextMenu,
  type BlankMenuState,
  type WorkspaceMenuState,
} from "./workspace-context-menu";
import {
  ThreadContextMenu,
  type ThreadMenuState,
} from "./thread-context-menu";
import type { ThreadAction } from "./sidebar-types";
import { cx } from "@thock/ui/utils/cx";
import { needsWindowControls, useTitlebarStyle } from "@thock/workbench/features/settings/titlebar";
import { WindowControls } from "@thock/workbench/components/application/window-controls";


type IconComponent = ComponentType<{
  className?: string;
  "aria-hidden"?: boolean | "true" | "false";
}>;

/** Shared look for the icon buttons in the window drag strip. */
const headerButtonClasses = cx(
  "flex size-7 cursor-pointer items-center justify-center rounded-lg transition-colors duration-150",
  "text-foreground-icon-secondary hover:bg-background-secondary-hover hover:text-foreground-icon-primary",
);

/** Top-level nav row — icon + label, p 8, radius/2lg. */
function NavItem({
  icon: Icon,
  label,
  onClick,
}: {
  icon: IconComponent;
  label: string;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className={cx(
        "flex w-full cursor-pointer items-center gap-2 rounded-2lg p-2 transition-colors duration-150 ease",
        "hover:bg-background-secondary-hover",
      )}
    >
      <Icon className="size-4 shrink-0 text-foreground-icon-secondary" aria-hidden />
      <span className="text-body-2-medium whitespace-nowrap text-text-secondary">{label}</span>
    </button>
  );
}

/** Icon button opening the session search palette (⌘L); shared by the drag
 *  strip and the flat variant's brand row. */
function SearchPaletteButton({ onOpen }: { onOpen?: () => void }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      aria-label={t("chat.searchSessions")}
      title={t("chat.searchSessions")}
      onClick={onOpen}
      className={headerButtonClasses}
    >
      <ScanSearch className="size-4" aria-hidden />
    </button>
  );
}

/** Window drag strip reaching the overlay titlebar: macOS traffic lights
 *  float over its left edge, action icons pin right. "deep" lets the container wrappers
 *  (icon gaps) drag/zoom too; the icon buttons stay clickable. Windows
 *  mac-style mode puts its self-drawn traffic-light buttons here. */
export function SidebarDragStrip({
  onClose,
  onOpenSearch,
}: {
  onClose?: () => void;
  onOpenSearch?: () => void;
}) {
  const { t } = useTranslation();
  const titlebarStyle = useTitlebarStyle();
  return (
    <div
      data-tauri-drag-region="deep"
      className="flex h-10 w-full shrink-0 items-center justify-between gap-1 border-b border-separator-border px-3"
    >
      <div className="flex min-w-0 items-center">
        {needsWindowControls(titlebarStyle) && <WindowControls />}
      </div>
      <div className="flex items-center gap-1">
        <SearchPaletteButton onOpen={onOpenSearch} />
        <button
          type="button"
          aria-label={t("chat.collapseSidebar")}
          title={t("chat.collapseSidebar")}
          onClick={onClose}
          className={headerButtonClasses}
        >
          <PanelLeft className="size-4 -scale-x-100" aria-hidden />
        </button>
      </div>
    </div>
  );
}

/** App identity row (flat/embedded variant only). */
export function SidebarBrandRow({ onOpenSearch }: { onOpenSearch?: () => void }) {
  return (
    <div className="flex w-full flex-row items-center justify-between">
      <span className="flex items-center gap-2 px-1">
        <img src="/app-icon.png" alt="Thock" className="size-7 rounded-lg" />
        <span className="text-headline-medium text-text-primary">Thock</span>
      </span>
      <SearchPaletteButton onOpen={onOpenSearch} />
    </div>
  );
}

export function SidebarPrimaryNav({
  onNewSession,
}: {
  onNewSession?: () => void;
}) {
  const { t } = useTranslation();
  return (
    <nav className="flex w-full shrink-0 flex-col gap-1">
      <NavItem icon={MessageSquarePlus} label={t("chat.newSession")} onClick={onNewSession} />
    </nav>
  );
}

/** Secondary nav (Settings). */
export function SidebarFooter({ onOpenSettings }: { onOpenSettings?: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="flex w-full shrink-0 flex-col gap-3 px-3 pb-3">
      <div className="relative flex w-full items-center">
        <nav className="flex w-full flex-col gap-1">
          <NavItem icon={Settings} label={t("settings.title")} onClick={onOpenSettings} />
        </nav>
      </div>
    </div>
  );
}

/** Workspace, thread, and blank-area right-click menus; each mounts only
 *  while its state is open and at least one entry has a handler. */
export function SidebarContextMenus({
  workspaceMenu,
  threadMenu,
  blankMenu,
  onCloseWorkspaceMenu,
  onCloseThreadMenu,
  onCloseBlankMenu,
  onWorkspaceAlias,
  onSetWorkspaceArchived,
  onSetWorkspacePinned,
  onNewWorktree,
  onDeleteWorktree,
  onCreateGroup,
  onThreadAction,
  onCopyThreadId,
}: {
  workspaceMenu: WorkspaceMenuState | null;
  threadMenu: ThreadMenuState | null;
  blankMenu: BlankMenuState | null;
  onCloseWorkspaceMenu: () => void;
  onCloseThreadMenu: () => void;
  onCloseBlankMenu: () => void;
  onWorkspaceAlias?: (id: string) => void;
  onSetWorkspaceArchived?: (id: string, archived: boolean) => void;
  onSetWorkspacePinned?: (id: string, pinned: boolean) => void;
  /** Workspace menu "New Worktree…": the target row can be a regular
   *  workspace or a worktree child row. */
  onNewWorktree?: (workspaceId: string) => void;
  /** Worktree child-row menu "Delete Worktree…". */
  onDeleteWorktree?: (workspaceId: string) => void;
  onCreateGroup?: () => void;
  onThreadAction?: (id: string, action: ThreadAction) => void;
  onCopyThreadId?: (id: string) => void;
}) {
  return (
    <>
      {/* The opener already decided the menu has entries, and
          WorkspaceContextMenu renders null once it has none. */}
      {workspaceMenu && (
        <WorkspaceContextMenu
          menu={workspaceMenu}
          onClose={onCloseWorkspaceMenu}
          onSetAlias={onWorkspaceAlias}
          onSetArchived={onSetWorkspaceArchived}
          onSetPinned={onSetWorkspacePinned}
          onNewWorktree={onNewWorktree}
          onDeleteWorktree={onDeleteWorktree}
        />
      )}
      {blankMenu && onCreateGroup && (
        <WorkspaceBlankContextMenu
          menu={blankMenu}
          onClose={onCloseBlankMenu}
          onCreateGroup={onCreateGroup}
        />
      )}
      {threadMenu && (onThreadAction || onCopyThreadId) && (
        <ThreadContextMenu
          menu={threadMenu}
          onClose={onCloseThreadMenu}
          onThreadAction={onThreadAction}
          onCopyId={onCopyThreadId}
        />
      )}
    </>
  );
}
