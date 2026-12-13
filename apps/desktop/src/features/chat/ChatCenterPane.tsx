import { lazy, Suspense, type ReactNode } from "react";
import { CenteredSpinner } from "@/components/base/empty-state";
import { BrowserPane, useBrowserNavSync } from "@/features/browser/BrowserPane";
import type { BrowserTab } from "@/features/browser/store";
import { DiffView } from "@/features/git/DiffView";
import type { DiffTarget } from "@/features/git/store";
import type { EngineInfo, GitStatus, Workspace } from "@/lib/ipc";
import { cx } from "@/utils/cx";
import { ReleaseNotesPane } from "@/features/update/ReleaseNotesPane";
import { TimelineVisibleContext } from "./components/timeline-visibility";
import { SplitLayout } from "./split/SplitLayout";
import type { ActiveSession } from "./store";

// CodeMirror + react-markdown are heavy; split them out of the startup chunk.
const EditorPane = lazy(() => import("@/features/files/EditorPane"));
// React Flow + dagre are heavy; 任务工作台只在打开时加载。
const MissionWorkbench = lazy(() =>
  import("@/features/mission/components/Workbench").then((m) => ({
    default: m.MissionWorkbench,
  })),
);

/** One stacked center surface: invisible surfaces stay mounted (never
 * display:none) so WKWebView keeps its scroll boxes and editor drafts
 * alive — see the virtualizer note in FileTree. */
function Surface({ visible, children }: { visible: boolean; children: ReactNode }) {
  return (
    <div
      className={cx(
        "flex min-w-0 flex-col overflow-hidden bg-background-primary-default",
        visible ? "relative min-w-0 flex-1 basis-0" : "invisible absolute inset-0",
      )}
    >
      {children}
    </div>
  );
}

/** One keep-alive item inside a surface; only the active item is laid out. */
function SurfaceItem({ active, children }: { active: boolean; children: ReactNode }) {
  return (
    <div className={cx("min-h-0 flex-col", active ? "flex flex-1" : "invisible absolute inset-0")}>
      {children}
    </div>
  );
}

/** Exactly one center surface may be visible at a time. Single-instance
 * native tabs race only when handlers set both flags in one commit — the
 * priority order below keeps a last-resort tie-breaker and never stacks
 * surfaces. */
function centerSurfaces(input: {
  activeFilePath: string | null;
  activeBrowserId: string | null;
  missionActive: boolean;
  notesActive: boolean;
  diffOpen: boolean;
}): {
  chat: boolean;
  editor: boolean;
  browser: boolean;
  mission: boolean;
  notes: boolean;
} {
  if (input.diffOpen) {
    return {
      chat: false,
      editor: false,
      browser: false,
      mission: false,
      notes: false,
    };
  }
  const browserInView = input.activeBrowserId !== null;
  const missionInView = input.missionActive;
  // 版本更新说明是最弱的单实例面：不抢用户正在看的任务工作台。
  const notesInView = input.notesActive && !missionInView;
  return {
    chat: !(
      input.activeFilePath ||
      browserInView ||
      missionInView ||
      notesInView
    ),
    editor:
      input.activeFilePath !== null &&
      !browserInView &&
      !missionInView &&
      !notesInView,
    browser: browserInView && !missionInView && !notesInView,
    mission: missionInView,
    notes: notesInView,
  };
}

/** Center tab content: the chat conversation, open file editors, and the
 * changes diff, stacked so only the active surface is visible. */
export function ChatCenterPane({
  active,
  engines,
  workspaces,
  startNewChat,
  openFiles,
  activeFilePath,
  browserTabs,
  activeBrowserId,
  missionOpen,
  missionActive,
  notesOpen,
  notesActive,
  diffView,
  diffStatus,
  closeDiff,
}: {  active: ActiveSession | null;
  engines: EngineInfo[];
  workspaces: Workspace[];
  startNewChat: (workspacePath: string) => void;
  openFiles: string[];
  activeFilePath: string | null;
  /** Open browser tabs and the one in view (mutually exclusive with
   *  activeFilePath; use-chat-tabs enforces it). */
  browserTabs: BrowserTab[];
  activeBrowserId: string | null;
  /** 任务工作台中心页签：是否打开 / 是否在视。 */
  missionOpen: boolean;
  missionActive: boolean;
  /** 版本更新说明中心页签：是否打开 / 是否在视。 */
  notesOpen: boolean;
  notesActive: boolean;
  diffView: { workspacePath: string; target: DiffTarget } | null;
  diffStatus: GitStatus | undefined;
  closeDiff: () => void;
}) {
  // 原生 nav/title events → store, mounted once while this pane lives.
  useBrowserNavSync();
  const surfaces = centerSurfaces({
    activeFilePath,
    activeBrowserId,
    missionActive,
    notesActive,
    diffOpen: diffView !== null,
  });
  return (
    <>
      <Surface visible={surfaces.chat}>
        <TimelineVisibleContext.Provider value={surfaces.chat}>
          <SplitLayout
            active={active}
            engines={engines}
            workspaces={workspaces}
            startNewChat={startNewChat}
          />
        </TimelineVisibleContext.Provider>
      </Surface>

      {openFiles.length > 0 && (
        <Surface visible={surfaces.editor}>
          <Suspense fallback={<CenteredSpinner />}>
            {openFiles.map((path) => (
              <SurfaceItem key={path} active={path === activeFilePath}>
                <EditorPane path={path} />
              </SurfaceItem>
            ))}
          </Suspense>
        </Surface>
      )}

      {/* Browser tabs: one pane per tab, each owning a native child webview
          painted over its placeholder rect (see BrowserPane). */}
      {browserTabs.length > 0 && (
        <Surface visible={surfaces.browser}>
          {browserTabs.map((tab) => (
            <SurfaceItem key={tab.id} active={tab.id === activeBrowserId}>
              <BrowserPane tab={tab} active={surfaces.browser && tab.id === activeBrowserId} />
            </SurfaceItem>
          ))}
        </Surface>
      )}

      {/* 任务工作台（原生单实例页签）：打开后保持挂载，只切可见性，
          对话与运行视图不因切换页签而丢状态。 */}
      {missionOpen && (
        <Surface visible={surfaces.mission}>
          <Suspense fallback={<CenteredSpinner />}>
            <MissionWorkbench />
          </Suspense>
        </Surface>
      )}

      {/* 版本更新说明（原生单实例页签）：
          只切可见性，读到的进度/滚动位置不因切走而丢。 */}
      {notesOpen && (
        <Surface visible={surfaces.notes}>
          <ReleaseNotesPane />
        </Surface>
      )}

      {/* Center diff, opened from the changes panel's file rows. Its tab
          sits in the strip; ← or closing the tab returns to the chat. */}
      {diffView && (
        <div className="relative flex min-w-0 flex-1 basis-0 flex-col overflow-hidden bg-background-primary-default">
          <DiffView
            workspacePath={diffView.workspacePath}
            target={diffView.target}
            status={diffStatus}
            onBack={closeDiff}
          />
        </div>
      )}
    </>
  );
}
