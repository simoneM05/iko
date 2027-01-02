import type { DiffRow } from "./diff-rows";

export const LINE_HEIGHT = 22;
export const HEIGHT: Record<DiffRow["kind"], number> = { line: LINE_HEIGHT, gap: 36, label: 28, cut: 30 };

/** Where each row starts, then where the last one ends. */
export function rowOffsets(rows: DiffRow[]): number[] {
  const offsets = [0];
  for (const row of rows) offsets.push(offsets[offsets.length - 1] + HEIGHT[row.kind]);
  return offsets;
}

/** Last index whose offset is not past `y`; the offsets grow. */
export function indexAt(offsets: number[], y: number): number {
  let [low, high] = [0, offsets.length - 1];
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (offsets[middle] <= y) low = middle;
    else high = middle - 1;
  }
  return low;
}

/** Rows between two heights, with some more around. */
export function rowsBetween(offsets: number[], top: number, bottom: number): [from: number, to: number] {
  const count = offsets.length - 1;
  return [Math.min(count, indexAt(offsets, Math.max(0, top))), Math.min(count, indexAt(offsets, Math.max(0, bottom)) + 1)];
}

/** Where the reader is, told by file: heights above it can change. */
export interface Place {
  path: string;
  into: number;
}

export function placeAt(paths: string[], tops: number[], scrollTop: number): Place | null {
  if (paths.length === 0) return null;
  const index = Math.min(indexAt(tops, scrollTop), paths.length - 1);
  return { path: paths[index], into: scrollTop - tops[index] };
}

/** The scroll that keeps a place where it was; null when its file is gone. */
export function scrollFor(place: Place, paths: string[], tops: number[]): number | null {
  const index = paths.indexOf(place.path);
  return index < 0 ? null : tops[index] + Math.min(place.into, tops[index + 1] - tops[index]);
}
