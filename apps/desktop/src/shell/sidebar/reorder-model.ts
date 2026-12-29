export interface Span {
  top: number;
  bottom: number;
}

/** Further than this from the list, a release changes nothing. */
const REACH = 40;

/**
 * The gap a row held at `from` would go into with the pointer at height `y`:
 * `index` counts the rows before it, without the row itself; `y` is where to
 * draw the line. null = it would stay where it is.
 */
export function gapAt(rows: readonly Span[], from: number, y: number): { index: number; y: number } | null {
  const first = rows[0];
  const last = rows.at(-1);
  if (from < 0 || !first || !last || y < first.top - REACH || y > last.bottom + REACH) return null;
  const gap = rows.filter((row) => (row.top + row.bottom) / 2 < y).length;
  if (gap === from || gap === from + 1) return null;
  const above = rows[gap - 1];
  const below = rows[gap];
  const line = above && below ? (above.bottom + below.top) / 2 : below ? below.top - 1 : above!.bottom + 1;
  return { index: gap > from ? gap - 1 : gap, y: line };
}
