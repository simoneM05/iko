import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { ChatList } from "./ChatList";
import { ChosenBar, useLeaveOnEscape } from "./choosing";
import { sidebarListKey } from "./list-keys";
import { ProjectField, ProjectList, ScopeSwitch, type Asking } from "./ScopeRow";
import { chatsInScope, scopedRepo } from "./scope";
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
import { useChatStore } from "@thock/chat/features/chat/store";
import { chatState } from "@thock/chat/features/chat/sidebar-order";
import type { OpenMode } from "@thock/chat/features/chat/split/store";
import { Item, ItemIcon, ItemTitle } from "@thock/ui/kit/item";
import { Kbd } from "@thock/ui/kit/primitives";
import { setUiPref, useUiPrefs } from "@thock/ui/kit/ui-prefs";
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
  onNewInProject: (workspaceId: string) => void;
  onAddProject: () => void;
  onSetProjectAlias: (workspaceId: string) => void;
  onSetProjectArchived: (workspaceId: string, archived: boolean) => void;
  onSetProjectPinned: (workspaceId: string, pinned: boolean) => void;
  onNewWorktree: (workspaceId: string) => void;
  onDeleteWorktree: (workspaceId: string) => void;
  /** The projects listed, in the order the user gave them. */
  onReorderProjects?: (orderedIds: string[]) => void;
}

/**
 * The column of the panel on the left: whose chats these are, "New thread",
 * the chats by day. The projects, to go into one or to start a chat in one,
 * are listed in the place of the chats. Data and actions come from
 * useChatSidebar; this component only draws them.
 */
export function ProjectSidebar(props: ProjectSidebarProps) {
  const { t } = useTranslation();
  const newKeys = useShortcutKeys("newSession");
  const { sidebarScope, projectOrder } = useUiPrefs();
  const branches = useBranches(props.sections);
  const nav = useRef<HTMLElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  useLeaveOnEscape(nav);
  const startChoosing = useChatSelection((s) => s.start);
  const [threadMenu, setThreadMenu] = useState<ThreadMenuState | null>(null);
  const [projectMenu, setProjectMenu] = useState<WorkspaceMenuState | null>(null);
  const setWorkspaceIcon = useChatStore((s) => s.setWorkspaceIcon);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [query, setQuery] = useState("");
  const ask = (next: Asking | null) => {
    setQuery("");
    setAsking(next);
  };
  const giveUp = () => {
    const from = asking === "new" ? "[data-new-thread]" : "[data-scope]";
    ask(null);
    // Back where it was opened from, once that button is there again.
    requestAnimationFrame(() => nav.current?.querySelector<HTMLElement>(from)?.focus({ preventScroll: true }));
  };
  // In braces: new browsers return a promise, which React would call as a cleanup.
  useEffect(() => {
    scroller.current?.scrollTo?.({ top: 0 });
  }, [asking, sidebarScope]);

  const projects = useMemo(() => props.sections.flatMap((section) => section.repos), [props.sections]);
  const inside = scopedRepo(props.sections, sidebarScope)?.repo.id ?? "";
  const only = projects.length === 1 && !projects[0]!.worktrees?.length ? projects[0]!.id : undefined;
  const target = inside || only;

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
        if (e.key !== "Escape" || asking === null || e.nativeEvent.isComposing) return;
        // Not the panel's: this closes only the question.
        e.preventDefault();
        giveUp();
      }}
    >
      {projects.length > 0 && (
        <ScopeSwitch
          sections={props.sections}
          scope={sidebarScope}
          open={asking === "scope"}
          onToggle={() => (asking === "scope" ? giveUp() : ask("scope"))}
          onProjectMenu={openProjectMenu}
        />
      )}
      {asking ? (
        <ProjectField asking={asking} query={query} onQuery={setQuery} list={scroller} onClose={giveUp} />
      ) : (
        <Item
          data-new-thread
          aria-keyshortcuts="Control+N"
          onClick={() => (projects.length === 0 ? props.onAddProject() : target ? props.onNewInProject(target) : ask("new"))}
        >
          <ItemIcon name={projects.length === 0 ? "addProject" : "newConversation"} />
          <ItemTitle>{t(projects.length === 0 ? "shell.addProject" : "shell.newThread")}</ItemTitle>
          {/* Keycaps follow the shortcut-hint preference (ui-prefs.ts). */}
          {newKeys && projects.length > 0 && <Kbd className="k-hint">{newKeys}</Kbd>}
        </Item>
      )}

      <div
        ref={scroller}
        data-chat-scroller
        className="mt-1.5 min-h-0 flex-1 overflow-y-auto pb-6 [mask-image:linear-gradient(to_top,transparent,#000_24px)]"
        onKeyDown={asking ? undefined : onListKeyDown}
      >
        {asking ? (
          <ProjectList
            sections={props.sections}
            waitingIds={props.waitingIds}
            asking={asking}
            query={query}
            chosen={inside}
            scroller={scroller}
            onChoose={(scope) => {
              setUiPref("sidebarScope", scope);
              giveUp();
            }}
            onNew={(workspaceId) => {
              ask(null);
              // Inside another project the new chat would not be in the list.
              if (inside) setUiPref("sidebarScope", workspaceId);
              props.onNewInProject(workspaceId);
            }}
            onAdd={() => {
              ask(null);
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
          onSetIcon={(id, icon) => void setWorkspaceIcon(id, icon)}
          onNewWorktree={props.onNewWorktree}
          onDeleteWorktree={props.onDeleteWorktree}
          onSelectMany={() => {
            // The chats to choose from are under the projects.
            ask(null);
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
  const here = new Set(chatsInScope(sections, scope).map(({ thread }) => thread.id));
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
