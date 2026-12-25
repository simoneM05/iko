import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { ModalShell } from "@thock/ui/components/dialogs";
import type { GitStatus } from "@thock/ipc";
import { HeaderError } from "../HeaderError";
import { StashView } from "../StashView";
import { useGitStore } from "../store";

/** Every stash of the repository: make one, look inside, take it back. */
export function StashDialog({ repoPath, status, fileCount, picked, busy, error, onDismissError, run, onClose, onDiffOpened }: {
  repoPath: string;
  status: GitStatus | undefined;
  fileCount: number;
  picked: string[];
  busy: boolean;
  /** Shown here: the panel's own line is behind the dialog. */
  error: string | null;
  onDismissError: () => void;
  run: (key: string, action: () => Promise<unknown>) => void;
  onClose: () => void;
  /** A file of a stash was opened large, in the centre: nothing may cover it. */
  onDiffOpened: () => void;
}) {
  const { t } = useTranslation();
  useEffect(
    () => useGitStore.subscribe((state, before) => {
      if (state.diffView && state.diffView !== before.diffView) onDiffOpened();
    }),
    [onDiffOpened],
  );
  return (
    <ModalShell size="md" title={t("git.stash")} onClose={onClose} dialogClassName="flex max-h-[min(70vh,640px)] flex-col">
      {error && <HeaderError message={error} onDismiss={onDismissError} />}
      <StashView repoPath={repoPath} status={status} fileCount={fileCount} picked={picked} busy={busy} run={run} />
    </ModalShell>
  );
}
