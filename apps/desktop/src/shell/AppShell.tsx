import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { ownerWorkspacePath } from "@thock/chat/features/chat/session-owner";
import { focusComposerWhenVisible } from "@thock/chat/features/chat/focus-composer";
import { sessionKey } from "@thock/chat/features/chat/store/persistence";
import { dismissCenterSurfaces } from "@thock/workbench/features/chat/center-surfaces";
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
import { TrackerPage } from "./views/tracker/TrackerPage";
import { ArtifactsPage } from "./views/ArtifactsPage";
import type { ShellView } from "./sidebar/SidebarGroups";
import { PANES, RightPane } from "./pane/RightPane";
import { useShellLayout, useShellWidth } from "./layout-state";
import { engineLogin } from "./engine-login";
import { useShellCommands } from "./use-shell-commands";
import { useShellShortcuts } from "./use-shell-shortcuts";
import { shortcutKeys, useShortcutKeys } from "@thock/workbench/features/shortcuts/keys";
import { useShortcutsStore } from "@thock/workbench/features/shortcuts/store";
import { WindowControls } from "@thock/workbench/components/application/window-controls";
import { needsWindowControls } from "@thock/workbench/features/settings/titlebar";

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
  const uiPrefs = useUiPrefs();
  const shortcutValues = useShortcutsStore((s) => s.values);
  const sidebarKeys = useShortcutKeys("toggleSidebar");
  // Narrow window (#35): the sidebar turns into a drawer over the sheet.
  const width = useShellWidth();
  const inlineSidebar = width === "wide" && !layout.sidebarCollapsed;
  // A wide window with the sidebar closed keeps an icon rail, not nothing.
  const showRail = width === "wide" && layout.sidebarCollapsed;
  // The Home sits in the sheet in place of the conversation until one is picked.
  const [view, setView] = useState<ShellView>("conversation");
  // Any view other than the conversation takes the sheet (Home, In progress, Tracker, Artifacts).
  const homeOpen = view !== "conversation";
  const setHomeOpen = useCallback((open: boolean) => setView(open ? "home" : "conversation"), []);
  const [drawerOpen, setDrawerOpen] = useState(false);
  useEffect(() => {
    if (width === "wide") setDrawerOpen(false);
  }, [width]);
  const toggleSidebar = useCallback(() => {
    if (width === "wide") layout.toggleSidebar();
    else setDrawerOpen((open) => !open);
  }, [width, layout.toggleSidebar]);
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
  const project = workspaces.find((w) => w.path === projectPath);
  const gitStatus = useGitStore((s) => (active ? s.statusByWorkspace[active.workspacePath] : undefined));
  const changeCount = gitStatus
    ? gitStatus.staged.length + gitStatus.unstaged.length + gitStatus.untracked.length
    : 0;

  const closeActiveTab = useCallback(() => {
    if (activeTabKey) handleTabClose(activeTabKey);
  }, [activeTabKey, handleTabClose]);
  const paneShown = layout.pane !== null && active !== null && !homeOpen;
  const [paneUsed, setPaneUsed] = useState(false);
  if (paneShown && !paneUsed) setPaneUsed(true);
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
  useChatShortcutHandlers(active?.workspacePath, toggleTerminal, newConversation, closeActiveTab);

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
        // A conversation not used yet has a row too.
        activeThreadId={activeThreadId ?? (active && sessionKey(active.engine, null, active.workspacePath))}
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
        onNewInProject={newInProject}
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
              {/* Top bar: one quiet line, no rule under it. Where you are on the
                  left; what opens beside the conversation on the right, each a
                  switch: pressing it again closes the pane, like Esc. */}
              <header className="flex h-10 shrink-0 items-center gap-2 pr-2 pl-4" data-tauri-drag-region>
                {!inlineSidebar && !showRail && (
                  <IconButton icon="sidebarOpen" label={t("shell.expandSidebar")} shortcut={sidebarKeys ?? undefined} onClick={toggleSidebar} />
                )}
                <div className="flex min-w-0 flex-1 items-baseline gap-2" data-tauri-drag-region>
                  <h1 className="truncate text-ui font-medium text-fg-1">{title}</h1>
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
                  <div role="group" aria-label={t("shell.pane.label")} className="flex shrink-0 items-center gap-0.5">
                    {PANES.map((p) => {
                      const selected = layout.pane === p.id;
                      const badge = p.id === "changes" && changeCount > 0 ? changeCount : null;
                      return (
                        <PlainButton
                          key={p.id}
                          aria-pressed={selected}
                          aria-label={badge === null ? t(p.label) : `${t(p.label)} (${badge})`}
                          title={[t(p.label), shortcutKeys(p.action, shortcutValues)].filter(Boolean).join(" · ")}
                          onClick={() => layout.togglePane(p.id)}
                          className={kx(
                            "inline-flex h-7 min-w-7 cursor-pointer items-center justify-center gap-1.5 rounded-md px-1.5 text-small font-medium transition-colors duration-(--k-dur-instant)",
                            selected ? "bg-selected text-fg-1" : "text-fg-3 hover:bg-hover hover:text-fg-1",
                          )}
                        >
                          <Icon name={p.icon} />
                          {selected && width === "wide" && <span>{t(p.label)}</span>}
                          {badge !== null && <span className="k-tnum text-caption text-fg-3">{badge}</span>}
                        </PlainButton>
                      );
                    })}
                  </div>
                )}
                {windowControls && <WindowControls className="ml-2" />}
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
                    <TrackerPage workspaces={workspaces} activePath={projectPath ?? active?.workspacePath ?? null} onWork={workOn} />
                  </div>
                ) : view === "artifacts" ? (
                  <div key="artifacts" className="k-enter flex min-h-0 min-w-0 flex-1">
                    <ArtifactsPage />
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
                {/* Beside the conversation when wide, over it when narrow. It takes its
                    width at once and only its content slides in: growing it would lay
                    the conversation out again on every frame. Once opened it stays
                    mounted, hidden, so the next opening is immediate. */}
                {active && paneUsed && (
                  <div
                    data-shell-pane
                    hidden={!paneShown}
                    className={kx("k-slide-right", width === "wide" ? "h-full shrink-0" : "absolute inset-0 z-20")}
                  >
                    <RightPane pane={layout.pane} shown={paneShown} workspacePath={active.workspacePath} width={width === "wide" ? PANE_WIDTH : "100%"} />
                  </div>
                )}
              </div>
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
