import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { AppVersionButton } from "./AppVersionButton";
import { GithubPanels } from "./GithubPanels";
import { orderAttributes, useReorder, type OrderItem, type Reorder } from "./reorder";
import { ChosenBar, PickProject, pickRow, useLeaveOnEscape, usePicked } from "./choosing";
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
import { useChatColor } from "@thock/chat/features/chat/chat-color";
import { chatOrder, setChatOrder, useChatOrders } from "@thock/chat/features/chat/chat-order";
import { isKept, moveAmong, orderAfterMove, shownThreads } from "@thock/chat/features/chat/sidebar-order";
import { relativeTime } from "@thock/i18n/relative-time";
import { isWeb } from "@thock/ipc/platform";
import { openModeFromEvent, sessionFromThreadId, type OpenMode } from "@thock/chat/features/chat/split/store";
import { useDragSource } from "@thock/chat/features/chat/split/drag";
import { ProjectIcon } from "@thock/ui/kit/project-icons";
import { Icon, IconButton, Kbd, StatusMark, kx, type RunStatus } from "@thock/ui/kit/primitives";
import type { IconName } from "@thock/ui/kit/icons";
import { setUiPref, useUiPrefs } from "@thock/ui/kit/ui-prefs";
import { PickBox } from "@thock/workbench/features/select/PickBox";
import { useChatSelection } from "@thock/workbench/features/select/selection";
import { useShortcutKeys } from "@thock/workbench/features/shortcuts/keys";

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
  /** Opens a Settings page (Skills, MCP). */
  onOpenSettingsPage: (page: string) => void;
  onOpenSettings: () => void;
  onSetProjectAlias: (workspaceId: string) => void;
  onSetProjectArchived: (workspaceId: string, archived: boolean) => void;
  onSetProjectPinned: (workspaceId: string, pinned: boolean) => void;
  onNewWorktree: (workspaceId: string) => void;
  onDeleteWorktree: (workspaceId: string) => void;
  /** The projects listed, in the order the user gave them. */
  onReorderProjects?: (orderedIds: string[]) => void;
  /** A pull request or an issue opened in the Browser panel. */
  onPageOpened?: () => void;
}

function threadStatus(thread: AiChatThread, waiting: boolean): RunStatus {
  if (waiting) return "waiting";
  if (thread.streaming) return "working";
  if (thread.unseen) return "unseen";
  return "idle";
}

/** The time now, once a minute: the rows say how long ago, and a list left
 *  alone must not keep saying "now". */
function useMinuteClock(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const clock = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(clock);
  }, []);
  return now;
}

/**
 * Left zone of the shell: "New conversation", then every project with its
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
  const nav = useRef<HTMLElement>(null);
  useLeaveOnEscape(nav);
  const startChoosing = useChatSelection((s) => s.start);
  const [threadMenu, setThreadMenu] = useState<ThreadMenuState | null>(null);
  const [projectMenu, setProjectMenu] = useState<WorkspaceMenuState | null>(null);
  const setWorkspaceIcon = useChatStore((s) => s.setWorkspaceIcon);

  const openThreadMenu = (e: MouseEvent, threadId: string) => {
    e.preventDefault();
    setThreadMenu({ x: e.clientX, y: e.clientY, threadId });
  };
  const openProjectMenu = (e: MouseEvent, workspaceId: string) => {
    e.preventDefault();
    setProjectMenu({ x: e.clientX, y: e.clientY, workspaceId, archived: false });
  };

  const { sidebarChatDays, projectOrder } = useUiPrefs();
  const chatOrders = useChatOrders();
  const scroller = useRef<HTMLDivElement>(null);
  const { reorder, layer } = useReorder(scroller);
  // Read when a drag ends: the list may have changed meanwhile.
  const latest = useRef(props);
  latest.current = props;
  const placeProject = useCallback((key: string, others: string[], index: number) => {
    const { sections, onReorderProjects } = latest.current;
    const all = sections.flatMap((section) => section.repos.flatMap((repo) => repo.id ?? []));
    const next = moveAmong(all, key, others, index);
    if (next.join() === all.join()) return false;
    onReorderProjects?.(next);
    return true;
  }, []);
  const now = useMinuteClock();
  const rowProps = {
    now,
    days: sidebarChatDays,
    activeThreadId: props.activeThreadId,
    waitingIds: props.waitingIds,
    onSelect: props.onThreadSelect,
    onMenu: openThreadMenu,
    reorder,
  };

  return (
    <nav ref={nav} aria-label={t("shell.projects")} className="k-sidebar flex h-full min-h-0 flex-col">
      {/* The one main action, with "add project" beside it: one icon column
          shared with every row below. */}
      <div className="flex shrink-0 items-center gap-1 px-2 pt-2 pb-3">
        <div className="min-w-0 flex-1">
          <ActionRow icon="newConversation" label={t("shell.newConversation")} kbd={keys.newConversation} main ariaKeys="Control+N" onClick={props.onNewConversation} />
        </div>
        <IconButton icon="addProject" size="sm" label={t("shell.addProject")} className="mr-1" onClick={props.onAddProject} />
      </div>

      {layer}
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto px-2 pb-2" onKeyDown={onListKeyDown}>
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
                order={
                  repo.id && props.onReorderProjects
                    ? { label: repo.label, list: `projects:${section.id ?? ""}:${repo.pinned ? "pinned" : "rest"}`, key: repo.id, place: placeProject }
                    : undefined
                }
                {...rowProps}
              />
            ))}
          </div>
        ))}

      </div>

      {/* The web client has no route to the gh login they need. */}
      {!isWeb && <GithubPanels onOpened={props.onPageOpened} />}

      <ChosenBar sections={props.sections} />

      {/* Footer: Settings (Skills and MCP live there) and the running version,
          which opens About. Plan limits are under the composer, their one place. */}
      <div className="flex h-11 shrink-0 items-center gap-1 px-2">
        <div className="min-w-0 flex-1">
          <ActionRow icon="settings" label={t("shell.settings")} kbd={keys.settings} onClick={props.onOpenSettings} />
        </div>
        <AppVersionButton onOpen={() => props.onOpenSettingsPage("about")} />
      </div>

      {threadMenu && (
        <ThreadContextMenu
          menu={threadMenu}
          onClose={() => setThreadMenu(null)}
          onThreadAction={props.onThreadAction}
          onCopyId={props.onCopyThreadId}
          onOpenWith={props.onThreadSelect}
          onSelectMany={startChoosing}
        />
      )}
      {projectMenu && (
        <WorkspaceContextMenu
          menu={projectMenu}
          onClose={() => setProjectMenu(null)}
          onSetAlias={props.onSetProjectAlias}
          onSetArchived={props.onSetProjectArchived}
          onSetPinned={props.onSetProjectPinned}
          onSetIcon={(id, icon) => void setWorkspaceIcon(id, icon)}
          onNewWorktree={props.onNewWorktree}
          onDeleteWorktree={props.onDeleteWorktree}
          onSelectMany={() => startChoosing()}
          onSortChats={chatOrders[projectMenu.workspaceId] ? (id) => setChatOrder(id, null) : undefined}
          onSortProjects={projectOrder === "manual" ? () => setUiPref("projectOrder", "recent") : undefined}
        />
      )}
    </nav>
  );
}

/** An action row (New conversation, Settings): icon, label and a keycap
 *  hint. `main` is the one that stands out. */
function ActionRow(props: {
  icon: IconName;
  label: string;
  kbd?: string | null;
  main?: boolean;
  ariaKeys?: string;
  onClick: () => void;
}) {
  return (
    <PlainButton
      aria-keyshortcuts={props.ariaKeys}
      onClick={props.onClick}
      className={kx(
        "k-press group flex h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-ui transition-colors duration-(--k-dur-instant)",
        props.main
          ? "font-medium text-fg-1 hover:bg-hover"
          : "text-fg-2 hover:bg-hover hover:text-fg-1",
      )}
    >
      <Icon name={props.icon} className={props.main ? undefined : "text-fg-3 group-hover:text-fg-1"} />
      <span className="min-w-0 flex-1 truncate text-left">{props.label}</span>
      {/* Keycaps follow the shortcut-hint preference (ui-prefs.ts). */}
      {props.kbd && <Kbd className="k-hint">{props.kbd}</Kbd>}
    </PlainButton>
  );
}

const STATUS_RANK: Record<RunStatus, number> = { waiting: 5, error: 4, working: 3, unseen: 2, done: 1, idle: 0 };

/** The most urgent status among the conversations a folded project hides, its
 *  worktrees' too: a pinned one is in sight and tells its own. */
function foldedStatus(repo: AiChatRepo, waitingIds: ReadonlySet<string>): RunStatus {
  let best: RunStatus = "idle";
  const visit = (r: AiChatRepo) => {
    for (const thread of r.threads) {
      if (thread.pinned) continue;
      const status = threadStatus(thread, thread.id != null && waitingIds.has(thread.id));
      if (STATUS_RANK[status] > STATUS_RANK[best]) best = status;
    }
    r.worktrees?.forEach(visit);
  };
  visit(repo);
  return best;
}

const hiddenCount = (repo: AiChatRepo): number =>
  (repo.worktrees ?? []).reduce((sum, wt) => sum + hiddenCount(wt), repo.threads.filter((thread) => !thread.pinned).length);

const hasPinned = (repo: AiChatRepo): boolean =>
  repo.threads.some((thread) => thread.pinned) || (repo.worktrees ?? []).some(hasPinned);

/** Fold animation of ui-ux-spec §2.4: the grid row interpolates 0fr ⇄ 1fr. */
function Fold({ open, children }: { open: boolean; children: ReactNode }) {
  return (
    <div
      aria-hidden={!open}
      {...(!open ? { inert: "" } : {})}
      className={kx(
        "grid transition-[grid-template-rows,opacity] duration-(--k-dur-slow) ease-(--k-ease) motion-reduce:transition-none",
        open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
      )}
    >
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  );
}

interface RowCommon {
  now: number;
  /** Chats older than this many days wait under "show more"; 0 = none do. */
  days: number;
  activeThreadId: string | null;
  waitingIds: ReadonlySet<string>;
  onSelect: (id: string, mode?: OpenMode) => void;
  onMenu: (e: MouseEvent, threadId: string) => void;
  reorder: Reorder;
}

function ProjectGroup({
  repo,
  onNew,
  onProjectMenu,
  depth = 0,
  shut = false,
  order,
  ...row
}: RowCommon & {
  repo: AiChatRepo;
  onNew: (workspaceId: string) => void;
  onProjectMenu: (e: MouseEvent, workspaceId: string) => void;
  depth?: number;
  /** Its project is folded: only what is pinned here stays. */
  shut?: boolean;
  /** Its place among the projects; a worktree has none. */
  order?: OrderItem;
}) {
  const { t } = useTranslation();
  const choosing = useChatSelection((s) => s.on);
  const hasActive = repo.threads.some((th) => th.id === row.activeThreadId);
  const [unfolded, setOpen] = useState(repo.threads.length > 0 || hasActive || Boolean(repo.defaultOpen));
  const open = unfolded && !shut;
  const [showAll, setShowAll] = useState(false);
  const limit = repo.threadLimit ?? 5;
  const keep = (th: AiChatThread) => th.id != null && (th.id === row.activeThreadId || row.waitingIds.has(th.id));
  const short = shownThreads(repo.threads, { limit, days: row.days, now: row.now, keep });
  const visible = showAll ? repo.threads : short;
  const hidden = repo.threads.length - short.length;
  // A folded project still says when one of its conversations needs you or
  // is working: the top "waiting" list is gone, so this is the only cue. With
  // nothing to say it tells how many it holds.
  const folded = open ? "idle" : foldedStatus(repo, row.waitingIds);
  const count = open ? 0 : hiddenCount(repo);
  // Pinned conversations stay when the project is folded. They are next to
  // each other: only a conversation not started yet comes before them.
  const firstPin = visible.findIndex((thread) => thread.pinned);
  const afterPins = visible.findLastIndex((thread) => thread.pinned) + 1;
  // Read when a drag ends: the list may have changed meanwhile.
  const latest = useRef({ repo, visible, keep, limit, showAll });
  latest.current = { repo, visible, keep, limit, showAll };
  const placeChat = useCallback((key: string, others: string[], index: number) => {
    const { repo: project, visible: inSight, keep: isOpen, limit: most, showAll: all } = latest.current;
    const moved = inSight.find((thread) => thread.id === key);
    if (!project.id || !moved) return false;
    const drafts = inSight.filter((thread) => thread.isDraft).length;
    const ids = inSight.flatMap((thread) => (thread.id && !thread.isDraft ? thread.id : []));
    const next = orderAfterMove(ids, key, others, index, {
      placed: chatOrder(project.id)?.ids ?? [],
      limit: all ? null : most - drafts,
      kept: isKept(moved, isOpen),
    });
    if (next.slice(0, ids.length).join() === ids.join()) return false;
    setChatOrder(project.id, { ids: next, at: Date.now() });
    return true;
  }, []);
  const rows = (threads: AiChatThread[]) =>
    threads.map((thread) => (
      <ThreadRow
        key={thread.id ?? thread.label}
        thread={thread}
        list={repo.id && !thread.isDraft ? `chats:${repo.id}:${thread.pinned ? "pinned" : "rest"}` : undefined}
        place={placeChat}
        {...row}
      />
    ));
  const list = kx("flex min-w-0 flex-col", depth > 0 && "pl-6");

  return (
    <div
      data-project-open={open || undefined}
      {...(order && orderAttributes(order))}
      className={kx(depth === 0 ? "mb-3" : "mt-1", order && row.reorder.held === order.key && "opacity-50")}
    >
      {/* Project row: a title. Its icon, the name, the chevron while pointed
          at, and at the end what its folded conversations are doing or how
          many they are, which gives way to "new". */}
      <div
        className="group flex h-8 items-center rounded-md text-ui text-fg-1 transition-colors duration-(--k-dur-instant) hover:bg-hover"
        onContextMenu={repo.id ? (e) => onProjectMenu(e, repo.id!) : undefined}
      >
        <PlainButton
          aria-expanded={open}
          data-nav-row="project"
          aria-keyshortcuts={order && !choosing ? "Alt+ArrowUp Alt+ArrowDown" : undefined}
          onPointerDown={order && !choosing ? (e) => row.reorder.onPointerDown(e, order) : undefined}
          onKeyDown={order && !choosing ? (e) => row.reorder.onKeyDown(e, order) : undefined}
          onClick={() => setOpen((v) => !v)}
          title={repo.originalLabel ?? repo.path}
          className={kx(
            "flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 pl-2 text-left font-semibold",
            // Nothing in it yet: there, but quiet.
            repo.threads.length === 0 && !repo.worktrees?.length && "text-fg-3 group-hover:text-fg-1",
          )}
        >
          {repo.icon && !repo.worktree ? (
            <ProjectIcon icon={repo.icon} className="shrink-0" />
          ) : (
            <Icon name={repo.worktree ? "worktree" : open ? "projectOpen" : "project"} className="shrink-0" />
          )}
          <span className="truncate">{repo.label}</span>
          {repo.pinned && <Icon name="pin" size="inline" className="shrink-0 text-fg-3" />}
          <Icon
            name="expand"
            size="inline"
            className={kx(
              "shrink-0 text-fg-3 opacity-0 transition-[transform,opacity] duration-(--k-dur-base) ease-(--k-ease) group-focus-within:opacity-100 group-hover:opacity-100",
              open && "rotate-90",
            )}
          />
        </PlainButton>
        {choosing && <PickProject repo={repo} />}
        {!choosing && (folded !== "idle" || count > 0) && (
          <span
            data-project-end
            className={kx(
              "flex h-full shrink-0 items-center pr-2.5 pl-2 text-small text-fg-3 tabular-nums",
              repo.id && "group-focus-within:hidden group-hover:hidden",
            )}
          >
            {folded !== "idle" ? <StatusMark status={folded} label={t(`shell.status.${folded}`)} /> : count}
          </span>
        )}
        {!choosing && repo.id && (
          <IconButton
            icon="newConversation"
            size="sm"
            label={t("shell.newInProject", { project: repo.label })}
            className="mr-1 w-0 overflow-hidden opacity-0 group-focus-within:w-auto group-focus-within:opacity-100 group-hover:w-auto group-hover:opacity-100"
            onClick={() => onNew(repo.id!)}
          />
        )}
      </div>
      {/* Conversations: only words, under the project's name, so the icons are
          the projects; the status is at the end. */}
      {firstPin > 0 && (
        <Fold open={open}>
          <ul role="list" className={list}>{rows(visible.slice(0, firstPin))}</ul>
        </Fold>
      )}
      {firstPin >= 0 && <ul role="list" className={list}>{rows(visible.slice(firstPin, afterPins))}</ul>}
      <Fold open={open}>
        <ul role="list" className={list}>
          {rows(visible.slice(afterPins))}
          {repo.threads.length === 0 && (
            <li className="h-7 pl-8 text-small leading-7 text-fg-3">{t("shell.noConversations")}</li>
          )}
          {repo.threads.length > short.length && (
            <li className="pl-5">
              <PlainButton
                data-nav-row="more"
                onClick={() => setShowAll((v) => !v)}
                className="h-7 w-full cursor-pointer rounded-md pl-3 text-left text-small text-fg-3 hover:bg-hover hover:text-fg-2"
              >
                {showAll ? t("shell.showLess") : t("shell.showMore", { count: hidden })}
              </PlainButton>
            </li>
          )}
        </ul>
      </Fold>
      {repo.worktrees?.map((wt) => {
        const group = <ProjectGroup repo={wt} onNew={onNew} onProjectMenu={onProjectMenu} depth={depth + 1} shut={!open} {...row} />;
        return (
          <div key={wt.id ?? wt.label} className={kx(depth > 0 && "pl-6")}>
            {hasPinned(wt) ? group : <Fold open={open}>{group}</Fold>}
          </div>
        );
      })}
    </div>
  );
}

function ThreadRow({
  thread,
  activeThreadId,
  waitingIds,
  onSelect,
  onMenu,
  reorder,
  list,
  place,
}: RowCommon & {
  thread: AiChatThread;
  /** The list it can be moved in; a chat not sent yet has none. */
  list?: string;
  place: OrderItem["place"];
}) {
  const { t } = useTranslation();
  const id = thread.id;
  const selected = id != null && id === activeThreadId;
  const color = useChatColor(id);
  const picked = usePicked(thread);
  const choosing = picked !== null;
  const status = threadStatus(thread, id != null && waitingIds.has(id));
  const statusLabel = status === "idle" ? undefined : t(`shell.status.${status}`);
  const order = useMemo(() => (id && list ? { list, key: id, label: thread.label, place } : undefined), [id, list, thread.label, place]);
  const { aside } = reorder;
  // Dragged in the list it changes place; onto the conversation area it goes
  // into a tab row, or onto a pane's edge to split (#84).
  const startDrag = useDragSource(
    useCallback(() => {
      const session = sessionFromThreadId(id ?? undefined);
      return session ? { kind: "session" as const, session, label: thread.label } : null;
    }, [id, thread.label]),
    useCallback(() => order && aside(order), [order, aside]),
  );
  return (
    // The box of the row starts with the project's name, color included: the
    // icon column is the projects' (and holds the checkbox while choosing).
    <li className="pl-5">
      <PlainButton
        aria-current={selected ? "true" : undefined}
        {...(choosing && { role: "checkbox", "aria-checked": picked === true, "aria-disabled": picked === "no" || undefined })}
        data-nav-row="conversation"
        data-thread-id={id}
        data-chat-color={color ?? undefined}
        {...(order && !choosing && { ...orderAttributes(order), "aria-keyshortcuts": "Alt+ArrowUp Alt+ArrowDown" })}
        onKeyDown={order && !choosing ? (e) => reorder.onKeyDown(e, order) : undefined}
        onClick={(e) => {
          if (!id) return;
          if (!choosing) onSelect(id, openModeFromEvent(e));
          else if (picked !== "no") pickRow(e.currentTarget, id, e.shiftKey);
        }}
        onAuxClick={(e) => {
          // Middle click: a new tab, like Ctrl+click.
          if (!id || e.button !== 1) return;
          e.preventDefault();
          if (!choosing) onSelect(id, "tab");
        }}
        onMouseDown={(e) => {
          if (e.button === 1 || (choosing && e.shiftKey)) e.preventDefault();
        }}
        onPointerDown={choosing ? undefined : startDrag}
        onContextMenu={id ? (e) => (choosing ? e.preventDefault() : onMenu(e, id)) : undefined}
        // Full title only when the row cuts it; otherwise the tooltip just
        // repeats the visible text and covers the row above. The subfolder is
        // there in full: the row has room for its last part only.
        onMouseEnter={(e) => {
          const label = e.currentTarget.querySelector<HTMLElement>("[data-row-label]");
          const cut = label ? label.scrollWidth > label.clientWidth : false;
          e.currentTarget.title = [cut && thread.label, thread.folder].filter(Boolean).join("\n");
        }}
        className={kx(
          // The title starts under the project's name (20px, then 12px); the
          // status, when there is one, closes the row.
          "group relative flex h-8 w-full cursor-pointer items-center gap-2 rounded-md pr-2.5 pl-3 text-left text-ui transition-colors duration-(--k-dur-instant) [[data-k-density=compact]_&]:h-7",
          color
            ? "k-chat-tint text-fg-1"
            : (choosing ? picked === true : selected) ? "bg-selected text-fg-1" : "text-fg-2 hover:bg-hover hover:text-fg-1",
          picked === "no" && "cursor-default opacity-50",
          order && reorder.held === order.key && "opacity-50",
        )}
      >
        {choosing && picked !== "no" && <PickBox picked={picked} className="absolute top-1/2 -left-3 -translate-y-1/2" />}
        {color && !choosing && <span aria-hidden className="absolute top-1/2 left-1 h-4 w-0.75 -translate-y-1/2 rounded-full bg-(--k-chat-color)" />}
        <span data-row-label className={kx("min-w-0 flex-1 truncate", thread.unseen && "font-medium text-fg-1")}>{thread.label}</span>
        {thread.pinned && (
          <span role="img" aria-label={t("chat.panes.pinned")} className="flex shrink-0 text-fg-3">
            <Icon name="pin" size="inline" />
          </span>
        )}
        {thread.singleUse && (
          <span role="img" aria-label={t("chat.singleUse.label")} title={t("chat.singleUse.onHint")} className="k-single-use-mark flex shrink-0">
            <Icon name="singleUse" size="inline" />
          </span>
        )}
        {thread.folder && (
          <span data-row-folder className="max-w-20 shrink-0 truncate text-small text-fg-3">{thread.folder.split("/").pop()}</span>
        )}
        {status !== "idle" ? (
          <StatusMark status={status} label={statusLabel} />
        ) : (
          thread.updatedAt && (
            <span data-row-time className="shrink-0 text-small text-fg-3 tabular-nums">{relativeTime(thread.updatedAt)}</span>
          )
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
