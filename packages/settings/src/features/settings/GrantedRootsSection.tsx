import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import FolderOpen from "@thock/ui/icons/folder-open";
import { INK, Lead, OFF, Quiet, TILE_GRID, toneStyle } from "@thock/ui/components/application/settings/page-kit";
import { cn } from "@thock/ui/shadcn/utils";
import { ipc } from "@thock/ipc";
import { errorText } from "@thock/ipc/errors";
import { folderName } from "./project-look";
import { SecondPressPill, Swap, useSecondPress } from "./second-press";

function GrantedFolder({ dir, busy, error, onRevoke }: { dir: string; busy: boolean; error: string | null; onRevoke: () => void }) {
  const { t } = useTranslation();
  const second = useSecondPress(onRevoke);
  return (
    <li style={toneStyle("#4c8dff")} className={cn("flex min-h-[148px] flex-col rounded-2xl px-4 pt-4 pb-3.5", OFF)}>
      <FolderOpen className={cn("size-[22px]", INK)} aria-hidden />
      <span className="mt-3 truncate text-[15px] leading-5 font-medium" title={dir}>{folderName(dir)}</span>
      <span aria-live="polite" className="mt-0.5 text-small wrap-anywhere text-muted-foreground">
        <Swap on={second.armed} off={dir} second={t("pages.projects.dirs.atOnce")} className="items-start" />
      </span>
      {error ? <span role="alert" className="mt-1 text-small wrap-anywhere">{error}</span> : null}
      <span className="mt-auto pt-3">
        <SecondPressPill
          label={t("pages.projects.dirs.remove")}
          name={t("pages.projects.dirs.removeName", { dir })}
          sure={t("pages.projects.dirs.sure")}
          second={second}
          disabled={busy}
        />
      </span>
    </li>
  );
}

/**
 * Settings › Projects › Allowed folders: the folders outside the projects the
 * user allowed on request (lib/grant.ts flow). Desktop only: the web bridge
 * never routes these commands, so the tab is not registered there.
 */
export function GrantedRootsSection() {
  const { t } = useTranslation();
  /** null = not read yet. */
  const [dirs, setDirs] = useState<string[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  /** `dir` null: the list itself could not be read. */
  const [problem, setProblem] = useState<{ dir: string | null; text: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    ipc
      .listGrantedRoots()
      .then((roots) => {
        if (!cancelled) setDirs(roots ?? []);
      })
      .catch((e) => {
        if (!cancelled) setProblem({ dir: null, text: errorText(e) });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const revoke = async (dir: string) => {
    setProblem(null);
    setBusy(dir);
    try {
      await ipc.revokeGrantedRoot(dir);
      setDirs((roots) => roots?.filter((root) => root !== dir) ?? null);
    } catch (error) {
      setProblem({ dir, text: errorText(error) });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div data-setting-anchor="grantedRoots" className="pb-14">
      {problem?.dir === null ? <p role="alert" className="mb-5 text-ui wrap-anywhere">{problem.text}</p> : null}
      {dirs ? (
        <Lead>
          {dirs.length > 0 ? t("pages.projects.dirs.some", { count: dirs.length }) : t("pages.projects.dirs.none")}{" "}
          <Quiet>{dirs.length > 0 ? t("pages.projects.dirs.someMore", { count: dirs.length }) : t("pages.projects.dirs.noneMore")}</Quiet>
        </Lead>
      ) : null}
      <ul className={TILE_GRID}>
        {dirs?.map((dir) => (
          <GrantedFolder key={dir} dir={dir} busy={busy !== null} error={problem?.dir === dir ? problem.text : null} onRevoke={() => void revoke(dir)} />
        ))}
      </ul>
    </div>
  );
}
