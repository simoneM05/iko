import {
  memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState,
  type CSSProperties, type RefObject,
} from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useTranslation } from "react-i18next";
import { kx } from "@thock/ui/kit/primitives";
import { joinPath, useFilesStore } from "@thock/files/features/files/store";
import { resolveWorkspaceRepository } from "@thock/files/features/files/repositorySelection";
import { useGitStore } from "./store";
import { ChangesPanelHeader, type GitTab } from "./ChangesPanelHeader";
import { GitBar } from "./GitBar";
import { HistoryView } from "./HistoryView";
import { StashView } from "./StashView";
import { changedFiles, filterFiles, isDeleted, type ChangedFile } from "./changed-files";
import { ChangesConfirmDialogs } from "./ChangesConfirmDialogs";
import { ChangesListBar } from "./ChangesListBar";
import { CleanState } from "./CleanState";
import { CommitFooter } from "./CommitFooter";
import { DiffPeek, PEEK_HEIGHT } from "./DiffPeek";
import { worktreeSource } from "./diff-source";
import { buildGitTree, flattenGitTree } from "./git-tree";
import {
  ChangesFileContextMenu,
  useChangesFileMenu,
  type ChangesFileMenuOpener,
} from "./ChangesFileContextMenu";
import { DirectoryRow, FileRow, LIST_ROW_HEIGHT, TREE_ROW_HEIGHT } from "./GitTreeRow";
import { NotRepoState } from "./NotRepoState";
import { StatusErrorState } from "./StatusErrorState";
import { pickedState, useChangesActions, useChangesSelection, useGitViewMode, useVisibleGitValue } from "./use-changes";

export function ChangesPanel({
  workspacePath,
  repoPath,
  className,
  visible = true,
}: {
  workspacePath: string;
  /** Pin the panel to this repository instead of following the file tree's
   *  selection — for callers that render the panel outside the files
   *  context, where a global selectedPath would silently steer it. */
  repoPath?: string;
  className?: string;
  visible?: boolean;
}) {
  const { t } = useTranslation();
  const selectedPath = useFilesStore((s) => s.selectedPath);
  const repositories = useFilesStore((s) => s.repositories);
  const gitWorkspacePath = useMemo(
    () =>
      repoPath ??
      resolveWorkspaceRepository({
        selectedPath,
        repositoryRoots: Object.keys(repositories),
        workspacePath,
      }),
    [repositories, selectedPath, workspacePath, repoPath],
  );
  const status = useVisibleGitValue(visible, (s) => s.statusByWorkspace[gitWorkspacePath]);
  const notRepo = useVisibleGitValue(visible, (s) => s.notRepoByWorkspace[gitWorkspacePath]);
  const refreshError = useVisibleGitValue(visible, (s) => s.errorByWorkspace[gitWorkspacePath]);
  // A failed refresh clears the status, so its reason is the whole body
  // rather than a header line over an endless "loading".
  const statusError = status ? null : (refreshError ?? null);
  const branches = useVisibleGitValue(visible, (s) => s.branchesByWorkspace[gitWorkspacePath]);
  const [scrollElement, setScrollElement] = useState<HTMLDivElement | null>(null);
  const scrollOffset = useRef(0);

  const { viewMode, toggleViewMode } = useGitViewMode();
  const files = useMemo(() => (status ? changedFiles(status) : []), [status]);
  const { selectedFiles, toggleSelectFile, toggleSelectMany } = useChangesSelection(status);
  const [creatingBranch, setCreatingBranch] = useState(false);
  const {
    actionError,
    pending,
    commitMsg,
    setCommitMsg,
    discardTarget,
    setDiscardTarget,
    pendingCommitPlan,
    setPendingCommitPlan,
    run,
    dismissError,
    discardRow,
    confirmDiscard,
    confirmCommitPlan,
    handleCommitSelected,
    openDiff,
  } = useChangesActions(gitWorkspacePath, status, selectedFiles);
  /** Only what is outside the index: the rest has nothing to go back to. */
  const discardable = useMemo(() => new Set(files.filter((f) => f.inWorktree).map((f) => f.path)), [files]);
  const discardMany = useCallback(
    (paths: string[]) => setDiscardTarget(paths.filter((p) => discardable.has(p))),
    [discardable, setDiscardTarget],
  );
  const openPath = useVisibleGitValue(visible, (s) => (s.diffView?.workspacePath === gitWorkspacePath ? s.diffView.target.file : undefined));
  const fileMenu = useChangesFileMenu(gitWorkspacePath, visible);

  const [query, setQuery] = useState("");
  const shown = useMemo(() => filterFiles(files, query), [files, query]);
  const shownPaths = useMemo(() => shown.map((f) => f.path), [shown]);

  const [tab, setTab] = useState<GitTab>("changes");
  // Behind another tab the list rests as it does in a hidden panel: no rows,
  // its scroll and its folded folders kept.
  const listVisible = visible && tab === "changes";

  useLayoutEffect(() => {
    if (listVisible && scrollElement) scrollElement.scrollTop = scrollOffset.current;
  }, [listVisible, scrollElement]);

  useEffect(() => {
    if (!visible) return;
    void useGitStore.getState().refresh(gitWorkspacePath);
    void useGitStore.getState().loadBranches(gitWorkspacePath);
  }, [gitWorkspacePath, visible]);

  const header = visible ? (
    <ChangesPanelHeader
      workspacePath={gitWorkspacePath}
      // Name the repository when the panel followed the file tree's
      // selection into a nested repo — otherwise a commit there looks
      // identical to one against the workspace root.
      followedRepoPath={
        repoPath === undefined && gitWorkspacePath !== workspacePath
          ? gitWorkspacePath
          : undefined
      }
      notRepo={notRepo ?? false}
      tab={tab}
      onTabChange={setTab}
      changeCount={files.length}
      pending={pending}
      error={actionError ?? (statusError ? null : refreshError) ?? null}
      run={run}
      onDismissError={dismissError}
      viewMode={viewMode}
      onToggleViewMode={toggleViewMode}
      onDiscardAll={discardable.size > 0 ? () => setDiscardTarget([...discardable]) : undefined}
    />
  ) : null;

  if (notRepo) {
    return (
      <aside
        style={{ display: visible ? undefined : "none" }}
        className={kx("flex h-full flex-col bg-sheet", className)}
      >
        {header}
        <NotRepoState
          busy={pending.init === true}
          onInit={() => run("init", () => useGitStore.getState().init(gitWorkspacePath))}
        />
      </aside>
    );
  }

  return (
    <aside
      style={{ display: visible ? undefined : "none" }}
      className={kx("flex h-full min-h-0 flex-col bg-sheet", className)}
    >
      {header}
      {visible && (
        <GitBar
          workspacePath={gitWorkspacePath}
          status={status}
          branches={branches}
          pending={pending}
          run={run}
          creatingBranch={creatingBranch}
          onCreatingBranchChange={setCreatingBranch}
        />
      )}
      {/* Only the list and the commit box give way to a status-read failure;
          open confirmations and the row menu stay put instead of vanishing
          and resurfacing with stale paths once the status is back. */}
      {statusError ? (
        <StatusErrorState
          message={statusError}
          busy={pending.retryStatus === true}
          onRetry={() =>
            run("retryStatus", () => useGitStore.getState().refresh(gitWorkspacePath, true))
          }
        />
      ) : (
        <>
          {visible && tab === "history" && (
            <HistoryView key={gitWorkspacePath} repoPath={gitWorkspacePath} status={status} busy={pending.createBranch === true} run={run} />
          )}
          {visible && tab === "stash" && (
            <StashView
              key={gitWorkspacePath}
              repoPath={gitWorkspacePath}
              status={status}
              fileCount={files.length}
              picked={[...selectedFiles]}
              busy={pending.stash === true}
              run={run}
            />
          )}
          {listVisible && files.length > 0 && (
            <ChangesListBar
              files={files}
              query={query}
              onQueryChange={setQuery}
              picked={pickedState(shownPaths, selectedFiles)}
              onTogglePicked={() => toggleSelectMany(shownPaths)}
            />
          )}
          <div
            ref={setScrollElement}
            hidden={tab !== "changes"}
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2"
            onScroll={(event) => {
              if (listVisible) scrollOffset.current = event.currentTarget.scrollTop;
            }}
          >
            {!status ? (
              <ChangesPlaceholder text={t("common.loading")} />
            ) : files.length === 0 ? (
              listVisible && (
                <CleanState
                  ahead={status.ahead ?? 0}
                  behind={status.behind ?? 0}
                  busy={pending.push === true || pending.pull === true}
                  onPush={() => run("push", () => useGitStore.getState().push(gitWorkspacePath))}
                  onPull={() => run("pull", () => useGitStore.getState().pull(gitWorkspacePath))}
                />
              )
            ) : shown.length === 0 ? (
              <ChangesPlaceholder text={t("git.noMatchingFiles")} />
            ) : (
              <ChangesList
                repoPath={gitWorkspacePath}
                files={shown}
                visible={listVisible}
                scrollElement={scrollElement}
                scrollOffset={scrollOffset}
                viewMode={viewMode}
                selectedFiles={selectedFiles}
                onToggleSelectFile={toggleSelectFile}
                onToggleSelectMany={toggleSelectMany}
                openPath={openPath}
                onOpen={openDiff}
                discardable={discardable}
                onDiscard={discardRow}
                onDiscardMany={discardMany}
                onRowContextMenu={fileMenu.openMenu}
                actionBusy={pending.discard === true || pending.commit === true}
              />
            )}
          </div>
          {listVisible && (
            <CommitFooter
              hasChanges={files.length > 0}
              selectedCount={selectedFiles.size}
              onCommit={() => handleCommitSelected(false)}
              onCommitAndPush={() => handleCommitSelected(true)}
              busy={pending.commit === true}
              commitMsg={commitMsg}
              onCommitMsgChange={setCommitMsg}
            />
          )}
        </>
      )}
      <ChangesConfirmDialogs
        visible={visible}
        discardTarget={discardTarget}
        pendingCommitPlan={pendingCommitPlan}
        onConfirmDiscard={confirmDiscard}
        onCancelDiscard={() => setDiscardTarget(null)}
        onConfirmPlan={confirmCommitPlan}
        onCancelPlan={() => setPendingCommitPlan(null)}
      />
      {visible && fileMenu.menu && (
        <ChangesFileContextMenu menu={fileMenu.menu} run={run} onClose={fileMenu.closeMenu} />
      )}
    </aside>
  );
}

/* -------------------------------------------------------------------------- */

/** Centered loading / no-changes placeholder. */
function ChangesPlaceholder({ text }: { text: string }) {
  return (
    <div className="flex h-full items-center justify-center p-4">
      <p className="text-ui text-fg-3">{text}</p>
    </div>
  );
}

const ROW_PADDING = 8;
const INDENT = 16;

interface ChangesListProps {
  repoPath: string;
  files: ChangedFile[];
  visible: boolean;
  scrollElement: HTMLDivElement | null;
  scrollOffset: RefObject<number>;
  viewMode: "flat" | "tree";
  selectedFiles: ReadonlySet<string>;
  onToggleSelectFile: (path: string) => void;
  onToggleSelectMany: (paths: string[]) => void;
  /** File whose diff is open. */
  openPath: string | undefined;
  onOpen: (file: ChangedFile) => void;
  discardable: ReadonlySet<string>;
  onDiscard: (path: string) => void;
  onDiscardMany: (paths: string[]) => void;
  onRowContextMenu: ChangesFileMenuOpener;
  actionBusy: boolean;
}

/** Every changed file, once: the checkbox says if the next commit takes it. */
const ChangesList = memo(function ChangesList({
  repoPath,
  files,
  visible,
  scrollElement,
  scrollOffset,
  viewMode,
  selectedFiles,
  onToggleSelectFile,
  onToggleSelectMany,
  openPath,
  onOpen,
  discardable,
  onDiscard,
  onDiscardMany,
  onRowContextMenu,
  actionBusy,
}: ChangesListProps) {
  const { t } = useTranslation();
  const [collapsedDirIds, setCollapsedDirIds] = useState<Set<string>>(new Set());
  const toggleDirOpen = useCallback((id: string) => {
    setCollapsedDirIds((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }, []);

  const byPath = useMemo(() => new Map(files.map((f) => [f.path, f])), [files]);
  /** Files whose preview is unfolded, with its height. */
  const [peeks, setPeeks] = useState<ReadonlyMap<string, number>>(new Map());
  const togglePeek = useCallback((path: string) => {
    setPeeks((prev) => {
      const next = new Map(prev);
      if (!next.delete(path)) next.set(path, PEEK_HEIGHT);
      return next;
    });
  }, []);
  const setPeekHeight = useCallback((path: string, height: number) => {
    setPeeks((prev) => (!prev.has(path) || prev.get(path) === height ? prev : new Map(prev).set(path, height)));
  }, []);
  const tree = useMemo(() => (viewMode === "tree" ? buildGitTree(files) : null), [files, viewMode]);
  const items = useMemo(() => tree && flattenGitTree(tree, collapsedDirIds), [tree, collapsedDirIds]);
  const count = items?.length ?? files.length;
  const virtual = count > 40;
  const rowHeight = items ? TREE_ROW_HEIGHT : LIST_ROW_HEIGHT;
  const pathAt = (index: number) => (items ? items[index]?.path : files[index]?.path) ?? "";
  const virtualizer = useVirtualizer({
    count,
    getScrollElement: () => scrollElement,
    estimateSize: (index) => rowHeight + (peeks.get(pathAt(index)) ?? 0),
    getItemKey: useCallback((index: number) => (items ? items[index]?.id : files[index]?.path) ?? index, [items, files]),
    overscan: 5,
    initialOffset: () => scrollOffset.current ?? 0,
    enabled: visible && virtual,
  });
  // Row heights are cached: a preview that opens, folds or fills moves the rest.
  useLayoutEffect(() => virtualizer.measure(), [virtualizer, peeks, rowHeight, files]);
  // A short list flows; a long one places the rows on screen by their offset.
  const rows: { index: number; style?: CSSProperties }[] = !visible
    ? []
    : virtual
      ? virtualizer.getVirtualItems().map(({ index, start }) => ({
          index,
          style: { position: "absolute", top: 0, left: 0, width: "100%", transform: `translateY(${start}px)` },
        }))
      : Array.from({ length: count }, (_, index) => ({ index }));

  const fileRow = (entry: ChangedFile, style?: CSSProperties, depth?: number, name?: string) => (
    <FileRow
      key={entry.path}
      entry={entry}
      style={style}
      indent={depth === undefined ? undefined : ROW_PADDING + depth * INDENT}
      displayName={name}
      isSelected={selectedFiles.has(entry.path)}
      onToggleSelect={onToggleSelectFile}
      isOpen={entry.path === openPath}
      isNew={entry.untracked}
      discardLabel={t("git.discard")}
      onDiscard={entry.inWorktree ? onDiscard : undefined}
      onOpen={togglePeek}
      peek={
        peeks.has(entry.path) ? (
          <DiffPeek
            source={worktreeSource(repoPath, entry)}
            onOpenDiff={() => onOpen(entry)}
            onOpenFile={isDeleted(entry.status) ? undefined : () => void useFilesStore.getState().openFile(joinPath(repoPath, entry.path))}
            onHeight={setPeekHeight}
          />
        ) : undefined
      }
      onContextMenu={onRowContextMenu}
      actionBusy={actionBusy}
    />
  );

  return (
    <ul className="relative" style={virtual ? { height: virtualizer.getTotalSize() } : undefined}>
      {rows.map(({ index, style }) => {
          if (!items) return files[index] && fileRow(files[index], style);
          const item = items[index];
          if (!item) return null;
          if (item.type === "file") return fileRow(byPath.get(item.path)!, style, item.depth, item.name);
          return (
            <DirectoryRow
              key={item.id}
              node={item}
              style={style}
              indent={ROW_PADDING + item.depth * INDENT}
              isOpen={!collapsedDirIds.has(item.id)}
              onToggleOpen={toggleDirOpen}
              selectedState={pickedState(item.allPaths, selectedFiles)}
              onToggleSelect={onToggleSelectMany}
              discardLabel={t("git.discard")}
              onDiscard={item.allPaths.some((p) => discardable.has(p)) ? onDiscardMany : undefined}
              actionBusy={actionBusy}
            />
          );
      })}
    </ul>
  );
});
