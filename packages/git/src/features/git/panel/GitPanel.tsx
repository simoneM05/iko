import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import Copy from "@thock/ui/icons/copy";
import ExternalLink from "@thock/ui/icons/external-link";
import GitBranch from "@thock/ui/icons/git-branch";
import type { CommitInfo } from "@thock/ipc";
import { copyText } from "@thock/ipc/clipboard";
import { openLink } from "@thock/workbench/features/site/open-link";
import { joinPath, useFilesStore } from "@thock/files/features/files/store";
import { resolveWorkspaceRepository } from "@thock/files/features/files/repositorySelection";
import { ContextMenu, type ContextMenuEntry } from "@thock/ui/components/context-menu";
import { PromptDialog } from "@thock/ui/components/dialogs";
import { GlassPanel, PanelTools, type GlassPanelContent } from "@thock/ui/kit/glass-panel";
import { passToAgent } from "@thock/workbench/handoff";
import { useLooking } from "@thock/workbench/looking";
import { changedFiles, filterFiles } from "../changed-files";
import { ChangesConfirmDialogs } from "../ChangesConfirmDialogs";
import { ChangesFileContextMenu, useChangesFileMenu } from "../ChangesFileContextMenu";
import { commitGraph } from "../commit-graph";
import { commitSource, worktreeSource } from "../diff-source";
import { HeaderError } from "../HeaderError";
import { NotRepoState } from "../NotRepoState";
import { SearchField } from "../SearchField";
import { StatusErrorState } from "../StatusErrorState";
import { useGitStore } from "../store";
import { useChangesActions, useChangesSelection, useGitViewMode, useVisibleGitValue } from "../use-changes";
import { useCommitDraft } from "./commit-drafts";
import { PanelCompose } from "./PanelCompose";
import { DiffGlass, type DiffFile, type DiffFocus } from "./DiffGlass";
import { PanelHeader } from "./PanelHeader";
import { PanelList, type Reading } from "./PanelList";
import type { RowActions } from "./PanelRows";
import { railOf } from "./rail";
import { changeRows, commitRows, folderOf, groupByFolder, isGrouped, orderFiles, sumLines, type PanelRow } from "./rows";
import { StashDialog } from "./StashDialog";
import { useCommitFiles } from "./use-commit-files";
import { useHistory } from "./use-history";
import { useMessageWriter } from "./write-message";

const WIDTH = 440;

/** Git over the conversation: the commit being written, the changed files and
 *  the history on one line, and beside them the diff of what is clicked. */
export function GitPanel({ workspacePath, visible, onClose }: GlassPanelContent) {
  const selectedPath = useFilesStore((s) => s.selectedPath);
  const repositories = useFilesStore((s) => s.repositories);
  const repoPath = useMemo(
    () => resolveWorkspaceRepository({ selectedPath, repositoryRoots: Object.keys(repositories), workspacePath }),
    [repositories, selectedPath, workspacePath],
  );
  // One panel for each repository: nothing of one is ever left in another.
  return <RepoPanel key={repoPath} repoPath={repoPath} nested={repoPath !== workspacePath} visible={visible} onClose={onClose} />;
}

/** The diff beside the list: the changes not committed yet, or one commit. */
interface OpenDiff {
  commit: CommitInfo | null;
  /** The files of the commit; the changes are always the current ones. */
  files: DiffFile[];
  focus: DiffFocus;
}

const EMPTY: ReadonlySet<string> = new Set();

function RepoPanel({ repoPath, nested, visible, onClose }: { repoPath: string; nested: boolean; visible: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const elsewhere = useLooking((s) => Object.values(s.looks).some((look) => look.path === repoPath));
  const git = useGitStore.getState;
  const status = useVisibleGitValue(visible, (s) => s.statusByWorkspace[repoPath]);
  const notRepo = useVisibleGitValue(visible, (s) => s.notRepoByWorkspace[repoPath]);
  const refreshError = useVisibleGitValue(visible, (s) => s.errorByWorkspace[repoPath]);
  const branches = useVisibleGitValue(visible, (s) => s.branchesByWorkspace[repoPath]);
  useEffect(() => {
    if (!visible) return;
    void git().refresh(repoPath, true);
    void git().loadBranches(repoPath);
  }, [git, repoPath, visible]);

  const files = useMemo(() => (status ? changedFiles(status) : []), [status]);
  const { selectedFiles, toggleSelectFile, toggleSelectMany } = useChangesSelection(status, { everythingByDefault: true });
  const [message, setMessage] = useCommitDraft(repoPath);
  const actions = useChangesActions(repoPath, status, selectedFiles, [message, setMessage]);
  const { run, pending, setDiscardTarget } = actions;

  const [searching, setSearching] = useState(false);
  const [typed, setTyped] = useState("");
  const query = searching ? typed.trim() : "";
  const { log, error: historyError, loadMore } = useHistory({ repoPath, status, visible, query });
  const [openCommit, setOpenCommit] = useState<string | null>(null);
  const commitFiles = useCommitFiles(repoPath, openCommit, visible);

  const { viewMode: view, toggleViewMode } = useGitViewMode();
  const [folded, setFolded] = useState(false);
  const [closed, setClosed] = useState<ReadonlySet<string>>(EMPTY);
  /** undefined until a folder is opened or folded: the first one is open. */
  const [chosenGroup, setChosenGroup] = useState<string | null>();
  const grouped = isGrouped(files.length, view);
  const openGroup = useMemo(() => {
    if (!grouped) return null;
    const groups = groupByFolder(files);
    // The folder that was open can be gone with its last change.
    return chosenGroup === null || groups.some((group) => group.path === chosenGroup) ? chosenGroup ?? null : groups[0].path;
  }, [grouped, files, chosenGroup]);

  /* The rows ----------------------------------------------------------- */
  const commits = log?.commits;
  const dirty = files.length > 0;
  const rows = useMemo((): PanelRow[] => {
    const isSearch = query !== "";
    const shown = filterFiles(files, query);
    const changes = folded && !isSearch ? [] : changeRows(shown, { view, searching: isSearch, openGroup, closed });
    const history = commits ? commitRows(commits, openCommit, commitFiles, log?.more === true) : [];
    const out: PanelRow[] = [...changes];
    if (status && !dirty && !isSearch) out.push({ kind: "nothing", key: "clean", why: "clean" });
    if (changes.length > 0) out.push({ kind: "space", key: "space" });
    if (commits?.length === 0 && (!isSearch || shown.length === 0)) out.push({ kind: "nothing", key: "none", why: isSearch ? "noMatch" : "noCommits" });
    return [...out, ...history];
  }, [query, files, folded, view, openGroup, closed, commits, openCommit, commitFiles, log?.more, status, dirty]);
  const rail = useMemo(() => {
    // Commits found by a search do not follow one another: no line to draw.
    if (!commits || query !== "") return null;
    const head = commits.findIndex((commit) => commit.refs.some((ref) => ref.kind === "head"));
    return railOf(commitGraph(commits, commits[head]?.id), head, dirty);
  }, [commits, query, dirty]);

  /* The diff ----------------------------------------------------------- */
  const [diff, setDiff] = useState<OpenDiff | null>(null);
  const [reading, setReading] = useState<Reading | null>(null);
  const showsChanges = diff !== null && diff.commit === null;
  const changeFiles = useMemo(
    (): DiffFile[] => !showsChanges ? [] : orderFiles(files, view).map((file) => ({ entry: file, untracked: file.untracked, source: worktreeSource(repoPath, file) })),
    [showsChanges, files, view, repoPath],
  );
  const diffFiles = diff === null ? [] : diff.commit ? diff.files : changeFiles;
  // Everything committed or discarded: nothing is left to read. A status that
  // is missing (a failed read) says nothing about the files.
  if (showsChanges && status && !dirty) setDiff(null);
  const diffCommit = diff?.commit?.id ?? null;
  const onReading = useCallback((path: string) => {
    setReading({ commit: diffCommit, path });
    if (diffCommit === null) setChosenGroup(folderOf(path));
  }, [diffCommit]);
  const closeDiff = useCallback(() => {
    setDiff(null);
    setReading(null);
  }, []);
  const openDiff = (commit: CommitInfo | null, list: DiffFile[], path: string) => {
    setDiff((old) => ({ commit, files: list, focus: { path, turn: (old?.focus.turn ?? 0) + 1 } }));
    setReading({ commit: commit?.id ?? null, path });
  };

  /* What the rows ask for ----------------------------------------------- */
  const [branchFrom, setBranchFrom] = useState<CommitInfo | null>(null);
  const [commitMenu, setCommitMenu] = useState<{ x: number; y: number; commit: CommitInfo } | null>(null);
  const fileMenu = useChangesFileMenu(repoPath, visible);
  const copyHash = async (id: string) => {
    const done = await copyText(id);
    if (!done) run("copy-id", () => Promise.reject(new Error(t("files.opFailed", { message: t("git.copyId") }))));
    return done;
  };
  const handlers: RowActions = {
    include: (paths) => (paths.length === 1 ? toggleSelectFile(paths[0]) : toggleSelectMany(paths)),
    discard: setDiscardTarget,
    openChange: (path) => openDiff(null, [], path),
    openCommitFile: (commit, path) => {
      if (!commitFiles || !("files" in commitFiles)) return;
      openDiff(commit, commitFiles.files.map((entry) => ({ entry, source: commitSource(repoPath, commit.id, entry.path) })), path);
    },
    toggleFolder: (row) => {
      if (grouped) setChosenGroup(row.open ? null : row.path);
      else setClosed((old) => {
        const next = new Set(old);
        if (!next.delete(row.id)) next.add(row.id);
        return next;
      });
    },
    toggleCommit: (id) => setOpenCommit((old) => (old === id ? null : id)),
    passFile: (path, from) => passToAgent({ kind: "file", path: joinPath(repoPath, path) }, from),
    copyHash,
    branchFrom: setBranchFrom,
    fileMenu: fileMenu.openMenu,
    commitMenu: (event: MouseEvent<HTMLElement>, commit) => {
      event.preventDefault();
      setCommitMenu({ x: event.clientX, y: event.clientY, commit });
    },
  };
  const rowActions = useStable(handlers);

  /* The commit being written --------------------------------------------- */
  const taken = useMemo(() => files.filter((file) => selectedFiles.has(file.path)), [files, selectedFiles]);
  const sums = useMemo(() => sumLines(taken), [taken]);
  const titles = useMemo(() => (commits ?? []).filter((commit) => commit.parents.length < 2).map((commit) => commit.summary), [commits]);
  const writer = useMessageWriter({ repoPath, files: taken, titles, draft: message, setDraft: setMessage });

  const [creatingBranch, setCreatingBranch] = useState(false);
  const [stashOpen, setStashOpen] = useState(false);
  const offset = useRef(0);
  const discardable = useMemo(() => files.filter((file) => file.inWorktree).map((file) => file.path), [files]);
  const deselected = files.filter((file) => !selectedFiles.has(file.path)).map((file) => file.path);

  // A menu does not come back when the panel does.
  if (!visible && commitMenu) setCommitMenu(null);
  if (!visible) return null;

  // A failed read clears the status: its reason is then the whole panel.
  const statusError = status || notRepo ? null : (refreshError ?? null);
  const error = actions.actionError ?? writer.error ?? (statusError ? null : refreshError ?? historyError);
  const dismissError = () => {
    actions.dismissError();
    writer.clearError();
  };
  const toggleSearch = () => {
    setSearching(!searching);
    setTyped("");
  };

  return (
    <>
      <GlassPanel main width={WIDTH} aria-label={t("gitPanel.title")} className="max-w-full shrink-0">
        {notRepo ? (
          <div data-panel-grab className="flex h-[46px] shrink-0 items-center justify-end pt-1 pr-2.5"><PanelTools /></div>
        ) : (
          <PanelHeader
            repoPath={repoPath}
            followed={nested ? repoPath.split(/[\\/]/).filter(Boolean).at(-1) : undefined}
            status={status}
            branches={branches}
            pending={pending}
            run={run}
            creatingBranch={creatingBranch}
            onCreatingBranchChange={setCreatingBranch}
            searching={searching}
            onToggleSearch={toggleSearch}
            view={view}
            onToggleView={toggleViewMode}
            onSelectAll={deselected.length > 0 ? () => toggleSelectMany(deselected) : undefined}
            onDeselectAll={taken.length > 0 ? () => toggleSelectMany(taken.map((file) => file.path)) : undefined}
            onDiscardAll={discardable.length > 0 ? () => setDiscardTarget(discardable) : undefined}
            onOpenStash={() => setStashOpen(true)}
          />
        )}
        {searching && !notRepo && (
          <div className="flex shrink-0 px-3 pb-2">
            <SearchField ref={focusOnce} value={typed} onChange={setTyped} onClose={toggleSearch} label={t("gitPanel.find")} />
          </div>
        )}
        {error && !stashOpen && <HeaderError message={error} onDismiss={historyError === error ? undefined : dismissError} />}
        {notRepo ? (
          <div className="flex min-h-44 flex-col">
            <NotRepoState busy={pending.init === true} onInit={() => run("init", () => git().init(repoPath))} />
          </div>
        ) : statusError ? (
          <div className="flex min-h-44 flex-col">
            <StatusErrorState message={statusError} busy={pending.retryStatus === true} onRetry={() => run("retryStatus", () => git().refresh(repoPath, true))} />
          </div>
        ) : !status ? (
          <p className="px-4 pt-1 pb-4 text-muted-foreground">{t("common.loading")}</p>
        ) : (
          <PanelList
            top={
              // A message already written is never hidden.
              query === "" && (dirty || message.trim() !== "") ? (
                <PanelCompose
                  message={message}
                  onMessageChange={setMessage}
                  count={taken.length}
                  {...sums}
                  busy={pending.commit === true}
                  branch={elsewhere ? status.branch : undefined}
                  onCommit={actions.handleCommitSelected}
                  folded={folded}
                  onToggleFolded={() => setFolded(!folded)}
                  writing={writer.writing}
                  canWrite={writer.canWrite}
                  onWrite={() => void writer.write()}
                  onStopWriting={writer.stop}
                  rail={dirty}
                />
              ) : null
            }
            rows={rows}
            rail={rail}
            included={selectedFiles}
            reading={diff ? reading : null}
            actions={rowActions}
            changing={pending.discard === true || pending.commit === true}
            branching={pending.createBranch === true}
            moreFailed={historyError !== null}
            onMore={loadMore}
            offset={offset}
          />
        )}
      </GlassPanel>
      {diff && diffFiles.length > 0 && (
        <DiffGlass
          key={diffCommit ?? "changes"}
          repoPath={repoPath}
          files={diffFiles}
          epoch={diffCommit === null ? status : diffCommit}
          focus={diff.focus}
          onReading={onReading}
          onClose={closeDiff}
        />
      )}
      <ChangesConfirmDialogs
        visible
        discardTarget={actions.discardTarget}
        pendingCommitPlan={actions.pendingCommitPlan}
        onConfirmDiscard={actions.confirmDiscard}
        onCancelDiscard={() => setDiscardTarget(null)}
        onConfirmPlan={actions.confirmCommitPlan}
        onCancelPlan={() => actions.setPendingCommitPlan(null)}
      />
      {stashOpen && (
        <StashDialog
          repoPath={repoPath}
          status={status}
          fileCount={files.length}
          picked={taken.map((file) => file.path)}
          busy={pending.stash === true}
          error={error}
          onDismissError={dismissError}
          run={run}
          onClose={() => setStashOpen(false)}
          onDiffOpened={() => {
            setStashOpen(false);
            onClose();
          }}
        />
      )}
      {branchFrom && (
        <PromptDialog
          title={t("git.branchFromHere")}
          hint={`${branchFrom.id.slice(0, 7)} ${branchFrom.summary}`}
          placeholder={t("git.branchNamePlaceholder")}
          onSubmit={(name) => {
            run("createBranch", () => git().branchAt(repoPath, name, branchFrom.id));
            setBranchFrom(null);
          }}
          onCancel={() => setBranchFrom(null)}
        />
      )}
      {/* Beside the glass and not in it: a fixed place inside a blurred box
          is counted from the box. */}
      {fileMenu.menu && <ChangesFileContextMenu menu={fileMenu.menu} run={run} onClose={fileMenu.closeMenu} />}
      {commitMenu && (
        <ContextMenu
          x={commitMenu.x}
          y={commitMenu.y}
          ariaLabel={commitMenu.commit.summary}
          onClose={() => setCommitMenu(null)}
          entries={[
            { id: "branch", label: t("git.branchFromHere"), icon: <GitBranch aria-hidden className="size-4" />, onSelect: () => setBranchFrom(commitMenu.commit) },
            { id: "copy", label: t("git.copyId"), icon: <Copy aria-hidden className="size-4" />, onSelect: () => void copyHash(commitMenu.commit.id) },
            ...(log?.webUrl && !commitMenu.commit.unpushed
              ? [{ id: "github", label: "GitHub", icon: <ExternalLink aria-hidden className="size-4" />, onSelect: (held) => void openLink(`${log.webUrl}/commit/${commitMenu.commit.id}`, held) } satisfies ContextMenuEntry]
              : []),
          ]}
        />
      )}
    </>
  );
}

const focusOnce = (field: HTMLInputElement | null) => field?.focus();

/** The same object forever, whose functions are always the latest ones. */
function useStable(handlers: RowActions): RowActions {
  const latest = useRef(handlers);
  latest.current = handlers;
  return useMemo(() => ({
    include: (paths) => latest.current.include(paths),
    discard: (paths) => latest.current.discard(paths),
    openChange: (path) => latest.current.openChange(path),
    openCommitFile: (commit, path) => latest.current.openCommitFile(commit, path),
    toggleFolder: (row) => latest.current.toggleFolder(row),
    toggleCommit: (id) => latest.current.toggleCommit(id),
    passFile: (path, from) => latest.current.passFile(path, from),
    copyHash: (id) => latest.current.copyHash(id),
    branchFrom: (commit) => latest.current.branchFrom(commit),
    fileMenu: (event, file) => latest.current.fileMenu(event, file),
    commitMenu: (event, commit) => latest.current.commitMenu(event, commit),
  }), []);
}
