import fc from "fast-check";
import { expect, it } from "vitest";
import { commitGraph } from "@thock/git/features/git/commit-graph";

const lanes = (text: string) => commitGraph(text.split(" ").map((row) => { const [id, parents = ""] = row.split(":"); return { id, parents: [...parents] }; }));

it("a merge opens a lane, which ends where the branch began", () => {
  const rows = lanes("m:ab a:c b:c c:");
  expect(rows.map((row) => row.lane)).toEqual([0, 0, 1, 0]);
  expect(rows.map((row) => row.open)).toEqual([[0, 1], [0, 1], [0], []]);
  expect(rows[0].below).toEqual([{ from: 0, to: 0, lane: 0 }, { from: 0, to: 1, lane: 1 }]);
  expect(rows[2].below).toEqual([{ from: 0, to: 0, lane: 0 }, { from: 1, to: 0, lane: 0 }]);
});

// Commit i has parents only among the older ones, or ones not in the page.
const history = fc.array(fc.uniqueArray(fc.integer({ min: 1, max: 6 }), { maxLength: 3 }), { maxLength: 25 });
const commitsOf = (steps: number[][]) => steps.map((gaps, i) => ({ id: String(i), parents: gaps.map((gap) => String(i + gap)) }));

it("the trunk keeps the first lane, and nothing else enters it", () => {
  fc.assert(
    fc.property(history, fc.nat({ max: 24 }), (steps, head) => {
      const commits = commitsOf(steps);
      const trunk = new Set<string>();
      for (let id: string | undefined = String(head); id !== undefined; id = commits[Number(id)]?.parents[0]) trunk.add(id);
      commitGraph(commits, String(head)).forEach((row, i) => expect(row.lane === 0).toBe(trunk.has(String(i))));
    }),
  );
});

it("every parent further down is reached by an unbroken line, with a trunk or without", () => {
  fc.assert(
    fc.property(history, fc.option(fc.nat({ max: 24 }), { nil: undefined }), (steps, head) => {
      const commits = commitsOf(steps);
      const rows = commitGraph(commits, head === undefined ? undefined : String(head));
      rows.forEach((row, i) => {
        // What leaves a row is what enters the next.
        const leaving = [...new Set(row.below.map((line) => line.to))].sort((a, b) => a - b);
        expect(leaving).toEqual(row.open);
        if (i + 1 < rows.length) expect(rows[i + 1].above.map((line) => line.from)).toEqual(row.open);
        // Follow each parent's lane down to its dot.
        const down = row.below.filter((line) => line.from === row.lane).map((line) => line.to);
        for (const parent of commits[i].parents.map(Number).filter((p) => p < rows.length)) {
          const arrives = down.some((start) => {
            let lane = start;
            for (let r = i + 1; r < parent; r++) {
              if (rows[r].lane === lane && rows[r].above.some((l) => l.from === lane && l.to === lane) && !rows[r].below.some((l) => l.from === lane && l.to === lane)) return false;
            }
            return rows[parent].above.some((line) => line.from === lane && line.to === rows[parent].lane);
          });
          expect(arrives).toBe(true);
        }
      });
    }),
  );
});

it("a parent listed before its child leaves no endless line", () => {
  expect(lanes("a: b:a").map((row) => row.open)).toEqual([[], []]);
});
