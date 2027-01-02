import { useEffect, useState } from "react";
import { ipc, type GitFileEntry } from "@thock/ipc";
import { errorText } from "@thock/ipc/errors";

/** What a commit changed. */
export type OpenCommit = { files: GitFileEntry[]; total: number } | { error: string } | null;

/** What a commit changed; null while it is read. A commit never changes, a
 *  branch does: with a new `epoch` it is read again, and until the answer comes
 *  the one before stays. */
export function useCommitFiles(repoPath: string, id: string | null, visible: boolean, epoch?: unknown): OpenCommit {
  const [read, setRead] = useState<{ id: string; epoch: unknown; files: Exclude<OpenCommit, null> } | null>(null);
  const done = read !== null && read.id === id && read.epoch === epoch && !("error" in read.files);
  useEffect(() => {
    if (id === null || !visible || done) return;
    let stale = false;
    ipc.gitCommitFiles(repoPath, id).then(
      (files) => !stale && setRead({ id, epoch, files }),
      (err: unknown) => !stale && setRead({ id, epoch, files: { error: errorText(err) } }),
    );
    return () => {
      stale = true;
    };
  }, [repoPath, id, visible, done, epoch]);
  return read !== null && read.id === id ? read.files : null;
}
