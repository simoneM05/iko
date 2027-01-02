import { useEffect, useMemo, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { ipc, type CommitInfo, type StashEntry } from "@thock/ipc";
import { changedFiles } from "../changed-files";
import { useGitStore } from "../store";
import { useGitCommands } from "./commands";
import { read, stopReading, useReading, type RepoPlace } from "./reading";
import { repoModel, type HeldFolder } from "./repo-model";
import { useHistory } from "./use-history";
import type { Work } from "./work";

const NO_COMMITS: readonly CommitInfo[] = [];
const NO_STASHES: readonly StashEntry[] = [];

/** The stashes of a repository, read again with its status. */
function useStashes(path: string, epoch: unknown): readonly StashEntry[] {
  const [list, setList] = useState(NO_STASHES);
  useEffect(() => {
    if (!epoch) return;
    let stale = false;
    ipc.gitStashList(path).then((next) => !stale && setList(next), () => undefined);
    return () => {
      stale = true;
    };
  }, [path, epoch]);
  return list;
}

/** A repository with every folder that has it checked out: what there is to
 *  show, and what Git can do. */
export function useRepository(home: string, paths: readonly string[], works: readonly Work[]) {
  const git = useGitStore.getState;
  const statuses = useGitStore(useShallow((s) => paths.map((path) => s.statusByWorkspace[path])));
  const status = statuses[0];
  const notRepo = useGitStore((s) => s.notRepoByWorkspace[home]);
  const refreshError = useGitStore((s) => s.errorByWorkspace[home]);
  useEffect(() => {
    for (const path of paths) void git().refresh(path, true).catch(() => undefined);
  }, [git, paths]);

  // A commit in any of the folders is in the same history.
  const epoch = useMemo(() => status && { ...status }, [statuses]); // eslint-disable-line react-hooks/exhaustive-deps
  const { log, error, loadMore } = useHistory({ repoPath: home, status: epoch, visible: true, query: "" });
  const stashes = useStashes(home, epoch);
  const commits = log?.commits ?? NO_COMMITS;
  const folders = useMemo(() => paths.flatMap((path, i): HeldFolder[] => {
    const one = statuses[i];
    return one?.branch ? [{ path, branch: one.branch, files: changedFiles(one).length }] : [];
  }), [paths, statuses]);
  const model = useMemo(() => repoModel({ commits, folders, works }), [commits, folders, works]);
  const webUrl = log?.webUrl ?? null;
  const repo = useMemo((): RepoPlace => ({
    home, base: model.base, webUrl, commits, held: folders.map(({ path, branch }) => ({ path, name: branch })),
    titles: commits.filter((commit) => commit.parents.length < 2).slice(0, 10).map((commit) => commit.summary),
  }), [home, model.base, webUrl, folders, commits]);
  const commands = useGitCommands(repo);

  // What is read follows the repository: a branch that another folder took, a commit that was pushed.
  useEffect(() => {
    const { now } = useReading.getState();
    if (!now || !log || now.repo.home !== repo.home || now.repo === repo) return;
    const branch = now.branch.name ? (repo.held.find((each) => each.name === now.branch.name) ?? { name: now.branch.name }) : now.branch;
    const from = now.from && { ...now.from, repo };
    if (now.kind === "commit") read({ ...now, repo, branch, from, commit: log.commits.find((commit) => commit.id === now.commit.id) ?? now.commit });
    else if (now.kind === "changes" && !branch.path) stopReading();
    else read({ ...now, repo, branch, from });
  }, [repo, log]);

  return {
    home, repo, model, stashes, commands, more: log?.more === true, loadMore, ready: log !== null, notRepo,
    here: folders.find((folder) => folder.path === home)?.branch ?? model.base,
    // A failed read clears the status: its reason is then the whole column.
    error: status || notRepo ? (log ? null : error) : refreshError,
    retry: () => void git().refresh(home, true),
    init: () => void git().init(home),
  };
}
export type Repository = ReturnType<typeof useRepository>;
