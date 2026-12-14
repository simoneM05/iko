import { useMemo, useState, type MouseEvent } from "react";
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
import { Button, Icon, IconButton, Kbd, StatusMark, kx, type RunStatus } from "@thock/ui/kit/primitives";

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
  const [threadMenu, setThreadMenu] = useState<ThreadMenuState | null>(null);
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
    <nav aria-label={t("shell.projects")} className="flex h-full min-h-0 flex-col bg-sidebar">
      <div className="flex h-10 shrink-0 items-center gap-1 px-2" data-tauri-drag-region>
        <span className="px-1.5 text-heading tracking-tight text-fg-1" data-tauri-drag-region>
          thock
        </span>
        <span className="flex-1" data-tauri-drag-region />
        <IconButton icon="sidebarClose" label={t("shell.collapseSidebar")} shortcut="Ctrl B" onClick={props.onCollapse} />
      </div>

      <div className="flex shrink-0 flex-col gap-1 px-2 pb-2">
        <Button variant="secondary" icon="newConversation" shortcut="Ctrl N" className="w-full justify-start" onClick={props.onNewConversation}>
          <span className="flex-1 text-left">{t("shell.newConversation")}</span>
        </Button>
        <button
          type="button"
          onClick={props.onOpenPalette}
          className="flex h-7 w-full cursor-pointer items-center gap-1.5 rounded-md px-2 text-ui text-fg-3 hover:bg-hover hover:text-fg-2"
        >
          <Icon name="search" />
          <span className="flex-1 text-left">{t("shell.search")}</span>
          <Kbd>Ctrl K</Kbd>
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {waitingThreads.length > 0 && (
          <section className="mb-3" aria-label={t("shell.waitingForYou")}>
            <h2 className="flex h-7 items-center gap-1.5 px-2 text-small font-medium text-waiting">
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

        <div className="flex h-7 items-center px-2 text-small font-medium text-fg-3">
          <span className="flex-1">{t("shell.projects")}</span>
          <IconButton icon="add" size="sm" label={t("shell.addProject")} onClick={props.onAddProject} />
        </div>

        {props.sections.map((section) => (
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

      <div className="flex shrink-0 items-center gap-1 border-t border-line-subtle px-2 py-1.5">
        <Button variant="ghost" icon="settings" className="flex-1 justify-start" onClick={props.onOpenSettings}>
          <span className="flex-1 text-left">{t("shell.settings")}</span>
          <Kbd>Ctrl ,</Kbd>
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
        className="group flex h-7 items-center gap-1 rounded-md pr-1 text-ui text-fg-1 hover:bg-hover"
        onContextMenu={repo.id ? (e) => onProjectMenu(e, repo.id!) : undefined}
      >
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          title={repo.originalLabel ?? repo.path}
          className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1.5 pl-1.5 text-left font-medium"
        >
          <Icon name={open ? "collapse" : "expand"} size="inline" className="text-fg-3" />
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
      {open && (
        <ul role="list" className="mt-0.5">
          {visible.map((thread) => (
            <ThreadRow key={thread.id ?? thread.label} thread={thread} {...row} />
          ))}
          {repo.threads.length === 0 && (
            <li className="h-7 pl-9 text-small leading-7 text-fg-3">{t("shell.noConversations")}</li>
          )}
          {(hidden > 0 || showAll) && repo.threads.length > limit && (
            <li>
              <button
                type="button"
                onClick={() => setShowAll((v) => !v)}
                className="h-7 w-full cursor-pointer rounded-md pl-9 text-left text-small text-fg-3 hover:bg-hover hover:text-fg-2"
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
      )}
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
          "flex h-7 w-full cursor-pointer items-center gap-2 rounded-md pr-2 pl-3 text-left text-ui",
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
