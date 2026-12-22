import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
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
import { runShortcutAction } from "@thock/workbench/features/shortcuts/runtime";
import { Icon, IconButton, Kbd, ThockMark, kx } from "@thock/ui/kit/primitives";
import { LimitsIndicator } from "./limits/LimitsIndicator";
import { ProjectSidebar } from "./sidebar/ProjectSidebar";
import { RAIL_WIDTH, ShellRail } from "./sidebar/ShellRail";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { kSlow } from "@thock/ui/kit/motion";
import { HomePage } from "./home/HomePage";
import { WipPage } from "./views/WipPage";
import { TasksPage } from "./views/tasks/TasksPage";
import { startReminders } from "./views/tasks/reminders";
import { useTasks } from "./views/tasks/store";
import { TrackerPage } from "./views/tracker/TrackerPage";
import { ArtifactsPage } from "./views/ArtifactsPage";
import type { ShellView } from "./sidebar/SidebarGroups";
import { ArtifactSplit, useArtifactSplit } from "./pane/ArtifactSplit";
import { artifactsOf, useArtifacts } from "@thock/chat/features/chat/artifact-panel/store";
import { lastCreatedPage } from "@thock/chat/features/chat/artifact-panel/follow-edits";
import type { Artifact } from "@thock/ipc";
import { reportActionError } from "@thock/workbench/session";
import { PaneSwitches, SideContent, SidePanel } from "./pane/SidePanel";
import { ensureShell, TerminalPanel } from "./pane/TerminalPanel";
import { usePanels } from "./pane/use-panels";
import { useShellLayout, useShellWidth, useTightWindow, type PaneId } from "./layout-state";
import { engineLogin } from "./engine-login";
import { useShellCommands } from "./use-shell-commands";
import { useShellShortcuts } from "./use-shell-shortcuts";
import { useShortcutKeys } from "@thock/workbench/features/shortcuts/keys";
import { WindowControls } from "@thock/workbench/components/application/window-controls";
import { isWeb } from "@thock/ipc/platform";
import { needsWindowControls } from "@thock/workbench/features/settings/titlebar";

/** The left sidebar's card, and the gap on each side of it (ui-ux-spec, new shell). */
const SIDEBAR_WIDTH = 264;
const GAP = 8;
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
  const paletteKeys = useShortcutKeys("commandPalette");
  const openPalette = () => runShortcutAction("commandPalette");
  // Narrow window (#35): the sidebar turns into a drawer over the sheet.
  const width = useShellWidth();
  const panels = usePanels();
  const closeSide = useCallback(() => {
    panels.hide("changes");
    panels.hide("files");
  }, [panels.hide]);
  // The Home sits in the sheet in place of the conversation until one is picked.
  const [view, setView] = useState<ShellView>("conversation");
  // Any view other than the conversation takes the sheet (Home, In progress, Tasks, Tracker, Artifacts).
  const homeOpen = view !== "conversation";
  const activeKey = useChatStore((s) =>
    s.active ? sessionKey(s.active.engine, s.active.sessionId, s.active.workspacePath) : null,
  );
  const artifact = useArtifactSplit({
    sessionKey: homeOpen ? null : activeKey,
    pane: panels.side,
    closePane: closeSide,
  });
  const tight = useTightWindow() && panels.side !== null;
  // A wide window with the sidebar closed keeps an icon rail, not nothing.
  const showRail = width === "wide" && (layout.sidebarCollapsed || tight || artifact.foldsSidebar);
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
  const leftWidth = cardWidth + 2 * GAP;
  const setHomeOpen = useCallback((open: boolean) => setView(open ? "home" : "conversation"), []);
  const [drawerOpen, setDrawerOpen] = useState(false);
  // Reminders: this window raises them; clicking one opens the Tasks view.
  useEffect(() => (isWeb ? undefined : startReminders()), []);
  const taskRequests = useTasks((s) => s.openRequests);
  useEffect(() => {
    if (taskRequests === 0) return;
    dismissCenterSurfaces();
    setView("tasks");
  }, [taskRequests]);
  useEffect(() => {
    if (width === "wide" && !tight) setDrawerOpen(false);
  }, [width, tight]);
  const toggleSidebar = useCallback(() => {
    if (width !== "wide") setDrawerOpen((open) => !open);
    else if (artifact.foldsSidebar) {
      // Folded by the artifact: opening it is the user's word over that.
      artifact.unfold();
      if (layout.sidebarCollapsed) layout.toggleSidebar();
    } else if (tight) setDrawerOpen((open) => !open);
    else layout.toggleSidebar();
  }, [width, tight, layout.sidebarCollapsed, layout.toggleSidebar, artifact.foldsSidebar, artifact.unfold]);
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
      setHomeOpen(false);
      sidebar.handleThreadSelect(id);
    },
    [sidebar.handleThreadSelect],
  );
  // Sidebar clicks (#83 decision 1): already open = go there; plain = in place of the active
  // tab (a new tab when that one is pinned); Ctrl/middle = new tab; Ctrl+Alt = beside.
  const openConversation = useCallback(
    (id: string, mode: OpenMode = "replace") => {
      setHomeOpen(false);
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
  const newConversation = useCallback(() => {
    setHomeOpen(false);
    void sidebar.handleNewSession();
  }, [sidebar.handleNewSession]);
  // An artifact opens beside the conversation that made it, where it can be
  // changed by asking; if that is gone, in a new one that mentions the file.
  const openArtifact = useCallback(
    (item: Artifact) => {
      const { open } = useArtifacts.getState();
      setHomeOpen(false);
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
  const artifactItems = useArtifacts((s) => s.items);
  const activeArtifact = useMemo(() => artifactsOf(artifactItems, activeKey)[0], [artifactItems, activeKey]);
  const activeStreaming = useChatStore((s) => activeKey !== null && s.streamingByKey[activeKey] === true);
  // Pages from before they were followed are found in the conversation itself;
  // not while it streams, when the rows change many times a second.
  const settledMessages = useChatStore((s) =>
    activeKey !== null && !s.streamingByKey[activeKey] ? s.bySession[activeKey]?.messages : undefined,
  );
  const artifactPath = useMemo(
    () => activeArtifact?.path ??
      (settledMessages && active ? lastCreatedPage(settledMessages, active.workspacePath) : null),
    [activeArtifact, settledMessages, active?.workspacePath],
  );
  const newInProject = useCallback((workspaceId: string) => {
    closeDrawer();
    setHomeOpen(false);
    sidebar.handleNewSessionInWorkspace(workspaceId);
  }, [closeDrawer, sidebar.handleNewSessionInWorkspace]);
  // An issue's text goes in the composer of a new conversation, under anything
  // already written there; the user reads it and sends it.
  const workOn = useCallback((path: string, text: string) => {
    sidebar.startNewChat(path, undefined, () => {
      dismissCenterSurfaces();
      setHomeOpen(false);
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
  const gitStatus = useGitStore((s) => (active ? s.statusByWorkspace[active.workspacePath] : undefined));
  const changeCount = useMemo(() => (gitStatus ? changedFiles(gitStatus).length : 0), [gitStatus]);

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
  const single = width !== "wide";
  const panePath = active?.workspacePath;
  const showPane = useCallback((id: PaneId) => {
    if (id === "terminal") ensureShell(panePath);
    panels.show(id);
  }, [panePath, panels.show]);
  const togglePane = useCallback((id: PaneId) => {
    if (id === "terminal" && !panels.isShown(id)) ensureShell(panePath);
    panels.toggle(id);
  }, [panePath, panels.isShown, panels.toggle]);
  const toggleTerminal = () => togglePane("terminal");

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
    onSelectConversation: selectConversation,
    onOpenHit: (hit) => {
      const id = `${hit.engine}/${hit.sessionId}`;
      if (sessionById.has(id)) return selectConversation(id);
      // Indexed but not in the loaded list (an archived project's).
      setHomeOpen(false);
      void useChatStore.getState().selectSession(hit.engine, hit.sessionId, hit.workspacePath);
    },
  });
  useChatPageLifecycle(init, gitRefresh, active?.workspacePath);
  useChatShortcutHandlers(active?.workspacePath, toggleTerminal, newConversation, closeActiveTab);

  // The terminal store's `open` flag is what other features flip to show a
  // shell (CLI login and install flows in settings, chat links). In this
  // shell the terminal lives in the right pane, so keep the two in step.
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

  // Esc closes the right panel when focus is inside it (one thing per level).
  useEffect(() => {
    if (!panels.side) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const pane = document.querySelector("[data-shell-pane]");
      if (panels.side && pane?.contains(document.activeElement)) panels.hide(panels.side);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [panels.side, panels.hide]);

  const title = homeOpen
    ? ""
    : shownFileName
    ? shownFileName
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
        view={view}
        onOpenView={(next) => {
          closeDrawer();
          setView(next);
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
      />
  );

  return (
    <MotionConfig reducedMotion="user">
    <SplitDragProvider>
      <EngineLoginContext.Provider value={engineLogin}>
        <div className="k-root k-window-frame flex h-dvh w-full flex-col overflow-hidden">
          {/* Top bar: one line across the window, on its background. Sidebar
              button and name over the sidebar, then where you are, the search
              in the middle, the panels' switches and the window's buttons. */}
          <header className="flex h-11 shrink-0 items-center" data-tauri-drag-region>
            <div className="flex min-w-0 flex-1 basis-0 items-center self-stretch" data-tauri-drag-region>
              {/* Linux desktops that put the window buttons on the left
                  (gtk-decoration-layout) get them first, inside this half so
                  the search stays centred; nothing renders otherwise. */}
              {windowControls && <WindowControls side="left" className="shrink-0 pl-3" />}
              <div style={bare ? undefined : { width: leftWidth }} className={kx("flex shrink-0 items-center gap-2", bare ? "pl-2" : "pl-[17px]")} data-tauri-drag-region>
                <IconButton
                  icon={bare || showRail ? "sidebarOpen" : "sidebarClose"}
                  label={t(bare || showRail ? "shell.expandSidebar" : "shell.collapseSidebar")}
                  shortcut={sidebarKeys ?? undefined}
                  onClick={toggleSidebar}
                />
                {!bare && !showRail && (
                  <>
                    <ThockMark size={20} />
                    <span className="text-headline tracking-[-0.01em] text-fg-1" data-tauri-drag-region>thock</span>
                  </>
                )}
              </div>
              <h1 className={kx("min-w-0 truncate text-ui font-medium text-fg-1", bare ? "pl-2" : "pl-4")} data-tauri-drag-region>{title}</h1>
            </div>
            {!bare && (
              <PlainButton
                onClick={openPalette}
                className="k-press mx-3 flex h-7 w-[min(360px,28%)] shrink-0 cursor-pointer items-center gap-2 rounded-md border border-line-card bg-sheet px-2.5 text-small text-fg-3 transition-colors duration-(--k-dur-instant) hover:border-line-strong hover:text-fg-1"
              >
                <Icon name="search" size="inline" />
                <span className="min-w-0 flex-1 truncate text-left">{t("shell.searchHint")}</span>
                {paletteKeys && <Kbd>{paletteKeys}</Kbd>}
              </PlainButton>
            )}
            {/* As wide as the other side, so the search stands in the middle. */}
            <div className={kx("flex items-center justify-end gap-3 self-stretch pr-3", !bare && "flex-1 basis-0")} data-tauri-drag-region>
              <div className="flex items-center gap-0.5">
                {/* Plan limits of every engine (#110): stream data only. */}
                <LimitsIndicator />
                {bare && <IconButton icon="search" label={t("shell.searchHint")} shortcut={paletteKeys ?? undefined} onClick={openPalette} />}
                {active && activeKey && !homeOpen && (artifact.path ?? artifactPath) && (
                  <IconButton
                    icon="artifact"
                    label={t("views.artifacts.panel")}
                    active={artifact.path !== null}
                    aria-pressed={artifact.path !== null}
                    onClick={() => {
                      const { open, close } = useArtifacts.getState();
                      if (artifact.path) close(activeKey);
                      else if (artifactPath) void open(activeKey, artifactPath, active.workspacePath);
                    }}
                  />
                )}
                {active && <PaneSwitches isShown={panels.isShown} onToggle={togglePane} changeCount={changeCount} />}
              </div>
              {windowControls && <WindowControls side="right" />}
            </div>
          </header>
          <div className="flex min-h-0 flex-1">
          {width === "wide" && (
            // A floating card that folds between the full sidebar and the icon
            // rail. Its place in the layout changes at once and only the card
            // moves, over the sheet: the conversation is laid out once, not on
            // every frame. Each content keeps its own width and is clipped.
            <div style={{ width: leftWidth }} className="relative z-10 shrink-0">
              <div
                style={{ width: cardWidth, left: GAP, bottom: GAP }}
                className="absolute top-0 overflow-hidden rounded-[var(--k-radius-sheet)] border border-line-card bg-sheet transition-[width] duration-(--k-dur-slow) ease-(--k-ease)"
              >
              <div style={{ width: (folded ? RAIL_WIDTH : SIDEBAR_WIDTH) - 2 }} className="h-full">
              {folded ? (
                <ShellRail
                  sections={sidebarSections}
                  waitingIds={waitingIds}
                  activeThreadId={activeThreadId}
                  view={view}
                  onExpand={toggleSidebar}
                  onOpenView={setView}
                  onNewConversation={newConversation}
                  onOpenSettings={() => navigate("/settings")}
                />
              ) : (
                sidebarEl
              )}
              </div>
              </div>
            </div>
          )}
          <AnimatePresence>
            {drawerOpen && (width !== "wide" || tight) && (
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

          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            {/* The sheet: one surface for the conversation, the panel beside it
                and the terminal under it, told apart by a line. */}
            <div className={kx("mr-2 mb-2 flex min-h-0 flex-1 overflow-hidden rounded-[var(--k-radius-sheet)] border border-line-card bg-sheet", bare && "ml-2")}>
              <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              {actionError && (
                <ErrorBanner className="mx-4 mt-2" message={`${t("common.error")}: ${actionError}`} onDismiss={dismissActionError} />
              )}
              <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
                {view === "wip" ? (
                  <div key="wip" className="k-enter flex min-h-0 min-w-0 flex-1">
                    <WipPage sections={sidebarSections} waitingIds={waitingIds} onSelectConversation={selectConversation} />
                  </div>
                ) : view === "tasks" ? (
                  <div key="tasks" className="k-enter flex min-h-0 min-w-0 flex-1">
                    <TasksPage />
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
                  workspaces={workspaces}
                  startNewChat={sidebar.startNewChat}
                  openFiles={openFiles}
                  activeFilePath={activeFilePath}
                  notesOpen={notesOpen}
                  notesActive={notesActive}
                  diffView={diffView}
                  diffStatus={diffStatus}
                  closeDiff={closeDiff}
                  fileTabs
                />
                </div>
                )}
                {artifact.path && activeKey && (
                  <ArtifactSplit sessionKey={activeKey} path={artifact.path} workspace={active?.workspacePath ?? null} working={activeStreaming} wide={width === "wide"} />
                )}
                {/* Narrow window: the side panel covers the whole sheet. */}
                {single && active && !homeOpen && panels.side && (
                  <div data-shell-pane className="k-slide-right absolute inset-0 z-20 flex bg-sheet">
                    <SideContent side={panels.side} workspacePath={active.workspacePath} onClose={panels.hide} />
                  </div>
                )}
              </div>
                {active && <TerminalPanel panels={panels} workspacePath={active.workspacePath} />}
              </div>
              {!single && active && <SidePanel panels={panels} workspacePath={active.workspacePath} leftWidth={leftWidth} />}
            </div>
            {statusBar}
          </div>

          </div>
          <ChatPageDialogs dialog={dialog} onClose={() => setDialog(null)} />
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
