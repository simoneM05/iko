import type { GraphRow } from "../commit-graph";

/** Where the lines run and where the text beside them starts. */
export const ROW_LEFT = 52;
/** Lanes drawn; the ones past them share the last. */
const MAX_LANES = 3;
export const laneX = (lane: number) => 18 + Math.min(lane, MAX_LANES - 1) * 14;

/** `trunk`: the current branch. `draft`: from its last commit up to the one
 *  being written. */
export type Tone = "trunk" | "draft" | "other" | "none";

export interface Rail {
  rows: GraphRow[];
  /** Row of the current branch's last commit; -1 when it is not loaded. */
  head: number;
  /** First row above it where another branch meets its lane; -1 for none. */
  joined: number;
  /** There is a commit to write. */
  dirty: boolean;
}

export function railOf(rows: GraphRow[], head: number, dirty: boolean): Rail {
  const joined = rows.findIndex((row, i) => i < head && row.below.some((line) => line.to === 0 && line.from !== 0));
  return { rows, head, joined, dirty };
}

/** How the first lane looks in a half of a row. */
export function trunkTone({ head, joined, dirty }: Rail, index: number, half: "above" | "below"): Tone {
  if (head < 0) return "other";
  if (index > head || (index === head && half === "below")) return "trunk";
  if (joined >= 0 && index > joined) return "other";
  return dirty ? "draft" : "none";
}
