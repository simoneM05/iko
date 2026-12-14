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
import { Button, IconButton } from "@thock/ui/kit/primitives";
import { ProjectSidebar } from "./sidebar/ProjectSidebar";
import { PANES, RightPane } from "./pane/RightPane";
import { useShellLayout } from "./layout-state";
import { engineLogin } from "./engine-login";

const SIDEBAR_WIDTH = 260;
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
  const waitingIds = useWaitingIds();

  const activeThreadId = active?.sessionId ? `${active.engine}/${active.sessionId}` : null;
  const activeSession = activeThreadId ? sessionById.get(activeThreadId) : undefined;
  const project = workspaces.find((w) => w.path === active?.workspacePath);
  const gitStatus = useGitStore((s) => (active ? s.statusByWorkspace[active.workspacePath] : undefined));
  const changeCount = gitStatus
    ? gitStatus.staged.length + gitStatus.unstaged.length + gitStatus.untracked.length
    : 0;

  const closeActiveTab = useCallback(() => {
    if (activeTabKey) handleTabClose(activeTabKey);
  }, [activeTabKey, handleTabClose]);
  const toggleTerminal = useCallback(() => layout.togglePane("terminal"), [layout.togglePane]);

  useLayoutCommands(() => layout.togglePane(), layout.toggleSidebar);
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

  const title = activeSession
    ? sessionTitle(activeSession, t("chat.untitledSession"))
    : active
      ? t("shell.newConversation")
      : "";

  return (
    <SplitDragProvider>
      <EngineLoginContext.Provider value={engineLogin}>
        <div className="k-root flex h-dvh w-full overflow-hidden">
          {!layout.sidebarCollapsed && (
            <div style={{ width: SIDEBAR_WIDTH }} className="h-full shrink-0 border-r border-line-subtle">
              <ProjectSidebar
                sections={sidebar.sections ?? [{ id: null, name: "", repos: sidebar.repos }]}
                activeThreadId={activeThreadId}
                waitingIds={waitingIds}
                onThreadSelect={sidebar.handleThreadSelect}
                onThreadAction={sidebar.handleThreadAction}
                onCopyThreadId={sidebar.handleCopyThreadId}
                onNewConversation={() => void sidebar.handleNewSession()}
                onNewInProject={sidebar.handleNewSessionInWorkspace}
                onAddProject={() => void sidebar.handleAddWorkspace()}
                onOpenPalette={() => runShortcutAction("commandPalette")}
                onOpenSettings={() => navigate("/settings")}
                onCollapse={layout.toggleSidebar}
                onSetProjectAlias={sidebar.handleWorkspaceAlias}
                onSetProjectArchived={sidebar.handleSetWorkspaceArchived}
                onSetProjectPinned={sidebar.handleSetWorkspacePinned}
                onNewWorktree={sidebar.handleNewWorktree}
                onDeleteWorktree={sidebar.handleDeleteWorktree}
              />
            </div>
          )}

          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <header className="flex h-10 shrink-0 items-center gap-2 border-b border-line-subtle px-3" data-tauri-drag-region>
              {layout.sidebarCollapsed && (
                <IconButton icon="sidebarOpen" label={t("shell.expandSidebar")} shortcut="Ctrl B" onClick={layout.toggleSidebar} />
              )}
              <div className="flex min-w-0 flex-1 items-baseline gap-2" data-tauri-drag-region>
                <span className="truncate text-heading text-fg-1">{title}</span>
                {project && (
                  <span className="shrink-0 truncate text-small text-fg-3">
                    {project.name}
                    {gitStatus?.branch && <span className="font-code"> · {gitStatus.branch}</span>}
                  </span>
                )}
              </div>
              {active && (
                <div role="toolbar" aria-label={t("shell.pane.label")} className="flex items-center gap-0.5">
                  {PANES.map((p) => (
                    <Button
                      key={p.id}
                      variant="ghost"
                      icon={p.icon}
                      active={layout.pane === p.id}
                      aria-pressed={layout.pane === p.id}
                      title={`${t(p.label)} · ${p.shortcut}`}
                      onClick={() => layout.togglePane(p.id)}
                    >
                      {t(p.label)}
                      {p.id === "changes" && changeCount > 0 && (
                        <span className="k-tnum rounded-sm bg-accent-soft px-1 text-caption text-accent-text">{changeCount}</span>
                      )}
                    </Button>
                  ))}
                </div>
              )}
            </header>

            {actionError && (
              <ErrorBanner className="mx-4 mt-2" message={`${t("common.error")}: ${actionError}`} onDismiss={dismissActionError} />
            )}

            <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
              <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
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
              {layout.pane && active && (
                <div data-shell-pane className="h-full">
                  <RightPane pane={layout.pane} workspacePath={active.workspacePath} width={PANE_WIDTH} onClose={layout.closePane} />
                </div>
              )}
            </div>
            {statusBar}
          </div>

          <ChatPageDialogs dialog={dialog} onClose={() => setDialog(null)} />
        </div>
      </EngineLoginContext.Provider>
    </SplitDragProvider>
  );
}
