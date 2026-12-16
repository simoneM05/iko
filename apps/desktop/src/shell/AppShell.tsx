import { ownerWorkspacePath } from "@thock/chat/features/chat/session-owner";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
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
// Registers the builtin Files/Changes panel tabs (side effect).
import "@thock/chat/features/chat/panel-tabs";
import { useGitStore } from "@thock/git/features/git/store";
import { useTerminalStore } from "@thock/terminal/features/terminal/store";
import { runShortcutAction } from "@thock/workbench/features/shortcuts/runtime";
import { Icon, IconButton, kx } from "@thock/ui/kit/primitives";
import { useUiPrefs } from "@thock/ui/kit/ui-prefs";
import { ProjectSidebar } from "./sidebar/ProjectSidebar";
import { RAIL_WIDTH, ShellRail } from "./sidebar/ShellRail";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { kSlow } from "@thock/ui/kit/motion";
import { HomePage } from "./home/HomePage";
import { WipPage } from "./views/WipPage";
import { TrackerPage } from "./views/TrackerPage";
import { ArtifactsPage } from "./views/ArtifactsPage";
import type { ShellView } from "./sidebar/SidebarGroups";
import { PANES, RightPane } from "./pane/RightPane";
import { ArtifactSplit, useArtifactSplit } from "./pane/ArtifactSplit";
import { artifactsOf, useArtifacts } from "@thock/chat/features/chat/artifact-panel/store";
import { lastCreatedPage } from "@thock/chat/features/chat/artifact-panel/follow-edits";
import { sessionKey } from "@thock/chat/features/chat/store/persistence";
import type { Artifact } from "@thock/ipc";
import { reportActionError } from "@thock/workbench/session";
import { useShellLayout, useShellWidth } from "./layout-state";
import { engineLogin } from "./engine-login";
import { useShellCommands } from "./use-shell-commands";
import { useShellShortcuts } from "./use-shell-shortcuts";
import { shortcutKeys, useShortcutKeys } from "@thock/workbench/features/shortcuts/keys";
import { useShortcutsStore } from "@thock/workbench/features/shortcuts/store";

/** Floating sidebar: 8px margin around a 264px panel (ui-ux-spec, new shell). */
const SIDEBAR_WIDTH = 280;
const PANE_WIDTH = 480;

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
  const navigate = useNavigate();
  const init = useChatStore((s) => s.init);
  const engines = useChatStore((s) => s.engines);
  const actionError = useChatStore((s) => s.actionError);
  const dismissActionError = useChatStore((s) => s.dismissActionError);
  const gitRefresh = useGitStore((s) => s.refresh);
  const [dialog, setDialog] = useState<ChatPageDialog | null>(null);
  const composerInputRef = useComposerBridge();
  const layout = useShellLayout();
  const uiPrefs = useUiPrefs();
  const shortcutValues = useShortcutsStore((s) => s.values);
  const sidebarKeys = useShortcutKeys("toggleSidebar");
  // Narrow window (#35): the sidebar turns into a drawer over the sheet.
  const width = useShellWidth();
  // The Home sits in the sheet in place of the conversation until one is picked.
  const [view, setView] = useState<ShellView>("conversation");
  // Any view other than the conversation takes the sheet (Home, In progress, Tracker, Artifacts).
  const homeOpen = view !== "conversation";
  const activeKey = useChatStore((s) =>
    s.active ? sessionKey(s.active.engine, s.active.sessionId, s.active.workspacePath) : null,
  );
  const artifact = useArtifactSplit({
    sessionKey: homeOpen ? null : activeKey,
    pane: layout.pane,
    closePane: layout.closePane,
  });
  const sidebarFolded = layout.sidebarCollapsed || artifact.foldsSidebar;
  const inlineSidebar = width === "wide" && !sidebarFolded;
  // A wide window with the sidebar closed keeps an icon rail, not nothing.
  const showRail = width === "wide" && sidebarFolded;
  const setHomeOpen = useCallback((open: boolean) => setView(open ? "home" : "conversation"), []);
  const [drawerOpen, setDrawerOpen] = useState(false);
  useEffect(() => {
    if (width === "wide") setDrawerOpen(false);
  }, [width]);
  const toggleSidebar = useCallback(() => {
    if (width !== "wide") setDrawerOpen((open) => !open);
    else if (artifact.foldsSidebar) {
      // Folded by the artifact: opening it is the user's word over that.
      artifact.unfold();
      if (layout.sidebarCollapsed) layout.toggleSidebar();
    } else layout.toggleSidebar();
  }, [width, layout.sidebarCollapsed, layout.toggleSidebar, artifact.foldsSidebar, artifact.unfold]);
  const closeDrawer = useCallback(() => setDrawerOpen(false), []);

  const {
    activeTabKey,
    handleTabClose,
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
  const waitingIds = useWaitingIds();
  const sidebarSections = useMemo(
    () => sidebar.sections ?? [{ id: null, name: "", repos: sidebar.repos }],
    [sidebar.sections, sidebar.repos],
  );

  const activeThreadId = active?.sessionId ? `${active.engine}/${active.sessionId}` : null;
  const activeSession = activeThreadId ? sessionById.get(activeThreadId) : undefined;
  // A conversation started in a subfolder belongs to the enclosing project.
  const projectPath = active ? ownerWorkspacePath(active.workspacePath, workspaces.map((w) => w.path)) : null;
  const project = workspaces.find((w) => w.path === projectPath);
  const gitStatus = useGitStore((s) => (active ? s.statusByWorkspace[active.workspacePath] : undefined));
  const changeCount = gitStatus
    ? gitStatus.staged.length + gitStatus.unstaged.length + gitStatus.untracked.length
    : 0;

  const closeActiveTab = useCallback(() => {
    if (activeTabKey) handleTabClose(activeTabKey);
  }, [activeTabKey, handleTabClose]);
  const toggleTerminal = useCallback(() => layout.togglePane("terminal"), [layout.togglePane]);

  // The side-panel command shows the files here; Changes has its own key.
  useLayoutCommands(() => layout.togglePane("files"), toggleSidebar);
  useShellShortcuts({
    sections: sidebarSections,
    activeThreadId,
    onSelectConversation: selectConversation,
    onTogglePane: layout.togglePane,
  });
  useShellCommands({
    hasProject: Boolean(active),
    sections: sidebarSections,
    onNewConversation: newConversation,
    onAddProject: () => void sidebar.handleAddWorkspace(),
    onOpenPane: layout.openPane,
    onSelectConversation: selectConversation,
  });
  useChatPageLifecycle(init, gitRefresh, active?.workspacePath);
  useChatShortcutHandlers(active?.workspacePath, toggleTerminal, sidebar.handleNewSession, closeActiveTab);

  // The terminal store's `open` flag is what other features flip to show a
  // shell (CLI login and install flows in settings, chat links). In this
  // shell the terminal lives in the right pane, so keep the two in step.
  const terminalOpen = useTerminalStore((s) => s.open);
  useEffect(() => {
    if (terminalOpen) layout.openPane("terminal");
  }, [terminalOpen, layout.openPane]);
  useEffect(() => {
    if (layout.pane !== "terminal" && useTerminalStore.getState().open) {
      useTerminalStore.getState().closePanel();
    }
  }, [layout.pane]);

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

  // Esc closes the right pane when focus is inside it (one thing per level).
  useEffect(() => {
    if (!layout.pane) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const pane = document.querySelector("[data-shell-pane]");
      if (pane && pane.contains(document.activeElement)) layout.closePane();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [layout.pane, layout.closePane]);

  const title = homeOpen
    ? ""
    : activeSession
    ? sessionTitle(activeSession, t("chat.untitledSession"))
    : active
      ? t("shell.newConversation")
      : "";

  const sidebarEl = (
            <ProjectSidebar
        sections={sidebarSections}
        activeThreadId={activeThreadId}
        waitingIds={waitingIds}
        onThreadSelect={(...args: Parameters<typeof sidebar.handleThreadSelect>) => {
          closeDrawer();
          setHomeOpen(false);
          sidebar.handleThreadSelect(...args);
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
        onNewInProject={sidebar.handleNewSessionInWorkspace}
        onAddProject={() => void sidebar.handleAddWorkspace()}
        onOpenPalette={() => runShortcutAction("commandPalette")}
        onOpenSettings={() => navigate("/settings")}
        onCollapse={toggleSidebar}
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
        <div className="k-root flex h-dvh w-full overflow-hidden">
          {width === "wide" && (
            // One column that folds between the full sidebar and the icon
            // rail; each content keeps its own width and the column clips it,
            // so nothing reflows while it moves.
            <motion.div
              initial={false}
              animate={{ width: showRail ? RAIL_WIDTH + 16 : SIDEBAR_WIDTH }}
              transition={kSlow}
              className="h-full shrink-0 overflow-hidden"
            >
              {showRail ? (
                <div key="rail" className="k-fade h-full p-2">
                  {/* The rail floats like the sidebar it replaces. */}
                  <div className="h-full overflow-hidden rounded-[var(--k-radius-sheet)] border border-line-card bg-sheet shadow-[var(--k-shadow-composer)]">
            <ShellRail
              sections={sidebarSections}
              waitingIds={waitingIds}
              homeActive={view === "home"}
              onExpand={toggleSidebar}
              onHome={() => setHomeOpen(true)}
              onNewConversation={newConversation}
              onOpenPalette={() => runShortcutAction("commandPalette")}
              onOpenSettings={() => navigate("/settings")}
            />
                  </div>
                </div>
              ) : (
                <div key="sidebar" style={{ width: SIDEBAR_WIDTH }} className="k-fade h-full p-2">
                  <div className="h-full overflow-hidden rounded-[var(--k-radius-sheet)] border border-line-card bg-sheet shadow-[var(--k-shadow-composer)]">
                    {sidebarEl}
                  </div>
                </div>
              )}
            </motion.div>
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
                  className="fixed inset-y-0 left-0 z-50 max-w-[85vw] bg-sheet shadow-dialog"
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

            {/* The sheet: a floating card like the sidebar, 8px from the window's
                top, right and bottom edges; its top bar lives inside it. */}
            <div
              className={kx(
                "relative mt-2 mr-2 mb-2 flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-[var(--k-radius-sheet)] border border-line-card bg-sheet shadow-[var(--k-shadow-composer)]",
                !inlineSidebar && !showRail && "ml-2",
              )}
            >
              {/* Top bar: the sheet's toolbar, a subtle rule under it. */}
              <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line-subtle pr-3 pl-4" data-tauri-drag-region>
                {!inlineSidebar && !showRail && (
                  <IconButton icon="sidebarOpen" label={t("shell.expandSidebar")} shortcut={sidebarKeys ?? undefined} onClick={toggleSidebar} />
                )}
                <div className="flex min-w-0 flex-1 items-baseline gap-2" data-tauri-drag-region>
                  <h1 className="truncate text-headline text-fg-1">{title}</h1>
                  {/* Project and branch already sit under the composer; repeat them
                      here only on request, or when that row is hidden. */}
                  {project && (uiPrefs.topBarDetails || uiPrefs.statusBar === "hidden") && (
                    <span className="flex shrink-0 items-center gap-1 truncate text-small text-fg-3">
                      <Icon name="project" size="inline" className="self-center" />
                      {project.name}
                      {gitStatus?.branch && (
                        <>
                          <Icon name="branch" size="inline" className="ml-1.5 self-center" />
                          <span className="font-code">{gitStatus.branch}</span>
                        </>
                      )}
                    </span>
                  )}
                </div>
                {active && !homeOpen && (
                  <div role="tablist" aria-label={t("shell.pane.label")} className="flex items-center gap-0.5">
                    {PANES.map((p) => {
                      const selected = layout.pane === p.id;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          role="tab"
                          aria-selected={selected}
                          title={[t(p.label), shortcutKeys(p.action, shortcutValues)].filter(Boolean).join(" · ")}
                          onClick={() => layout.togglePane(p.id)}
                          className={kx(
                            "relative inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md px-2.5 text-ui font-medium transition-colors duration-(--k-dur-instant)",
                            selected ? "text-fg-1" : "text-fg-2 hover:bg-hover hover:text-fg-1",
                          )}
                        >
                          {/* The style's move: the active tab is a 2px line in the accent; it slides between tabs. */}
                          {selected && (
                            <motion.span
                              layoutId="shell-pane-tab"
                              transition={kSlow}
                              className="absolute inset-x-2.5 -bottom-2 h-0.5 rounded-full bg-accent-solid"
                            />
                          )}
                          <Icon name={p.icon} />
                          {/* Narrow window: icon only, the name stays for screen readers and the tooltip. */}
                          <span className={width === "wide" ? undefined : "sr-only"}>{t(p.label)}</span>
                          {p.id === "changes" && changeCount > 0 && (
                            <span className="k-tnum rounded-full bg-accent-soft px-1.5 text-caption leading-4 text-accent-text">{changeCount}</span>
                          )}
                        </button>
                      );
                    })}
                    {activeKey && (artifact.path ?? artifactPath) && (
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
                    {layout.pane && (
                      <IconButton icon="paneClose" label={t("shell.pane.close")} shortcut="Esc" className="ml-1" onClick={layout.closePane} />
                    )}
                  </div>
                )}
              </header>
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
                    <TrackerPage workspaces={workspaces} activePath={active?.workspacePath ?? null} />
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
                    onOpenPalette={() => runShortcutAction("commandPalette")}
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
                />
                </div>
                )}
                {artifact.path && activeKey && (
                  <ArtifactSplit sessionKey={activeKey} path={artifact.path} workspace={active?.workspacePath ?? null} working={activeStreaming} wide={width === "wide"} />
                )}
              </div>
              <AnimatePresence initial={false}>
                {layout.pane && active && !homeOpen && (
                  // Wide: the pane opens by growing from the right edge (its
                  // content keeps its width, the wrapper clips it). Narrow: it
                  // covers the conversation; Esc or its tab brings it back.
                  <motion.div
                    key="pane"
                    data-shell-pane
                    className={width === "wide" ? "h-full shrink-0 overflow-hidden" : "absolute inset-0 z-20 flex"}
                    initial={width === "wide" ? { width: 0 } : { opacity: 0, x: 16 }}
                    animate={width === "wide" ? { width: PANE_WIDTH } : { opacity: 1, x: 0 }}
                    exit={width === "wide" ? { width: 0 } : { opacity: 0, x: 16 }}
                    transition={kSlow}
                  >
                    <RightPane
                      pane={layout.pane}
                      workspacePath={active.workspacePath}
                      width={width === "wide" ? PANE_WIDTH : "100%"}
                      onClose={layout.closePane}
                    />
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
            {statusBar}
          </div>

          <ChatPageDialogs dialog={dialog} onClose={() => setDialog(null)} />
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
