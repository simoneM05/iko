import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { ChatList } from "./ChatList";
import { useNewWorktree } from "@thock/chat/features/chat/new-worktree";
import type { WorktreeActions } from "./WorktreeStats";
import { ChosenBar, useLeaveOnEscape } from "./choosing";
import { sidebarListKey } from "./list-keys";
import type { CloneSource } from "./clone-source";
import { useCloning } from "./cloning";
import { CloningRow } from "./CloningRow";
import { NewThread } from "./NewThread";
import { ProjectField, ProjectList, ScopeSwitch } from "./ScopeRow";
import { chatsInScope, foundPlace, scopedRepo, withFound } from "./scope";
import { useBranches } from "./use-branches";
import { useTranslation } from "react-i18next";
import type { AiChatRepoSection, ThreadAction } from "@thock/chat/components/application/ai-chat/sidebar-types";
import {
  ThreadContextMenu,
  type ThreadMenuState,
} from "@thock/chat/components/application/ai-chat/thread-context-menu";
import {
  WorkspaceContextMenu,
  type WorkspaceMenuState,
} from "@thock/chat/components/application/ai-chat/workspace-context-menu";
import { listWorktree, talkInWorktree } from "@thock/chat/features/chat/worktree-chats";
import { useWorktreeStore } from "@thock/git/features/worktree/store";
import { WorktreeProgressRow } from "@thock/git/features/worktree/WorktreeProgressRow";
import { errorText } from "@thock/ipc/errors";
import { refreshWorktrees, useLooking } from "@thock/workbench/looking";
import type { ProjectPlace } from "@thock/workbench/project-places";
import { reportActionError } from "@thock/workbench/session";
import { chatState } from "@thock/chat/features/chat/sidebar-order";
import type { OpenMode } from "@thock/chat/features/chat/split/store";
import { kx } from "@thock/ui/kit/primitives";
import { setUiPref, useUiPrefs } from "@thock/ui/kit/ui-prefs";
import { useChatSelection } from "@thock/workbench/features/select/selection";

export interface ProjectSidebarProps {
  sections: AiChatRepoSection[];
  /** With the worktrees Kitsubi does not list: the projects show them too. */
  places?: readonly ProjectPlace[];
  activeThreadId: string | null;
  /** Thread ids with a pending permission request or question. */
  waitingIds: ReadonlySet<string>;
  /** `mode` from the click (#83): plain = in place, Ctrl/middle = new tab, Ctrl+Alt = beside. */
  onThreadSelect: (id: string, mode?: OpenMode) => void;
  onThreadAction: (id: string, action: ThreadAction) => void;
  onCopyThreadId: (id: string) => void;
  /** The project of the chat on screen. */
  here?: string;
  /** "New thread" asks in which project. */
  asking: boolean;
  onStopAsking: () => void;
  /** A new chat, or the question above; same as the shortcut. */
  onNew: () => void;
  /** A repository becomes a project, once it is copied here. */
  onClone: (source: CloneSource) => void;
  onNewInProject: (workspaceId: string) => void;
  /** Asks where a new project comes from. */
  onAddProject: () => void;
  onSetProjectAlias: (workspaceId: string) => void;
  onSetProjectArchived: (workspaceId: string, archived: boolean) => void;
  onSetProjectPinned: (workspaceId: string, pinned: boolean) => void;
  onNewWorktree: (workspaceId: string) => void;
  onDeleteWorktree: (workspaceId: string) => void;
  /** What the worktree of a chat offers, from its row. */
  worktreeActions?: WorktreeActions;
  /** The projects listed, in the order the user gave them. */
  onReorderProjects?: (orderedIds: string[]) => void;
}

/** What a project list without places shows. */
const NO_PLACES: readonly ProjectPlace[] = [];
const failed = (error: unknown) => reportActionError(errorText(error));

/**
 * The column of the panel on the left: whose chats these are, "New thread",
 * the chats by day. The projects, to go into one, are listed in the place of
 * the chats. Data and actions come from
 * useChatSidebar; this component only draws them.
 */
export function ProjectSidebar({ places = NO_PLACES, ...props }: ProjectSidebarProps) {
  const { t } = useTranslation();
  const { sidebarScope, projectOrder } = useUiPrefs();
  const branches = useBranches(props.sections);
  const nav = useRef<HTMLElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  useLeaveOnEscape(nav);
  const startChoosing = useChatSelection((s) => s.start);
  const [threadMenu, setThreadMenu] = useState<ThreadMenuState | null>(null);
  const [projectMenu, setProjectMenu] = useState<WorkspaceMenuState | null>(null);
  /** The projects are listed, to go into one. */
  const [asking, setAsking] = useState(false);
  const [query, setQuery] = useState("");
  const ask = (next: boolean) => {
    setQuery("");
    setAsking(next);
    // Someone may have made a worktree since.
    if (next) for (const { path, worktree } of places) if (!worktree) void refreshWorktrees(path);
  };
  const giveUp = () => {
    ask(false);
    // Back where it was opened from, once that button is there again.
    requestAnimationFrame(() => nav.current?.querySelector<HTMLElement>("[data-scope]")?.focus({ preventScroll: true }));
  };
  // In braces: new browsers return a promise, which React would call as a cleanup.
  useEffect(() => {
    scroller.current?.scrollTo?.({ top: 0 });
  }, [asking, sidebarScope]);

  // "New thread" takes the place of the list of projects to go into.
  useEffect(() => {
    if (props.asking) setAsking(false);
  }, [props.asking]);

  const projects = useMemo(() => props.sections.flatMap((section) => section.repos), [props.sections]);
  const listed = useMemo(() => withFound(props.sections, places), [props.sections, places]);
  const { all: cloning, drop: dropClone } = useCloning();
  const pending = useWorktreeStore((s) => s.pending);
  // One made for a chat not sent yet says so in its own field.
  const forChats = useNewWorktree((s) => s.making);
  const making = pending.filter(({ creationId }) => !Object.values(forChats).includes(creationId));
  const inside = scopedRepo(props.sections, sidebarScope)?.repo.id ?? "";
  const startIn = (workspaceId: string) => {
    ask(false);
    const found = foundPlace(places, workspaceId);
    if (found) {
      if (inside) setUiPref("sidebarScope", "");
      talkInWorktree(found.project, found).catch(failed);
      return;
    }
    // Inside another project the new chat would not be in the list.
    if (inside) setUiPref("sidebarScope", workspaceId);
    props.onNewInProject(workspaceId);
  };

  const onListKeyDown = useCallback((event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (sidebarListKey(event.currentTarget, event.target as HTMLElement, event.key)) event.preventDefault();
  }, []);
  const openThreadMenu = (e: MouseEvent, threadId: string) => {
    e.preventDefault();
    setThreadMenu({ x: e.clientX, y: e.clientY, threadId });
  };
  const openProjectMenu = (e: MouseEvent, workspaceId: string) => {
    e.preventDefault();
    setProjectMenu({ x: e.clientX, y: e.clientY, workspaceId, archived: false });
  };

  return (
    <nav
      ref={nav}
      aria-label={t("shell.projects")}
      className="flex h-full min-h-0 flex-col px-2 pt-2"
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !asking || e.nativeEvent.isComposing) return;
        // Not the panel's: this closes only the question.
        e.preventDefault();
        giveUp();
      }}
    >
      {projects.length > 0 && (
        <ScopeSwitch
          sections={props.sections}
          scope={sidebarScope}
          open={asking}
          onToggle={() => (asking ? giveUp() : ask(true))}
          onAddProject={props.onAddProject}
          onProjectMenu={openProjectMenu}
        />
      )}
      {asking ? (
        <ProjectField query={query} onQuery={setQuery} list={scroller} onClose={giveUp} />
      ) : (
        <NewThread
          projects={projects}
          here={props.here}
          asking={props.asking}
          onNew={props.onNew}
          onPick={(id) => {
            props.onStopAsking();
            props.onNewInProject(id);
          }}
          onAdd={() => {
            props.onStopAsking();
            props.onAddProject();
          }}
          onClose={props.onStopAsking}
        />
      )}

      {cloning.map((one) => (
        <CloningRow
          key={one.id}
          one={one}
          onRetry={() => {
            dropClone(one.id);
            props.onClone(one.source);
          }}
        />
      ))}
      {making.map((pending) => <WorktreeProgressRow key={pending.creationId} pending={pending} />)}
      <div
        ref={scroller}
        data-chat-scroller
        className={kx("mt-1.5 min-h-0 flex-1 overflow-y-auto pb-6 transition-opacity duration-(--k-dur-slow) [mask-image:linear-gradient(to_top,transparent,#000_24px)]", props.asking && "opacity-40")}
        onKeyDown={asking ? undefined : onListKeyDown}
      >
        {asking ? (
          <ProjectList
            sections={listed}
            waitingIds={props.waitingIds}
            query={query}
            chosen={inside}
            scroller={scroller}
            onChoose={(scope) => {
              const found = foundPlace(places, scope);
              if (found) listWorktree(found.project, found).then(({ id }) => setUiPref("sidebarScope", id), failed);
              else setUiPref("sidebarScope", scope);
              giveUp();
            }}
            onNew={startIn}
            onAdd={() => {
              ask(false);
              props.onAddProject();
            }}
            onProjectMenu={openProjectMenu}
            onReorder={props.onReorderProjects}
          />
        ) : (
          <ChatList
            sections={props.sections}
            activeThreadId={props.activeThreadId}
            waitingIds={props.waitingIds}
            branches={branches}
            places={places}
            worktreeActions={props.worktreeActions}
            onSelect={props.onThreadSelect}
            onMenu={openThreadMenu}
          />
        )}
      </div>

      {!asking && inside && <AskElsewhere sections={props.sections} scope={sidebarScope} waitingIds={props.waitingIds} />}
      <ChosenBar sections={props.sections} className="mx-0 mb-2" />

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
          onNewWorktree={props.onNewWorktree}
          onDeleteWorktree={props.onDeleteWorktree}
          onSelectMany={() => {
            // The chats to choose from are under the projects.
            ask(false);
            startChoosing();
          }}
          onSortProjects={projectOrder === "manual" ? () => setUiPref("projectOrder", "recent") : undefined}
        />
      )}
    </nav>
  );
}

/** Inside a project the chats of the others are out of sight: says that some
 *  of them ask something, and goes there. */
function AskElsewhere({ sections, scope, waitingIds }: { sections: AiChatRepoSection[]; scope: string; waitingIds: ReadonlySet<string> }) {
  const { t, i18n } = useTranslation();
  const agents = useLooking((s) => s.agents);
  const here = new Set(chatsInScope(sections, scope, agents).map(({ thread }) => thread.id));
  const asks = chatsInScope(sections, "").filter(({ thread }) => !here.has(thread.id) && chatState(thread, waitingIds) === "waiting");
  if (asks.length === 0) return null;
  const from = [...new Map(asks.map(({ repo, parent }) => [(parent ?? repo).id ?? "", (parent ?? repo).label]))];
  const names = new Intl.ListFormat(i18n.language, { type: "conjunction" }).format(from.map(([, name]) => name));
  return (
    <PlainButton
      data-ask-elsewhere
      onClick={() => setUiPref("sidebarScope", from.length === 1 ? from[0]![0] : "")}
      className="mt-1 mb-2 w-full shrink-0 cursor-pointer rounded-[10px] bg-hover p-[9px] text-left text-[length:var(--k-text-row)] leading-[1.3] text-fg-1 hover:bg-selected"
    >
      {t("shell.askElsewhere", { count: asks.length, projects: names })}
    </PlainButton>
  );
}
