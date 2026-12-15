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
import { Button, Icon, IconButton, Kbd, StatusMark, ThockMark, kx, type RunStatus } from "@thock/ui/kit/primitives";
import { useShortcutKeys } from "@thock/workbench/features/shortcuts/keys";
import { setUiPref, useUiPrefs } from "@thock/ui/kit/ui-prefs";
import {
  EngineHeader,
  EngineLimitsGroup,
  GroupLabel,
  NavItem,
  threadsByEngine,
  useSidebarEngines,
  type ShellView,
} from "./SidebarGroups";

export interface ProjectSidebarProps {
  sections: AiChatRepoSection[];
  activeThreadId: string | null;
  /** Thread ids with a pending permission request or question. */
  waitingIds: ReadonlySet<string>;
  onThreadSelect: (id: string) => void;
  onThreadAction: (id: string, action: ThreadAction) => void;
  onCopyThreadId: (id: string) => void;
  onNewConversation: () => void;
  onNewInProject: (workspaceId: string) => void;
  onAddProject: () => void;
  onOpenPalette: () => void;
  /** What the sheet shows; the Home, In progress, Tracker and Artifacts
   *  rows open their view there. */
  view: ShellView;
  onOpenView: (view: Exclude<ShellView, "conversation">) => void;
  /** Opens a Settings page (Skills, MCP). */
  onOpenSettingsPage: (page: string) => void;
  onOpenSettings: () => void;
  onCollapse: () => void;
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
    sidebar: useShortcutKeys("toggleSidebar"),
    newConversation: useShortcutKeys("newSession"),
    palette: useShortcutKeys("commandPalette"),
    settings: useShortcutKeys("openSettings"),
  };
  const onListKeyDown = useCallback((event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (sidebarListKey(event.currentTarget, event.target as HTMLElement, event.key)) event.preventDefault();
  }, []);
  const [threadMenu, setThreadMenu] = useState<ThreadMenuState | null>(null);
  const { sidebarGroupBy: groupBy } = useUiPrefs();
  const engines = useSidebarEngines(props.sections);
  const byEngine = useMemo(() => threadsByEngine(props.sections), [props.sections]);
  const [projectMenu, setProjectMenu] = useState<WorkspaceMenuState | null>(null);

  const waitingThreads = useMemo(() => {
    const out: { thread: AiChatThread; project: string }[] = [];
    const visit = (repo: AiChatRepo) => {
      for (const thread of repo.threads) {
        if (thread.id && props.waitingIds.has(thread.id)) out.push({ thread, project: repo.label });
      }
      repo.worktrees?.forEach(visit);
    };
    props.sections.forEach((s) => s.repos.forEach(visit));
    return out;
  }, [props.sections, props.waitingIds]);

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
    <nav aria-label={t("shell.projects")} className="flex h-full min-h-0 flex-col bg-frame">
      <div className="flex h-12 shrink-0 items-center gap-2 pr-2 pl-3.5" data-tauri-drag-region>
        <ThockMark />
        <span className="text-headline tracking-[-0.01em] text-fg-1" data-tauri-drag-region>
          thock
        </span>
        <span className="flex-1" data-tauri-drag-region />
        <IconButton icon="sidebarClose" label={t("shell.collapseSidebar")} shortcut={keys.sidebar ?? undefined} onClick={props.onCollapse} />
      </div>

      <div className="flex shrink-0 flex-col gap-1 px-2 pb-3">
        <Button variant="secondary" size="lg" icon="newConversation" aria-keyshortcuts="Control+N" className="group w-full justify-start" onClick={props.onNewConversation}>
          <span className="min-w-0 flex-1 truncate text-left">{t("shell.newConversation")}</span>
          {/* Keycaps follow the shortcut-hint preference (ui-prefs.ts). */}
          {keys.newConversation && <Kbd className="k-hint ml-auto">{keys.newConversation}</Kbd>}
        </Button>
        <button
          type="button"
          onClick={props.onOpenPalette}
          className="group flex h-8 w-full cursor-pointer items-center gap-2 rounded-md px-3 text-ui text-fg-2 transition-colors duration-(--k-dur-instant) hover:bg-hover hover:text-fg-1"
        >
          <Icon name="search" />
          <span className="flex-1 text-left">{t("shell.search")}</span>
          {keys.palette && <Kbd className="k-hint">{keys.palette}</Kbd>}
        </button>
        <NavItem icon="home" label={t("shell.home")} active={props.view === "home"} onClick={() => props.onOpenView("home")} />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2" onKeyDown={onListKeyDown}>
        {waitingThreads.length > 0 && (
          <section className="mb-3" aria-label={t("shell.waitingForYou")}>
            <h2 className="flex h-8 items-center gap-1.5 pr-2 pl-3 text-small font-medium text-waiting">
              <Icon name="waiting" size="inline" />
              {t("shell.waitingForYou")}
              <span className="k-tnum ml-auto">{waitingThreads.length}</span>
            </h2>
            <ul role="list">
              {waitingThreads.map(({ thread, project }) => (
                <ThreadRow key={`w-${thread.id}`} thread={thread} subtitle={project} {...rowProps} />
              ))}
            </ul>
          </section>
        )}

        <section aria-label={t("shell.groups.work")} className="mb-2">
          <GroupLabel>{t("shell.groups.work")}</GroupLabel>
          <NavItem icon="wip" label={t("shell.wip")} active={props.view === "wip"} onClick={() => props.onOpenView("wip")} />
          <NavItem icon="tracker" label={t("shell.tracker")} active={props.view === "tracker"} onClick={() => props.onOpenView("tracker")} />
          <NavItem icon="artifact" label={t("shell.artifacts")} active={props.view === "artifacts"} onClick={() => props.onOpenView("artifacts")} />
        </section>

        {groupBy === "project" && <EngineLimitsGroup engines={engines} />}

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

        <section aria-label={t("shell.groups.tools")} className="mt-3">
          <GroupLabel>{t("shell.groups.tools")}</GroupLabel>
          <NavItem icon="skill" label={t("shell.skills")} onClick={() => props.onOpenSettingsPage("skills")} />
          <NavItem icon="mcp" label={t("shell.mcp")} onClick={() => props.onOpenSettingsPage("mcp")} />
        </section>
      </div>

      <div className="flex shrink-0 items-center gap-1 px-2 pt-1 pb-2">
        <Button variant="ghost" size="lg" icon="settings" className="group flex-1 justify-start" onClick={props.onOpenSettings}>
          <span className="flex-1 text-left">{t("shell.settings")}</span>
          {keys.settings && <Kbd className="k-hint">{keys.settings}</Kbd>}
        </Button>
      </div>

      {threadMenu && (
        <ThreadContextMenu
          menu={threadMenu}
          onClose={() => setThreadMenu(null)}
          onThreadAction={props.onThreadAction}
          onCopyId={props.onCopyThreadId}
        />
      )}
      {projectMenu && (
        <WorkspaceContextMenu
          menu={projectMenu}
          onClose={() => setProjectMenu(null)}
          onSetAlias={props.onSetProjectAlias}
          onSetArchived={props.onSetProjectArchived}
          onSetPinned={props.onSetProjectPinned}
          onNewWorktree={props.onNewWorktree}
          onDeleteWorktree={props.onDeleteWorktree}
        />
      )}
    </nav>
  );
}

interface RowCommon {
  activeThreadId: string | null;
  waitingIds: ReadonlySet<string>;
  onSelect: (id: string) => void;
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

  return (
    <div className={kx("mt-0.5", depth > 0 && "ml-3")}>
      <div
        className="group flex h-8 items-center gap-1 rounded-md pr-1 text-ui text-fg-1 transition-colors duration-(--k-dur-instant) hover:bg-hover"
        onContextMenu={repo.id ? (e) => onProjectMenu(e, repo.id!) : undefined}
      >
        <button
          type="button"
          aria-expanded={open}
          data-nav-row="project"
          onClick={() => setOpen((v) => !v)}
          title={repo.originalLabel ?? repo.path}
          className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1.5 pl-1.5 text-left font-medium"
        >
          <Icon name="expand" size="inline" className={kx("text-fg-3 transition-transform duration-(--k-dur-base) ease-(--k-ease)", open && "rotate-90")} />
          <Icon name={projectIcon} className="text-fg-2" />
          <span className="truncate">{repo.label}</span>
          {repo.pinned && <Icon name="pin" size="inline" className="text-fg-3" />}
        </button>
        {repo.id && (
          <IconButton
            icon="newConversation"
            size="sm"
            label={t("shell.newInProject", { project: repo.label })}
            className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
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
        <ul role="list" className="mt-0.5">
          {visible.map((thread) => (
            <ThreadRow key={thread.id ?? thread.label} thread={thread} {...row} />
          ))}
          {repo.threads.length === 0 && (
            <li className="h-8 pl-12 text-small leading-8 text-fg-3">{t("shell.noConversations")}</li>
          )}
          {(hidden > 0 || showAll) && repo.threads.length > limit && (
            <li>
              <button
                type="button"
                data-nav-row="more"
                onClick={() => setShowAll((v) => !v)}
                className="h-8 w-full cursor-pointer rounded-md pl-12 text-left text-small text-fg-3 hover:bg-hover hover:text-fg-2"
              >
                {showAll ? t("shell.showLess") : t("shell.showMore", { count: hidden })}
              </button>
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
  return (
    <li>
      <button
        type="button"
        aria-current={selected ? "true" : undefined}
        data-nav-row="conversation"
        onClick={() => id && onSelect(id)}
        onContextMenu={id ? (e) => onMenu(e, id) : undefined}
        // Full title only when the row cuts it; otherwise the tooltip just
        // repeats the visible text and covers the row above.
        onMouseEnter={(e) => {
          const label = e.currentTarget.querySelector<HTMLElement>("[data-row-label]");
          const cut = label ? label.scrollWidth > label.clientWidth : false;
          e.currentTarget.title = cut ? thread.label : "";
        }}
        className={kx(
          "flex h-8 w-full cursor-pointer items-center gap-2 rounded-md pr-2 pl-[26px] text-left text-ui transition-colors duration-(--k-dur-instant)",
          selected ? "bg-selected text-fg-1" : "text-fg-2 hover:bg-hover hover:text-fg-1",
        )}
      >
        <StatusMark status={status} label={statusLabel} />
        <span data-row-label className={kx("min-w-0 flex-1 truncate", thread.unseen && "font-medium text-fg-1")}>{thread.label}</span>
        {subtitle ? (
          <span className="max-w-[40%] truncate text-small text-fg-3">{subtitle}</span>
        ) : (
          thread.time && <span className="k-tnum shrink-0 text-small text-fg-3">{thread.time}</span>
        )}
      </button>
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
