/**
 * Git status letter → kit token class for the Changes pane
 * (docs/ricerca/design/pannelli-palette-dialoghi.md §3.1, points 5 and 9).
 *
 * Colour lives only on the letter; file names stay fg-1 so a list of
 * untracked files does not read as a list of errors. Letters, not dots, so the
 * state stays readable without colour.
 *
 * Non-component data for `GitTreeRow.tsx`, kept in its own module so that
 * module exports only components (Fast Refresh).
 */

/** Backend statuses are words ("modified", "added", "deleted", "renamed",
 *  "typechange"); untracked files come from their own group. */
export function statusLetter(status: string, untracked: boolean): string {
  if (untracked) return "U";
  const raw = status.replace(/\?/g, "").trim().charAt(0).toUpperCase();
  return raw.length > 0 ? raw : "U";
}

export const STATUS_COLOR: Record<string, string> = {
  M: "text-warning",
  T: "text-warning",
  A: "text-done",
  U: "text-done",
  D: "text-error",
  R: "text-accent-text",
  C: "text-accent-text",
};

/** Deleted files keep a struck-through, quiet name; everything else is fg-1. */
export const FILE_NAME_COLOR: Record<string, string> = {
  D: "text-fg-3 line-through",
};
