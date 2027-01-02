import { useState, type MouseEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ipc, type CommitInfo, type ResetMode, type StashEntry } from "@thock/ipc";
import { copyText } from "@thock/ipc/clipboard";
import { errorText } from "@thock/ipc/errors";
import ArchiveRestore from "@thock/ui/icons/archive-restore";
import Archive from "@thock/ui/icons/archive";
import ArrowDown from "@thock/ui/icons/arrow-down";
import ArrowUp from "@thock/ui/icons/arrow-up";
import Copy from "@thock/ui/icons/copy";
import ExternalLink from "@thock/ui/icons/external-link";
import GitBranchPlus from "@thock/ui/icons/git-branch-plus";
import GitBranch from "@thock/ui/icons/git-branch";
import GitCommit from "@thock/ui/icons/git-commit-horizontal";
import RefreshCw from "@thock/ui/icons/refresh-cw";
import ArrowLeftRight from "@thock/ui/icons/arrow-left-right";
import CloudUpload from "@thock/ui/icons/cloud-upload";
import GitFork from "@thock/ui/icons/git-fork";
import History from "@thock/ui/icons/history";
import ListOrdered from "@thock/ui/icons/list-ordered";
import Network from "@thock/ui/icons/network";
import Pencil from "@thock/ui/icons/pencil";
import RotateCcw from "@thock/ui/icons/rotate-ccw";
import Tag from "@thock/ui/icons/tag";
import Trash2 from "@thock/ui/icons/trash-2";
import Undo2 from "@thock/ui/icons/undo-2";
import type { ContextMenuItems } from "@thock/ui/components/context-menu";
import { ConfirmDialog, PromptDialog } from "@thock/ui/components/dialogs";
import { openLink } from "@thock/workbench/features/site/open-link";
import { reportActionError } from "@thock/workbench/session";
import { changedFiles } from "../changed-files";
import { useGitStore } from "../store";
import { RebaseDialog } from "./RebaseDialog";
import { branchParts, ownCommits, tipOf } from "./repo-model";
import { branchKey, during, type Doing } from "./moves";
import { read, readingKey, stopReading, useReading, type BranchPlace, type Reading, type RepoPlace } from "./reading";

const icon = (Mark: typeof Copy) => <Mark aria-hidden className="size-4" />;
type Ask =
  | { kind: "newBranch"; from: string; hint: string }
  | { kind: "stash"; path: string; files: string[] }
  | { kind: "discard"; path: string; files: string[] }
  | { kind: "deleteBranch"; name: string }
  | { kind: "deleteRemote"; name: string }
  | { kind: "rename"; name: string }
  | { kind: "reword"; path: string; summary: string }
  | { kind: "forcePush"; path: string; name: string }
  | { kind: "reset"; path: string; name: string; id: string }
  | { kind: "tag"; id: string; hint: string }
  | { kind: "deleteTag"; name: string }
  | { kind: "rebase"; path: string; name: string; commits: CommitInfo[] }
  | { kind: "dropStash"; stash: StashEntry };

/** Every command of Git, one time for the tree and for the panel beside it:
 *  the entries of the menus, and the questions some of them ask first. */
export function useGitCommands(repo: RepoPlace) {
  const { t } = useTranslation();
  const git = useGitStore.getState;
  const statuses = useGitStore((s) => s.statusByWorkspace);
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState<Ask | null>(null);
  /** Says itself what went wrong, and answers whether it went well. */
  const run = (action: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true);
    return action().then(() => true, (error: unknown) => {
      reportActionError(errorText(error));
      return false;
    }).finally(() => setBusy(false));
  };
  /** What was read is gone: nothing stays on screen of it. */
  const leave = (what: Reading) => {
    const { now } = useReading.getState();
    if (now && readingKey(now) === readingKey(what)) stopReading();
  };
  /** What changes the history in a folder. */
  const change = (path: string, action: () => Promise<unknown>) => run(() => git().change(path, action));
  const whereIs = (name: string | undefined): BranchPlace => repo.held.find((branch) => branch.name === name) ?? repo.held.find((branch) => branch.path === repo.home) ?? { name: repo.base, path: repo.home };

  /** The same, with its branch shown at work. */
  const runOn = (name: string, doing: Doing, action: () => Promise<unknown>) => run(() => during(branchKey(repo.home, name), doing, action));
  const pull = ({ name, path }: BranchPlace) => runOn(name, "pull", () => (path ? git().pull(path) : git().pull(repo.home, name)));
  const push = ({ name, path }: BranchPlace) => runOn(name, "push", () => (path ? git().push(path) : git().push(repo.home, name)));
  /** What is new on the remote is new for every folder. */
  const fetchAll = () => run(async () => {
    await git().fetch(repo.home);
    await Promise.all(repo.held.map(({ path }) => path && git().refresh(path, true)));
  });
  const stash = (path: string, files: string[] = []) => setAsk({ kind: "stash", path, files });
  const newBranch = (from: { id: string; summary: string }) => setAsk({ kind: "newBranch", from: from.id, hint: `${from.id.slice(0, 7)} ${from.summary}` });
  const takeBack = (entry: StashEntry, drop: boolean) => {
    const to = whereIs(entry.branch);
    run(async () => {
      await git().stashApply(to.path ?? repo.home, entry.id, drop);
      read({ repo, branch: to, kind: "log", of: "branch" });
    });
  };
  const dropStash = (entry: StashEntry) => setAsk({ kind: "dropStash", stash: entry });

  const deleteBranch = (name: string) => setAsk({ kind: "deleteBranch", name });
  const checkOut = (name: string) => runOn(name, "checkOut", async () => {
    await git().checkout(repo.home, name);
    // One that was only on the remote is here now: what was open follows it.
    const { now } = useReading.getState();
    if (name.startsWith("origin/") && now?.repo.home === repo.home && now.branch.name === name) read({ repo, branch: { name: name.slice("origin/".length), path: repo.home }, kind: "log", of: "branch" });
  });
  /** The other branches, here and only on the remote. */
  const others = (name: string, act: (other: string) => void): ContextMenuItems => {
    const names = [...new Set(repo.commits.flatMap((commit) => commit.refs.filter((ref) => ref.kind !== "tag").map((ref) => (ref.kind === "remote" ? { name: ref.name, remote: true } : { name: ref.name, remote: false }))))];
    const local = new Set(names.filter((each) => !each.remote).map((each) => each.name));
    const list = [...local, ...names.filter((each) => each.remote && (!local.has(each.name.slice(each.name.indexOf("/") + 1)) || each.name === `origin/${name}` || each.name === `origin/${repo.base}`)).map((each) => each.name)];
    return list.filter((each) => each !== name).sort((a, b) => Number(b === repo.base) - Number(a === repo.base)).map((each) => ({ id: each, label: each, icon: icon(GitBranch), onSelect: () => act(each) }));
  };
  const resetEntries = (path: string, name: string, id: string): ContextMenuItems => {
    const to = (mode: ResetMode) => () => change(path, () => ipc.gitReset(path, id, mode));
    return [
      { id: "soft", label: t("gitPanel.resetSoft"), icon: icon(RotateCcw), onSelect: to("soft") },
      { id: "mixed", label: t("gitPanel.resetMixed"), icon: icon(RotateCcw), onSelect: to("mixed") },
      { id: "hard", label: t("gitPanel.resetHard"), icon: icon(RotateCcw), danger: true, onSelect: () => setAsk({ kind: "reset", path, name, id }) },
    ];
  };

  /** Everything Git can do with a branch. */
  const branchEntries = (branch: BranchPlace): ContextMenuItems => {
    const { name, path } = branch;
    const status = path ? statuses[path] : undefined;
    const files = status ? changedFiles(status) : [];
    const isBase = name === repo.base;
    const tip = tipOf(repo.commits, name);
    const own = ownCommits(repo.commits, name, repo.base);
    const loose = files.filter((file) => file.inWorktree).map((file) => file.path);
    const entries: ContextMenuItems = [];
    if (!path) entries.push({ id: "checkout", label: t("gitPanel.checkOut"), icon: icon(GitBranch), disabled: busy, onSelect: () => checkOut(name) });
    if (!path) entries.push({ id: "push", label: t("git.push"), icon: icon(ArrowUp), disabled: busy, onSelect: () => push(branch) });
    if (path || isBase) entries.push({ id: "pull", label: t("git.pull"), icon: icon(ArrowDown), disabled: busy || (path !== undefined && status?.ahead === undefined), onSelect: () => pull(branch) });
    if (path) {
      entries.push(
        { id: "push", label: t(status && status.ahead === undefined ? "git.publish" : "git.push"), icon: icon(ArrowUp), disabled: busy || !status, onSelect: () => push(branch) },
        { id: "forcePush", label: t("gitPanel.forcePush"), icon: icon(CloudUpload), disabled: busy || status?.ahead === undefined, onSelect: () => setAsk({ kind: "forcePush", path, name }) },
        "separator",
        { id: "commit", label: t("git.commit"), icon: icon(GitCommit), disabled: files.length === 0, onSelect: () => read({ repo, branch, kind: "log", of: "branch" }) },
        { id: "reword", label: t("gitPanel.reword"), icon: icon(Pencil), disabled: busy || !tip, onSelect: () => tip && setAsk({ kind: "reword", path, summary: tip.summary }) },
        { id: "undo", label: t("gitPanel.undoCommit"), icon: icon(Undo2), disabled: busy || !tip?.parents[0], onSelect: () => tip?.parents[0] && change(path, () => ipc.gitReset(path, tip.parents[0]!, "soft")) },
        { id: "stash", label: t("gitPanel.stash"), icon: icon(Archive), disabled: busy || files.length === 0, onSelect: () => stash(path) },
        "separator",
        { id: "merge", label: t("gitPanel.merge", { branch: name }), icon: icon(GitFork), disabled: busy, submenu: { items: others(name, (other) => run(() => git().updateFrom(path, other))) } },
        { id: "rebase", label: t("gitPanel.rebase", { branch: name }), icon: icon(RefreshCw), disabled: busy, submenu: { items: others(name, (other) => change(path, () => ipc.gitRebase(path, other))) } },
        { id: "steps", label: t("gitPanel.rebaseSteps"), icon: icon(ListOrdered), disabled: busy || own.length === 0, onSelect: () => setAsk({ kind: "rebase", path, name, commits: [...own].reverse() }) },
      );
    }
    entries.push({ id: "compare", label: t("gitPanel.compare"), icon: icon(ArrowLeftRight), submenu: { items: others(name, (other) => read({ repo, branch, kind: "compare", with: other })) } }, "separator");
    if (tip) entries.push({ id: "branch", label: t("git.branchFromHere"), icon: icon(GitBranchPlus), onSelect: () => newBranch(tip) }, { id: "tag", label: t("gitPanel.newTag"), icon: icon(Tag), onSelect: () => newTag(tip) });
    entries.push({ id: "rename", label: t("gitPanel.rename"), icon: icon(Pencil), disabled: busy, onSelect: () => setAsk({ kind: "rename", name }) }, { id: "copy", label: t("gitPanel.copyBranch"), icon: icon(Copy), onSelect: () => void copyText(name) });
    if (path) entries.push({ id: "reflog", label: t("gitPanel.reflog"), icon: icon(History), onSelect: () => read({ repo, branch, kind: "log", of: "reflog" }) });
    const mayDelete = !path && !isBase;
    if (loose.length > 0 || mayDelete) entries.push("separator");
    if (path && loose.length > 0) entries.push({ id: "discard", label: t("git.discardAll"), icon: icon(Undo2), danger: true, disabled: busy, onSelect: () => setAsk({ kind: "discard", path, files: loose }) });
    if (mayDelete) entries.push({ id: "delete", label: t("gitPanel.deleteBranch"), icon: icon(Trash2), danger: true, disabled: busy, onSelect: () => deleteBranch(name) });
    return entries;
  };
  const newTag = (at: { id: string; summary: string }) => setAsk({ kind: "tag", id: at.id, hint: `${at.id.slice(0, 7)} ${at.summary}` });
  const graph = () => read({ repo, branch: whereIs(undefined), kind: "log", of: "all" });

  /** A branch that is only on the remote. */
  const remoteEntries = (name: string, tip: CommitInfo): ContextMenuItems => [
    { id: "checkout", label: t("gitPanel.checkOut"), icon: icon(GitBranch), disabled: busy, onSelect: () => checkOut(`origin/${name}`) },
    { id: "branch", label: t("git.branchFromHere"), icon: icon(GitBranchPlus), onSelect: () => newBranch(tip) },
    { id: "compare", label: t("gitPanel.compare"), icon: icon(ArrowLeftRight), submenu: { items: others(`origin/${name}`, (other) => read({ repo, branch: { name: `origin/${name}` }, kind: "compare", with: other })) } },
    { id: "copy", label: t("gitPanel.copyBranch"), icon: icon(Copy), onSelect: () => void copyText(name) },
    "separator",
    { id: "delete", label: t("gitPanel.deleteRemote"), icon: icon(Trash2), danger: true, disabled: busy, onSelect: () => setAsk({ kind: "deleteRemote", name }) },
  ];

  const tagEntries = (name: string, commit: CommitInfo): ContextMenuItems => [
    { id: "push", label: t("gitPanel.pushTag"), icon: icon(ArrowUp), disabled: busy, onSelect: () => change(repo.home, () => ipc.gitPushTag(repo.home, name)) },
    { id: "branch", label: t("git.branchFromHere"), icon: icon(GitBranchPlus), onSelect: () => newBranch(commit) },
    { id: "copy", label: t("gitPanel.copyBranch"), icon: icon(Copy), onSelect: () => void copyText(name) },
    "separator",
    { id: "delete", label: t("gitPanel.deleteTag"), icon: icon(Trash2), danger: true, disabled: busy, onSelect: () => setAsk({ kind: "deleteTag", name }) },
  ];

  /** The commands about the whole repository. */
  const repoEntries = (): ContextMenuItems => [
    { id: "fetch", label: t("git.fetch"), icon: icon(RefreshCw), disabled: busy, onSelect: fetchAll },
    { id: "graph", label: t("gitPanel.graph"), icon: icon(Network), onSelect: graph },
  ];

  const commitEntries = (commit: CommitInfo, branch: BranchPlace, named: readonly string[] = []): ContextMenuItems => {
    const { path } = branch;
    const elsewhere = repo.held.filter((each) => each.name !== branch.name && each.path);
    const entries: ContextMenuItems = [
      { id: "copy", label: t("gitPanel.copyHash"), icon: icon(Copy), onSelect: () => void copyText(commit.id) },
      { id: "branch", label: t("git.branchFromHere"), icon: icon(GitBranchPlus), onSelect: () => newBranch(commit) },
      { id: "tag", label: t("gitPanel.newTag"), icon: icon(Tag), onSelect: () => newTag(commit) },
    ];
    if (elsewhere.length > 0)
      entries.push({
        id: "pick", label: t("gitPanel.cherryPick"), icon: icon(GitCommit), disabled: busy,
        submenu: { items: elsewhere.map((each) => ({ id: each.name, label: each.name, icon: icon(GitBranch), onSelect: () => run(() => git().cherryPick(each.path!, commit.id)) })) },
      });
    if (path) entries.push({ id: "revert", label: t("gitPanel.revert"), icon: icon(Undo2), disabled: busy, onSelect: () => run(() => git().revert(path, commit.id)) });
    if (path) entries.push({ id: "reset", label: t("gitPanel.reset", { branch: branch.name }), icon: icon(RotateCcw), disabled: busy, submenu: { items: resetEntries(path, branch.name, commit.id) } });
    if (repo.webUrl && !commit.unpushed) entries.push({ id: "github", label: "GitHub", icon: icon(ExternalLink), onSelect: (held) => void openLink(`${repo.webUrl}/commit/${commit.id}`, held) });
    // The branches that end here have no row of their own.
    for (const name of named) entries.push({ id: `branch ${name}`, label: name, icon: icon(GitBranch), submenu: { items: branchEntries(repo.held.find((each) => each.name === name) ?? { name }) } });
    return entries;
  };

  const stashEntries = (entry: StashEntry): ContextMenuItems => [
    { id: "pop", label: t("git.stashPop"), icon: icon(ArchiveRestore), disabled: busy, onSelect: () => takeBack(entry, true) },
    { id: "apply", label: t("git.stashApply"), icon: icon(Archive), disabled: busy, onSelect: () => takeBack(entry, false) },
    "separator",
    { id: "drop", label: t("gitPanel.drop"), icon: icon(Trash2), danger: true, disabled: busy, onSelect: () => dropStash(entry) },
  ];

  const close = () => setAsk(null);
  const answer = (action: () => Promise<unknown>) => {
    close();
    run(action);
  };
  let dialogs: ReactNode = null;
  if (ask?.kind === "newBranch")
    dialogs = <PromptDialog title={t("git.newBranch")} hint={ask.hint} placeholder={t("git.branchNamePlaceholder")} onSubmit={(name) => answer(() => git().addBranch(repo.home, name, ask.from))} onCancel={close} />;
  else if (ask?.kind === "stash")
    dialogs = <PromptDialog title={t("git.stash")} placeholder={t("git.stashName")} allowEmpty onSubmit={(name) => answer(() => git().stashSave(ask.path, name.trim(), ask.files))} onCancel={close} />;
  else if (ask?.kind === "discard")
    dialogs = <ConfirmDialog danger message={ask.files.length === 1 ? t("git.discardConfirm", { path: ask.files[0] }) : t("git.discardAllConfirm", { count: ask.files.length })} onConfirm={() => answer(() => git().discard(ask.path, ask.files))} onCancel={close} />;
  else if (ask?.kind === "deleteBranch")
    dialogs = (
      <ConfirmDialog danger message={t(branchParts(repo.commits, ask.name, repo.base).merged ? "gitPanel.deleteMergedConfirm" : "gitPanel.deleteBranchConfirm", { name: ask.name, base: repo.base })} onCancel={close}
        onConfirm={() => answer(async () => {
          await during(branchKey(repo.home, ask.name), "deleteBranch", () => git().deleteBranch(repo.home, ask.name));
          leave({ repo, branch: { name: ask.name }, kind: "branch" });
        })} />
    );
  else if (ask?.kind === "deleteRemote")
    dialogs = <ConfirmDialog danger message={t("gitPanel.deleteRemoteConfirm", { name: ask.name })} onConfirm={() => answer(() => git().change(repo.home, () => ipc.gitDeleteRemoteBranch(repo.home, ask.name)))} onCancel={close} />;
  else if (ask?.kind === "rename")
    dialogs = (
      <PromptDialog title={t("gitPanel.renameTitle")} initial={ask.name} onCancel={close}
        onSubmit={(next) => answer(async () => {
          if (next === ask.name) return;
          await git().change(repo.held.find((each) => each.name === ask.name)?.path ?? repo.home, () => ipc.gitRenameBranch(repo.home, ask.name, next));
          if (useReading.getState().now?.branch.name === ask.name) stopReading();
        })} />
    );
  else if (ask?.kind === "reword")
    dialogs = <PromptDialog title={t("gitPanel.reword").replace("…", "")} initial={ask.summary} onSubmit={(message) => answer(() => git().change(ask.path, () => ipc.gitReword(ask.path, message)))} onCancel={close} />;
  else if (ask?.kind === "forcePush")
    dialogs = <ConfirmDialog danger message={t("gitPanel.forcePushConfirm", { name: ask.name })} onConfirm={() => answer(() => git().change(ask.path, () => ipc.gitForcePush(ask.path)))} onCancel={close} />;
  else if (ask?.kind === "reset")
    dialogs = <ConfirmDialog danger message={t("gitPanel.resetHardConfirm", { name: ask.name, hash: ask.id.slice(0, 7) })} onConfirm={() => answer(() => git().change(ask.path, () => ipc.gitReset(ask.path, ask.id, "hard")))} onCancel={close} />;
  else if (ask?.kind === "tag")
    dialogs = <PromptDialog title={t("gitPanel.newTagTitle")} hint={ask.hint} placeholder={t("gitPanel.tagName")} onSubmit={(name) => answer(() => git().change(repo.home, () => ipc.gitAddTag(repo.home, name, ask.id)))} onCancel={close} />;
  else if (ask?.kind === "deleteTag")
    dialogs = <ConfirmDialog danger message={t("gitPanel.deleteTagConfirm", { name: ask.name })} onConfirm={() => answer(() => git().change(repo.home, () => ipc.gitDeleteTag(repo.home, ask.name)))} onCancel={close} />;
  else if (ask?.kind === "rebase")
    dialogs = <RebaseDialog commits={ask.commits} branch={ask.name} onClose={close} onSubmit={(steps) => answer(() => git().change(ask.path, () => ipc.gitRebaseSteps(ask.path, steps)))} />;
  else if (ask?.kind === "dropStash")
    dialogs = (
      <ConfirmDialog danger message={t("git.stashDropConfirm", { name: ask.stash.message || t("git.stash") })} onCancel={close}
        onConfirm={() => answer(async () => {
          await git().stashDrop(repo.home, ask.stash.id);
          leave({ repo, branch: whereIs(ask.stash.branch), kind: "stash", stash: ask.stash });
        })} />
    );
  return { busy, pull, push, fetchAll, stash, newBranch, takeBack, dropStash, checkOut, deleteBranch, graph, branchEntries, remoteEntries, tagEntries, repoEntries, commitEntries, stashEntries, dialogs };
}

/** A menu opened from a button stays under it, and not where it was pressed. */
export function under(event: MouseEvent<HTMLElement>) {
  const box = event.currentTarget.getBoundingClientRect();
  return { clientX: box.left, clientY: box.bottom + 4, preventDefault: () => event.preventDefault(), stopPropagation: () => event.stopPropagation() };
}
