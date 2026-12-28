import type { DirEntry } from "@thock/ipc";

/**
 * `@../` in the composer: walking the folders above the project. The query is
 * the path itself, relative to the project; what follows its last slash
 * filters the folder it names.
 */

export interface ParentQuery {
  /** The folder being looked at, relative and ending in "/": "../", "../../lib/". */
  base: string;
  /** The same folder, absolute, with "/" separators. */
  dir: string;
  /** Start of the name being typed; "" lists everything. */
  filter: string;
}

/** Rows shown at once: past this many, typing is faster than scrolling. */
const LIMIT = 200;

/** `path` from `root`, with its ".." walked; it stops at the disk's root. */
export function resolveFrom(root: string, path: string): string {
  const slashed = root.replace(/\\/g, "/");
  const drive = /^[a-z]:/i.exec(slashed)?.[0] ?? "";
  const parts: string[] = [];
  for (const part of `${slashed.slice(drive.length)}/${path}`.split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  return `${drive}/${parts.join("/")}`;
}

/** The folder a query walks to, or null when it does not start with "..". */
export function parentQuery(root: string, query: string): ParentQuery | null {
  const path = unescapeName(query);
  if (path !== ".." && !path.startsWith("../")) return null;
  const last = path.slice(path.lastIndexOf("/") + 1);
  // "../.." is a folder already, not a name that starts with two dots.
  const base = last === ".." ? `${path}/` : path.slice(0, path.length - last.length);
  return { base, dir: resolveFrom(root, base), filter: last === ".." ? "" : last };
}

/** A blank or an "@" would end the trigger being typed: both take a backslash. */
export function escapeName(path: string): string {
  return path.replace(/[\s@]/g, "\\$&");
}

function unescapeName(query: string): string {
  return query.replace(/\\([\s@])/g, "$1").replace(/\\/g, "/");
}

/** Names that start with the filter, then those that contain it; folders first
 *  in each, as the backend sorts them. Hidden ones only when asked for with ".". */
export function filterEntries(entries: readonly DirEntry[], filter: string): DirEntry[] {
  const wanted = filter.toLowerCase();
  const shown = wanted.startsWith(".") ? entries : entries.filter((entry) => !entry.name.startsWith("."));
  const starts = shown.filter((entry) => entry.name.toLowerCase().startsWith(wanted));
  const contains = shown.filter((entry) => entry.name.toLowerCase().indexOf(wanted) > 0);
  return [...starts, ...contains].slice(0, LIMIT);
}
