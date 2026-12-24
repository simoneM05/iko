import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { AppVersionButton } from "./AppVersionButton";
import { useCallback, useMemo, useState, type KeyboardEvent, type MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import type {
  AiChatRepo,
  AiChatRepoSection,
  AiChatThread,
  ThreadAction,
} from "@thock/chat/components/application/ai-chat/sidebar-types";
import {
  ThreadContextMenu,
  type ThreadMenuState,
} from "@thock/chat/components/application/ai-chat/thread-context-menu";
import {
  WorkspaceContextMenu,
  type WorkspaceMenuState,
} from "@thock/chat/components/application/ai-chat/workspace-context-menu";
import { useChatStore } from "@thock/chat/features/chat/store";
import { openModeFromEvent, sessionFromThreadId, type OpenMode } from "@thock/chat/features/chat/split/store";
import { useDragSource } from "@thock/chat/features/chat/split/drag";
import { ProjectIcon } from "@thock/ui/kit/project-icons";
import { ProjectIconDialog } from "./ProjectIconDialog";
import { Icon, IconButton, Kbd, StatusMark, kx, type RunStatus } from "@thock/ui/kit/primitives";
import { EngineIcon } from "@thock/ui/components/foundations/icons/engine-icon";
import type { IconName } from "@thock/ui/kit/icons";
import { useShortcutKeys } from "@thock/workbench/features/shortcuts/keys";
import { setUiPref, useUiPrefs } from "@thock/ui/kit/ui-prefs";
import {
  EngineHeader,
  GroupLabel,
  NavItem,
  threadsByEngine,
  type ShellView,
  VIEWS,
} from "./SidebarGroups";

export interface ProjectSidebarProps {
  sections: AiChatRepoSection[];
  activeThreadId: string | null;
  /** Thread ids with a pending permission request or question. */
  waitingIds: ReadonlySet<string>;
  /** `mode` from the click (#83): plain = in place, Ctrl/middle = new tab, Ctrl+Alt = beside. */
  onThreadSelect: (id: string, mode?: OpenMode) => void;
  onThreadAction: (id: string, action: ThreadAction) => void;
  onCopyThreadId: (id: string) => void;
  onNewConversation: () => void;
  onNewInProject: (workspaceId: string) => void;
  onAddProject: () => void;
  /** What the sheet shows; the Home, In progress, Tasks, Tracker and Artifacts
   *  rows open their view there. */
  view: ShellView;
  onOpenView: (view: Exclude<ShellView, "conversation">) => void;
  /** Opens a Settings page (Skills, MCP). */
  onOpenSettingsPage: (page: string) => void;
  onOpenSettings: () => void;
  onSetProjectAlias: (workspaceId: string) => void;
  onSetProjectArchived: (workspaceId: string, archived: boolean) => void;
  onSetProjectPinned: (workspaceId: string, pinned: boolean) => void;
  onNewWorktree: (workspaceId: string) => void;
  onDeleteWorktree: (workspaceId: string) => void;
}

function threadStatus(thread: AiChatThread, waiting: boolean): RunStatus {
  if (waiting) return "waiting";
  if (thread.streaming) return "working";
  if (thread.unseen) return "unseen";
  return "idle";
}

/**
 * Left zone of the shell: "Aspettano te" on top, then every project with its
 * conversations (docs/ricerca/design/shell-e-tastiera.md §2). Data and
 * actions come from useChatSidebar; this component only draws them.
 */
export function ProjectSidebar(props: ProjectSidebarProps) {
  const { t } = useTranslation();
  const keys = {
    newConversation: useShortcutKeys("newSession"),
    settings: useShortcutKeys("openSettings"),
  };
  const onListKeyDown = useCallback((event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (sidebarListKey(event.currentTarget, event.target as HTMLElement, event.key)) event.preventDefault();
  }, []);
  const [threadMenu, setThreadMenu] = useState<ThreadMenuState | null>(null);
  const { sidebarGroupBy: groupBy } = useUiPrefs();
  const byEngine = useMemo(() => threadsByEngine(props.sections), [props.sections]);
  const [projectMenu, setProjectMenu] = useState<WorkspaceMenuState | null>(null);
  const [iconFor, setIconFor] = useState<string | null>(null);
  const iconWorkspace = useChatStore((s) => (iconFor ? s.workspaces.find((w) => w.id === iconFor) : undefined));
  const setWorkspaceIcon = useChatStore((s) => s.setWorkspaceIcon);

  const openThreadMenu = (e: MouseEvent, threadId: string) => {
    e.preventDefault();
    setThreadMenu({ x: e.clientX, y: e.clientY, threadId });
  };
  const openProjectMenu = (e: MouseEvent, workspaceId: string) => {
    e.preventDefault();
    setProjectMenu({ x: e.clientX, y: e.clientY, workspaceId, archived: false });
  };

  const rowProps = {
    activeThreadId: props.activeThreadId,
    waitingIds: props.waitingIds,
    onSelect: props.onThreadSelect,
    onMenu: openThreadMenu,
  };

  return (
    <nav aria-label={t("shell.projects")} className="k-sidebar flex h-full min-h-0 flex-col">
      {/* Top actions, then the views: plain rows in two groups with air
          between them, one icon column shared with every row below. */}
      <div className="flex shrink-0 flex-col gap-4 px-2 pt-2 pb-3">
        <div className="flex flex-col gap-0.5">
          <TopRow icon="newConversation" label={t("shell.newConversation")} kbd={keys.newConversation} strong ariaKeys="Control+N" onClick={props.onNewConversation} />
        </div>
        <ul role="list" aria-label={t("shell.views")} className="flex flex-col gap-0.5">
          {VIEWS.map(([view, icon, labelKey]) => (
            <li key={view}>
              <NavItem icon={icon} label={t(labelKey)} active={props.view === view} onClick={() => props.onOpenView(view)} />
            </li>
          ))}
        </ul>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2" onKeyDown={onListKeyDown}>

        <GroupLabel
          action={
            <>
              <IconButton
                icon="project"
                size="sm"
                label={t("shell.groupByProject")}
                active={groupBy === "project"}
                aria-pressed={groupBy === "project"}
                onClick={() => setUiPref("sidebarGroupBy", "project")}
              />
              <IconButton
                icon="agent"
                size="sm"
                label={t("shell.groupByEngine")}
                active={groupBy === "engine"}
                aria-pressed={groupBy === "engine"}
                onClick={() => setUiPref("sidebarGroupBy", "engine")}
              />
              <IconButton icon="add" size="sm" label={t("shell.addProject")} onClick={props.onAddProject} />
            </>
          }
        >
          {groupBy === "project" ? t("shell.projects") : t("shell.groups.byEngine")}
        </GroupLabel>

        {groupBy === "engine" &&
          [...byEngine.entries()].map(([engine, items]) => (
            <section key={engine} className="mb-1" aria-label={engine}>
              <EngineHeader engine={engine} />
              <ul role="list">
                {items.slice(0, 8).map(({ thread, project }) => (
                  <ThreadRow key={`e-${thread.id ?? thread.label}`} thread={thread} subtitle={project} {...rowProps} />
                ))}
              </ul>
            </section>
          ))}

        {groupBy === "project" && props.sections.map((section) => (
          <div key={section.id ?? "ungrouped"}>
            {section.id !== null && (
              <div className="mt-2 px-2 text-caption text-fg-3">{section.name}</div>
            )}
            {section.repos.map((repo) => (
              <ProjectGroup
                key={repo.id ?? repo.label}
                repo={repo}
                onNew={props.onNewInProject}
                onProjectMenu={openProjectMenu}
                {...rowProps}
              />
            ))}
          </div>
        ))}

      </div>

      {/* Footer: Settings as an icon (Skills and MCP live there) and the running
          version, which opens About. Plan limits are under the composer, their
          one place. */}
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 px-2">
        <IconButton icon="settings" label={t("shell.settings")} shortcut={keys.settings ?? undefined} tooltipSide="top" onClick={props.onOpenSettings} />
        <AppVersionButton onOpen={() => props.onOpenSettingsPage("about")} />
      </div>

      {threadMenu && (
        <ThreadContextMenu
          menu={threadMenu}
          onClose={() => setThreadMenu(null)}
          onThreadAction={props.onThreadAction}
          onCopyId={props.onCopyThreadId}
          onOpenWith={props.onThreadSelect}
        />
      )}
      {projectMenu && (
        <WorkspaceContextMenu
          menu={projectMenu}
          onClose={() => setProjectMenu(null)}
          onSetAlias={props.onSetProjectAlias}
          onSetArchived={props.onSetProjectArchived}
          onSetPinned={props.onSetProjectPinned}
          onSetIcon={setIconFor}
          onNewWorktree={props.onNewWorktree}
          onDeleteWorktree={props.onDeleteWorktree}
        />
      )}
      {iconWorkspace && (
        <ProjectIconDialog
          project={iconWorkspace.name}
          icon={iconWorkspace.icon ?? null}
          onPick={(icon) => void setWorkspaceIcon(iconWorkspace.id, icon)}
          onClose={() => setIconFor(null)}
        />
      )}
    </nav>
  );
}

/** A top or footer action row: NavItem anatomy plus a keycap hint. */
function TopRow(props: {
  icon: IconName;
  label: string;
  kbd?: string | null;
  strong?: boolean;
  ariaKeys?: string;
  onClick: () => void;
}) {
  return (
    <PlainButton
      aria-keyshortcuts={props.ariaKeys}
      onClick={props.onClick}
      className={kx(
        "k-press group flex h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-ui transition-colors duration-(--k-dur-instant) hover:bg-hover hover:text-fg-1",
        props.strong ? "font-medium text-fg-1" : "text-fg-2",
      )}
    >
      <Icon name={props.icon} className="text-fg-1" />
      <span className="min-w-0 flex-1 truncate text-left">{props.label}</span>
      {/* Keycaps follow the shortcut-hint preference (ui-prefs.ts). */}
      {props.kbd && <Kbd className="k-hint">{props.kbd}</Kbd>}
    </PlainButton>
  );
}

const STATUS_RANK: Record<RunStatus, number> = { waiting: 5, error: 4, working: 3, unseen: 2, done: 1, idle: 0 };

/** The most urgent status among a project's (and its worktrees') conversations. */
function foldedStatus(repo: AiChatRepo, waitingIds: ReadonlySet<string>): RunStatus {
  let best: RunStatus = "idle";
  const visit = (r: AiChatRepo) => {
    for (const thread of r.threads) {
      const status = threadStatus(thread, thread.id != null && waitingIds.has(thread.id));
      if (STATUS_RANK[status] > STATUS_RANK[best]) best = status;
    }
    r.worktrees?.forEach(visit);
  };
  visit(repo);
  return best;
}

interface RowCommon {
  activeThreadId: string | null;
  waitingIds: ReadonlySet<string>;
  onSelect: (id: string, mode?: OpenMode) => void;
  onMenu: (e: MouseEvent, threadId: string) => void;
}

function ProjectGroup({
  repo,
  onNew,
  onProjectMenu,
  depth = 0,
  ...row
}: RowCommon & {
  repo: AiChatRepo;
  onNew: (workspaceId: string) => void;
  onProjectMenu: (e: MouseEvent, workspaceId: string) => void;
  depth?: number;
}) {
  const { t } = useTranslation();
  const hasActive = repo.threads.some((th) => th.id === row.activeThreadId);
  const [open, setOpen] = useState(Boolean(repo.defaultOpen) || hasActive);
  const [showAll, setShowAll] = useState(false);
  const limit = repo.threadLimit ?? 8;
  const visible = showAll ? repo.threads : repo.threads.slice(0, limit);
  const hidden = repo.threads.length - visible.length;
  const projectIcon = repo.worktree ? "worktree" : open ? "projectOpen" : "project";
  const customIcon = !repo.worktree && repo.icon;
  // A folded project still says when one of its conversations needs you or
  // is working: the top "waiting" list is gone, so this is the only cue.
  const folded = open ? "idle" : foldedStatus(repo, row.waitingIds);

  return (
    <div>
      {/* Project row: icon column, name, chevron and "new" only on hover. */}
      <div
        className="group flex h-8 items-center rounded-md text-ui text-fg-1 transition-colors duration-(--k-dur-instant) hover:bg-hover"
        onContextMenu={repo.id ? (e) => onProjectMenu(e, repo.id!) : undefined}
      >
        <PlainButton
          aria-expanded={open}
          data-nav-row="project"
          onClick={() => setOpen((v) => !v)}
          title={repo.originalLabel ?? repo.path}
          className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 pl-2 text-left font-medium"
        >
          {customIcon ? (
            <ProjectIcon icon={customIcon} className="shrink-0 text-fg-1" />
          ) : (
            <Icon name={projectIcon} className="shrink-0 text-fg-1" />
          )}
          <span className="truncate">{repo.label}</span>
          {repo.pinned && <Icon name="pin" size="inline" className="shrink-0 text-fg-3" />}
          {folded !== "idle" && <StatusMark status={folded} label={t(`shell.status.${folded}`)} />}
          <Icon
            name="expand"
            size="inline"
            className={kx(
              "shrink-0 text-fg-3 opacity-0 transition-[transform,opacity] duration-(--k-dur-base) ease-(--k-ease) group-hover:opacity-100 group-focus-within:opacity-100",
              open && "rotate-90",
            )}
          />
        </PlainButton>
        {repo.id && (
          <IconButton
            icon="newConversation"
            size="sm"
            label={t("shell.newInProject", { project: repo.label })}
            className="mr-1 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"
            onClick={() => onNew(repo.id!)}
          />
        )}
      </div>
      {/* Fold animation of ui-ux-spec §2.4: the grid row interpolates 0fr ⇄ 1fr. */}
      <div
        aria-hidden={!open}
        {...(!open ? { inert: "" } : {})}
        className={kx(
          "grid transition-[grid-template-rows,opacity] duration-(--k-dur-slow) ease-(--k-ease) motion-reduce:transition-none",
          open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
        )}
      >
        <div className="min-h-0 overflow-hidden">
        {/* Conversations: the status sits in the icon column, the title
            lines up with the project name. No rule, no extra indent. */}
        <ul role="list" className={kx("flex min-w-0 flex-col pb-1", depth > 0 && "pl-6")}>
          {visible.map((thread) => (
            <ThreadRow key={thread.id ?? thread.label} thread={thread} {...row} />
          ))}
          {repo.threads.length === 0 && (
            <li className="h-8 pl-8 text-small leading-8 text-fg-3">{t("shell.noConversations")}</li>
          )}
          {(hidden > 0 || showAll) && repo.threads.length > limit && (
            <li>
              <PlainButton
                data-nav-row="more"
                onClick={() => setShowAll((v) => !v)}
                className="h-8 w-full cursor-pointer rounded-md pl-8 text-left text-small text-fg-3 hover:bg-hover hover:text-fg-2"
              >
                {showAll ? t("shell.showLess") : t("shell.showMore", { count: hidden })}
              </PlainButton>
            </li>
          )}
          {repo.worktrees?.map((wt) => (
            <li key={wt.id ?? wt.label}>
              <ProjectGroup repo={wt} onNew={onNew} onProjectMenu={onProjectMenu} depth={depth + 1} {...row} />
            </li>
          ))}
        </ul>
        </div>
      </div>
    </div>
  );
}

function ThreadRow({
  thread,
  subtitle,
  activeThreadId,
  waitingIds,
  onSelect,
  onMenu,
}: RowCommon & { thread: AiChatThread; subtitle?: string }) {
  const { t } = useTranslation();
  const id = thread.id;
  const selected = id != null && id === activeThreadId;
  const status = threadStatus(thread, id != null && waitingIds.has(id));
  const statusLabel = status === "idle" ? undefined : t(`shell.status.${status}`);
  // Dragged onto the conversation area: into a tab row, or onto a pane's edge to split (#84).
  const startDrag = useDragSource(
    useCallback(() => {
      const session = sessionFromThreadId(id ?? undefined);
      return session ? { kind: "session" as const, session, label: thread.label } : null;
    }, [id, thread.label]),
  );
  return (
    <li>
      <PlainButton
        aria-current={selected ? "true" : undefined}
        data-nav-row="conversation"
        data-thread-id={id}
        onClick={(e) => id && onSelect(id, openModeFromEvent(e))}
        onAuxClick={(e) => {
          // Middle click: a new tab, like Ctrl+click.
          if (!id || e.button !== 1) return;
          e.preventDefault();
          onSelect(id, "tab");
        }}
        onMouseDown={(e) => {
          if (e.button === 1) e.preventDefault();
        }}
        onPointerDown={startDrag}
        onContextMenu={id ? (e) => onMenu(e, id) : undefined}
        // Full title only when the row cuts it; otherwise the tooltip just
        // repeats the visible text and covers the row above.
        onMouseEnter={(e) => {
          const label = e.currentTarget.querySelector<HTMLElement>("[data-row-label]");
          const cut = label ? label.scrollWidth > label.clientWidth : false;
          e.currentTarget.title = cut ? thread.label : "";
        }}
        className={kx(
          // Same anatomy as every row: 8px padding, a 16px icon column
          // (the AI the conversation uses), 8px gap, the title, then its
          // status when it is not idle.
          "flex h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left text-ui transition-colors duration-(--k-dur-instant)",
          selected ? "bg-selected text-fg-1" : "text-fg-2 hover:bg-hover hover:text-fg-1",
        )}
      >
        <span className="flex size-4 shrink-0 items-center justify-center" aria-hidden>
          {thread.engine && <EngineIcon engine={thread.engine as never} size={14} />}
        </span>
        <span data-row-label className={kx("min-w-0 flex-1 truncate", thread.unseen && "font-medium text-fg-1")}>{thread.label}</span>
        {subtitle && <span className="max-w-[40%] truncate text-small text-fg-3">{subtitle}</span>}
        {status !== "idle" && (
          <span className="flex size-4 shrink-0 items-center justify-center">
            <StatusMark status={status} label={statusLabel} />
          </span>
        )}
      </PlainButton>
    </li>
  );
}

/**
 * Arrow keys in the project list (#34). Up/Down/Home/End move focus between
 * rows (projects, conversations, "show more"); Right opens a closed project,
 * Left closes an open one or, on a conversation, goes to its project. Enter
 * and Space are the buttons' own. Returns whether the key was handled.
 */
export function sidebarListKey(list: HTMLElement, target: HTMLElement, key: string): boolean {
  // Rows inside a folded project stay in the DOM (for the fold animation)
  // but are inert: skip them.
  const rows = Array.from(list.querySelectorAll<HTMLElement>("[data-nav-row]")).filter((r) => !r.closest("[inert]"));
  const at = rows.indexOf(target);
  if (at === -1) return false;
  const focus = (index: number) => rows[Math.max(0, Math.min(rows.length - 1, index))]?.focus();
  switch (key) {
    case "ArrowDown":
      focus(at + 1);
      return true;
    case "ArrowUp":
      focus(at - 1);
      return true;
    case "Home":
      focus(0);
      return true;
    case "End":
      focus(rows.length - 1);
      return true;
    case "ArrowRight":
      if (target.dataset.navRow === "project" && target.getAttribute("aria-expanded") === "false") {
        target.click();
        return true;
      }
      return false;
    case "ArrowLeft": {
      if (target.dataset.navRow === "project") {
        if (target.getAttribute("aria-expanded") === "true") target.click();
        return true;
      }
      // The nearest project row above this one owns it.
      for (let i = at - 1; i >= 0; i--) {
        if (rows[i]!.dataset.navRow === "project") {
          rows[i]!.focus();
          return true;
        }
      }
      return false;
    }
    default:
      return false;
  }
}
