import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import Archive from "lucide-react/dist/esm/icons/archive";
import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { Checkbox } from "@thock/ui/components/base/checkbox/checkbox";
import { ConfirmDialog } from "@thock/ui/components/dialogs";
import { Button, kx } from "@thock/ui/kit/primitives";
import { relativeTime } from "@thock/i18n/relative-time";
import { ipc, type GitStatus, type StashEntry } from "@thock/ipc";
import { errorText } from "@thock/ipc/errors";
import { CommitFileList } from "./CommitFileList";
import { useGitStore } from "./store";

interface StashViewProps {
  repoPath: string;
  /** Read again when the repository was. */
  status: GitStatus | undefined;
  fileCount: number;
  /** Files ticked in the Changes tab. */
  picked: string[];
  busy: boolean;
  run: (key: string, action: () => Promise<unknown>) => void;
}

/** Changes put aside: make one, look inside, take it back. */
export function StashView({ repoPath, status, fileCount, picked, busy, run }: StashViewProps) {
  const { t } = useTranslation();
  const [entries, setEntries] = useState<StashEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [onlyPicked, setOnlyPicked] = useState(true);
  const [openId, setOpenId] = useState<string | null>(null);
  const [dropping, setDropping] = useState<StashEntry | null>(null);

  useEffect(() => {
    let stale = false;
    ipc.gitStashList(repoPath).then(
      (next) => {
        if (stale) return;
        setEntries(next);
        setError(null);
      },
      (err: unknown) => !stale && setError(errorText(err)),
    );
    return () => {
      stale = true;
    };
  }, [repoPath, status]);

  const canChoose = picked.length > 0 && picked.length < fileCount;
  const files = canChoose && onlyPicked ? picked : [];
  const git = useGitStore.getState;
  const save = () =>
    run("stash", async () => {
      await git().stashSave(repoPath, name, files);
      setName("");
    });

  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2">
      {fileCount > 0 && (
        <form
          className="mb-2 flex flex-col gap-2 rounded-xl border border-line bg-control p-2 focus-within:border-line-strong"
          onSubmit={(e) => {
            e.preventDefault();
            if (!busy) save();
          }}
        >
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t("git.stashName")}
            aria-label={t("git.stashName")}
            className="h-6 min-w-0 bg-transparent px-1 text-ui text-fg-1 outline-none placeholder:text-fg-3"
          />
          <div className="flex items-center justify-between gap-2">
            {canChoose ? (
              <label className="flex min-w-0 cursor-pointer items-center gap-2 px-1 text-small text-fg-2">
                <Checkbox size="sm" isSelected={onlyPicked} onChange={() => setOnlyPicked(!onlyPicked)} aria-label={t("git.stashOnlyPicked")} />
                <span className="truncate">{t("git.stashOnlyPicked")}</span>
              </label>
            ) : (
              <span />
            )}
            <Button variant="primary" type="submit" className="shrink-0" disabled={busy}>
              {t("git.stashFiles", { count: files.length || fileCount })}
            </Button>
          </div>
        </form>
      )}
      {error && <p role="alert" className="px-2 py-1 text-small text-error">{error}</p>}
      {entries?.length === 0 && (
        <div className="flex flex-col items-center gap-3 px-6 py-12 text-center">
          <span className="flex size-10 items-center justify-center rounded-full bg-raised text-fg-2">
            <Archive aria-hidden className="size-5" />
          </span>
          <div className="max-w-64">
            <p className="text-ui font-medium text-fg-1">{t("git.noStash")}</p>
            <p className="mt-1 text-small text-fg-2">{t("git.noStashHint")}</p>
          </div>
        </div>
      )}
      <ul>
        {entries?.map((entry) => {
          const isOpen = openId === entry.id;
          return (
            <li key={entry.id}>
              <div className={kx("flex h-11.5 items-center gap-2 rounded-lg px-2 transition-colors duration-(--k-dur-instant) hover:bg-hover", isOpen && "bg-selected")}>
                <PlainButton
                  aria-expanded={isOpen}
                  onClick={() => setOpenId(isOpen ? null : entry.id)}
                  className="flex h-full min-w-0 flex-1 cursor-pointer flex-col justify-center text-left"
                >
                  <span className="w-full truncate text-ui text-fg-1">{entry.message}</span>
                  <span className="w-full truncate text-caption text-fg-3">
                    {[entry.branch, relativeTime(entry.createdAt)].filter(Boolean).join(" · ")}
                  </span>
                </PlainButton>
                <Button size="sm" disabled={busy} title={t("git.stashPopHint")} onClick={() => run("stash", () => git().stashApply(repoPath, entry.id, true))}>
                  {t("git.stashPop")}
                </Button>
              </div>
              {isOpen && (
                <div className="pt-1 pb-3">
                  <div className="flex">
                    <Button variant="ghost" size="sm" disabled={busy} title={t("git.stashApplyHint")} onClick={() => run("stash", () => git().stashApply(repoPath, entry.id, false))}>
                      {t("git.stashApply")}
                    </Button>
                    <Button variant="ghost" size="sm" disabled={busy} className="text-error" onClick={() => setDropping(entry)}>
                      {t("common.delete")}
                    </Button>
                  </div>
                  <CommitFileList repoPath={repoPath} id={entry.id} />
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {dropping && (
        <ConfirmDialog
          danger
          message={t("git.stashDropConfirm", { name: dropping.message })}
          onConfirm={() => {
            run("stash", () => git().stashDrop(repoPath, dropping.id));
            setDropping(null);
          }}
          onCancel={() => setDropping(null)}
        />
      )}
    </div>
  );
}
