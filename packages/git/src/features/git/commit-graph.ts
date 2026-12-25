import type { CommitInfo } from "@thock/ipc";

/** A line in the half of a row above or below its dot, between two lanes. */
export interface GraphLine {
  from: number;
  to: number;
  /** Lane whose colour it has. */
  lane: number;
}

export interface GraphRow {
  /** Lane of the commit's dot. */
  lane: number;
  above: GraphLine[];
  below: GraphLine[];
  /** Lanes that go on under the row. */
  open: number[];
}

/**
 * Which lane each commit and each line of history takes, newest first. A lane
 * waits for one commit: the commit takes the first lane waiting for it, the
 * others end there, and its first parent goes on in the same lane.
 *
 * `trunk`: the commit whose first parents keep the first lane for themselves,
 * so the branch it is on runs straight; every other line stays beside it.
 */
export function commitGraph(commits: Pick<CommitInfo, "id" | "parents">[], trunk?: string): GraphRow[] {
  const kept = trunk === undefined ? 0 : 1;
  const lanes: (string | null)[] = trunk === undefined ? [] : [trunk];
  const seen = new Set<string>();
  const free = () => {
    const index = lanes.indexOf(null, kept);
    return index < 0 ? Math.max(lanes.length, kept) : index;
  };
  return commits.map(({ id, parents }) => {
    seen.add(id);
    const waiting = lanes.indexOf(id);
    const lane = waiting < 0 ? free() : waiting;
    const above: GraphLine[] = [];
    const below: GraphLine[] = [];
    lanes.forEach((wanted, index) => {
      if (wanted === null) return;
      above.push({ from: index, to: wanted === id ? lane : index, lane: index });
      if (wanted === id) lanes[index] = null;
      else below.push({ from: index, to: index, lane: index });
    });
    // Clocks can put a parent before its child: its line would never end.
    for (const parent of new Set(parents)) {
      if (seen.has(parent)) continue;
      const goesOn = kept === 1 && lane === 0 && parent === parents[0];
      let target = goesOn ? 0 : lanes.indexOf(parent);
      if (goesOn) lanes[0] = parent;
      else if (target < 0) {
        target = lanes[lane] == null ? lane : free();
        lanes[target] = parent;
      }
      below.push({ from: lane, to: target, lane: target });
    }
    while (lanes.length > kept && lanes[lanes.length - 1] === null) lanes.pop();
    return { lane, above, below, open: lanes.flatMap((wanted, index) => (wanted === null ? [] : [index])) };
  });
}
