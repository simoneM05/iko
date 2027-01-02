import { useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import type { ProjectPlace } from "@thock/workbench/project-places";
import { useGitStore } from "../store";
import { Spinner } from "./page-rows";
import { read, stopReading, useReading } from "./reading";
import { useRepository } from "./use-repository";
import { WINDOW_TOP } from "./GitWindow";
import { CloseWindow } from "./WindowButtons";
import type { Work } from "./work";

/** What a chat did, read from its folder without the page of Git: opens the
 *  branch that is there, and keeps it up to date while it is open. */
export function FolderReading({ path, places, works }: { path: string; places: readonly ProjectPlace[]; works: readonly Work[] }) {
  const { t } = useTranslation();
  const home = places.find((place) => place.path === path)?.project ?? path;
  const joined = [home, ...places.filter((place) => place.project === home && place.path !== home && !place.missing).map((place) => place.path)].join("\n");
  const paths = useMemo(() => [...new Set([...joined.split("\n"), path])], [joined, path]);
  const mine = useMemo(() => works.filter((work) => paths.includes(work.path)), [works, paths]);
  const now = useReading((s) => s.now);
  const { ready, notRepo, error, repo, commands } = useRepository(home, paths, mine);
  const failed = useGitStore((s) => s.errorByWorkspace[path]) ?? (notRepo || (ready && repo.held.length === 0) ? t("git.notARepo") : error);
  const branch = repo.held.find((each) => each.path === path);
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current || !ready || !branch) return;
    opened.current = true;
    const reading = useReading.getState();
    if (reading.folder === path && !reading.now) read({ kind: "log", of: "branch", repo, branch });
  }, [ready, branch, repo, path]);
  return (
    <>
      {!now && (
        <section className="flex min-w-0 flex-1 flex-col">
          <header {...WINDOW_TOP} className="flex h-12 shrink-0 items-center justify-end gap-1 pr-3"><CloseWindow onClose={stopReading} /></header>
          {failed
            ? <p role="alert" className="m-auto max-w-[36ch] px-4 pb-12 text-center text-ui text-fg-3">{failed}</p>
            : <span role="status" aria-label={t("common.loading")} className="m-auto pb-12 text-fg-3"><Spinner /></span>}
        </section>
      )}
      {commands.dialogs}
    </>
  );
}
