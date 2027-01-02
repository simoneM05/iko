import { ownerWorkspacePath } from "@thock/chat/features/chat/session-owner";
import { focusComposerWhenVisible } from "@thock/chat/features/chat/focus-composer";
import { sessionKey } from "@thock/chat/features/chat/store/persistence";
import { dismissCenterSurfaces } from "@thock/workbench/features/chat/center-surfaces";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { sessionTitle } from "@thock/ipc/session-title";
import { useChatStore } from "@thock/chat/features/chat/store";
import { pendingInteractions } from "@thock/chat/features/chat/pending-interactions";
import { useChatTabs } from "@thock/chat/features/chat/use-chat-tabs";
import { useProjectPlaces } from "@thock/chat/features/chat/use-project-places";
import { useWorks } from "@thock/chat/features/chat/use-works";
import { useWorkFolder } from "@thock/chat/features/chat/work-folder";
import { openChanges } from "@thock/chat/features/chat/open-changes";
import { useChatSidebar } from "@thock/chat/features/chat/use-chat-sidebar";
import {
  useChatPageLifecycle,
  useChatShortcutHandlers,
  useLayoutCommands,
} from "@thock/chat/features/chat/use-chat-page-effects";
import { ChatPageDialogs, type ChatPageDialog } from "@thock/chat/features/chat/ChatPageDialogs";
import { ChatCenterPane } from "@thock/chat/features/chat/ChatCenterPane";
import { ErrorBanner } from "@thock/chat/features/chat/components/ErrorBanner";
import { EngineLoginContext } from "@thock/chat/features/chat/components/AuthRequiredCard";
import { SplitDragProvider } from "@thock/chat/features/chat/split/drag";
import { useComposerBridge } from "@thock/chat/features/chat/split/composer-bridge";
import {
  sessionFromThreadId,
  setCloseGuard,
  setNextOpenMode,
  useSplitStore,
  type OpenMode,
} from "@thock/chat/features/chat/split/store";
import { activeKey as layoutActiveKey, locate } from "@thock/chat/features/chat/split/panes";
import { chatItem, FILE_KEY_PREFIX } from "@thock/chat/features/chat/split/tree";
import { fileName, useFilesStore } from "@thock/files/features/files/store";
import { TabSwitcher } from "./TabSwitcher";
// Registers the builtin Files/Changes panel tabs (side effect).
import "@thock/chat/features/chat/panel-tabs";
import { changedFiles } from "@thock/git/features/git/changed-files";
import { useGitStore } from "@thock/git/features/git/store";
import { followFolder, stopReading, useReading, type Reading } from "@thock/git/features/git/panel/reading";
import { GitWindow } from "@thock/git/features/git/panel/GitWindow";
import { useWorktreeStore } from "@thock/git/features/worktree/store";
import { errorText } from "@thock/ipc/errors";
import { openPlace, type ProjectPlace } from "@thock/workbench/project-places";
import { useTerminalStore } from "@thock/terminal/features/terminal/store";
import { MenuHost } from "@thock/ui/components/menu-host";
import { IconButton } from "@thock/ui/kit/primitives";
import { ProjectSidebar } from "./sidebar/ProjectSidebar";
import { newChatProject, scopedRepo } from "./sidebar/scope";
import type { CloneSource } from "./sidebar/clone-source";
import { useCloning } from "./sidebar/cloning";
import { AddProjectDialog } from "./sidebar/AddProjectDialog";
import { COLUMN, LeftPanel, STRIP } from "./panel/LeftPanel";
import { Strip } from "./panel/Strip";
import { ArtifactList } from "./panel/ArtifactList";
import { usePanelPage } from "@thock/workbench/panel-page";
import { readUiPrefs } from "@thock/ui/kit/ui-prefs";
import { MotionConfig } from "motion/react";
import { HomePage } from "./home/HomePage";
import { startReminders } from "@/features/tasks/reminders";
import { useTasks } from "@/features/tasks/store";
import { PAGE_WIDTH, type ShellView } from "./shell-view";
import { useArtifacts } from "@thock/chat/features/chat/artifact-panel/store";
import type { Artifact } from "@thock/ipc";
import { browsedProject, hasUnseen, useSites } from "@thock/workbench/features/site/store";
import { refreshWorktrees, useLookedFolder, useLooking } from "@thock/workbench/looking";
import { reportActionError } from "@thock/workbench/session";
import { PaneSwitches } from "./pane/PaneSwitches";
import { PanelHost } from "./pane/PanelHost";
import { ensureShell } from "./pane/ensure-shell";
import { LOOKING_PANES } from "./pane/look/LookStrip";
import { useAgentPlaces, useLookUpkeep } from "./pane/look/use-look";
import { HandoffHost } from "@thock/chat/features/chat/handoff/HandoffHost";
import { EDGE } from "./pane/panel-places";
import { usePanels, usePanelsStore } from "./pane/use-panels";
import { useShellLayout, useShellWidth, type PaneId } from "./layout-state";
import { engineLogin } from "./engine-login";
import { useShellCommands } from "./use-shell-commands";
import { useShellShortcuts } from "./use-shell-shortcuts";
import { useShortcutKeys } from "@thock/workbench/features/shortcuts/keys";
import { WindowControls } from "@thock/workbench/components/application/window-controls";
import { isWeb } from "@thock/ipc/platform";
import { useCommandRunning, useTerminalTitle } from "@thock/terminal/features/terminal/blocks/title";
import { needsWindowControls } from "@thock/workbench/features/settings/titlebar";

// The pages of the left panel: loaded and mounted only while one is open.
const TasksPage = lazy(() => import("@/features/tasks/page/TasksPage").then((m) => ({ default: m.TasksPage })));
const TrackerPage = lazy(() => import("./views/tracker/TrackerPage").then((m) => ({ default: m.TrackerPage })));
const GitPage = lazy(() => import("@thock/git/features/git/panel/GitPage").then((m) => ({ default: m.GitPage })));
const GitReader = lazy(() => import("@thock/git/features/git/panel/GitReader").then((m) => ({ default: m.GitReader })));
const FolderReading = lazy(() => import("@thock/git/features/git/panel/FolderReading").then((m) => ({ default: m.FolderReading })));
const SkillsPage = lazy(() => import("@thock/agents/features/skills/SkillsPage").then((m) => ({ default: m.SkillsPage })));
const McpPage = lazy(() => import("@thock/mcp/features/mcp/McpPage").then((m) => ({ default: m.McpPage })));

/** Thread ids whose conversation holds a pending permission request or
 *  question; joined to a string so the selector stays referentially stable. */
function useWaitingIds(): ReadonlySet<string> {
  const joined = useChatStore((s) => {
    const ids: string[] = [];
    for (const [key, session] of Object.entries(s.bySession)) {
      if (!key.startsWith("new:") && pendingInteractions(session.messages).question) ids.push(key);
    }
    return ids.sort().join("\n");
  });
  return useMemo(() => new Set(joined ? joined.split("\n") : []), [joined]);
}

/**
 * The window: the panel on the left (chats, or a page of the app), the
 * conversation, and the panels that open over it from the top right.
 * It reuses the chat store and the adapter hooks the old ChatPage used;
 * only the layout and chrome are new. The conversation column is still the
 * existing ChatCenterPane until it is rebuilt.
 */
export function AppShell({ statusBar }: { statusBar?: ReactNode }) {
  const { t } = useTranslation();
  // Linux draws its own window controls (undecorated window); the Windows
  // custom bar keeps its own place in the old screens.
  const windowControls = needsWindowControls("native");
  const navigate = useNavigate();
  const init = useChatStore((s) => s.init);
  const engines = useChatStore((s) => s.engines);
  const actionError = useChatStore((s) => s.actionError);
  const dismissActionError = useChatStore((s) => s.dismissActionError);
  const gitRefresh = useGitStore((s) => s.refresh);
  const [dialog, setDialog] = useState<ChatPageDialog | null>(null);
  const composerInputRef = useComposerBridge();
  const layout = useShellLayout();
  const sidebarKeys = useShortcutKeys("toggleSidebar");
  // Narrow window (#35): the left panel slides over the sheet.
  const width = useShellWidth();
  const narrow = width !== "wide";
  const panels = usePanels();
  const panelBeside = usePanelsStore((s) => s.beside);
  // What the left panel shows. A page covers part of the conversation; only
  // the Home sits in the sheet, in place of it.
  const [view, setView] = useState<ShellView>("conversation");
  const homeOpen = view === "home";
  // What is read stays until it is closed, whatever the left panel shows.
  const readFolder = useReading((s) => s.folder);
  const reading = useReading((s) => s.now);
  // The page of Git keeps up to date what is read from it; without the page,
  // the folder of the branch does.
  useEffect(() => {
    const { now } = useReading.getState();
    if (!now) return;
    useReading.setState({ folder: view === "git" ? null : now.branch.path ?? now.repo.home });
  }, [view]);
  const pageOpen = PAGE_WIDTH[view] !== undefined;
  const leaveView = useCallback(() => setView("conversation"), []);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const closeDrawer = useCallback(() => setDrawerOpen(false), []);
  useEffect(() => {
    if (!narrow) setDrawerOpen(false);
  }, [narrow]);
  const showPage = useCallback((next: ShellView) => {
    setView(next);
    setDrawerOpen(true);
  }, []);
  // Reminders: this window raises them; clicking one opens the Tasks page.
  useEffect(() => (isWeb ? undefined : startReminders()), []);
  const taskRequests = useTasks((s) => s.openRequests);
  useEffect(() => {
    if (taskRequests > 0) showPage("tasks");
  }, [taskRequests, showPage]);
  // A page asked for elsewhere: Settings, the composer, the command palette.
  const pageRequests = usePanelPage((s) => s.requests);
  useEffect(() => {
    const { page } = usePanelPage.getState();
    if (pageRequests > 0 && page) showPage(page);
  }, [pageRequests, showPage]);
  const [openIssue, setOpenIssue] = useState<{ workspacePath: string; number: number } | null>(null);
  const showIssue = useCallback((issue: { workspacePath: string; number: number }) => {
    setOpenIssue(issue);
    showPage("tracker");
  }, [showPage]);
  const leavePage = useCallback(() => {
    setOpenIssue(null);
    leaveView();
  }, [leaveView]);
  const { sidebarCollapsed: collapsed, toggleSidebar: toggleCollapsed } = layout;
  const toggleSidebar = useCallback(() => {
    // A page is wider than the column: first back to the chats.
    if (pageOpen) leavePage();
    else if (!narrow) toggleCollapsed();
    if (narrow) setDrawerOpen((open) => !open);
  }, [narrow, pageOpen, leavePage, toggleCollapsed]);
  /** An icon of the strip. The one of the list on show folds it away. */
  const goTo = (next: ShellView) => {
    const same = next === view && !pageOpen;
    if (next !== "tracker") setOpenIssue(null);
    setView(next);
    // The chats and the artifacts live in the column: it opens for them.
    if (!narrow && !PAGE_WIDTH[next] && (collapsed || same)) toggleCollapsed();
  };

  const {
    sessionById,
    threadStreaming,
    threadRetrying,
    openFiles,
    activeFilePath,
    notesOpen,
    notesActive,
    diffView,
    closeDiff,
  } = useChatTabs({ setDialog });
  const diffStatus = useGitStore((s) =>
    s.diffView ? s.statusByWorkspace[s.diffView.workspacePath] : undefined,
  );
  const sidebar = useChatSidebar({
    sessionById,
    threadStreaming,
    threadRetrying,
    collapseSidebarOnMobile: () => {},
    composerInputRef,
    setDialog,
  });
  const { active, workspaces } = sidebar;
  const selectConversation = useCallback(
    (id: string) => {
      leaveView();
      sidebar.handleThreadSelect(id);
    },
    [sidebar.handleThreadSelect],
  );
  // Sidebar clicks (#83 decision 1): already open = go there; plain = in place of the active
  // tab (a new tab when that one is pinned); Ctrl/middle = new tab; Ctrl+Alt = beside.
  const openConversation = useCallback(
    (id: string, mode: OpenMode = "replace") => {
      leaveView();
      const session = sessionFromThreadId(id);
      const layout = useSplitStore.getState();
      if (mode === "beside" && session) {
        const key = sessionKey(session.engine, session.sessionId, session.workspacePath);
        if (locate(layout, key)) {
          layout.openItem(chatItem(session), "beside");
          return;
        }
      }
      setNextOpenMode(mode);
      sidebar.handleThreadSelect(id);
    },
    [sidebar.handleThreadSelect],
  );
  const showConversation = useCallback(() => {
    dismissCenterSurfaces();
    leaveView();
  }, [leaveView]);
  const sidebarSections = useMemo(
    () => sidebar.sections ?? [{ id: null, name: "", repos: sidebar.repos }],
    [sidebar.sections, sidebar.repos],
  );
  const projects = useMemo(() => sidebarSections.flatMap(({ repos }) => repos), [sidebarSections]);
  const [askingProject, setAskingProject] = useState(false);
  const [addingProject, setAddingProject] = useState(false);
  // A folder just added: its chat opens once the project is listed.
  const [added, setAdded] = useState<string | null>(null);
  useEffect(() => {
    const project = added && projects.find(({ path }) => path === added);
    if (!project || !project.id) return;
    setAdded(null);
    sidebar.handleNewSessionInWorkspace(project.id);
  }, [added, projects, sidebar.handleNewSessionInWorkspace]);
  const stopAsking = useCallback(() => setAskingProject(false), []);
  // The question is in the column of the chats: without it, nothing is asked.
  const chatsShown = view === "conversation" && (narrow ? drawerOpen : !collapsed);
  useEffect(() => {
    if (!chatsShown) setAskingProject(false);
  }, [chatsShown]);
  const showChats = useCallback(() => {
    leaveView();
    if (narrow) setDrawerOpen(true);
    else if (collapsed) toggleCollapsed();
  }, [leaveView, narrow, collapsed, toggleCollapsed]);
  const addProject = useCallback(() => setAddingProject(true), []);
  const cloneProject = useCallback((source: CloneSource) => {
    const before = useChatStore.getState().active;
    void useCloning.getState().start(source, async (path) => {
      const [project] = await useChatStore.getState().addWorkspaces([path]);
      // Meanwhile the user may have gone to another chat: that one stays.
      if (project && useChatStore.getState().active === before) setAdded(project);
    });
  }, []);
  const newConversation = useCallback(() => {
    // Which project, unless there is only one it can be.
    if (projects.length > 1 && !scopedRepo(sidebarSections, readUiPrefs().sidebarScope)) {
      showChats();
      setAskingProject(true);
      return;
    }
    leaveView();
    closeDrawer();
    // Inside a project, a new chat is one of its own.
    const openId = active && sessionKey(active.engine, active.sessionId, active.workspacePath);
    const project = newChatProject(sidebarSections, readUiPrefs().sidebarScope, openId ?? null);
    if (project) sidebar.handleNewSessionInWorkspace(project);
    else void sidebar.handleNewSession();
  }, [sidebar.handleNewSession, sidebar.handleNewSessionInWorkspace, sidebarSections, projects, active, closeDrawer, showChats]);
  // An artifact opens in the conversation that made it, where it can be
  // changed by asking; if that is gone, in a new one that mentions the file.
  const openArtifact = useCallback(
    (item: Artifact) => {
      const { open } = useArtifacts.getState();
      closeDrawer();
      if (item.session && sessionById.has(item.session)) {
        sidebar.handleThreadSelect(item.session);
        void open(item.session, item.path, item.workspace);
        return;
      }
      const owner = item.workspace && ownerWorkspacePath(item.workspace, workspaces.map((w) => w.path));
      const project = workspaces.find((w) => w.path === owner);
      if (!project) {
        reportActionError(t("views.artifacts.noProject", { path: item.path }));
        return;
      }
      sidebar.handleNewSessionInWorkspace(project.id);
      const { active: opened, requestMention } = useChatStore.getState();
      if (!opened) return;
      void open(sessionKey(opened.engine, opened.sessionId, opened.workspacePath), item.path, project.path);
      requestMention(item.path);
    },
    [sessionById, workspaces, t, closeDrawer, sidebar.handleThreadSelect, sidebar.handleNewSessionInWorkspace],
  );
  useEffect(() => void useArtifacts.getState().load(), []);
  const newInProject = useCallback((workspaceId: string) => {
    closeDrawer();
    leaveView();
    sidebar.handleNewSessionInWorkspace(workspaceId);
  }, [closeDrawer, sidebar.handleNewSessionInWorkspace]);
  // An issue's text goes in the composer of a new conversation, under anything
  // already written there; the user reads it and sends it.
  const workOn = useCallback((path: string, text: string) => {
    sidebar.startNewChat(path, undefined, () => {
      dismissCenterSurfaces();
      leavePage();
      closeDrawer();
      // This runs just before the conversation becomes the active one.
      queueMicrotask(() => {
        useChatStore.getState().addToDraft(text);
        focusComposerWhenVisible(composerInputRef);
      });
    });
  }, [sidebar.startNewChat, composerInputRef, leavePage, closeDrawer]);
  const waitingIds = useWaitingIds();
  // Git of every project, and over the conversation what is read of it.
  const places = useProjectPlaces();
  const works = useWorks();
  useAgentPlaces();

  const activeThreadId = active?.sessionId ? `${active.engine}/${active.sessionId}` : null;
  const activeSession = activeThreadId ? sessionById.get(activeThreadId) : undefined;
  // A conversation started in a subfolder belongs to the enclosing project.
  const projectPath = active ? ownerWorkspacePath(active.workspacePath, workspaces.map((w) => w.path)) : null;
  const chat = active ? sessionKey(active.engine, active.sessionId, active.workspacePath) : undefined;
  // What Git, Files and Terminal show: another worktree, if the user chose it.
  const looked = useLookedFolder(chat, active?.workspacePath ?? null) ?? undefined;
  const looksElsewhere = useLooking((s) => chat !== undefined && s.looks[chat] !== undefined);
  // The window goes with the chat on screen: its work, in place of the one before.
  const workFolder = useWorkFolder(active);
  useEffect(() => {
    if (workFolder) followFolder(workFolder);
    else stopReading();
  }, [chat, workFolder]);
  // A copy asked for from a page: what follows (its progress, then its new
  // chat) is beside the chats, so the page makes room.
  const making = useWorktreeStore((s) => s.pending.at(-1));
  const makingChat = making?.openSessionAfter ? making.creationId : undefined;
  useEffect(() => {
    if (makingChat) leavePage();
  }, [makingChat, leavePage]);
  const worktreeActions = {
    // Only to write its numbers on the row: nothing to say when it fails.
    onRead: (place: ProjectPlace, again: boolean) =>
      void openPlace(place).then(() => useGitStore.getState().refresh(place.path, again)).catch(() => undefined),
    onChanges: (place: ProjectPlace) =>
      void openPlace(place).then(() => {
        if (pageOpen || homeOpen) leavePage();
        openChanges(place.path);
      }, (error: unknown) => reportActionError(errorText(error))),
  };
  useLookUpkeep(chat, active?.workspacePath, looked, looksElsewhere || LOOKING_PANES.some((id) => panels.isShown(id)));
  const gitStatus = useGitStore((s) => (looked ? s.statusByWorkspace[looked] : undefined));
  const changes = useMemo(() => {
    const files = gitStatus ? changedFiles(gitStatus) : [];
    const sum = (of: "additions" | "deletions") => files.reduce((n, file) => n + (file[of] ?? 0), 0);
    return { files: files.length, additions: sum("additions"), deletions: sum("deletions") };
  }, [gitStatus]);

  // Ctrl+W: the shown tab of the active pane (a file with unsaved edits asks first, through the close guard).
  const closeActiveTab = useCallback(() => {
    const key = layoutActiveKey(useSplitStore.getState());
    if (key) useSplitStore.getState().closeTab(key);
  }, []);
  useEffect(
    () =>
      setCloseGuard((item) => {
        if (item.kind !== "file" || !useFilesStore.getState().dirtyPaths[item.path]) return true;
        setDialog({ kind: "closeFile", path: item.path });
        return false;
      }),
    [],
  );
  // The title follows the active pane: a file tab shows its name.
  const shownFile = useSplitStore((s) => {
    const key = layoutActiveKey(s);
    return key?.startsWith(FILE_KEY_PREFIX) ? key.slice(FILE_KEY_PREFIX.length) : null;
  });
  const shownFileName = useFilesStore((s) => (shownFile ? (s.fileStates[shownFile]?.name ?? fileName(shownFile)) : null));
  const shownTerminal = useSplitStore((s) => {
    const key = layoutActiveKey(s);
    const item = key ? locate(s, key)?.item : undefined;
    return item?.kind === "terminal" ? item : null;
  });
  const terminalName = useTerminalTitle(shownTerminal?.id ?? null, shownTerminal?.workspacePath ?? "").title;
  const panePath = looked;
  // Also the one of the conversation, which is out of sight meanwhile.
  const runningHere = useCommandRunning(panePath);
  const runningAtHome = useCommandRunning(active?.workspacePath);
  const commandRunning = runningHere || runningAtHome;
  const showPane = useCallback((id: PaneId) => {
    if (id === "terminal") ensureShell(panePath);
    panels.show(id);
  }, [panePath, panels.show]);
  const togglePane = useCallback((id: PaneId) => {
    if (id === "terminal" && !panels.isShown(id)) ensureShell(panePath);
    panels.toggle(id);
  }, [panePath, panels.isShown, panels.toggle]);
  const toggleTerminal = () => togglePane("terminal");
  const chooseWorktree = async () => {
    if (chat === undefined || !active) return;
    const project = active.workspacePath;
    await refreshWorktrees(project);
    // Another conversation was opened meanwhile.
    const now = useChatStore.getState().active;
    if (!now || sessionKey(now.engine, now.sessionId, now.workspacePath) !== chat) return;
    const { lists, failed } = useLooking.getState();
    if (failed[project]) return reportActionError(failed[project]);
    if ((lists[project]?.length ?? 0) < 2) return reportActionError(t("worktree.look.none"));
    panels.show("changes");
    useLooking.setState({ asked: chat });
  };
  // One Browser for the window: it stays on its page while the chats change.
  const browserProject = useSites((s) => browsedProject(s, active?.workspacePath ?? null));
  const newPage = useSites((s) => hasUnseen(s));
  // A link was clicked, or an agent opened a page.
  const siteRequests = useSites((s) => s.requests);
  const siteRequestsSeen = useRef(siteRequests);
  useEffect(() => {
    if (siteRequests === siteRequestsSeen.current) return;
    siteRequestsSeen.current = siteRequests;
    usePanelsStore.getState().show("site");
  }, [siteRequests]);

  // The side-panel command shows the files here; Changes has its own key.
  useLayoutCommands(() => togglePane("files"), toggleSidebar);
  useShellShortcuts({
    sections: sidebarSections,
    activeThreadId,
    onSelectConversation: selectConversation,
    onTogglePane: togglePane,
  });
  useShellCommands({
    active: active ?? null,
    sections: sidebarSections,
    onNewConversation: newConversation,
    onAddProject: addProject,
    onOpenPane: showPane,
    onLookAtWorktree: () => void chooseWorktree(),
    onSelectConversation: selectConversation,
    onOpenHit: (hit) => {
      const id = `${hit.engine}/${hit.sessionId}`;
      if (sessionById.has(id)) return selectConversation(id);
      // Indexed but not in the loaded list (an archived project's).
      leaveView();
      void useChatStore.getState().selectSession(hit.engine, hit.sessionId, hit.workspacePath);
    },
  });
  useChatPageLifecycle(init, gitRefresh, active?.workspacePath);
  useChatShortcutHandlers(active?.workspacePath, toggleTerminal, newConversation, closeActiveTab);

  // The terminal store's `open` flag is what other features flip to show a
  // shell (CLI login and install flows in settings, chat links). In this
  // shell the terminal is a top-right panel, so keep the two in step.
  const terminalOpen = useTerminalStore((s) => s.open);
  const terminalShown = panels.isShown("terminal");
  const showPaneNow = useRef(showPane);
  showPaneNow.current = showPane;
  useEffect(() => {
    // Only when the flag rises: changing project must not open a terminal.
    if (terminalOpen) showPaneNow.current("terminal");
  }, [terminalOpen]);
  useEffect(() => {
    if (!terminalShown && useTerminalStore.getState().open) useTerminalStore.getState().closePanel();
  }, [terminalShown]);

  // Typing with nothing focused writes in the composer (#34): no need to
  // click it first after reading or clicking around the timeline.
  useEffect(() => {
    if (!active || pageOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (!shouldTypeIntoComposer(e, document.activeElement)) return;
      const composer = composerInputRef.current;
      if (!composer) return;
      e.preventDefault();
      composer.focus();
      composer.insertText(e.key);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, pageOpen, composerInputRef]);

  const title = homeOpen
    ? ""
    : shownFileName
    ? shownFileName
    : shownTerminal
    ? terminalName
    : activeSession
    ? sessionTitle(activeSession, t("chat.untitledSession"))
    : active
      ? t("shell.newConversation")
      : "";

  const chats = (
    <ProjectSidebar
        sections={sidebarSections}
        places={places}
        // A conversation not used yet has a row too.
        activeThreadId={activeThreadId ?? (active && sessionKey(active.engine, null, active.workspacePath))}
        waitingIds={waitingIds}
        onThreadSelect={(id: string, mode?: OpenMode) => {
          closeDrawer();
          openConversation(id, mode);
        }}
        onThreadAction={sidebar.handleThreadAction}
        onCopyThreadId={sidebar.handleCopyThreadId}
        here={projects.find(({ path, worktrees }) => [path, ...(worktrees ?? []).map((each) => each.path)].includes(active?.workspacePath ?? ""))?.id}
        asking={askingProject}
        onStopAsking={stopAsking}
        onNew={newConversation}
        onNewInProject={newInProject}
        onClone={cloneProject}
        onAddProject={addProject}
        onSetProjectAlias={sidebar.handleWorkspaceAlias}
        onSetProjectArchived={sidebar.handleSetWorkspaceArchived}
        onSetProjectPinned={sidebar.handleSetWorkspacePinned}
        onNewWorktree={sidebar.handleNewWorktree}
        onDeleteWorktree={sidebar.handleDeleteWorktree}
        worktreeActions={worktreeActions}
        onReorderProjects={sidebar.handleReorderWorkspaces}
    />
  );
  const readInGit = (what: Reading) => {
    closeDrawer();
    useReading.setState({ now: what, folder: null });
  };
  const column =
    view === "tasks" ? (
      <TasksPage onClose={leavePage} onOpenIssue={showIssue} />
    ) : view === "tracker" ? (
      <TrackerPage workspaces={workspaces} activePath={projectPath ?? active?.workspacePath ?? null} openIssue={openIssue} onWork={workOn} onClose={leavePage} />
    ) : view === "skills" ? (
      <SkillsPage onClose={leavePage} />
    ) : view === "mcp" ? (
      <McpPage onClose={leavePage} />
    ) : view === "git" ? (
      <GitPage places={places} works={works} onRead={readInGit} />
    ) : view === "artifacts" ? (
      <ArtifactList sessionById={sessionById} onOpen={openArtifact} />
    ) : (
      chats
    );

  // One header: the tab row of the top-right pane ends with the panels of
  // the conversation, icons only, and the window's buttons; in a narrow window
  // it also opens the left panel. Where you are is under the composer.
  const cornerControls = useMemo(
    () => (windowControls ? <WindowControls variant="tiny" className="pl-1.5" /> : null),
    [windowControls],
  );
  const rowEnd = (
    <>
      {narrow && (
        <IconButton icon="sidebarOpen" size="sm" label={t("shell.expandSidebar")} shortcut={sidebarKeys ?? undefined} onClick={toggleSidebar} />
      )}
      <PaneSwitches hasProject={active !== null} isShown={panels.isShown} onToggle={togglePane} changes={changes} running={commandRunning} newPage={newPage} />
      {!panelBeside && cornerControls}
    </>
  );

  return (
    <MotionConfig reducedMotion="user">
    <SplitDragProvider>
      <EngineLoginContext.Provider value={engineLogin}>
        <div className="k-root k-window-frame flex h-dvh w-full flex-col overflow-hidden">
          {/* No top bar: the left panel and the work are two sheets on the
              window's background, which is its drag region. */}
          <div className="flex min-h-0 flex-1" data-tauri-drag-region>
          {/* Where you are is shown by the sidebar and the tab; the title
              stays only for screen readers. */}
          <h1 className="sr-only">{title}</h1>
          <LeftPanel
            view={view}
            collapsed={collapsed}
            narrow={narrow}
            shown={drawerOpen}
            corner={windowControls}
            onBack={leavePage}
            onHide={closeDrawer}
            strip={
              <Strip
                view={view}
                collapsed={collapsed && !narrow}
                waiting={waitingIds.size}
                onGo={goTo}
                onOpenSettings={() => navigate("/settings")}
                onOpenAbout={() => navigate("/settings?page=about")}
              />
            }
          >
            <Suspense fallback={null}>{column}</Suspense>
          </LeftPanel>

          {/* Panels kept beside the conversation take their room from it. */}
          <div style={{ marginRight: "var(--k-dock, 0px)" }} className="relative flex min-h-0 min-w-0 flex-1 flex-col p-2" data-tauri-drag-region {...(narrow && drawerOpen && { inert: "" })}>
            {/* The card stands off the background by its tone alone: no edge. */}
            {(reading || readFolder) && (
              // Beside the card and not in it, where its shadow would be cut.
              <div className="pointer-events-none absolute inset-2 z-20">
                <GitWindow key="git" side={view === "git" ? "left" : "right"}>
                  <Suspense fallback={null}>
                    {reading && <GitReader reading={reading} works={works} onClose={stopReading} />}
                    {readFolder && <FolderReading key={readFolder} path={readFolder} places={places} works={works} />}
                  </Suspense>
                </GitWindow>
              </div>
            )}
            {/* Pressing on the conversation puts away the page over it. */}
            <div onPointerDownCapture={pageOpen ? leavePage : undefined} className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[var(--k-radius-sheet)] bg-sheet shadow-[var(--k-shadow-card)]">
            {/* The sheet: the conversation. The panels are glass over it (PanelHost). */}
            <div className="flex min-h-0 flex-1 overflow-hidden">
              <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              {actionError && (
                <ErrorBanner className="mx-4 mt-2" message={`${t("common.error")}: ${actionError}`} onDismiss={dismissActionError} />
              )}
              <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
                {homeOpen ? (
                  <div key="home" className="k-enter flex min-h-0 min-w-0 flex-1">
                  <HomePage
                    sections={sidebarSections}
                    waitingIds={waitingIds}
                    onSelectConversation={selectConversation}
                    onNewConversation={newConversation}
                    onAddProject={addProject}
                    onOpenUsage={() => navigate("/settings?page=usage")}
                    onOpenArtifact={openArtifact}
                  />
                  </div>
                ) : (
                <div key="chat" className="k-fade flex min-h-0 min-w-0 flex-1">
                <ChatCenterPane
                  active={active}
                  engines={engines}
                  openFiles={openFiles}
                  activeFilePath={activeFilePath}
                  notesOpen={notesOpen}
                  notesActive={notesActive}
                  diffView={diffView}
                  diffStatus={diffStatus}
                  closeDiff={closeDiff}
                  fileTabs
                  rowEnd={rowEnd}
                />
                </div>
                )}
              </div>
              </div>
            </div>
            </div>
            {statusBar}
          </div>

          </div>
          <AddProjectDialog
            open={addingProject}
            onClose={() => setAddingProject(false)}
            onFolder={async () => {
              const path = await sidebar.handleAddWorkspace();
              setAdded(path);
              return path !== null;
            }}
            onClone={(source) => {
              // Its progress is over the chats.
              showChats();
              cloneProject(source);
            }}
          />
          <ChatPageDialogs dialog={dialog} onClose={() => setDialog(null)} />
          <PanelHost panels={panels} workspacePath={active?.workspacePath ?? null} lookedPath={looked ?? null} chat={chat} browserProject={browserProject ?? undefined} left={narrow ? null : 2 * EDGE + STRIP + (collapsed ? 0 : COLUMN)} corner={cornerControls} />
          <HandoffHost onOpenConversation={selectConversation} onShowConversation={showConversation} />
          <TabSwitcher />
          <MenuHost fallback={() => null} />
        </div>
      </EngineLoginContext.Provider>
    </SplitDragProvider>
    </MotionConfig>
  );
}

/** A printable key pressed while nothing has focus (the page body), with no
 *  shortcut modifier and no modal open: it belongs in the composer. */
export function shouldTypeIntoComposer(
  e: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "isComposing" | "defaultPrevented">,
  focused: Element | null,
): boolean {
  if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return false;
  if (e.key.length !== 1 || e.key === " ") return false;
  if (focused && focused !== document.body) return false;
  return document.querySelector('[aria-modal="true"]') === null;
}
