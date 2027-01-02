import { readUiPrefs, setUiPref, useUiPrefs } from "@thock/ui/kit/ui-prefs";
import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import type { ComposerInputHandle } from "../../components/application/ai-chat/ai-chat-composer";
import { useFilesStore } from "@thock/files/features/files/store";
import type { AiChatRepo, AiChatRepoSection, ThreadAction } from "../../components/application/ai-chat/ai-chat-sidebar";
import { ARCHIVED_SECTION_ID } from "../../components/application/ai-chat/use-sidebar-state";
import { copyText } from "@thock/ipc/clipboard";
import { errorText } from "@thock/ipc/errors";
import { ipc, worktreeMetaOf, type SessionMeta, type Workspace } from "@thock/ipc";
import { isWeb, pickDirectories } from "@thock/ipc/platform";
import { recentPointerAnchor } from "@thock/ipc/pointer-anchor";
import { sessionTitle } from "@thock/ipc/session-title";
import { parseDraftSessionKey, sessionKey, useChatStore, sortedWorkspaceGroups } from "./store";
import { claudeResumeCommand } from "./claude-resume-command";
import { dismissCenterSurfaces } from "@thock/workbench/features/chat/center-surfaces";
import { sessionFromThreadId } from "./split/store";
import { relativeTime } from "@thock/i18n/relative-time";
import { focusChosenChat, showNewChat } from "./new-chat-cue";
import { ownerWorkspacePath, subfolder } from "./session-owner";
import { byLastMessage } from "./sidebar-order";
import { isSingleUse, setSingleUse, useSingleUseKeys } from "./single-use";
import type { ChatPageDialog } from "./ChatPageDialogs";

/** Absolute path of the file holding a session's history. OpenCode db rows carry a virtual
 *  `<db>\u001f<sessionId>` address (Rust `opencode_db_session_path`) whose
 *  real file is the shared database. */
export function sessionFileLocation(session: SessionMeta): string {
  return session.filePath.split("\u001f")[0] ?? "";
}

/** Sidebar data and actions: the workspace/thread repo list plus thread
 * selection, pin/rename/delete dispatch, workspace add/remove/reorder, and
 * the new-chat entries. */
export function useChatSidebar({
  sessionById,
  threadStreaming,
  threadRetrying,
  collapseSidebarOnMobile,
  composerInputRef,
  setDialog,
}: {
  sessionById: Map<string, SessionMeta>;
  threadStreaming: boolean[];
  threadRetrying: boolean[];
  collapseSidebarOnMobile: () => void;
  composerInputRef: React.RefObject<ComposerInputHandle | null>;
  setDialog: (dialog: ChatPageDialog) => void;
}) {
  const { t, i18n } = useTranslation();
  const { active, openTabs, workspaces, sessions, threadLimit, workspaceGroups, workspaceAliases, archivedWorkspaces, unseen } = useChatStore(
    useShallow((s) => ({
      active: s.active,
      openTabs: s.openTabs,
      workspaces: s.workspaces,
      sessions: s.sessions,
      threadLimit: s.threadLimit,
      workspaceGroups: s.workspaceGroups,
      workspaceAliases: s.workspaceAliases,
      archivedWorkspaces: s.archivedWorkspaces,
      unseen: s.unseen,
    })),
  );
  // Store actions are stable references — one shallow subscription for all.
  const { selectSession, reloadSession, startNewChat, addWorkspaces, reorderWorkspaces, setWorkspacePinned, pinSession, archiveSession, setWorkspaceArchived, assignWorkspaceGroup, createWorkspaceGroup, focusTab, closeTab } =
    useChatStore(
      useShallow((s) => ({
        selectSession: s.selectSession,
        reloadSession: s.reloadSession,
        startNewChat: s.startNewChat,
        addWorkspaces: s.addWorkspaces,
        reorderWorkspaces: s.reorderWorkspaces,
        setWorkspacePinned: s.setWorkspacePinned,
        pinSession: s.pinSession,
        archiveSession: s.archiveSession,
        setWorkspaceArchived: s.setWorkspaceArchived,
        assignWorkspaceGroup: s.assignWorkspaceGroup,
        createWorkspaceGroup: s.createWorkspaceGroup,
        focusTab: s.focusTab,
        closeTab: s.closeTab,
      })),
    );

  // Archived workspaces hide from the main tree; everything else (group
  // bucketing, ordering, aliases) works on the visible subset.
  const archivedIds = useMemo(() => new Set(archivedWorkspaces), [archivedWorkspaces]);
  const visibleWorkspaces = useMemo(
    () => workspaces.filter((w) => !archivedIds.has(w.id)),
    [workspaces, archivedIds],
  );
  const { projectOrder } = useUiPrefs();
  const singleUseKeys = useSingleUseKeys();
  // A session started in a project's subfolder shows under that project
  // (nearest registered ancestor); archived projects still own theirs.
  const owner = useMemo(() => {
    const workspacePaths = workspaces.map((w) => w.path);
    const ownerOf = new Map<string, string | null>();
    return (path: string) => {
      if (!ownerOf.has(path)) ownerOf.set(path, ownerWorkspacePath(path, workspacePaths));
      return ownerOf.get(path) ?? null;
    };
  }, [workspaces]);
  // Worktree child workspaces: nest under the parent row when it is in the
  // visible set; when the parent is not visible (archived / left over after
  // removal) fall back to a regular top-level row, so the entry is not lost.
  const { parentWorkspaces, childrenByParent } = useMemo(() => {
    const visibleIds = new Set(visibleWorkspaces.map((w) => w.id));
    const parents: Workspace[] = [];
    const children = new Map<string, Workspace[]>();
    for (const w of visibleWorkspaces) {
      if (w.parentId && visibleIds.has(w.parentId)) {
        const list = children.get(w.parentId) ?? [];
        list.push(w);
        children.set(w.parentId, list);
      } else {
        parents.push(w);
      }
    }
    return {
      parentWorkspaces:
        projectOrder === "recent"
          ? byLastMessage(parents, children, sessions, owner)
          : [...parents.filter((w) => w.pinned), ...parents.filter((w) => !w.pinned)],
      childrenByParent: children,
    };
  }, [visibleWorkspaces, projectOrder, sessions, owner]);

  // Sidebar repos only render pending (sessionId === null) tabs from openTabs.
  // Key them by a primitive string so opening, reordering, or switching real
  // session tabs never invalidates the sidebar's repo/session tree memo.
  const draftTabsKey = useMemo(
    () =>
      openTabs
        .filter((tab) => tab.sessionId === null)
        .map((tab) => `${tab.engine}\0${tab.workspacePath}`)
        .join("\n"),
    [openTabs],
  );
  const draftTabs = useMemo(
    () =>
      draftTabsKey
        ? draftTabsKey.split("\n").map((entry) => {
            const sep = entry.indexOf("\0");
            return { engine: entry.slice(0, sep), workspacePath: entry.slice(sep + 1) };
          })
        : [],
    [draftTabsKey],
  );
  // A scan can see just the transcript header before the first turn lands.
  // Keep named forks and pinned entries.
  const emptyKeys = useMemo(() => new Set(
    sessions
      .filter((s) => s.messageCount === 0 && !s.pinned && !sessionTitle(s, "") && !s.preview?.trim())
      .map((s) => sessionKey(s.engine, s.sessionId, s.workspacePath)),
  ), [sessions]);
  // Check only cached conversations on stream updates. Changes to the message
  // text must not invalidate the whole sidebar.
  const populatedKeys = useChatStore(useShallow((state) =>
    emptyKeys.size === 0 ? [] : Object.keys(state.bySession).filter(
      (key) => emptyKeys.has(key) && state.bySession[key].messages.length > 0,
    ),
  ));
  const repos: AiChatRepo[] = useMemo(() => {
    const groups = sortedWorkspaceGroups(workspaceGroups);
    const groupIds = new Set(groups.map((group) => group.id));
    const firstWorkspace = parentWorkspaces.find((w) => !w.groupId || !groupIds.has(w.groupId))
      ?? groups.map((group) => parentWorkspaces.find((w) => w.groupId === group.id)).find(Boolean)
      ?? parentWorkspaces[0];
    const untitled = t("chat.untitledSession");
    const hidden = new Set(emptyKeys);
    for (const key of populatedKeys) hidden.delete(key);
    const sorted = sessions.filter((s, i) =>
      threadStreaming[i] || threadRetrying[i] || !hidden.has(sessionKey(s.engine, s.sessionId, s.workspacePath)),
    ).sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return (b.updatedAt ?? 0) - (a.updatedAt ?? 0);
    });
    const streamingById = new Map<string, boolean>();
    const retryingById = new Map<string, boolean>();
    sessions.forEach((s, i) => {
      if (threadStreaming[i]) streamingById.set(`${s.engine}/${s.sessionId}`, true);
      if (threadRetrying[i]) retryingById.set(`${s.engine}/${s.sessionId}`, true);
    });
    const buildRepo = (w: Workspace, defaultOpen: boolean): AiChatRepo => {
      // Sidebar alias: a user-set name replaces the folder name in the
      // sidebar only; the original stays on the row tooltip.
      const alias = workspaceAliases[w.id]?.trim();
      const meta = worktreeMetaOf(w);
      const children = childrenByParent.get(w.id);
      return {
        id: w.id,
        pinned: w.pinned,
        path: w.path,
        // A worktree child row's main label is the branch name (mockup scenario 1);
        // the directory name goes in the tooltip.
        label: alias || (meta?.branch ?? w.name),
        originalLabel: alias || meta ? w.name : undefined,
        defaultOpen,
        threadLimit,
        worktree: meta ? { branch: meta.branch, prNumber: meta.prNumber ?? undefined } : undefined,
        worktrees: children?.map((c) => buildRepo(c, false)),
        threads: [
          ...draftTabs.flatMap((tab) => {
            if (tab.workspacePath !== w.path) return [];
            return [
              {
                id: sessionKey(tab.engine, null, tab.workspacePath),
                label: t("chat.newChat"),
                engine: tab.engine,
                time: "",
                isDraft: true,
              },
            ];
          }),
          ...sorted.flatMap((s) => {
            if (owner(s.workspacePath) !== w.path) return [];
            return [
              {
                id: `${s.engine}/${s.sessionId}`,
                label: sessionTitle(s, untitled),
                engine: s.engine,
                time: relativeTime(s.updatedAt),
                updatedAt: s.updatedAt ?? undefined,
                folder: subfolder(s.workspacePath, w.path) || undefined,
                issueUrl: s.issueUrl ?? undefined,
                pullUrl: s.pullUrl ?? undefined,
                pinned: s.pinned,
                singleUse: singleUseKeys.includes(`${s.engine}/${s.sessionId}`),
                streaming: streamingById.get(`${s.engine}/${s.sessionId}`) ?? false,
                retrying: retryingById.get(`${s.engine}/${s.sessionId}`) ?? false,
                unseen: unseen[`${s.engine}/${s.sessionId}`] ?? false,
              },
            ];
          }),
        ],
      };
    };
    return parentWorkspaces.map((w) => buildRepo(w, w.id === firstWorkspace?.id));
  }, [owner, parentWorkspaces, childrenByParent, workspaceGroups, workspaceAliases, sessions, emptyKeys, populatedKeys, draftTabs, threadLimit, threadStreaming, threadRetrying, unseen, singleUseKeys, i18n.language, t]);
  // Second-level workspace groups: bucket repos by their workspace's group assignment.
  // Ungrouped repos come first (no header), then groups in settings order.
  // Empty groups stay in the tree — the sidebar renders them like populated
  // ones so a freshly created group is visible before it has members.
  const sections: AiChatRepoSection[] | undefined = useMemo(() => {
    const groups = sortedWorkspaceGroups(workspaceGroups);
    if (groups.length === 0) return undefined;
    const groupIds = new Set(groups.map((g) => g.id));
    const ungrouped: AiChatRepo[] = [];
    const byGroup = new Map<string, AiChatRepo[]>();
    parentWorkspaces.forEach((w, index) => {
      const repo = repos[index];
      if (!repo) return;
      const groupId = w.groupId;
      if (groupId && groupIds.has(groupId)) {
        const list = byGroup.get(groupId) ?? [];
        list.push(repo);
        byGroup.set(groupId, list);
      } else {
        ungrouped.push(repo);
      }
    });
    const result: AiChatRepoSection[] = [];
    const pinnedFirst = (items: AiChatRepo[]) => [...items.filter((r) => r.pinned), ...items.filter((r) => !r.pinned)];
    if (ungrouped.length > 0) result.push({ id: null, name: "", repos: pinnedFirst(ungrouped) });
    groups.forEach((group) => {
      result.push({ id: group.id, name: group.name, repos: pinnedFirst(byGroup.get(group.id) ?? []) });
    });
    return result.some((s) => s.id !== null) ? result : undefined;
  }, [repos, parentWorkspaces, workspaceGroups]);

  // Archived section: archived workspaces in sidebar order, labels resolved
  // with the same alias rule as the main tree. Threads stay hidden — the
  // section exists to unarchive, not to browse.
  const archivedRepos: AiChatRepo[] = useMemo(() => {
    const result: AiChatRepo[] = [];
    for (const w of workspaces) {
      if (!archivedIds.has(w.id)) continue;
      const alias = workspaceAliases[w.id]?.trim();
      result.push({
        id: w.id,
        label: alias || w.name,
        originalLabel: alias ? w.name : undefined,
        threads: [],
      });
    }
    return result;
  }, [workspaces, archivedIds, workspaceAliases]);

  /** "Add workspace": pick directories and register them (the dialog allows
   *  selecting several folders at once; each is registered on its own and one
   *  failure doesn't affect the rest). Returns the first successfully registered
   *  path (null on cancel / web mode / all failed), and the caller continues from
   *  it: "New chat" with no workspace must go on to open the chat, otherwise the
   *  user clicked for a new chat and only got a directory picker. On a failed
   *  registration the store has already put the error in the error bar; this
   *  only makes sure nothing continues. */
  const handleAddWorkspace = useCallback(async (): Promise<string | null> => {
    // Mobile / web access mode has no directory picker, and the sidebar doesn't
    // render the add entry either.
    if (isWeb) return null;
    try {
      const paths = await pickDirectories(t("chat.addWorkspace"));
      if (paths.length === 0) return null;
      const added = await addWorkspaces(paths);
      return added[0] ?? null;
    } catch {
      return null;
    }
  }, [t, addWorkspaces]);

  const handleThreadSelect = useCallback(
    (id: string) => {
      // Selecting a conversation brings the chat surface back; other center
      // surfaces step aside (their tabs stay in the strip).
      dismissCenterSurfaces();
      const session = sessionById.get(id) ?? sessionFromThreadId(id) ??
        useChatStore.getState().pendingPlanReviewsByKey[id]?.[0];
      if (!session) return;
      if (session.sessionId === null) {
        focusTab(session.engine, null, session.workspacePath);
      } else {
        void selectSession(session.engine, session.sessionId, session.workspacePath);
      }
      collapseSidebarOnMobile();
      focusChosenChat(composerInputRef);
    },
    [sessionById, selectSession, focusTab, collapseSidebarOnMobile, composerInputRef],
  );

  const handleThreadAction = useCallback(
    (id: string, action: ThreadAction) => {
      const session = sessionById.get(id);
      if (session) {
        if (action === "pin") {
          void pinSession(session.engine, session.sessionId, !session.pinned);
        } else if (action === "singleUse") {
          setSingleUse(id, !isSingleUse(id));
        } else if (action === "rename") {
          setDialog({ kind: "rename", session });
        } else if (action === "copyClaudeResume") {
          const command = claudeResumeCommand(session.engine, session.sessionId);
          if (command) {
            void copyText(command).then((copied) => {
              if (!copied) useChatStore.setState({ actionError: t("chat.copyClaudeResumeFailed") });
            });
          }
        } else if (action === "copyPath") {
          void copyText(sessionFileLocation(session));
        } else if (action === "reveal") {
          ipc.revealInFileManager(sessionFileLocation(session)).catch((error: unknown) => {
            useChatStore.setState({ actionError: t("chat.sessionRevealFailed", { error: errorText(error) }) });
          });
        } else if (action === "edit") {
          if (session.engine === "agy") return;
          const key = sessionKey(session.engine, session.sessionId, session.workspacePath);
          const state = useChatStore.getState();
          if (state.streamingByKey[key] || state.bySession[key]?.streaming) {
            useChatStore.setState({ actionError: t("chat.sessionEditRunning") });
            return;
          }
          void useFilesStore.getState().openSessionFile(session);
        } else if (action === "refresh") {
          const key = sessionKey(session.engine, session.sessionId, session.workspacePath);
          const state = useChatStore.getState();
          if (state.streamingByKey[key] || state.bySession[key]?.streaming) {
            useChatStore.setState({ actionError: t("chat.sessionRefreshRunning") });
            return;
          }
          dismissCenterSurfaces();
          void reloadSession(session);
          void selectSession(session.engine, session.sessionId, session.workspacePath);
        } else if (action === "archive") {
          void archiveSession(session);
        } else if (action === "delete") {
          if (!readUiPrefs().confirmDelete) {
            void useChatStore.getState().deleteSession(session.engine, session.sessionId);
            return;
          }
          setDialog({ kind: "delete", session, anchor: recentPointerAnchor() ?? undefined });
        }
        return;
      }
      const draft = parseDraftSessionKey(id);
      if (draft && action === "delete") {
        closeTab(draft.engine, null, draft.workspacePath);
      }
    },
    [sessionById, pinSession, archiveSession, reloadSession, selectSession, setDialog, closeTab, t],
  );
  // Context menu "Copy ID": writes the native session uuid (the one CLI --resume
  // accepts), like the file tree's "Copy path": silent clipboard write, failures
  // don't bother the user.
  const handleCopyThreadId = useCallback(
    (id: string) => {
      const session = sessionById.get(id);
      if (!session) return;
      void copyText(session.sessionId);
    },
    [sessionById],
  );
  const handleRemoveWorkspace = useCallback(
    (workspaceId: string) => {
      setDialog({ kind: "removeWorkspace", workspaceId });
    },
    [setDialog],
  );
  const handleWorkspaceAlias = useCallback(
    (workspaceId: string) => {
      setDialog({ kind: "workspaceAlias", workspaceId });
    },
    [setDialog],
  );
  const handleSetWorkspaceArchived = useCallback(
    (workspaceId: string, archived: boolean) => {
      // Archiving a parent row with worktree children → cascade confirmation (the
      // user picks archive all / parent only); unarchive or no children runs directly.
      if (
        archived &&
        workspaces.some((w) => w.parentId === workspaceId)
      ) {
        setDialog({ kind: "archiveWorkspace", workspaceId });
        return;
      }
      void setWorkspaceArchived(workspaceId, archived);
    },
    [workspaces, setWorkspaceArchived, setDialog],
  );
  const handleSetWorkspacePinned = useCallback(
    (workspaceId: string, pinned: boolean) => {
      void setWorkspacePinned(workspaceId, pinned);
    },
    [setWorkspacePinned],
  );
  // Context menu / WORKTREES group +: open the create dialog (the target is the
  // workspace's repo; triggered on a worktree row it lands on its parent workspace).
  const handleNewWorktree = useCallback(
    (workspaceId: string) => {
      const workspace = workspaces.find((w) => w.id === workspaceId);
      const parentId = workspace?.parentId ?? workspaceId;
      setDialog({ kind: "createWorktree", workspaceId: parentId });
    },
    [workspaces, setDialog],
  );
  const handleDeleteWorktree = useCallback(
    (workspaceId: string) => {
      setDialog({ kind: "deleteWorktree", workspaceId });
    },
    [setDialog],
  );

  const openNewChat = useCallback(
    (path: string) => {
      const before = useChatStore.getState().openTabs;
      startNewChat(path, undefined, dismissCenterSurfaces);
      const { active: now, openTabs, unavailableNewChat } = useChatStore.getState();
      // The engine dialog opened instead: the focus is its own.
      if (unavailableNewChat || !now) return;
      const reused = openTabs.length === before.length;
      showNewChat(composerInputRef, reused ? sessionKey(now.engine, now.sessionId, now.workspacePath) : null);
    },
    [startNewChat, composerInputRef],
  );

  // Sidebar "New chat" nav entry: new chat in the active workspace (fallback:
  // first visible workspace; archived ones never pick up new chats, and no
  // workspace yet → add one first).
  const handleNewSession = useCallback(async () => {
    const owner = active && ownerWorkspacePath(active.workspacePath, workspaces.map((w) => w.path));
    const here = workspaces.find((w) => w.path === owner);
    // The worktree of a chat is that chat's: the next one starts from the project.
    const home = here?.kind === "worktree" ? here.parentId : here?.id;
    const workspace =
      workspaces.find((w) => w.id === home && !archivedIds.has(w.id)) ??
      visibleWorkspaces.find((w) => w.kind !== "worktree");
    // No workspace yet: register a directory first (the prerequisite of "New
    // chat"), then open the chat as usual. The user clicked "New chat"; showing
    // only a directory picker would make it look like nothing happened (the input
    // stays grey and they'd have to click the same button again). Failed
    // registration / cancel → null, no tab is created. Same pattern as after a
    // worktree is created (worktree/store.ts: refreshWorkspaces().then(startNewChat)).
    const targetPath = workspace?.path ?? (await handleAddWorkspace());
    if (!targetPath) return;
    // Surfaces clear only once the chat opens; cancelling the engine dialog keeps them.
    openNewChat(targetPath);
    collapseSidebarOnMobile();
  }, [workspaces, visibleWorkspaces, archivedIds, active?.workspacePath, openNewChat, handleAddWorkspace, collapseSidebarOnMobile]);

  // Workspace row + button: start (or re-focus) the pending new chat in that
  // workspace.
  const handleNewSessionInWorkspace = useCallback(
    (workspaceId: string) => {
      const workspace = workspaces.find((w) => w.id === workspaceId);
      if (!workspace) return;
      openNewChat(workspace.path);
      collapseSidebarOnMobile();
    },
    [workspaces, openNewChat, collapseSidebarOnMobile],
  );
  const handleReorderWorkspaces = useCallback(
    (orderedIds: string[]) => {
      // Arranging the projects by hand means wanting them to stay there.
      setUiPref("projectOrder", "manual");
      // Those not listed (archived, worktrees) follow, so no two share a place.
      const listed = new Set(orderedIds);
      void reorderWorkspaces([...orderedIds, ...workspaces.map((w) => w.id).filter((id) => !listed.has(id))]);
    },
    [reorderWorkspaces, workspaces],
  );
  // Sidebar drag-and-drop: a workspace row released over a section container
  // moves there — group assignment, ungroup (null), or archive (Archived
  // sentinel, the row keeps its groupId so unarchiving restores it).
  const handleDropWorkspaceToSection = useCallback(
    (workspaceId: string, targetSectionId: string | null) => {
      if (targetSectionId === ARCHIVED_SECTION_ID) {
        void setWorkspaceArchived(workspaceId, true);
      } else {
        void assignWorkspaceGroup(workspaceId, targetSectionId);
      }
    },
    [setWorkspaceArchived, assignWorkspaceGroup],
  );

  // Sidebar blank-area menu "New group": validate like the settings page
  // (the store re-checks as the source of truth), then create. The composer
  // stays open on a validation error via the returned message.
  const handleCreateGroup = useCallback(
    (name: string): string | null => {
      const trimmed = name.trim();
      if (!trimmed) return t("settings.groupNameRequired");
      if (workspaceGroups.some((g) => g.name === trimmed)) {
        return t("settings.groupNameDuplicate");
      }
      void createWorkspaceGroup(trimmed).catch((error: unknown) =>
        console.error("[chat] createWorkspaceGroup failed", error),
      );
      return null;
    },
    [workspaceGroups, createWorkspaceGroup, t],
  );

  return {
    active,
    workspaces,
    startNewChat,
    repos,
    sections,
    archivedRepos,
    handleAddWorkspace,
    handleThreadSelect,
    handleThreadAction,
    handleCopyThreadId,
    handleRemoveWorkspace,
    handleWorkspaceAlias,
    handleSetWorkspaceArchived,
    handleSetWorkspacePinned,
    handleNewSession,
    handleNewSessionInWorkspace,
    handleReorderWorkspaces,
    handleDropWorkspaceToSection,
    handleCreateGroup,
    handleNewWorktree,
    handleDeleteWorktree,
  };
}
