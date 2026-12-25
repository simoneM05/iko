import { useCallback } from "react";
import { create } from "zustand";

/** Commit messages not sent yet, by repository: closing the panel, or going to
 *  another repository and back, loses none. */
export const useCommitDrafts = create<{ byRepo: Record<string, string> }>(() => ({ byRepo: {} }));

export const draftOf = (repoPath: string) => useCommitDrafts.getState().byRepo[repoPath] ?? "";

export function useCommitDraft(repoPath: string) {
  const text = useCommitDrafts((s) => s.byRepo[repoPath] ?? "");
  const setText = useCallback(
    (next: string) => useCommitDrafts.setState((s) => ({ byRepo: { ...s.byRepo, [repoPath]: next } })),
    [repoPath],
  );
  return [text, setText] as const;
}
