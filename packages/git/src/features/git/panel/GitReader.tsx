import { useEffect, useMemo, type MouseEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { ContextMenuItems } from "@thock/ui/components/context-menu";
import { EngineIcon } from "@thock/ui/components/foundations/icons/engine-icon";
import { openMenu } from "@thock/ui/components/menu-host";
import { Button, Icon, IconButton, kx } from "@thock/ui/kit/primitives";
import { changedFiles } from "../changed-files";
import { commitSource, worktreeSource } from "../diff-source";
import { useGitStore } from "../store";
import { BranchPanel } from "./BranchPanel";
import { under, useGitCommands } from "./commands";
import type { DiffFile } from "./DiffColumn";
import { CommitBody, CommitFacts, FilesView } from "./FilesView";
import { inFolders } from "./in-folders";
import { LogPanel } from "./LogPanel";
import { read, readingKey, type Reading } from "./reading";
import { useCommitFiles } from "./use-commit-files";
import { WINDOW_TOP } from "./GitWindow";
import { CloseWindow, ListButton } from "./WindowButtons";
import { useWindow } from "./window-state";
import { branchId, type Work } from "./work";

interface ReaderProps {
  reading: Reading;
  works: readonly Work[];
  /** What more can be done with the work of a chat, such as the pull request. */
  actions?: (work?: Work) => ReactNode;
  onClose: () => void;
}

/** What was pressed in the tree, in a panel over the conversation: every file
 *  with its diff, one under the other, and what Git can do with it. */
export function GitReader(props: ReaderProps) {
  const { onClose, reading } = props;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // While writing in the chat, Escape is of the chat.
      const at = event.target instanceof Element ? event.target : null;
      if (at?.closest("textarea, input, [contenteditable]") && !at.closest("[data-git-float]")) return;
      if (event.key !== "Escape" || useWindow.getState().pinned || event.defaultPrevented || document.querySelector('[role="menu"], [aria-modal="true"]')) return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const key = readingKey(reading);
  if (reading.kind === "log" && reading.of === "branch") return <BranchPanel key={key} {...props} reading={reading} />;
  if (reading.kind === "log") return <LogPanel key={key} reading={reading} onClose={onClose} />;
  if (reading.kind === "changes") return <Files key={key} {...props} reading={reading} path={reading.branch.path ?? reading.repo.home} />;
  return <Done key={key} {...props} reading={reading} />;
}

type Commands = ReturnType<typeof useGitCommands>;

/** All a branch has, a commit or a stash: to be read, not chosen from. */
function Done({ reading, works, actions, onClose }: ReaderProps & { reading: Exclude<Reading, { kind: "changes" | "log" }> }) {
  const { t } = useTranslation();
  const { repo, branch, kind } = reading;
  const path = branch.path ?? repo.home;
  const commands = useGitCommands(repo);
  const status = useGitStore((s) => s.statusByWorkspace[path]);
  const work = kind === "branch" && branch.path ? works.find((each) => each.path === branch.path) : undefined;
  const id = kind === "commit" ? reading.commit.id : kind === "stash" ? reading.stash.id : kind === "compare" ? `compare:${reading.with}...${branch.name}` : branchId(branch.name);
  const inside = useCommitFiles(path, id, true, kind === "branch" ? status : kind === "compare" ? repo.commits : undefined);
  const files = useMemo(() => (inside && "files" in inside ? inside.files.map((entry): DiffFile => ({ entry, source: commitSource(path, id, entry.path) })).sort(inFolders) : []), [inside, path, id]);
  const entries: ContextMenuItems = kind === "commit" ? commands.commitEntries(reading.commit, branch) : kind === "stash" || kind === "compare" ? [] : commands.branchEntries(branch);
  const title = kind === "commit" ? reading.commit.summary || t("git.noMessage") : kind === "stash" ? reading.stash.message || t("git.stash") : kind === "compare" ? t("gitPanel.vs", { from: branch.name, to: reading.with }) : (work?.title ?? branch.name);
  return (
    <Reader
      path={path}
      title={title}
      work={work}
      body={kind === "commit" ? reading.commit.body.trim() : ""}
      facts={kind === "commit" ? <CommitFacts commit={reading.commit} /> : (work || kind === "stash") && branch.name && <BranchFact name={branch.name} />}
      buttons={
        <>
          {kind === "branch" && branch.path && <NextStep reading={reading} path={branch.path} commands={commands} />}
          {kind === "stash" && (
            <>
              <Button variant="ghost" disabled={commands.busy} onClick={() => commands.dropStash(reading.stash)}>{t("gitPanel.drop")}</Button>
              <Button variant="ghost" disabled={commands.busy} onClick={() => commands.takeBack(reading.stash, false)}>{t("git.stashApply")}</Button>
              <Button disabled={commands.busy} onClick={() => commands.takeBack(reading.stash, true)}>{t("git.stashPop")}</Button>
            </>
          )}
          {work && actions?.(work)}
        </>
      }
      from={reading.from}
      onHistory={(file) => read({ repo, branch, kind: "log", of: "file", file, from: reading })}
      entries={entries}
      files={files}
      epoch={kind === "branch" ? status : id}
      error={inside && "error" in inside ? inside.error : null}
      loading={inside === null}
      onClose={onClose}
    >
      {commands.dialogs}
    </Reader>
  );
}

/** What the branch needs now, one thing at a time: the rest is in the menu. */
function NextStep({ reading, path, commands }: { reading: Reading; path: string; commands: Commands }) {
  const { t } = useTranslation();
  const status = useGitStore((s) => s.statusByWorkspace[path]);
  if (!status) return null;
  const { ahead, behind } = status;
  if (changedFiles(status).length > 0) return <Button variant="ghost" onClick={() => read({ repo: reading.repo, branch: reading.branch, kind: "log", of: "branch" })}>{t("git.commit")}</Button>;
  if (behind) return <Button variant="ghost" disabled={commands.busy} title={t("git.pullHint", { count: behind })} onClick={() => commands.pull(reading.branch)}>{t("git.pull")} {behind}</Button>;
  if (ahead === undefined) return <Button variant="ghost" disabled={commands.busy} onClick={() => commands.push(reading.branch)}>{t("git.publish")}</Button>;
  if (ahead > 0) return <Button variant="ghost" disabled={commands.busy} title={t("git.pushHint", { count: ahead })} onClick={() => commands.push(reading.branch)}>{t("git.push")} {ahead}</Button>;
  return null;
}

/** The files not committed in a folder, only to be read: the message and the
 *  choice are in the page beside it. */
function Files({ reading: { repo, branch, file }, path, onClose }: ReaderProps & { reading: Extract<Reading, { kind: "changes" }>; path: string }) {
  const { t } = useTranslation();
  const status = useGitStore((s) => s.statusByWorkspace[path]);
  const files = useMemo(() => (status ? changedFiles(status).map((one): DiffFile => ({ entry: one, untracked: one.untracked, source: worktreeSource(path, one) })).sort(inFolders) : []), [status, path]);
  const empty = status !== undefined && files.length === 0;
  useEffect(() => {
    if (empty) onClose();
  }, [empty, onClose]);
  return <Reader path={path} title={t("gitPanel.loose")} facts={<BranchFact name={branch.name} />} buttons={null} entries={[]} files={files} first={file} epoch={status} error={null} loading={!status} onHistory={(name) => read({ repo, branch, kind: "log", of: "file", file: name, from: { repo, branch, kind: "changes", file: name } })} onClose={onClose} />;
}

const BranchFact = ({ name }: { name: string }) => (
  <span className="flex min-w-0 items-center gap-1.5"><Icon name="branch" className="size-3.5 shrink-0" /><span className="truncate">{name}</span></span>
);

/** The panel itself: a title with what can be done, and the files. */
function Reader({ path, title, work, body, facts, buttons, entries, from, files, first, epoch, error, loading, onHistory, onClose, children }: {
  path: string;
  /** What it belongs to, under the title. */
  facts: ReactNode;
  files: DiffFile[];
  /** The file to start from. */
  first?: string;
  /** New when the diffs have to be read again. */
  epoch: unknown;
  error: string | null;
  loading: boolean;
  onHistory: (path: string) => void;
  title: string;
  work?: Work;
  /** The message of a commit under its first line. */
  body?: string;
  buttons: ReactNode;
  /** What is in the menu beside the buttons. */
  entries: ContextMenuItems;
  /** Where its Back goes. */
  from?: Reading;
  onClose: () => void;
  /** Dialogs. */
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <section aria-label={title} className="@container flex min-h-0 min-w-0 flex-1 flex-col">
      <header {...WINDOW_TOP} className="shrink-0 border-b border-line-subtle pt-3 pr-3 pb-2.5 pl-5">
        <div className="flex items-center gap-2">
          <ListButton />
          {from && <IconButton icon="back" size="sm" className="-ml-2" label={t("gitPanel.back")} onClick={() => read(from)} />}
          {work && <EngineIcon engine={work.engine} size={15} className="shrink-0" />}
          <h2 className={kx("min-w-0 flex-1 truncate text-[18px] leading-7 font-semibold", work?.working ? "k-title-light" : "text-fg-1")} title={title}>{title}</h2>
          {buttons}
          <span className="flex shrink-0 items-center">
            {entries.length > 0 && <IconButton icon="more" size="sm" label={t("git.moreActions")} onClick={(event: MouseEvent<HTMLElement>) => openMenu(under(event), title, entries)} />}
            <CloseWindow onClose={onClose} />
          </span>
        </div>
        {body && <CommitBody text={body} />}
        {facts && <p className="flex min-h-5 items-center gap-3 text-[length:var(--k-text-row)] text-fg-3">{facts}</p>}
      </header>
      <FilesView path={path} first={first} onHistory={onHistory} groups={[{ id: "files", files, epoch }]} empty={{ text: error ?? t(loading ? "common.loading" : "git.noChanges"), error: error !== null }} />
      {children}
    </section>
  );
}
