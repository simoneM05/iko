import { ownerWorkspacePath } from "@thock/chat/features/chat/session-owner";
import { focusComposerWhenVisible } from "@thock/chat/features/chat/focus-composer";
import { sessionKey } from "@thock/chat/features/chat/store/persistence";
import { dismissCenterSurfaces } from "@thock/workbench/features/chat/center-surfaces";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { sessionTitle } from "@thock/ipc/session-title";
import { useChatStore } from "@thock/chat/features/chat/store";
import { pendingInteractions } from "@thock/chat/features/chat/pending-interactions";
import { useChatTabs } from "@thock/chat/features/chat/use-chat-tabs";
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
import { useTerminalStore } from "@thock/terminal/features/terminal/store";
import { IconButton } from "@thock/ui/kit/primitives";
import { ProjectSidebar } from "./sidebar/ProjectSidebar";
import { RAIL_WIDTH, ShellRail } from "./sidebar/ShellRail";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { kSlow } from "@thock/ui/kit/motion";
import { HomePage } from "./home/HomePage";
import { WipPage } from "./views/WipPage";
import { startReminders } from "@/features/tasks/reminders";
import { useTasks } from "@/features/tasks/store";
import { TrackerPage } from "./views/tracker/TrackerPage";
import { ArtifactsPage } from "./views/ArtifactsPage";
import type { ShellView } from "./shell-view";
import { useArtifacts } from "@thock/chat/features/chat/artifact-panel/store";
import type { Artifact } from "@thock/ipc";
import { browsedProject, hasUnseen, useSites } from "@thock/workbench/features/site/store";
import { refreshWorktrees, useLookedFolder, useLooking } from "@thock/workbench/looking";
import { reportActionError } from "@thock/workbench/session";
import { PaneSwitches } from "./pane/PaneSwitches";
import { PanelHost } from "./pane/PanelHost";
import { ensureShell } from "./pane/ensure-shell";
import { LOOKING_PANES } from "./pane/look/LookStrip";
import { useLookUpkeep } from "./pane/look/use-look";
import { HandoffHost } from "@thock/chat/features/chat/handoff/HandoffHost";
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

/** The left sidebar's card, and the gap on each side of it (ui-ux-spec, new shell). */
const SIDEBAR_WIDTH = 264;
/** --k-dur-slow: what the card takes to fold. */
const FOLD_MS = 240;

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
 * New three-zone shell (docs/ricerca/design/shell-e-tastiera.md):
 * projects → conversations | conversation | one right pane, closed at start.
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
  // Narrow window (#35): the sidebar turns into a drawer over the sheet.
  const width = useShellWidth();
  const panels = usePanels();
  const panelBeside = usePanelsStore((s) => s.beside);
  // The Home sits in the sheet in place of the conversation until one is picked.
  const [view, setView] = useState<ShellView>("conversation");
  // Any view other than the conversation takes the sheet (Home, In progress, Tracker, Artifacts).
  const homeOpen = view !== "conversation";
  // A wide window with the sidebar closed keeps an icon rail, not nothing.
  const showRail = width === "wide" && layout.sidebarCollapsed;
  // While the card closes it still holds the full sidebar, cut by its edge;
  // the icons take its place at the end, at the same point.
  const [folded, setFolded] = useState(showRail);
  if (!showRail && folded) setFolded(false);
  useEffect(() => {
    if (!showRail) return;
    const timer = setTimeout(() => setFolded(true), FOLD_MS);
    return () => clearTimeout(timer);
  }, [showRail]);
  // No left column at all: the top bar opens the drawer.
  const bare = width !== "wide";
  const cardWidth = showRail ? RAIL_WIDTH : SIDEBAR_WIDTH;
  const leftWidth = cardWidth;
  const leaveView = useCallback(() => setView("conversation"), []);
  const [drawerOpen, setDrawerOpen] = useState(false);
  // Reminders: this window raises them; clicking one opens the Tasks panel.
  useEffect(() => (isWeb ? undefined : startReminders()), []);
  const taskRequests = useTasks((s) => s.openRequests);
  useEffect(() => {
    if (taskRequests > 0) panels.show("tasks");
  }, [taskRequests, panels.show]);
  useEffect(() => {
    if (width === "wide") setDrawerOpen(false);
  }, [width]);
  const toggleSidebar = useCallback(() => {
    if (width !== "wide") setDrawerOpen((open) => !open);
    else layout.toggleSidebar();
  }, [width, layout.toggleSidebar]);
  const closeDrawer = useCallback(() => setDrawerOpen(false), []);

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
  const newConversation = useCallback(() => {
    leaveView();
    void sidebar.handleNewSession();
  }, [sidebar.handleNewSession]);
  // An artifact opens in the conversation that made it, where it can be
  // changed by asking; if that is gone, in a new one that mentions the file.
  const openArtifact = useCallback(
    (item: Artifact) => {
      const { open } = useArtifacts.getState();
      leaveView();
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
    [sessionById, workspaces, t, sidebar.handleThreadSelect, sidebar.handleNewSessionInWorkspace],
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
      leaveView();
      // This runs just before the conversation becomes the active one.
      queueMicrotask(() => {
        useChatStore.getState().addToDraft(text);
        focusComposerWhenVisible(composerInputRef);
      });
    });
  }, [sidebar.startNewChat, composerInputRef]);
  const waitingIds = useWaitingIds();
  const sidebarSections = useMemo(
    () => sidebar.sections ?? [{ id: null, name: "", repos: sidebar.repos }],
    [sidebar.sections, sidebar.repos],
  );

  const activeThreadId = active?.sessionId ? `${active.engine}/${active.sessionId}` : null;
  const activeSession = activeThreadId ? sessionById.get(activeThreadId) : undefined;
  // A conversation started in a subfolder belongs to the enclosing project.
  const projectPath = active ? ownerWorkspacePath(active.workspacePath, workspaces.map((w) => w.path)) : null;
  const chat = active ? sessionKey(active.engine, active.sessionId, active.workspacePath) : undefined;
  // What Git, Files and Terminal show: another worktree, if the user chose it.
  const looked = useLookedFolder(chat, active?.workspacePath ?? null) ?? undefined;
  const looksElsewhere = useLooking((s) => chat !== undefined && s.looks[chat] !== undefined);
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
    onAddProject: () => void sidebar.handleAddWorkspace(),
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
    if (!active) return;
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
  }, [active, composerInputRef]);

  // Esc closes the drawer first: it covers everything else.
  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      setDrawerOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawerOpen]);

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

  const sidebarEl = (
            <ProjectSidebar
        sections={sidebarSections}
        // A conversation not used yet has a row too.
        activeThreadId={activeThreadId ?? (active && sessionKey(active.engine, null, active.workspacePath))}
        waitingIds={waitingIds}
        onThreadSelect={(id: string, mode?: OpenMode) => {
          closeDrawer();
          openConversation(id, mode);
        }}
        onThreadAction={sidebar.handleThreadAction}
        onCopyThreadId={sidebar.handleCopyThreadId}
        onNewConversation={() => {
          closeDrawer();
          newConversation();
        }}
        onOpenSettingsPage={(page) => navigate(`/settings?page=${page}`)}
        onNewInProject={newInProject}
        onAddProject={() => void sidebar.handleAddWorkspace()}
        onOpenSettings={() => navigate("/settings")}
        onSetProjectAlias={sidebar.handleWorkspaceAlias}
        onSetProjectArchived={sidebar.handleSetWorkspaceArchived}
        onSetProjectPinned={sidebar.handleSetWorkspacePinned}
        onNewWorktree={sidebar.handleNewWorktree}
        onDeleteWorktree={sidebar.handleDeleteWorktree}
        onReorderProjects={sidebar.handleReorderWorkspaces}
        onPageOpened={closeDrawer}
      />
  );

  // One header: the tab row of the top-right pane ends with the panels of
  // the conversation, icons only; without a full sidebar also its button and
  // the window's buttons. Where you are (project, branch) is under the composer.
  const cornerControls = useMemo(
    () => ((bare || folded) && windowControls ? <WindowControls variant="tiny" className="pl-1.5" /> : null),
    [bare, folded, windowControls],
  );
  const rowEnd = (
    <>
      {bare && (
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
          {/* No top bar: the sidebar sits on the window's background up to the
              top, with the window's buttons in its head and the name and plan
              limits at its foot; the work is one card with its own title row.
              The background around the card is the window's drag region. */}
          <div className="flex min-h-0 flex-1" data-tauri-drag-region>
          {/* Where you are is shown by the sidebar and the tab; the title
              stays only for screen readers. */}
          <h1 className="sr-only">{title}</h1>
          {width === "wide" && (
            // The sidebar, on the window's background, folding between the
            // full list and the icon rail. Its place in the layout changes at
            // once and only the panel moves, over the sheet: the conversation is
            // laid out once, not on every frame. Each content keeps its width.
            <div style={{ width: leftWidth }} className="relative z-10 shrink-0">
              <div
                style={{ width: cardWidth }}
                className="absolute inset-y-0 left-0 overflow-hidden bg-frame transition-[width] duration-(--k-dur-slow) ease-(--k-ease)"
              >
              <div style={{ width: (folded ? RAIL_WIDTH : SIDEBAR_WIDTH) - 1 }} className="flex h-full flex-col">
              <div className={folded ? "flex h-10 shrink-0 items-center justify-center" : "flex h-10 shrink-0 items-center gap-1 pr-2 pl-3"} data-tauri-drag-region>
                {!folded && windowControls && <WindowControls variant="tiny" closeFirst />}
                {!folded && <div className="min-w-0 flex-1 self-stretch" data-tauri-drag-region />}
                <IconButton
                  icon={folded ? "sidebarOpen" : "sidebarClose"}
                  size="sm"
                  label={t(folded ? "shell.expandSidebar" : "shell.collapseSidebar")}
                  shortcut={sidebarKeys ?? undefined}
                  onClick={toggleSidebar}
                />
              </div>
              <div className="min-h-0 flex-1">
              {folded ? (
                <ShellRail
                  sections={sidebarSections}
                  waitingIds={waitingIds}
                  activeThreadId={activeThreadId}
                  view={view}
                  onExpand={toggleSidebar}
                  onNewConversation={newConversation}
                  onOpenSettings={() => navigate("/settings")}
                />
              ) : (
                sidebarEl
              )}
              </div>
              </div>
              </div>
            </div>
          )}
          <AnimatePresence>
            {drawerOpen && width !== "wide" && (
              <>
                {/* Drawer over the sheet; a click on the scrim or Esc closes it. */}
                <motion.div
                  key="drawer-scrim"
                  aria-hidden
                  className="fixed inset-0 z-40 bg-[var(--k-overlay)]"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={kSlow}
                  onClick={closeDrawer}
                />
                <motion.div
                  key="drawer"
                  role="dialog"
                  aria-modal="true"
                  aria-label={t("shell.projects")}
                  style={{ width: SIDEBAR_WIDTH }}
                  className="fixed inset-y-0 left-0 z-50 max-w-[85vw] bg-sheet pt-3 shadow-dialog"
                  initial={{ x: "-100%" }}
                  animate={{ x: 0 }}
                  exit={{ x: "-100%" }}
                  transition={kSlow}
                >
                  {sidebarEl}
                </motion.div>
              </>
            )}
          </AnimatePresence>

          {/* Panels kept beside the conversation take their room from it. */}
          <div style={{ marginRight: "var(--k-dock, 0px)" }} className={bare ? "flex min-h-0 min-w-0 flex-1 flex-col p-2" : "flex min-h-0 min-w-0 flex-1 flex-col py-2 pr-2"} data-tauri-drag-region>
            {/* The card stands off the background by its tone alone: no edge. */}
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[var(--k-radius-sheet)] bg-sheet shadow-[var(--k-shadow-card)]">
            {/* The sheet: the conversation. The panels are glass over it (PanelHost). */}
            <div className="flex min-h-0 flex-1 overflow-hidden">
              <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              {actionError && (
                <ErrorBanner className="mx-4 mt-2" message={`${t("common.error")}: ${actionError}`} onDismiss={dismissActionError} />
              )}
              <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
                {view === "wip" ? (
                  <div key="wip" className="k-enter flex min-h-0 min-w-0 flex-1">
                    <WipPage sections={sidebarSections} waitingIds={waitingIds} onSelectConversation={selectConversation} />
                  </div>
                ) : view === "tracker" ? (
                  <div key="tracker" className="k-enter flex min-h-0 min-w-0 flex-1">
                    <TrackerPage workspaces={workspaces} activePath={projectPath ?? active?.workspacePath ?? null} onWork={workOn} />
                  </div>
                ) : view === "artifacts" ? (
                  <div key="artifacts" className="k-enter flex min-h-0 min-w-0 flex-1">
                    <ArtifactsPage onOpen={openArtifact} />
                  </div>
                ) : homeOpen ? (
                  <div key="home" className="k-enter flex min-h-0 min-w-0 flex-1">
                  <HomePage
                    sections={sidebarSections}
                    waitingIds={waitingIds}
                    onSelectConversation={selectConversation}
                    onNewConversation={newConversation}
                    onAddProject={() => void sidebar.handleAddWorkspace()}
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
          <ChatPageDialogs dialog={dialog} onClose={() => setDialog(null)} />
          <PanelHost panels={panels} workspacePath={active?.workspacePath ?? null} lookedPath={looked ?? null} chat={chat} browserProject={browserProject ?? undefined} left={width === "wide" ? leftWidth : null} corner={cornerControls} />
          <HandoffHost onOpenConversation={selectConversation} onShowConversation={showConversation} />
          <TabSwitcher />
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
