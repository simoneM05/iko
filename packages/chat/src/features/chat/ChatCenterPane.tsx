import { lazy, Suspense, type ReactNode } from "react";
import { CenteredSpinner } from "@thock/ui/components/base/empty-state";
import { DiffView } from "@thock/git/features/git/DiffView";
import type { DiffTarget } from "@thock/git/features/git/store";
import type { EngineInfo, GitStatus, Workspace } from "@thock/ipc";
import { useTranslation } from "react-i18next";
import { IconButton } from "@thock/ui/kit/primitives";
import { cx } from "@thock/ui/utils/cx";
import { useReleaseNotesTabStore } from "@thock/workbench/features/update/notes-tab";
import { ReleaseNotesPane } from "@thock/workbench/features/update/ReleaseNotesPane";
import { TimelineVisibleContext } from "./components/timeline-visibility";
import { SplitLayout } from "./split/SplitLayout";
import type { ActiveSession } from "./store";

// CodeMirror + react-markdown are heavy; split them out of the startup chunk.
const EditorPane = lazy(() => import("@thock/files/features/files/EditorPane"));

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

/** Head of the release notes in the window without a tab strip: the notes cover
 *  the panes and their tab row, so it brings the title, a way back, the drag
 *  area and the row's end (with a folded sidebar, the window's buttons). */
function NotesHead({ rowEnd }: { rowEnd?: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div data-tauri-drag-region="deep" className="flex h-[38px] shrink-0 items-center gap-0.5 bg-sheet pt-[5px] pr-1 pb-[3px] pl-3">
      <span className="min-w-0 truncate text-small font-medium text-fg-2">{t("changelog.title")}</span>
      <IconButton icon="close" size="sm" label={t("common.close")} onClick={() => useReleaseNotesTabStore.getState().close()} />
      <div className="flex-1" />
      {rowEnd}
    </div>
  );
}

/** A file tab's content inside its pane. */
function renderFile(path: string): ReactNode {
  return (
    <Suspense fallback={<CenteredSpinner />}>
      <EditorPane path={path} />
    </Suspense>
  );
}

/** Exactly one center surface may be visible at a time. Single-instance
 * native tabs race only when handlers set both flags in one commit — the
 * priority order below keeps a last-resort tie-breaker and never stacks
 * surfaces. */
function centerSurfaces(input: {
  activeFilePath: string | null;
  notesActive: boolean;
  diffOpen: boolean;
}): {
  chat: boolean;
  editor: boolean;
  notes: boolean;
} {
  if (input.diffOpen) {
    return {
      chat: false,
      editor: false,
      notes: false,
    };
  }
  const notesInView = input.notesActive;
  return {
    chat: !(input.activeFilePath || notesInView),
    editor: input.activeFilePath !== null && !notesInView,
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
  notesOpen,
  notesActive,
  diffView,
  diffStatus,
  closeDiff,
  fileTabs = false,
  rowEnd,
}: {
  active: ActiveSession | null;
  engines: EngineInfo[];
  workspaces: Workspace[];
  startNewChat: (workspacePath: string) => void;
  openFiles: string[];
  activeFilePath: string | null;
  /** Release-notes center tab: whether it is open / in view. */
  notesOpen: boolean;
  notesActive: boolean;
  diffView: { workspacePath: string; target: DiffTarget } | null;
  diffStatus: GitStatus | undefined;
  closeDiff: () => void;
  /** New window (#84): files open as tabs inside the panes instead of covering the chat area. */
  fileTabs?: boolean;
  /** Controls at the end of the tab row of the pane in the top-right corner (the shell's panel switches). */
  rowEnd?: ReactNode;
}) {
  const surfaces = centerSurfaces({
    activeFilePath: fileTabs ? null : activeFilePath,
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
            fileTabs={fileTabs}
            renderFile={fileTabs ? renderFile : undefined}
            rowEnd={rowEnd}
          />
        </TimelineVisibleContext.Provider>
      </Surface>

      {!fileTabs && openFiles.length > 0 && (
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

      {/* Release notes (native single-instance tab): only visibility is
          toggled, so reading progress / scroll position survive switching away. */}
      {notesOpen && (
        <Surface visible={surfaces.notes}>
          {fileTabs && notesActive && <NotesHead rowEnd={rowEnd} />}
          <div className="min-h-0 flex-1">
            <ReleaseNotesPane />
          </div>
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
