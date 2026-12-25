import { useEffect, useState } from "react";
import { ipc } from "@thock/ipc";
import { errorText } from "@thock/ipc/errors";
import type { OpenCommit } from "./rows";

/** What the unfolded commit changed; null while it is read. */
export function useCommitFiles(repoPath: string, id: string | null, visible: boolean): OpenCommit {
  const [read, setRead] = useState<{ id: string; files: Exclude<OpenCommit, null> } | null>(null);
  const done = read !== null && read.id === id && !("error" in read.files);
  useEffect(() => {
    if (id === null || !visible || done) return;
    let stale = false;
    ipc.gitCommitFiles(repoPath, id).then(
      (files) => !stale && setRead({ id, files }),
      (err: unknown) => !stale && setRead({ id, files: { error: errorText(err) } }),
    );
    return () => {
      stale = true;
    };
  }, [repoPath, id, visible, done]);
  return read !== null && read.id === id ? read.files : null;
}
