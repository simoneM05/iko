import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ipc, type CommitFiles } from "@thock/ipc";
import { errorText } from "@thock/ipc/errors";
import { DiffPeek } from "./DiffPeek";
import { FileRow } from "./GitTreeRow";
import { useGitStore } from "./store";

/** What a commit or a stash changed, file by file, each with its diff. */
export function CommitFileList({ repoPath, id }: { repoPath: string; id: string }) {
  const { t } = useTranslation();
  const [list, setList] = useState<CommitFiles | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    let stale = false;
    ipc.gitCommitFiles(repoPath, id).then(
      (next) => !stale && setList(next),
      (err: unknown) => !stale && setError(errorText(err)),
    );
    return () => {
      stale = true;
    };
  }, [repoPath, id]);
  const toggle = useCallback((path: string) => {
    setUnfolded((prev) => {
      const next = new Set(prev);
      if (!next.delete(path)) next.add(path);
      return next;
    });
  }, []);

  if (error) return <p role="alert" className="px-2 py-1.5 text-small text-error">{error}</p>;
  if (!list) return <p className="px-2 py-1.5 text-small text-fg-3">{t("common.loading")}</p>;
  const sum = (side: "additions" | "deletions") => list.files.reduce((n, f) => n + (f[side] ?? 0), 0);
  return (
    <>
      <p className="k-tnum flex items-center gap-2 px-2 py-1 text-small text-fg-2">
        {t("git.fileCount", { count: list.total })}
        <span className="text-diff-add-mark">+{sum("additions")}</span>
        <span className="text-diff-del-mark">−{sum("deletions")}</span>
      </p>
      <ul>
        {list.files.map((file) => (
          <FileRow
            key={file.path}
            entry={file}
            onOpen={toggle}
            actionBusy={false}
            peek={
              unfolded.has(file.path) ? (
                <DiffPeek
                  source={{
                    path: file.path,
                    key: `${id}:${file.path}`,
                    patches: async () => [await ipc.gitCommitDiff(repoPath, id, file.path)],
                    images: () => ipc.gitCommitImages(repoPath, id, file.path),
                  }}
                  onOpenDiff={() => useGitStore.getState().openDiff(repoPath, { file: file.path, staged: false, commit: id })}
                />
              ) : undefined
            }
          />
        ))}
      </ul>
      {list.total > list.files.length && (
        <p className="px-2 py-1 text-small text-fg-3">{t("git.moreFiles", { count: list.total - list.files.length })}</p>
      )}
    </>
  );
}
