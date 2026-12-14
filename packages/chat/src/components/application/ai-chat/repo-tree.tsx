"use client";

import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import ChevronRight from "lucide-react/dist/esm/icons/chevron-right";
import ChevronUp from "lucide-react/dist/esm/icons/chevron-up";
import FolderOpen from "lucide-react/dist/esm/icons/folder-open";
import FolderSymlink from "lucide-react/dist/esm/icons/folder-symlink";
import GitBranch from "lucide-react/dist/esm/icons/git-branch";
import Menu from "lucide-react/dist/esm/icons/menu";
import Pencil from "lucide-react/dist/esm/icons/pencil";
import Pin from "lucide-react/dist/esm/icons/pin";
import Plus from "lucide-react/dist/esm/icons/plus";
import Trash2 from "lucide-react/dist/esm/icons/trash-2";
import X from "lucide-react/dist/esm/icons/x";
import { EngineIcon } from "@thock/ui/components/foundations/icons/engine-icon";
import { WorkspaceAvatar } from "./workspace-avatar";
import { paginateThreads } from "./repo-pagination";
import { ipc } from "@thock/ipc";
import { useWorktreeStore } from "@thock/git/features/worktree/store";
import { WorktreeProgressRow } from "@thock/git/features/worktree/WorktreeProgressRow";
import type { AiChatRepo, AiChatThread, ThreadAction } from "./sidebar-types";
import { useDragSource } from "../../../features/chat/split/drag";
import { sessionFromThreadId } from "../../../features/chat/split/store";
import { cx } from "@thock/ui/utils/cx";
import {
  engineDisplayName,
  groupThreadsByEngine,
  threadMatchesEngines,
  useSessionEngineFilterView,
} from "./session-engine-filter";

/** Streaming/unseen status dot on a thread row; renders nothing when the
 *  thread is neither streaming nor waiting to be seen. */
function ThreadStatusDot({
  streaming,
  retrying,
  unseen,
}: {
  streaming: boolean;
  retrying: boolean;
  unseen: boolean;
}) {
  const { t } = useTranslation();
  if (streaming) {
    return (
      <span
        className={cx(
          "sidebar-thread-status sidebar-thread-status-processing",
          retrying && "sidebar-thread-status-retrying",
        )}
        role="status"
        aria-label={t("chat.sessionRunning")}
        title={t("chat.sessionRunning")}
      />
    );
  }
  if (unseen) {
    return (
      <span
        className="sidebar-thread-status sidebar-thread-status-unseen"
        aria-label={t("chat.sessionUnseen")}
        title={t("chat.sessionUnseen")}
      />
    );
  }
  return null;
}

/** Aggregate run state of every session a workspace owns, worktree
 *  descendants included: breathing when any turn streams, static when every
 *  streaming turn is in provider backoff. */
function aggregateRunState(repo: AiChatRepo): { running: boolean; retrying: boolean } {
  let running = false;
  let allRetrying = true;
  const visit = (node: AiChatRepo) => {
    for (const thread of node.threads) {
      if (!thread.streaming) continue;
      running = true;
      if (!thread.retrying) allRetrying = false;
    }
    node.worktrees?.forEach(visit);
  };
  visit(repo);
  return { running, retrying: running && allRetrying };
}

/** Any session of the workspace or its worktree descendants passes the
 *  engine filter: a parent whose matches all live in worktrees stays lit. */
function hasEngineMatch(repo: AiChatRepo, hidden: readonly string[]): boolean {
  return (
    repo.threads.some((thread) => threadMatchesEngines(thread, hidden)) ||
    (repo.worktrees ?? []).some((child) => hasEngineMatch(child, hidden))
  );
}

/** Row-hover actions (pin / rename / delete). Drafts only offer delete. */
function ThreadHoverActions({
  id,
  pinned,
  isDraft,
  onAction,
}: {
  id: string;
  pinned: boolean;
  isDraft: boolean;
  onAction?: (id: string, action: ThreadAction) => void;
}) {
  const { t } = useTranslation();
  if (!onAction) return null;
  const iconClass = "text-foreground-icon-secondary hover:text-foreground-icon-primary";
  return (
    <span className="hidden shrink-0 items-center gap-1.5 group-hover:inline-flex">
      {!isDraft && (
        <button
          type="button"
          aria-label={pinned ? t("chat.unpin") : t("chat.pin")}
          onClick={(event) => {
            event.stopPropagation();
            onAction(id, "pin");
          }}
          className={iconClass}
        >
          <Pin className="size-3.5" aria-hidden />
        </button>
      )}
      {!isDraft && (
        <button
          type="button"
          aria-label={t("chat.renameSession")}
          onClick={(event) => {
            event.stopPropagation();
            onAction(id, "rename");
          }}
          className={iconClass}
        >
          <Pencil className="size-3.5" aria-hidden />
        </button>
      )}
      <button
        type="button"
        aria-label={t("chat.deleteSession")}
        onClick={(event) => {
          event.stopPropagation();
          onAction(id, "delete");
        }}
        className={iconClass}
      >
        <Trash2 className="size-3.5" aria-hidden />
      </button>
    </span>
  );
}

/** Chat row under an open repo — indented 36px, relative-time chip on the
 *  right, hover action icons (pin / rename / delete; archive lives in the
 *  right-click menu only). */
function ThreadItem({
  id,
  label,
  engine,
  time,
  pinned = false,
  isSelected = false,
  streaming = false,
  retrying = false,
  unseen = false,
  isDraft = false,
  filteredOut = false,
  tabIndex,
  onSelect,
  onAction,
  onContextMenu,
}: AiChatThread & {
  /** The open session sits outside the engine filter: kept (dimmed) so the
   *  selection never vanishes; it hides once the user switches away. */
  filteredOut?: boolean;
  tabIndex?: number;
  onSelect?: (id: string) => void;
  onAction?: (id: string, action: ThreadAction) => void;
  /** Right-click anywhere on the row: opens the thread context menu. */
  onContextMenu?: (event: ReactMouseEvent<HTMLElement>, id: string) => void;
}) {
  // Dragging onto the center area = split (edge = split to that side, center =
  // replace/swap). The session is looked up only on press, so that rows don't
  // each subscribe to the whole session list.
  const { t } = useTranslation();
  const startDrag = useDragSource(
    useCallback(() => {
      const session = sessionFromThreadId(id);
      return session ? { kind: "session" as const, session, label } : null;
    }, [id, label]),
  );
  return (
    <div
      onContextMenu={
        id && onContextMenu ? (event) => onContextMenu(event, id) : undefined
      }
      className={cx(
        "group flex w-full items-center gap-2.5 pr-2 pl-9",
        filteredOut && "opacity-50",
      )}
    >
      {/* The row body is the button; hover actions sit beside it so no
          control nests inside another. */}
      <button
        type="button"
        tabIndex={tabIndex}
        aria-current={isSelected ? "page" : undefined}
        onPointerDown={startDrag}
        onClick={() => id && onSelect?.(id)}
        className={cx(
          "flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-2lg py-[5px] text-left transition-colors duration-150 ease",
          isSelected ? "bg-background-secondary-hover" : "hover:bg-background-secondary-hover",
        )}
      >
        {engine && (
          <EngineIcon
            engine={engine}
            size={12}
            className="size-3 shrink-0 text-foreground-icon-secondary"
          />
        )}
        <ThreadStatusDot streaming={streaming} retrying={retrying} unseen={unseen} />
        {/* Native title tooltip: hover a moment to read the full title when
            the row truncates it (same pattern as the repo row below). */}
        <span
          className="min-w-0 flex-1 truncate text-body-2-medium text-text-secondary"
          title={filteredOut ? `${label}\n${t("chat.engineFilterKeptActive")}` : label}
        >
          {pinned && (
            <Pin
              fill="currentColor"
              className="mr-1 inline size-3 text-foreground-icon-secondary"
              aria-hidden
            />
          )}
          {label}
        </span>
      </button>
      {id && (
        <ThreadHoverActions id={id} pinned={pinned} isDraft={isDraft} onAction={onAction} />
      )}
      {time ? (
        <span className="inline-flex shrink-0 items-center justify-center rounded-sm bg-background-tertiary-default px-1 py-px text-caption-2-medium whitespace-nowrap text-text-secondary group-hover:hidden">
          {time}
        </span>
      ) : null}
    </div>
  );
}

/**
 * Curved tree connector (Figma "Vector 132"): a vertical guide dropping from
 * the repo's folder icon with a rounded elbow into each thread row.
 */
function TreeConnector({ count }: { count: number }) {
  // Rows are 28px tall (py-[5px] + 18px line-height) with a 2px gap,
  // and the container's pt-0.5 pushes the first row down 2px.
  const rowPitch = 30; // 28px row + 2px gap
  const firstCenter = 16; // 2px container padding + half of the 28px row
  const height = firstCenter + rowPitch * (count - 1) + 1;
  return (
    <svg
      aria-hidden
      width="12"
      height={height}
      viewBox={`0 0 12 ${height}`}
      fill="none"
      className="pointer-events-none absolute top-0 left-[16.5px] text-foreground-icon-quaternary"
    >
      {Array.from({ length: count }, (_, i) => {
        const y = firstCenter + rowPitch * i;
        return (
          <path
            key={y}
            d={`M0.5 0 V${y - 5} Q0.5 ${y} 5.5 ${y} H11.5`}
            stroke="currentColor"
            strokeWidth="1"
          />
        );
      })}
    </svg>
  );
}

/** Immediate drag entry attached to a repo row's grip handle. */
interface DragHandleProps {
  onPointerDown: (event: ReactPointerEvent) => void;
}

/** The repo row itself: merged folder/reorder-grip button, label, hover
 *  actions (new session / remove) and the thread count chip. Right-click
 *  bubbles to the workspace context menu via `onContextMenu`. */
function RepoHeaderRow({
  repo,
  expanded,
  isDragging,
  dragHandleProps,
  hasHoverActions,
  dragDownPos,
  onToggleOpen,
  onNewSession,
  onRemove,
  onContextMenu,
}: {
  repo: AiChatRepo;
  expanded: boolean;
  isDragging: boolean;
  dragHandleProps: DragHandleProps | null;
  hasHoverActions: boolean;
  /** Pointer-down position on the merged folder/grip button: a press that
   *  travels past the threshold is a reorder drag, so its trailing click must
   *  not toggle the row. */
  dragDownPos: { current: { x: number; y: number } | null };
  onToggleOpen: () => void;
  onNewSession?: (id: string) => void;
  onRemove?: (id: string) => void;
  onContextMenu?: (event: ReactMouseEvent<HTMLElement>) => void;
}) {
  const { t } = useTranslation();
  const Icon = expanded ? FolderOpen : FolderSymlink;
  const collapseLabel = expanded ? t("chat.collapseWorkspace") : t("chat.expandWorkspace");
  // The workspace row passes through the run state of all its sessions
  // (worktree child workspaces included): any streaming thread shows the same
  // breathing dot in front; when all are in backoff retry it drops to a static dot.
  const { running, retrying } = aggregateRunState(repo);
  // With the engine filter active the count shows "matching / total"; workspaces
  // without matching sessions are dimmed but not hidden (still right-clickable,
  // can still start a new chat). The run-state dot still aggregates all sessions,
  // so running sessions that were filtered out are not missed.
  const { hidden } = useSessionEngineFilterView();
  const filtering = hidden.length > 0;
  const matched = filtering
    ? repo.threads.filter((thread) => threadMatchesEngines(thread, hidden)).length
    : repo.threads.length;
  const dimmed = filtering && !hasEngineMatch(repo, hidden);
  return (
    <div
      onContextMenu={onContextMenu}
      className="group flex w-full cursor-pointer items-center gap-2 rounded-2lg p-2 transition-colors duration-150 ease hover:bg-background-secondary-hover"
    >
      <button
        type="button"
        aria-label={collapseLabel}
        title={dragHandleProps ? t("chat.dragToReorder") : collapseLabel}
        onPointerDown={(event) => {
          if (!dragHandleProps) return;
          event.stopPropagation();
          dragDownPos.current = { x: event.clientX, y: event.clientY };
          dragHandleProps.onPointerDown(event);
        }}
        onClick={(event) => {
          event.stopPropagation();
          if (dragDownPos.current) {
            const dx = Math.abs(event.clientX - dragDownPos.current.x);
            const dy = Math.abs(event.clientY - dragDownPos.current.y);
            dragDownPos.current = null;
            if (dx + dy > 4) return;
          }
          onToggleOpen();
        }}
        className={cx(
          "relative -m-0.5 size-6 shrink-0 cursor-pointer rounded-md transition-colors duration-150 hover:bg-background-tertiary-hover/55",
          dragHandleProps && "group-hover:cursor-grab",
          isDragging && "cursor-grabbing",
        )}
      >
        {/* One slot, two affordances: the repo's GitHub owner avatar when its
            origin remote has one (else the folder glyph); on row hover it
            fades out and the reorder grip fades in (when reorder is
            enabled). Plain click toggles collapse; press-and-move drags. */}
        <span
          className={cx(
            "absolute inset-0 flex items-center justify-center transition-opacity duration-150",
            dimmed && "opacity-50",
            dragHandleProps && "group-hover:opacity-0",
          )}
          aria-hidden
        >
          <WorkspaceAvatar
            path={repo.path}
            fallback={<Icon className="size-4 text-foreground-icon-secondary" />}
          />
        </span>
        {dragHandleProps && (
          <span
            className="absolute inset-0 flex items-center justify-center opacity-0 transition-opacity duration-150 group-hover:opacity-100"
            aria-hidden
          >
            <Menu className="size-4 text-foreground-icon-secondary group-hover:text-foreground-icon-primary" />
          </span>
        )}
      </button>
      {/* Row body toggles as its own button, keeping the folder/drag handle
          and hover actions as sibling controls instead of nested ones. */}
      <button
        type="button"
        aria-expanded={expanded}
        onClick={onToggleOpen}
        className="flex min-w-0 flex-1 cursor-pointer items-center text-left"
      >
        <ThreadStatusDot streaming={running} retrying={retrying} unseen={false} />
        <span
          title={repo.originalLabel}
          className={cx(
            "truncate text-body-2-medium whitespace-nowrap text-text-secondary",
            running && "ml-1.5",
            dimmed && "opacity-50",
          )}
        >
          {repo.label}
        </span>
        {repo.pinned && (
          <>
            <Pin className="ml-1 size-3 shrink-0 text-foreground-icon-secondary" aria-hidden />
            {/* The glyph is decorative; screen readers hear the state as part
                of the row button's name. */}
            <span className="sr-only">{t("chat.workspacePinned")}</span>
          </>
        )}
      </button>
      {hasHoverActions && (
        <span className="ml-auto hidden shrink-0 items-center gap-1.5 group-hover:inline-flex">
          {repo.id && onNewSession && (
            <button
              type="button"
              aria-label={t("chat.newSession")}
              title={t("chat.newSession")}
              onClick={(event) => {
                event.stopPropagation();
                onNewSession(repo.id!);
              }}
              className="cursor-pointer text-foreground-icon-secondary hover:text-foreground-icon-primary"
            >
              <Plus className="size-4" aria-hidden />
            </button>
          )}
          {repo.id && onRemove && (
            <button
              type="button"
              aria-label={t("chat.removeWorkspace")}
              title={t("chat.removeWorkspace")}
              onClick={(event) => {
                event.stopPropagation();
                onRemove(repo.id!);
              }}
              className="cursor-pointer text-foreground-icon-secondary hover:text-foreground-icon-primary"
            >
              <X className="size-4" aria-hidden />
            </button>
          )}
        </span>
      )}
      <span
        className={cx(
          "text-caption-2-medium text-text-tertiary tabular-nums",
          hasHoverActions ? "group-hover:hidden" : "ml-auto",
        )}
      >
        {matched}
        {filtering && <span className="opacity-60">/{repo.threads.length}</span>}
      </span>
    </div>
  );
}

/** A worktree child row: branch icon + branch label + optional PR badge;
 *  click toggles its own thread list, right-click opens the workspace menu
 *  (which renders worktree entries for it). */
function WorktreeChildRow({
  repo,
  expanded,
  active,
  onToggleOpen,
  onNewSession,
  onContextMenu,
}: {
  repo: AiChatRepo;
  expanded: boolean;
  /** This worktree owns the active session. */
  active: boolean;
  onToggleOpen: () => void;
  /** Per-row + button: start a new chat in this worktree workspace. */
  onNewSession?: (workspaceId: string) => void;
  onContextMenu?: (event: ReactMouseEvent<HTMLElement>) => void;
}) {
  const { t } = useTranslation();
  const missing = useWorktreeStore((s) =>
    repo.path ? s.missingPaths[repo.path] === true : false,
  );
  // When collapsed, aggregate thread run state onto this row (when expanded each
  // thread row carries its own dot): any streaming thread shows the breathing
  // dot; when all streaming threads are in backoff retry it drops to a static
  // dot, the same `sidebar-thread-status` visual language as session rows / tabs.
  // Sessions of deeper worktree children are counted too.
  const { running, retrying } = aggregateRunState(repo);
  const { hidden } = useSessionEngineFilterView();
  const dimmed = hidden.length > 0 && !hasEngineMatch(repo, hidden);
  return (
    <div
      onContextMenu={onContextMenu}
      className={cx(
        "group flex w-full cursor-pointer items-center gap-1 rounded-2lg py-[5px] pr-2 pl-4 transition-colors duration-150 ease",
        active ? "bg-background-secondary-hover" : "hover:bg-background-secondary-hover",
      )}
    >
      <button
        type="button"
        aria-expanded={expanded}
        aria-label={repo.worktree?.branch}
        title={repo.originalLabel}
        onClick={onToggleOpen}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left"
      >
        <ChevronRight
          aria-hidden
          className={cx(
            "size-3.5 shrink-0 text-foreground-icon-secondary transition-transform duration-150",
            expanded && "rotate-90",
          )}
        />
        <GitBranch aria-hidden className="size-3.5 shrink-0 text-foreground-icon-tertiary" />
        {!expanded && running && (
          <ThreadStatusDot streaming retrying={retrying} unseen={false} />
        )}
        <span
          className={cx(
            "min-w-0 flex-1 truncate text-body-2-medium text-text-secondary",
            dimmed && "opacity-50",
          )}
        >
          {repo.label}
        </span>
      </button>
      {/* Chips are siblings of the toggle button, not children. Order stays
          label → PR# → directory missing. */}
      {repo.worktree?.prNumber != null && (
        <span className="shrink-0 rounded-sm bg-status-purple-background px-1 py-px text-caption-2-medium text-status-purple-text">
          {t("worktree.prBadge", { number: repo.worktree.prNumber })}
        </span>
      )}
      {missing && (
        <span
          className="shrink-0 rounded-sm bg-status-rose-background px-1 py-px text-caption-2-medium text-status-rose-text"
          title={t("worktree.missingDirectoryHint")}
        >
          {t("worktree.missingDirectory")}
        </span>
      )}
      {repo.id && onNewSession && (
        <button
          type="button"
          aria-label={t("chat.newSession")}
          title={t("chat.newSession")}
          onClick={(event) => {
            event.stopPropagation();
            onNewSession(repo.id!);
          }}
          className="hidden shrink-0 cursor-pointer items-center text-foreground-icon-secondary group-hover:inline-flex hover:text-foreground-icon-primary"
        >
          <Plus className="size-4" aria-hidden />
        </button>
      )}
    </div>
  );
}

/** "WORKTREES · n" group: the child workspace list inside the parent
 *  workspace's expanded area, plus progress rows for creations in flight. The
 *  group's collapsed state and each child row's expanded state are persisted
 *  (the latter reuses the sidebar's expanded set); both levels expand/collapse
 *  through `SidebarDisclosure`'s height animation (no more conditional render
 *  that pops in). Not rendered when there are no worktrees and no creation in
 *  flight; the first create entry lives in the context menu. */
function WorktreeGroup({
  parent,
  activeThreadId,
  isRepoExpanded,
  onToggleRepo,
  onThreadSelect,
  onThreadAction,
  onThreadContextMenu,
  onRepoContextMenu,
  onNewWorktree,
  onNewSession,
}: {
  parent: AiChatRepo;
  activeThreadId?: string;
  isRepoExpanded: (repo: AiChatRepo) => boolean;
  onToggleRepo: (repo: AiChatRepo) => void;
  onThreadSelect?: (id: string) => void;
  onThreadAction?: (id: string, action: ThreadAction) => void;
  onThreadContextMenu?: (event: ReactMouseEvent<HTMLElement>, id: string) => void;
  onRepoContextMenu?: (event: ReactMouseEvent<HTMLElement>, workspaceId: string) => void;
  onNewWorktree?: (workspaceId: string) => void;
  /** Per-worktree + button: start a new chat in that worktree workspace. */
  onNewSession?: (workspaceId: string) => void;
}) {
  const { t } = useTranslation();
  const children = parent.worktrees ?? [];
  const parentId = parent.id;
  // Select the raw array (stable reference) and filter in useMemo: a selector
  // returning a fresh array makes zustand's getSnapshot cache check report an
  // infinite loop.
  const allPending = useWorktreeStore((s) => s.pending);
  const pending = useMemo(
    () => allPending.filter((p) => p.parentWorkspaceId === parentId),
    [allPending, parentId],
  );
  const collapsed = useWorktreeStore((s) => (parentId ? s.collapsedGroups[parentId] === true : false));
  const toggleGroupCollapsed = useWorktreeStore((s) => s.toggleGroupCollapsed);

  // Sample the worktree list once for locked / prunable state (used to disable
  // Delete in the context menu and for the child row's "directory missing" badge).
  const childPathsKey = children.map((c) => c.path ?? "").join("|");
  useEffect(() => {
    if (collapsed) return;
    if (parent.path) {
      void ipc
        .gitWorktreeList(parent.path)
        .then((list) => {
          const locked: Record<string, string> = {};
          const missing: Record<string, true> = {};
          for (const w of list) {
            if (w.locked) locked[w.path] = w.lockReason ?? "";
            if (w.prunable && !w.isMain) missing[w.path] = true;
          }
          useWorktreeStore.getState().setGitStates(locked, missing);
        })
        .catch(() => undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- path string stands in for the array reference
  }, [childPathsKey, collapsed, parent.path]);

  if (children.length === 0 && pending.length === 0) return null;
  return (
    <div className="flex w-full flex-col gap-0.5 pt-0.5">
      <div className="group flex w-full items-center gap-1 rounded-2lg py-[5px] pr-2 pl-2">
        <button
          type="button"
          aria-expanded={!collapsed}
          onClick={() => parentId && toggleGroupCollapsed(parentId)}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-1 text-left"
        >
          <ChevronRight
            aria-hidden
            className={cx(
              "size-3 shrink-0 text-foreground-icon-secondary transition-transform duration-150",
              !collapsed && "rotate-90",
            )}
          />
          <span className="min-w-0 flex-1 truncate text-caption-1-medium text-text-tertiary">
            {t("worktree.groupLabel", { count: children.length })}
          </span>
        </button>
        {parentId && onNewWorktree && (
          <button
            type="button"
            aria-label={t("worktree.newWorktree")}
            title={t("worktree.newWorktree")}
            onClick={() => onNewWorktree(parentId)}
            className="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-md text-foreground-icon-secondary transition-colors duration-150 hover:bg-background-tertiary-hover/55 hover:text-foreground-icon-primary"
          >
            <Plus aria-hidden className="size-3.5" />
          </button>
        )}
      </div>
      <SidebarDisclosure expanded={!collapsed}>
        <div className="flex w-full flex-col gap-0.5">
          {pending.map((p) => (
            <WorktreeProgressRow key={p.creationId} pending={p} />
          ))}
          {children.map((child) => {
            const expanded = isRepoExpanded(child);
            return (
              <div key={child.id ?? child.label} className="flex w-full flex-col">
                <WorktreeChildRow
                  repo={child}
                  expanded={expanded}
                  active={child.threads.some((th) => th.id === activeThreadId)}
                  onToggleOpen={() => onToggleRepo(child)}
                  onNewSession={onNewSession}
                  onContextMenu={
                    onRepoContextMenu && child.id
                      ? (event) => onRepoContextMenu(event, child.id!)
                      : undefined
                  }
                />
                <div className="ml-4">
                  <RepoThreadList
                    expanded={expanded}
                    threads={child.threads}
                    threadLimit={child.threadLimit}
                    activeThreadId={activeThreadId}
                    onThreadSelect={onThreadSelect}
                    onThreadAction={onThreadAction}
                    onThreadContextMenu={onThreadContextMenu}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </SidebarDisclosure>
    </div>
  );
}

/** Sidebar disclosure close animation length. Content unmounts when it ends,
 *  so the next expand remounts thread pagination at page 0. */
const SIDEBAR_COLLAPSE_MS = 300;

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined"
    && typeof window.matchMedia === "function"
    && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Height disclosure shared by the sidebar's expandable regions (repo thread
 *  lists, the WORKTREES group, workspace groups): the grid track goes
 *  1fr ⇄ 0fr so the region's real box grows and shrinks and the rows below
 *  are pushed smoothly. Content stays mounted until the close animation ends
 *  (instant unmount pops; unmount + opacity fade leaves a compositor ghost),
 *  then drops out of the DOM and the a11y tree. Reduced motion cuts straight
 *  to the end.
 *
 *  `keepMounted` is for regions whose rows must keep their DOM identity —
 *  workspace groups (their row avatars re-decode and flash the folder glyph
 *  when a remount recreates the `<img>`): once shown, the closed rows stay in
 *  the DOM behind `inert` + `aria-hidden`. A group that starts collapsed is
 *  still mounted lazily on its first expand, so never-seen rows cost nothing
 *  at startup. */
export function SidebarDisclosure({
  expanded,
  keepMounted = false,
  children,
}: {
  expanded: boolean;
  keepMounted?: boolean;
  children: ReactNode;
}) {
  const [mounted, setMounted] = useState(expanded);
  useLayoutEffect(() => {
    if (expanded) {
      setMounted(true);
      return;
    }
    // keepMounted only protects rows that have already been shown; it never
    // force-mounts a group the user has not expanded yet.
    if (keepMounted) return;
    if (prefersReducedMotion()) {
      setMounted(false);
      return;
    }
    const timeout = window.setTimeout(() => setMounted(false), SIDEBAR_COLLAPSE_MS);
    return () => window.clearTimeout(timeout);
  }, [expanded, keepMounted]);

  return (
    <div
      aria-hidden={!expanded}
      {...(!expanded ? { inert: "" } : {})}
      className={cx(
        "grid transition-[grid-template-rows] duration-300 ease-in-out motion-reduce:transition-none",
        expanded ? "grid-rows-[1fr]" : "grid-rows-[0fr]",
      )}
    >
      {/* Keep the sticky arrow tied to the sidebar scroller. With overflow-clip,
          the grid item also needs min-w-0 so long titles can't widen the group. */}
      <div className="min-h-0 min-w-0 overflow-clip">{mounted ? children : null}</div>
    </div>
  );
}

/** The collapsible thread area under a repo row, animated by
 *  `SidebarDisclosure` (height clips shut, no opacity fade). */
function RepoThreadList({
  expanded,
  threads,
  threadLimit,
  activeThreadId,
  onThreadSelect,
  onThreadAction,
  onThreadContextMenu,
  trailing,
}: {
  expanded: boolean;
  threads: AiChatThread[];
  threadLimit?: number;
  activeThreadId?: string;
  onThreadSelect?: (id: string) => void;
  onThreadAction?: (id: string, action: ThreadAction) => void;
  onThreadContextMenu?: (event: ReactMouseEvent<HTMLElement>, id: string) => void;
  /** Rendered after the thread rows inside the same collapse animation (the
   *  parent repo's WORKTREES group), so it folds away with the threads. */
  trailing?: ReactNode;
}) {
  return (
    <SidebarDisclosure expanded={expanded}>
      <PagedThreadList
        expanded={expanded}
        threads={threads}
        threadLimit={threadLimit}
        activeThreadId={activeThreadId}
        onThreadSelect={onThreadSelect}
        onThreadAction={onThreadAction}
        onThreadContextMenu={onThreadContextMenu}
      />
      {trailing}
    </SidebarDisclosure>
  );
}

/** One engine group of a workspace: `total` matching sessions, of which the
 *  current page shows `visibleThreads`. */
interface PagedEngineGroup {
  engine: string;
  total: number;
  visibleThreads: AiChatThread[];
  hiddenCount: number;
}

/** "Grouped by engine" view: all matching sessions of a workspace are first
 *  split by engine into collapsible groups, then paginated within each group
 *  (threadLimit per group; "Show more" widens every group at once), so older
 *  engines' groups are not pushed off the first page by newer ones. Group
 *  headers reuse the worktree child row's chevron style; sessions inside carry
 *  their own tree lines. Collapsed state is in memory only: reopening a
 *  collapsed workspace expands everything again. */
function EngineThreadGroups({
  groups,
  renderThread,
}: {
  groups: PagedEngineGroup[];
  renderThread: (thread: AiChatThread, inGroup: boolean) => ReactNode;
}) {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const toggle = (engine: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(engine)) next.delete(engine);
      else next.add(engine);
      return next;
    });
  return (
    <>
      {groups.map(({ engine, total, visibleThreads: items }) => {
        const open = !collapsed.has(engine);
        return (
          <div key={engine} className="flex w-full flex-col">
            <button
              type="button"
              aria-expanded={open}
              onClick={() => toggle(engine)}
              className="ml-7 flex w-[calc(100%-1.75rem)] cursor-pointer items-center gap-1.5 rounded-2lg py-[5px] pr-2 pl-2 text-left transition-colors duration-150 ease hover:bg-background-secondary-hover"
            >
              <ChevronRight
                aria-hidden
                className={cx(
                  "size-3.5 shrink-0 text-foreground-icon-secondary transition-transform duration-150",
                  open && "rotate-90",
                )}
              />
              {engine && (
                <EngineIcon
                  engine={engine}
                  size={12}
                  className="size-3 shrink-0 text-foreground-icon-secondary"
                />
              )}
              <span className="min-w-0 flex-1 truncate text-caption-1-medium text-text-tertiary">
                {engineDisplayName(engine)}
              </span>
              <span className="text-caption-2-medium text-text-tertiary">
                {total}
              </span>
            </button>
            <SidebarDisclosure expanded={open}>
              <div className="relative ml-4 flex flex-col gap-0.5 pt-0.5">
                <TreeConnector count={items.length} />
                {items.map((thread) => renderThread(thread, true))}
              </div>
            </SidebarDisclosure>
          </div>
        );
      })}
    </>
  );
}

/** Paged thread rows with the tree connector and the show-more/fewer
 *  pagination buttons. The parent keeps this instance mounted throughout
 *  the close animation, then unmounts it; the next expand therefore starts
 *  at page 0 without changing page or connector height mid-collapse. */
function PagedThreadList({
  expanded,
  threads,
  threadLimit,
  activeThreadId,
  onThreadSelect,
  onThreadAction,
  onThreadContextMenu,
}: {
  expanded: boolean;
  threads: AiChatThread[];
  threadLimit?: number;
  activeThreadId?: string;
  onThreadSelect?: (id: string) => void;
  onThreadAction?: (id: string, action: ThreadAction) => void;
  onThreadContextMenu?: (event: ReactMouseEvent<HTMLElement>, id: string) => void;
}) {

  const { t } = useTranslation();
  // Pagination: 0 = initial limit, 1 = +50, 2 = all. The component stays mounted
  // until the collapse animation ends, and remounting on reopen starts from
  // page 0; a quick reopen during the animation adjusts directly during render
  // (React's recommended adjust-state-during-render pattern; an effect would
  // flash the old page for one frame).
  const [page, setPage] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  const collapseLoaded = () => {
    restoreFocus.current = true;
    setPage(0);
  };
  useLayoutEffect(() => {
    if (page !== 0 || !restoreFocus.current) return;
    restoreFocus.current = false;
    // The rail disappears with the extra rows. Keep keyboard users on the
    // same list and bring its compact version back into the scroll viewport.
    moreRef.current?.focus({ preventScroll: true });
    listRef.current?.scrollIntoView({ block: "nearest", behavior: "instant" });
  }, [page]);
  const [prevExpanded, setPrevExpanded] = useState(expanded);
  if (prevExpanded !== expanded) {
    setPrevExpanded(expanded);
    if (expanded) setPage(0);
  }
  const { hidden, grouped } = useSessionEngineFilterView();
  const filtering = hidden.length > 0;
  // Changing the filter restarts from the first page, so "No sessions match the
  // filter" doesn't sit next to a leftover "Collapse".
  const [prevHidden, setPrevHidden] = useState(hidden);
  if (prevHidden !== hidden) {
    setPrevHidden(hidden);
    setPage(0);
  }
  // Keep the currently open session even if it is outside the filter, so the
  // selected item doesn't vanish.
  const shownThreads = useMemo(
    () =>
      filtering
        ? threads.filter(
            (thread) =>
              threadMatchesEngines(thread, hidden) ||
              (thread.id !== undefined && thread.id === activeThreadId),
          )
        : threads,
    [threads, hidden, filtering, activeThreadId],
  );
  const engineGroups = useMemo(
    () => (grouped ? groupThreadsByEngine(shownThreads) : []),
    [grouped, shownThreads],
  );
  const groups: PagedEngineGroup[] = engineGroups.map(({ engine, threads: items }) => ({
    engine,
    total: items.length,
    ...paginateThreads(items, threadLimit, page),
  }));
  const { visibleThreads, hiddenCount } = grouped
    ? {
        visibleThreads: [],
        hiddenCount: groups.reduce((sum, group) => sum + group.hiddenCount, 0),
      }
    : paginateThreads(shownThreads, threadLimit, page);
  // The full-height collapse rail owns the left 28px. Pagination and engine
  // headers start after it, so their padded edges remain independently clickable.
  const pageButtonClasses =
    "ml-7 flex w-[calc(100%-1.75rem)] cursor-pointer items-center rounded-2lg py-[5px] pr-2 pl-2 text-caption-1-medium text-text-tertiary transition-colors duration-150 ease hover:bg-background-secondary-hover hover:text-text-secondary";
  const renderThread = (thread: AiChatThread, inGroup = false) => (
    <ThreadItem
      key={thread.id ?? thread.label}
      {...thread}
      // The group header already shows the engine icon; rows inside don't repeat it.
      engine={inGroup ? undefined : thread.engine}
      filteredOut={filtering && !threadMatchesEngines(thread, hidden)}
      isSelected={thread.id ? thread.id === activeThreadId : thread.isSelected}
      onSelect={onThreadSelect}
      onAction={onThreadAction}
      onContextMenu={onThreadContextMenu}
    />
  );
  return (
    <div ref={listRef} className="relative flex w-full flex-col gap-0.5 pt-0.5">
      {page > 0 && (
        <button
          type="button"
          aria-label={t("chat.collapseLoadedSessions")}
          title={t("chat.collapseLoadedSessions")}
          onClick={collapseLoaded}
          className="absolute inset-y-0 left-0 z-10 flex w-7 cursor-pointer items-start rounded-md text-foreground-icon-secondary transition-colors duration-150 hover:bg-background-secondary-hover hover:text-foreground-icon-primary focus-visible:bg-background-secondary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring motion-reduce:transition-none"
        >
          <span className="sticky top-1 flex h-7 w-full items-center justify-center">
            <ChevronUp className="size-3" aria-hidden />
          </span>
        </button>
      )}
      {filtering && shownThreads.length === 0 && threads.length > 0 ? (
        <span className="py-[5px] pr-2 pl-9 text-caption-1-medium text-text-tertiary">
          {t("chat.engineFilterNoMatch")}
        </span>
      ) : grouped ? (
        <EngineThreadGroups groups={groups} renderThread={renderThread} />
      ) : (
        <>
          <TreeConnector count={visibleThreads.length} />
          {visibleThreads.map((thread) => renderThread(thread))}
        </>
      )}
      {hiddenCount > 0 ? (
        <button
          ref={moreRef}
          type="button"
          onClick={() => setPage((value) => value + 1)}
          className={pageButtonClasses}
        >
          <span className="truncate">{t("chat.showMoreSessions")}</span>
        </button>
      ) : null}
      {page > 0 ? (
        <button
          type="button"
          onClick={collapseLoaded}
          className={pageButtonClasses}
        >
          {t("chat.showFewerSessions")}
        </button>
      ) : null}
    </div>
  );
}

/** Expandable repo folder: clicking the row (or the folder icon) toggles the
 *  thread list; row hover reveals per-row actions — new session, drag
 *  handle (press to reorder, no long-press), remove. */
export function RepoItem({
  repo,
  open,
  onToggleOpen,
  activeThreadId,
  onThreadSelect,
  onThreadAction,
  onThreadContextMenu,
  onRemove,
  onNewSession,
  onContextMenu,
  onRepoContextMenu,
  onNewWorktree,
  isRepoExpanded,
  onToggleRepo,
  isDragging = false,
  dragHandleProps = null,
}: {
  repo: AiChatRepo;
  /** Expanded state, owned by the sidebar so it can persist across restarts. */
  open: boolean;
  onToggleOpen?: () => void;
  activeThreadId?: string;
  onThreadSelect?: (id: string) => void;
  onThreadAction?: (id: string, action: ThreadAction) => void;
  /** Right-click on a thread row: opens the thread context menu. */
  onThreadContextMenu?: (event: ReactMouseEvent<HTMLElement>, id: string) => void;
  onRemove?: (id: string) => void;
  /** Per-row + button: start a new chat in this workspace. */
  onNewSession?: (id: string) => void;
  /** Right-click on the repo header row: opens the workspace menu. */
  onContextMenu?: (event: ReactMouseEvent<HTMLElement>) => void;
  /** Right-click on a worktree child row: same menu, worktree entries. */
  onRepoContextMenu?: (event: ReactMouseEvent<HTMLElement>, workspaceId: string) => void;
  /** WORKTREES group + button: open the create dialog for this repo. */
  onNewWorktree?: (workspaceId: string) => void;
  /** Expansion state accessors for worktree child rows (sidebar-owned). */
  isRepoExpanded?: (repo: AiChatRepo) => boolean;
  onToggleRepo?: (repo: AiChatRepo) => void;
  /** Drag-handle reorder in progress for this row. */
  isDragging?: boolean;
  /** Immediate drag entry attached to the row's grip handle. */
  dragHandleProps?: DragHandleProps | null;
}) {
  const dragDownPos = useRef<{ x: number; y: number } | null>(null);
  const expanded = open;
  const toggleOpen = useCallback(() => onToggleOpen?.(), [onToggleOpen]);
  const hasHoverActions = Boolean(
    (repo.id && onNewSession) || dragHandleProps || (repo.id && onRemove),
  );

  return (
    <div className="flex w-full flex-col">
      <RepoHeaderRow
        repo={repo}
        expanded={expanded}
        isDragging={isDragging}
        dragHandleProps={dragHandleProps}
        hasHoverActions={hasHoverActions}
        dragDownPos={dragDownPos}
        onToggleOpen={toggleOpen}
        onNewSession={onNewSession}
        onRemove={onRemove}
        onContextMenu={onContextMenu}
      />
      <RepoThreadList
        expanded={expanded}
        threads={repo.threads}
        threadLimit={repo.threadLimit}
        activeThreadId={activeThreadId}
        onThreadSelect={onThreadSelect}
        onThreadAction={onThreadAction}
        onThreadContextMenu={onThreadContextMenu}
        trailing={
          isRepoExpanded && onToggleRepo ? (
            <WorktreeGroup
              parent={repo}
              activeThreadId={activeThreadId}
              isRepoExpanded={isRepoExpanded}
              onToggleRepo={onToggleRepo}
              onThreadSelect={onThreadSelect}
              onThreadAction={onThreadAction}
              onThreadContextMenu={onThreadContextMenu}
              onRepoContextMenu={onRepoContextMenu}
              onNewWorktree={onNewWorktree}
              onNewSession={onNewSession}
            />
          ) : undefined
        }
      />
    </div>
  );
}
