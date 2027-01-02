// A small Git in memory for ?demo: the commands change it as the real ones would.
type Mark = " " | "+" | "-";
export interface Changed {
  path: string;
  status: "modified" | "added" | "deleted";
  staged?: boolean;
  /** Pieces of the file: the first line of each, then its lines. */
  hunks: [number, string][];
}
interface Commit { id: string; summary: string; author: string; at: number; parents: string[]; files: Changed[] }
interface Stash { id: string; message: string; branch: string; createdAt: number; files: Changed[] }
/** What the folders of a project share. */
export interface Repo { commits: Map<string, Commit>; local: Map<string, string>; remote: Map<string, string>; tags: Map<string, string>; stashes: Stash[]; log: { id: string; text: string; at: number; branch: string }[] }
export interface Folder { repo: Repo; branch: string; files: Changed[] }

/** Always the same forty characters for the same seed. */
export function hash(seed: string): string {
  let [text, state] = ["", 2166136261];
  for (let i = 0; text.length < 40; i++) {
    for (const char of `${seed}/${i}`) state = Math.imul(state ^ char.charCodeAt(0), 16777619) >>> 0;
    text += (state ^ (state >>> 15)).toString(16).padStart(8, "0").slice(-4);
  }
  return text;
}

type Written = [name: string, summary: string, author: string, hours: number, parents: string[], files?: Changed[]];
const START = Date.now();
export function repository(commits: Written[], refs: { local: Record<string, string>; remote: Record<string, string>; tags?: Record<string, string> }): Repo {
  const ids = (names: Record<string, string> = {}) => new Map(Object.entries(names).map(([name, commit]) => [name, hash(commit)]));
  return {
    commits: new Map(commits.map(([name, summary, author, hours, parents, files = []]) => [hash(name), { id: hash(name), summary, author, at: START - hours * 3600_000, parents: parents.map(hash), files }])),
    local: ids(refs.local), remote: ids(refs.remote), tags: ids(refs.tags), stashes: [], log: [],
  };
}
export const putAside = (repo: Repo, branch: string, message: string, hours: number, files: Changed[]) =>
  void repo.stashes.unshift({ id: hash(`stash ${message} ${hours}`), message, branch, createdAt: START - hours * 3600_000, files });

const count = (file: Changed, mark: Mark) => file.hunks.reduce((sum, [, text]) => sum + text.split("\n").filter((line) => line[0] === mark).length, 0);
const entry = (file: Changed) => ({ path: file.path, status: file.status, additions: count(file, "+"), deletions: count(file, "-") });
function patch(file: Changed): string {
  let moved = 0;
  const hunks = file.hunks.map(([at, text]) => {
    const lines = text.split("\n");
    const added = lines.filter((line) => line[0] === "+").length;
    const gone = lines.filter((line) => line[0] === "-").length;
    const [before, after] = [lines.length - added, lines.length - gone];
    const head = `@@ -${before ? at : 0},${before} +${after ? at + moved : 0},${after} @@`;
    moved += added - gone;
    return `${head}\n${text}`;
  });
  const [from, to] = [file.status === "added" ? "/dev/null" : `a/${file.path}`, file.status === "deleted" ? "/dev/null" : `b/${file.path}`];
  const mode = file.status === "added" ? "new file mode 100644\n" : file.status === "deleted" ? "deleted file mode 100644\n" : "";
  return `diff --git a/${file.path} b/${file.path}\n${mode}--- ${from}\n+++ ${to}\n${hunks.join("\n")}\n`;
}
/** Several changes of the same file, as one. */
function together(files: Changed[]): Changed[] {
  const byPath = new Map<string, Changed>();
  for (const file of files) {
    const old = byPath.get(file.path);
    byPath.set(file.path, old ? { ...old, status: old.status === "added" ? "added" : file.status, hunks: [...old.hunks, ...file.hunks].sort((a, b) => a[0] - b[0]) } : { ...file });
  }
  return [...byPath.values()];
}
const undone = (file: Changed): Changed => ({
  path: file.path,
  status: file.status === "added" ? "deleted" : file.status === "deleted" ? "added" : "modified",
  // What was taken away goes before what comes back.
  hunks: file.hunks.map(([at, text]) => [at, text.split("\n").map((line) => (line[0] === "+" ? `-${line.slice(1)}` : line[0] === "-" ? `+${line.slice(1)}` : line)).join("\n").replaceAll(/((?:^\+.*\n?)+)((?:^-.*\n?)+)/gm, (all: string, back: string, gone: string) => (all.endsWith("\n") ? gone + back : `${gone}\n${back.replace(/\n$/, "")}`))]),
});

function reach(repo: Repo, ...from: (string | undefined)[]): Set<string> {
  const seen = new Set<string>();
  const next = from.filter((id) => id !== undefined);
  for (let id = next.pop(); id !== undefined; id = next.pop()) {
    if (seen.has(id)) continue;
    seen.add(id);
    next.push(...(repo.commits.get(id)?.parents ?? []));
  }
  return seen;
}
const missing = (repo: Repo, tip: string | undefined, ...has: (string | undefined)[]) => {
  const old = reach(repo, ...has);
  return [...reach(repo, tip)].filter((id) => !old.has(id)).map((id) => repo.commits.get(id)!).sort((a, b) => a.at - b.at);
};
/** The same commits again, one after the other from `tip`: the new last one. */
let rewritten = 0;
function again(repo: Repo, tip: string | undefined, commits: Commit[]): string | undefined {
  for (const commit of commits) {
    const id = hash(`again ${++rewritten}`);
    const before = tip ? repo.commits.get(tip)!.at : 0;
    repo.commits.set(id, { ...commit, id, parents: tip ? [tip] : [], at: Math.max(commit.at, before + 1) });
    tip = id;
  }
  return tip;
}
const filesOf = (commits: Commit[]) => together(commits.flatMap((commit) => commit.files));

export function gitAnswers(folderAt: (path: string) => Folder) {
  let made = 0;
  const add = (folder: Folder, summary: string, files: Changed[], more: string[] = [], author = "Ada Rossi") => {
    const { repo, branch } = folder;
    const commit = { id: hash(`new ${++made}`), summary, author, at: Date.now() + made, parents: [repo.local.get(branch)!, ...more], files };
    repo.commits.set(commit.id, commit);
    repo.local.set(branch, commit.id);
    return commit.id;
  };
  const tipOf = (repo: Repo, name: string) => repo.local.get(name) ?? repo.remote.get(name.replace(/^origin\//, ""));
  const info = (repo: Repo, branch: string) => {
    const onRemote = reach(repo, ...repo.remote.values());
    const refs = (id: string) => [
      ...[...repo.local].filter(([, at]) => at === id).map(([name]) => ({ name, kind: name === branch ? "head" : "branch" })),
      ...[...repo.remote].filter(([, at]) => at === id).map(([name]) => ({ name: `origin/${name}`, kind: "remote" })),
      ...[...repo.tags].filter(([, at]) => at === id).map(([name]) => ({ name, kind: "tag" })),
    ];
    return ({ id, summary, author, at, parents }: Commit) => ({
      id, summary, body: "", author, email: `${author.split(" ")[0].toLowerCase()}@example.com`, authoredAt: at, committedAt: at, parents, refs: refs(id), unpushed: !onRemote.has(id),
    });
  };
  const last = ({ repo, branch }: Folder) => repo.commits.get(repo.local.get(branch)!)!;
  /** Another commit in the place of the last one. */
  const replaceLast = (folder: Folder, change: Partial<Commit>) => {
    const old = last(folder);
    const id = hash(`amend ${++made}`);
    folder.repo.commits.set(id, { ...old, ...change, id });
    folder.repo.local.set(folder.branch, id);
    return null;
  };
  const changesOf = (path: string, id: string): Changed[] => {
    const folder = folderAt(path);
    const { repo } = folder;
    if (id.startsWith("branch:")) {
      const name = id.slice(7);
      const own = missing(repo, repo.local.get(name), repo.local.get("main"), repo.remote.get("main"));
      return together([...filesOf(own), ...(folder.branch === name ? folder.files : [])]);
    }
    if (id.startsWith("compare:")) {
      const [from, to] = id.slice(8).split("...").map((name) => tipOf(repo, name));
      return filesOf(missing(repo, to, from));
    }
    const stash = repo.stashes.find((each) => each.id === id);
    if (stash) return stash.files;
    const commit = repo.commits.get(id);
    return !commit ? [] : commit.parents.length > 1 ? filesOf(missing(repo, commit.parents[1], commit.parents[0])) : commit.files;
  };
  const pick = (list: Changed[], path: string): Changed => list.find((each) => each.path === path) ?? { path, status: "modified", hunks: [] };
  const mark = (staged: boolean) => ({ path, files }: { path: string; files: string[] }) => {
    const folder = folderAt(path);
    folder.files = folder.files.map((file) => (files.includes(file.path) ? { ...file, staged } : file));
    return null;
  };
  const merge = (folder: Folder, tip: string | undefined, summary: string) => {
    const { repo, branch } = folder;
    const mine = repo.local.get(branch);
    if (!tip || reach(repo, mine).has(tip)) return null;
    if (reach(repo, tip).has(mine!)) repo.local.set(branch, tip);
    else add(folder, summary, [], [tip]);
    return null;
  };
  const answers = {
    git_status: ({ path }: { path: string }) => {
      const { repo, branch, files } = folderAt(path);
      const [mine, theirs] = [repo.local.get(branch), repo.remote.get(branch)];
      const some = (of: (file: Changed) => boolean) => files.filter(of).map(entry);
      return {
        branch, ...(theirs && { ahead: missing(repo, mine, theirs).length, behind: missing(repo, theirs, mine).length }),
        staged: some((f) => f.staged === true), unstaged: some((f) => !f.staged && f.status !== "added"), untracked: some((f) => !f.staged && f.status === "added"),
      };
    },
    git_diff: ({ path, file }: { path: string; file: string }) => patch(pick(folderAt(path).files, file)),
    git_stage: mark(true),
    git_unstage: mark(false),
    git_discard: ({ path, files }: { path: string; files: string[] }) => {
      const folder = folderAt(path);
      folder.files = folder.files.filter((file) => !files.includes(file.path));
      return null;
    },
    git_commit: ({ path, message }: { path: string; message: string }) => {
      const folder = folderAt(path);
      const taken = folder.files.filter((file) => file.staged);
      folder.files = folder.files.filter((file) => !file.staged);
      return add(folder, message.split("\n")[0], taken.map((file) => ({ ...file, staged: undefined })));
    },
    git_push: ({ path, branch: name }: { path: string; branch?: string }) => {
      const { repo, branch: here } = folderAt(path);
      const branch = name ?? here;
      repo.remote.set(branch, repo.local.get(branch)!);
      return null;
    },
    git_pull: ({ path, branch }: { path: string; branch?: string }) => {
      const folder = folderAt(path);
      const name = branch ?? folder.branch;
      if (name !== folder.branch) return void folder.repo.local.set(name, folder.repo.remote.get(name)!);
      return merge(folder, folder.repo.remote.get(name), `Merge origin/${name}`);
    },
    git_fetch: null,
    git_update_from: ({ path, branch }: { path: string; branch: string }) => merge(folderAt(path), tipOf(folderAt(path).repo, branch), `Merge ${branch} into ${folderAt(path).branch}`),
    git_revert: ({ path, id }: { path: string; id: string }) => void add(folderAt(path), `Revert "${folderAt(path).repo.commits.get(id)?.summary}"`, changesOf(path, id).map(undone)),
    git_cherry_pick: ({ path, id }: { path: string; id: string }) => {
      const folder = folderAt(path);
      const from = folder.repo.commits.get(id)!;
      return void add(folder, from.summary, changesOf(path, id), [], from.author);
    },
    git_amend: ({ path, message }: { path: string; message?: string }) => {
      const folder = folderAt(path);
      const taken = folder.files.filter((file) => file.staged).map((file) => ({ ...file, staged: undefined }));
      folder.files = folder.files.filter((file) => !file.staged);
      return replaceLast(folder, { files: together([...last(folder).files, ...taken]), ...(message && { summary: message.split("\n")[0] }) });
    },
    git_reword: ({ path, message }: { path: string; message: string }) => replaceLast(folderAt(path), { summary: message }),
    git_reset: ({ path, id, mode }: { path: string; id: string; mode: string }) => {
      const folder = folderAt(path);
      const { repo, branch } = folder;
      const undoneFiles = filesOf(missing(repo, repo.local.get(branch), id)).map((file) => ({ ...file, staged: mode === "soft" }));
      folder.files = mode === "hard" ? [] : together([...undoneFiles, ...folder.files]);
      repo.local.set(branch, id);
      return null;
    },
    git_rebase: ({ path, onto }: { path: string; onto: string }) => {
      const { repo, branch } = folderAt(path);
      const tip = tipOf(repo, onto);
      repo.local.set(branch, again(repo, tip, missing(repo, repo.local.get(branch), tip).filter((each) => each.parents.length < 2))!);
      return null;
    },
    git_rebase_steps: ({ path, steps, base }: { path: string; steps: { id: string; action: string }[]; base?: string }) => {
      const { repo, branch } = folderAt(path);
      const ids = new Set(steps.map((step) => step.id));
      const from = base ?? steps.flatMap(({ id }) => repo.commits.get(id)!.parents).find((id) => !ids.has(id));
      const kept: Commit[] = [];
      for (const { id, action } of steps) {
        const commit = repo.commits.get(id)!;
        const before = kept[kept.length - 1];
        if (action === "squash" && before) kept[kept.length - 1] = { ...before, files: together([...before.files, ...commit.files]) };
        else if (action !== "drop") kept.push(commit);
      }
      repo.local.set(branch, again(repo, from, kept)!);
      return null;
    },
    git_rename_branch: ({ path, name, next }: { path: string; name: string; next: string }) => {
      const folder = folderAt(path);
      folder.repo.local.set(next, folder.repo.local.get(name)!);
      folder.repo.local.delete(name);
      if (folder.branch === name) folder.branch = next;
      return null;
    },
    git_delete_remote_branch: ({ path, name }: { path: string; name: string }) => void folderAt(path).repo.remote.delete(name),
    git_force_push: ({ path }: { path: string }) => void folderAt(path).repo.remote.set(folderAt(path).branch, last(folderAt(path)).id),
    git_add_tag: ({ path, name, id }: { path: string; name: string; id: string }) => void folderAt(path).repo.tags.set(name, id),
    git_delete_tag: ({ path, name }: { path: string; name: string }) => void folderAt(path).repo.tags.delete(name),
    git_push_tag: null,
    git_file_log: ({ path, file }: { path: string; file: string }) => {
      const { repo, branch } = folderAt(path);
      return [...repo.commits.values()].filter((each) => reach(repo, repo.local.get(branch)).has(each.id) && each.files.some((one) => one.path === file)).sort((a, b) => b.at - a.at).map(info(repo, branch));
    },
    git_reflog: ({ path }: { path: string }) => {
      const { repo, branch } = folderAt(path);
      const before = [...reach(repo, repo.local.get(branch))].map((id) => repo.commits.get(id)!).sort((a, b) => b.at - a.at).slice(0, 5).map(({ id, summary, at }) => ({ id, at, text: `commit: ${summary}` }));
      const now = repo.log.filter((each) => each.branch === branch).map(({ id, text, at }) => ({ id, text, at }));
      return [...now, ...before].filter((each, i, all) => all.findIndex((one) => one.id === each.id && one.text === each.text) === i);
    },
    git_stash_list: ({ path }: { path: string }) => folderAt(path).repo.stashes.map(({ id, message, branch, createdAt }) => ({ id, message, branch, createdAt })),
    git_stash_save: ({ path, message, files }: { path: string; message: string; files: string[] }) => {
      const folder = folderAt(path);
      const aside = folder.files.filter((file) => files.length === 0 || files.includes(file.path));
      folder.files = folder.files.filter((file) => !aside.includes(file));
      folder.repo.stashes.unshift({ id: hash(`stash ${++made}`), message, branch: folder.branch, createdAt: Date.now(), files: aside });
      return null;
    },
    git_stash_apply: ({ path, id, drop }: { path: string; id: string; drop: boolean }) => {
      const folder = folderAt(path);
      const stash = folder.repo.stashes.find((each) => each.id === id);
      if (stash) folder.files = together([...folder.files, ...stash.files]);
      if (drop) folder.repo.stashes = folder.repo.stashes.filter((each) => each !== stash);
      return null;
    },
    git_stash_drop: ({ path, id }: { path: string; id: string }) => {
      const { repo } = folderAt(path);
      repo.stashes = repo.stashes.filter((each) => each.id !== id);
      return null;
    },
    git_branches: ({ path }: { path: string }) => {
      const { local, remote } = folderAt(path).repo;
      return [...[...local.keys()].map((name) => ({ name, isRemote: false })), ...[...remote.keys()].map((name) => ({ name: `origin/${name}`, isRemote: true }))];
    },
    git_add_branch: ({ path, name, id }: { path: string; name: string; id: string }) => void folderAt(path).repo.local.set(name, id),
    git_branch_at: ({ path, name, id }: { path: string; name: string; id: string }) => {
      const folder = folderAt(path);
      folder.repo.local.set(name, id);
      folder.branch = name;
      return null;
    },
    git_create_branch: ({ path, name }: { path: string; name: string }) => {
      const folder = folderAt(path);
      folder.repo.local.set(name, folder.repo.local.get(folder.branch)!);
      folder.branch = name;
      return null;
    },
    git_checkout: ({ path, branch }: { path: string; branch: string }) => {
      const folder = folderAt(path);
      const name = branch.replace(/^origin\//, "");
      if (!folder.repo.local.has(name)) folder.repo.local.set(name, folder.repo.remote.get(name)!);
      folder.branch = name;
      return null;
    },
    git_delete_branch: ({ path, name }: { path: string; name: string }) => void folderAt(path).repo.local.delete(name),
    git_log: ({ path, query }: { path: string; query: string }) => {
      const { repo, branch } = folderAt(path);
      const commits = [...reach(repo, ...repo.local.values(), ...repo.remote.values(), ...repo.tags.values())].map((id) => repo.commits.get(id)!).sort((a, b) => b.at - a.at);
      const words = query.toLowerCase();
      return {
        more: false, webUrl: null,
        commits: commits.filter((each) => `${each.summary} ${each.author} ${each.id}`.toLowerCase().includes(words)).map(info(repo, branch)),
      };
    },
    git_commit_files: ({ path, id }: { path: string; id: string }) => {
      const files = changesOf(path, id);
      return { total: files.length, files: files.map(entry) };
    },
    git_commit_diff: ({ path, id, file }: { path: string; id: string; file: string }) => patch(pick(changesOf(path, id), file)),
    commit_message: "Orders work without an account",
  };
  /** Git writes down whatever moves the branch of a folder. */
  const LOGGED = ["git_commit", "git_amend", "git_reword", "git_reset", "git_rebase", "git_rebase_steps", "git_revert", "git_cherry_pick", "git_pull", "git_update_from"] as const;
  const logged = Object.fromEntries(LOGGED.map((name) => [name, (args: { path: string }) => {
    const folder = folderAt(args.path);
    const answer = (answers[name] as (args: { path: string }) => unknown)(args);
    const { id, summary } = last(folder);
    folder.repo.log.unshift({ id, text: `${name.slice(4).replace("_steps", "").replace("_", "-").replace("update-from", "merge")}: ${summary}`, at: Date.now(), branch: folder.branch });
    return answer;
  }]));
  return { ...answers, ...logged };
}
