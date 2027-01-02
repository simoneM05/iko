import { useEffect, useMemo, type MouseEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { CommitInfo } from "@thock/ipc";
import { relativeTime } from "@thock/i18n/relative-time";
import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { openMenu } from "@thock/ui/components/menu-host";
import { Button, kx } from "@thock/ui/kit/primitives";
import { commitSource } from "../diff-source";
import { AuthorAvatar } from "./AuthorAvatar";
import { BranchHead } from "./BranchHead";
import { under, useGitCommands } from "./commands";
import { CommitHash } from "./CommitHash";
import type { DiffFile } from "./DiffColumn";
import { CommitBody, CommitFacts, FilesView, type FileGroup } from "./FilesView";
import { inFolders } from "./in-folders";
import { moveWithArrows } from "./move-with-arrows";
import { branchKey, setDoing, useDoing } from "./moves";
import { LABEL, NAME, Spinner } from "./page-rows";
import { read, type Reading } from "./reading";
import { branchParts, tipOf } from "./repo-model";
import { useCommitFiles, type OpenCommit } from "./use-commit-files";
import { useCommitWork } from "./use-commit-work";
import type { Work } from "./work";

/** A branch: the files it changes, and the one being read beside them, or
 *  its commits, and the one being read. Under them is the one thing to do
 *  next; the rest is in the menu. */
export function BranchPanel({ reading, works, actions, onClose }: {
  reading: Extract<Reading, { of: "branch" }>;
  works: readonly Work[];
  /** What opens its pull request. */
  actions?: (work?: Work) => ReactNode;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { repo, branch, pick } = reading;
  const { name, path } = branch;
  const at = path ?? repo.home;
  const commands = useGitCommands(repo);
  const loose = useCommitWork(path ?? "", repo.titles);
  const parts = useMemo(() => branchParts(repo.commits, name, repo.base), [repo.commits, name, repo.base]);
  const work = path ? works.find((each) => each.path === path) : undefined;
  const remoteTip = name.startsWith("origin/") ? tipOf(repo.commits, name) : undefined;
  const isBase = name === repo.base;
  const key = branchKey(repo.home, name);
  const doing = useDoing((s) => s[key]);
  const { committing } = loose;
  useEffect(() => {
    if (!committing) return;
    setDoing(key, "commit");
    return () => setDoing(key);
  }, [committing, key]);

  const todo = loose.files.length > 0;
  const own = [...parts.coming, ...parts.fresh, ...parts.done];
  const commits = own.length > 0 || !parts.start ? own : [parts.start];
  /** It has files of its own, which are not those of the main branch. */
  const differs = !isBase && parts.fresh.length + parts.done.length > 0;
  // With no files of its own, a branch shows at least the commit it is at.
  const home = todo || differs ? undefined : commits[0];
  // The one chosen can be gone, as after an amend.
  const chosen = commits.find((commit) => commit.id === pick) ?? home;
  const differing = differs ? `compare:${repo.base}...${name}` : null;
  const inBranch = useCommitFiles(at, differing, true, repo.commits);
  const inCommit = useCommitFiles(at, chosen?.id ?? null, true);
  const made = useMemo(() => filesIn(at, differing, inBranch), [inBranch, at, differing]);
  const ofCommit = useMemo(() => filesIn(at, chosen?.id ?? null, inCommit), [inCommit, at, chosen?.id]);
  const choose = (commit?: CommitInfo) => read({ ...reading, pick: commit?.id });
  const groups: FileGroup[] = [
    { id: "loose", title: t("gitPanel.notCommitted"), files: loose.files, epoch: loose.status, choice: { included: loose.selected, onInclude: loose.toggle, onAll: loose.toggleAll, onDiscard: loose.discard, busy: loose.busy } },
    { id: "made", title: t("gitPanel.committed"), files: made, epoch: repo.commits },
  ];
  const error = [inBranch, inCommit].map((files) => (files && "error" in files ? files.error : undefined)).find(Boolean);
  const loading = (differing !== null && inBranch === null) || (chosen !== undefined && inCommit === null);
  const files = groups.filter((group) => group.files.length > 0);
  const states: CommitState[] = [
    { title: t("gitPanel.notPulled"), commits: parts.coming },
    { title: t("gitPanel.notPushed"), commits: parts.fresh },
    { title: t("gitPanel.pushed"), commits: own.length > 0 ? parts.done : commits },
  ];

  const step = work?.working || remoteTip || (parts.merged && !path) ? null
    : parts.coming.length > 0 && (path || isBase) ? "pull"
    : parts.fresh.length > 0 ? "push"
    : differs && !work?.pull ? "pr" : null;
  const next = (text: string, button: ReactNode) => button && (
    <div className="flex h-12 shrink-0 items-center gap-2 border-t border-line-subtle pr-3 pl-4 text-[length:var(--k-text-row)] text-fg-3">
      <span className="min-w-0 flex-1 truncate">{text}</span>{button}
    </div>
  );
  const act = (label: string, onClick: () => void) => <Button size="sm" variant="primary" disabled={commands.busy || doing !== undefined} onClick={onClick}>{doing && doing !== "commit" ? <><Spinner />{t(`gitPanel.doing.${doing}`)}</> : label}</Button>;
  const foot = todo && (!chosen || step === "pr" || !step) ? <div className="shrink-0 border-t border-line-subtle p-2">{loose.compose}</div>
    : step === "pull" ? next(t("gitPanel.commitsToPull", { count: parts.coming.length }), act(t("git.pull"), () => commands.pull(branch)))
    : step === "push" ? next(t("gitPanel.commitsToPush", { count: parts.fresh.length }), act(t(parts.published ? "git.push" : "git.publish"), () => commands.push(branch)))
    : step === "pr" ? next(t("gitPanel.pushed"), actions?.(work)) : null;

  const entries = remoteTip ? commands.remoteEntries(name.slice(name.indexOf("/") + 1), remoteTip) : commands.branchEntries(branch).filter((entry) => entry === "separator" || entry.id !== "commit");
  return (
    <section aria-label={name} className="@container flex min-h-0 min-w-0 flex-1 flex-col">
      <BranchHead name={remoteTip ? name.slice("origin/".length) : name} work={work} onClose={onClose} onMore={(event) => openMenu(under(event), name, entries)} />
      <FilesView
        path={at}
        groups={chosen ? [] : groups}
        empty={{ text: error ?? t(loading ? "common.loading" : "git.noChanges"), error: error !== undefined }}
        onHistory={(file) => read({ repo, branch, kind: "log", of: "file", file, from: reading })}
        aside={chosen && { id: chosen.id, files: ofCommit, epoch: chosen.id, head: <CommitTop commit={chosen} /> }}
        onLeave={() => choose()}
        top={files.length > 0 && commits.length > 0 && (
          <div role="group" className="flex shrink-0 gap-1 p-2 pb-0">
            <Side on={!chosen} label={t("gitPanel.files")} count={files.reduce((sum, group) => sum + group.files.length, 0)} onClick={() => choose()} />
            <Side on={chosen !== undefined} label={t("gitPanel.commits")} count={commits.length} onClick={() => choose(commits[0])} />
          </div>
        )}
        bottom={<>{chosen && <Commits states={states} chosen={chosen} onOpen={choose} onMenu={(event, commit) => openMenu(event, commit.summary, commands.commitEntries(commit, branch))} />}{foot}</>}
      />
      {loose.dialogs}
      {commands.dialogs}
    </section>
  );
}

const filesIn = (path: string, id: string | null, read: OpenCommit): DiffFile[] =>
  id && read && "files" in read ? read.files.map((entry): DiffFile => ({ entry, source: commitSource(path, id, entry.path) })).sort(inFolders) : [];

/** One of the two lists of the column. */
const Side = ({ on, label, count, onClick }: { on: boolean; label: string; count: number; onClick: () => void }) => (
  <PlainButton aria-pressed={on} onClick={onClick}
    className={kx("flex h-8 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-[9px] text-[length:var(--k-text-row)]", on ? "bg-fg-1/10 text-fg-1" : "text-fg-3 hover:bg-hover hover:text-fg-1")}>
    {label}<span className="k-tnum text-fg-3">{count}</span>
  </PlainButton>
);

/** The commit being read, over its files. */
function CommitTop({ commit }: { commit: CommitInfo }) {
  const { t } = useTranslation();
  const body = commit.body.trim();
  return (
    <div className="shrink-0 px-4 pt-3 pb-2.5">
      <h3 className="text-ui font-medium break-words text-fg-1 select-text">{commit.summary || t("git.noMessage")}</h3>
      {body && <CommitBody text={body} />}
      <p className="flex min-w-0 items-center gap-2 text-[12.5px] leading-5 text-fg-3"><CommitFacts commit={commit} /></p>
    </div>
  );
}

/** Commits that are in the same place. */
interface CommitState { title: string; commits: readonly CommitInfo[] }

/** The commits by where they are; the one chosen is read beside them. */
function Commits({ states, chosen, onOpen, onMenu }: {
  states: readonly CommitState[];
  chosen: CommitInfo;
  onOpen: (commit: CommitInfo) => void;
  onMenu: (event: MouseEvent, commit: CommitInfo) => void;
}) {
  return (
    <div onKeyDown={(event) => moveWithArrows(event, () => true)} className="k-thin-scroll min-h-0 flex-1 overflow-y-auto p-2">
      {states.filter(({ commits }) => commits.length > 0).map(({ title, commits }) => (
        <section key={title} aria-label={title} className="not-first:mt-4">
          <h3 className={kx("flex h-8 items-center gap-2 px-2", LABEL)}>{title}<span className="k-tnum font-normal text-[12.5px] text-fg-3">{commits.length}</span></h3>
          <ul className="flex flex-col gap-0.5">
            {commits.map((commit) => <li key={commit.id}><CommitRow commit={commit} chosen={commit === chosen} onOpen={() => onOpen(commit)} onMenu={(event) => onMenu(event, commit)} /></li>)}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** What a commit did and when, then who made it and its id. */
function CommitRow({ commit, chosen, onOpen, onMenu }: {
  commit: CommitInfo;
  chosen: boolean;
  onOpen: () => void;
  onMenu: (event: MouseEvent) => void;
}) {
  const { t } = useTranslation();
  return (
    <div onContextMenu={onMenu} className={kx("group relative flex h-14 flex-col justify-center gap-0.5 rounded-[9px] px-2", chosen ? "bg-fg-1/10" : "hover:bg-hover")}>
      {/* The whole row opens the commit, save for the id, which is copied. */}
      <PlainButton data-git-row data-commit aria-current={chosen || undefined} title={commit.summary} onClick={onOpen}
        className={kx(NAME, "flex w-full cursor-pointer items-center gap-2 text-left leading-5 text-fg-1 after:absolute after:inset-0 after:rounded-[9px]")}>
        <span className="min-w-0 flex-1 truncate">{commit.summary || t("git.noMessage")}</span>
        <span className="k-tnum shrink-0 text-[12.5px] font-normal text-fg-3">{relativeTime(commit.authoredAt)}</span>
      </PlainButton>
      <div className="flex min-w-0 items-center gap-1.5 text-[12.5px] leading-5 text-fg-3">
        <AuthorAvatar name={commit.author} email={commit.email} size={15} />
        <span className="min-w-0 flex-1 truncate">{commit.author}</span>
        <span className="relative z-10 flex shrink-0 [&_svg]:hidden group-focus-within:[&_svg]:block group-hover:[&_svg]:block"><CommitHash id={commit.id} /></span>
      </div>
    </div>
  );
}
