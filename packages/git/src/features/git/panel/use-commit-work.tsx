import { useMemo, type ReactNode } from "react";
import { changedFiles } from "../changed-files";
import { ChangesConfirmDialogs } from "../ChangesConfirmDialogs";
import { worktreeSource } from "../diff-source";
import { HeaderError } from "../HeaderError";
import { useGitStore } from "../store";
import { useChangesActions, useChangesSelection } from "../use-changes";
import { useCommitDraft } from "./commit-drafts";
import { ComposeBox } from "./ComposeBox";
import type { DiffFile } from "./DiffColumn";
import { includedState } from "./IncludeBox";
import { inFolders } from "./in-folders";
import { useMessageWriter } from "./write-message";

/** The next commit of a folder: its files, those that go in, and the message.
 *  The same wherever it is written. */
export function useCommitWork(path: string, titles: string[]) {
  const status = useGitStore((s) => s.statusByWorkspace[path]);
  const changed = useMemo(() => (status ? changedFiles(status) : []), [status]);
  const { selectedFiles, toggleSelectFile, toggleSelectMany } = useChangesSelection(status, { everythingByDefault: true });
  const draft = useCommitDraft(path);
  const actions = useChangesActions(path, status, selectedFiles, draft);
  const taken = useMemo(() => changed.filter((file) => selectedFiles.has(file.path)), [changed, selectedFiles]);
  const writer = useMessageWriter({ repoPath: path, files: taken, titles, draft: draft[0], setDraft: draft[1] });
  const files = useMemo(() => changed.map((file): DiffFile => ({ entry: file, untracked: file.untracked, discardable: file.inWorktree, source: worktreeSource(path, file) })).sort(inFolders), [changed, path]);
  const all = files.map((file) => file.entry.path);
  const included = includedState(all, selectedFiles);
  const error = actions.actionError ?? writer.error;
  const compose: ReactNode = (
    <>
      {error && <HeaderError message={error} onDismiss={() => { actions.dismissError(); writer.clearError(); }} />}
      <ComposeBox
        message={draft[0]}
        onMessageChange={draft[1]}
        count={taken.length}
        busy={actions.pending.commit === true}
        onCommit={actions.handleCommitSelected}
        onAmend={() => actions.handleCommitSelected(false, true)}
        writing={writer.writing}
        canWrite={writer.canWrite}
        onWrite={() => void writer.write()}
        onStopWriting={writer.stop}
      />
    </>
  );
  const dialogs: ReactNode = (
    <ChangesConfirmDialogs
      visible
      discardTarget={actions.discardTarget}
      pendingCommitPlan={actions.pendingCommitPlan}
      onConfirmDiscard={actions.confirmDiscard}
      onCancelDiscard={() => actions.setDiscardTarget(null)}
      onConfirmPlan={actions.confirmCommitPlan}
      onCancelPlan={() => actions.setPendingCommitPlan(null)}
    />
  );
  return {
    status, files, included, selected: selectedFiles, compose, dialogs,
    /** What a stash takes: nothing named is everything. */
    chosen: included === "all" ? [] : taken.map((file) => file.path),
    count: taken.length,
    toggle: toggleSelectFile,
    toggleAll: () => toggleSelectMany(included === "some" ? all.filter((each) => !selectedFiles.has(each)) : all),
    discard: (name: string) => actions.setDiscardTarget([name]),
    committing: actions.pending.commit === true,
    busy: actions.pending.discard === true || actions.pending.commit === true,
  };
}
