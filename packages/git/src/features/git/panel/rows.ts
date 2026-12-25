import type { CommitInfo, GitFileEntry } from "@thock/ipc";
import type { ChangedFile } from "../changed-files";
import { buildGitTree, flattenGitTree } from "../git-tree";

/** Changed files past which the tree view shows one folder at a time. */
export const GROUP_OVER = 12;

export type ViewMode = "flat" | "tree";

/** One row of the list, whose height is known from its kind (`body` aside). */
export type PanelRow =
  | { kind: "folder"; key: string; id: string; path: string; name: string; depth: number; open: boolean; files: ChangedFile[] }
  | { kind: "change"; key: string; file: ChangedFile; name: string; folder?: string; depth: number }
  | { kind: "nothing"; key: string; why: "clean" | "noMatch" | "noCommits" }
  /** Air under the changed files, or under what a commit unfolds (`index`). */
  | { kind: "space"; key: string; index?: number }
  | { kind: "commit"; key: string; commit: CommitInfo; index: number; open: boolean }
  | { kind: "body"; key: string; text: string; index: number }
  | { kind: "commitFile"; key: string; commit: CommitInfo; file: GitFileEntry; name: string; folder?: string; index: number }
  | { kind: "note"; key: string; note: { loading: true } | { error: string } | { hidden: number }; index: number }
  | { kind: "more"; key: string };

export const ROW_HEIGHT: Record<PanelRow["kind"], number> = {
  folder: 34, change: 34, nothing: 34, space: 12, commit: 54, body: 32, commitFile: 34, note: 30, more: 44,
};

const parts = (path: string) => {
  const cut = path.lastIndexOf("/");
  return { folder: cut < 0 ? "" : path.slice(0, cut), name: path.slice(cut + 1) };
};

/** The name of each file, with its folder only where two share the name. */
export function named<File extends GitFileEntry>(files: File[]): { file: File; name: string; folder?: string }[] {
  const uses = new Map<string, number>();
  for (const { path } of files) uses.set(parts(path).name, (uses.get(parts(path).name) ?? 0) + 1);
  return files.map((file) => {
    const { folder, name } = parts(file.path);
    return { file, name, folder: uses.get(name)! > 1 && folder ? folder : undefined };
  });
}

export interface FolderGroup {
  path: string;
  /** Its last part, or all of it when another folder ends the same way;
   *  empty for the files at the root. */
  name: string;
  files: ChangedFile[];
}

/** The files by the folder they are in; the ones at the root come last. */
export function groupByFolder(files: ChangedFile[]): FolderGroup[] {
  const groups = new Map<string, ChangedFile[]>();
  for (const file of files) {
    const { folder } = parts(file.path);
    const group = groups.get(folder);
    if (group) group.push(file);
    else groups.set(folder, [file]);
  }
  const uses = new Map<string, number>();
  for (const path of groups.keys()) uses.set(parts(path).name, (uses.get(parts(path).name) ?? 0) + 1);
  return [...groups]
    .map(([path, list]) => ({ path, name: uses.get(parts(path).name)! > 1 ? path : parts(path).name, files: list }))
    .sort((a, b) => (a.path === "" ? 1 : b.path === "" ? -1 : a.path < b.path ? -1 : 1));
}

export const folderOf = (path: string) => parts(path).folder;
export const isGrouped = (count: number, view: ViewMode) => view === "tree" && count > GROUP_OVER;

/** The files in the order the list shows them: the diff follows it. */
export function orderFiles(files: ChangedFile[], view: ViewMode): ChangedFile[] {
  if (view === "flat") return files;
  if (isGrouped(files.length, view)) return groupByFolder(files).flatMap((group) => group.files);
  const byPath = new Map(files.map((file) => [file.path, file]));
  return flattenGitTree(buildGitTree(files), new Set()).flatMap((node) => (node.type === "file" ? [byPath.get(node.path)!] : []));
}

/** The changed files as rows. A search is always a plain list. */
export function changeRows(files: ChangedFile[], { view, searching, openGroup, closed }: {
  view: ViewMode;
  searching: boolean;
  /** Path of the one open folder, when the files are grouped. */
  openGroup: string | null;
  /** Folded folders of the tree, by their id. */
  closed: ReadonlySet<string>;
}): PanelRow[] {
  const change = ({ file, name, folder }: ReturnType<typeof named<ChangedFile>>[number], depth = 0): PanelRow =>
    ({ kind: "change", key: `f:${file.path}`, file, name, folder, depth });
  if (searching || view === "flat") return named(files).map((entry) => change(entry));
  if (isGrouped(files.length, view)) {
    return groupByFolder(files).flatMap((group): PanelRow[] => [
      { kind: "folder", key: `d:${group.path}`, id: group.path, path: group.path, name: group.name, depth: 0, open: group.path === openGroup, files: group.files },
      ...(group.path === openGroup ? group.files.map((file) => change({ file, name: parts(file.path).name }, 1)) : []),
    ]);
  }
  const byPath = new Map(files.map((file) => [file.path, file]));
  return flattenGitTree(buildGitTree(files), closed).map((node): PanelRow =>
    node.type === "file"
      ? change({ file: byPath.get(node.path)!, name: node.name }, node.depth)
      : { kind: "folder", key: `d:${node.path}`, id: node.id, path: node.path, name: node.name, depth: node.depth, open: !closed.has(node.id), files: node.allPaths.map((path) => byPath.get(path)!) },
  );
}

/** What the unfolded commit changed, while it is read and after. */
export type OpenCommit = { files: GitFileEntry[]; total: number } | { error: string } | null;

export function commitRows(commits: CommitInfo[], openId: string | null, open: OpenCommit, more: boolean): PanelRow[] {
  const rows = commits.flatMap((commit, index): PanelRow[] => {
    const row: PanelRow = { kind: "commit", key: commit.id, commit, index, open: commit.id === openId };
    if (!row.open) return [row];
    const under: PanelRow[] = commit.body.trim() ? [{ kind: "body", key: `b:${commit.id}`, text: commit.body.trim(), index }] : [];
    const note = (what: Extract<PanelRow, { kind: "note" }>["note"]): PanelRow => ({ kind: "note", key: `n:${commit.id}`, note: what, index });
    if (open === null) under.push(note({ loading: true }));
    else if ("error" in open) under.push(note({ error: open.error }));
    else {
      for (const entry of named(open.files)) under.push({ kind: "commitFile", key: `${commit.id}:${entry.file.path}`, commit, index, ...entry });
      if (open.total > open.files.length) under.push(note({ hidden: open.total - open.files.length }));
    }
    return [row, ...under, { kind: "space", key: `s:${commit.id}`, index }];
  });
  return more ? [...rows, { kind: "more", key: "more" }] : rows;
}

export function sumLines(files: GitFileEntry[]): { additions: number; deletions: number } {
  let [additions, deletions] = [0, 0];
  for (const file of files) {
    additions += file.additions ?? 0;
    deletions += file.deletions ?? 0;
  }
  return { additions, deletions };
}
