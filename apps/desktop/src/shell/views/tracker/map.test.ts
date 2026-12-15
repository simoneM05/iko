import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { GithubIssue } from "@thock/ipc/ipc";
import { chainOf, indexOf, linkChoices, mapOf, openBlockers, openDependents, parentsOf, type PathNode } from "./map";
import { issue } from "./test-issue";

const numbers = (list: GithubIssue[]) => list.map((i) => i.number);

describe("tracker relations", () => {
  it("keeps the later copy of an issue that arrives twice", () => {
    const { byNumber } = indexOf([issue(1), issue(2), issue(1, { closed: true })]);
    expect(byNumber.size).toBe(2);
    expect(byNumber.get(1)?.closed).toBe(true);
  });

  it("counts only blockers that are loaded and still open", () => {
    const index = indexOf([issue(1), issue(2, { closed: true }), issue(3, { blockedBy: [1, 2, 99] })]);
    expect(openBlockers(index.byNumber.get(3)!, index)).toEqual([1]);
  });

  it("lists the open issues something unblocks", () => {
    const index = indexOf([issue(3, { blockedBy: [1] }), issue(2, { blockedBy: [1, 5] }), issue(4, { blockedBy: [1], closed: true })]);
    expect(openDependents(1, index)).toEqual([2, 3]);
    expect(openDependents(9, index)).toEqual([]);
  });
});

/** "5>(6>16,18)": who hangs under whom, hidden ones in brackets. */
const draw = (nodes: PathNode[]): string =>
  nodes
    .map((n) => (n.matches ? `${n.issue.number}` : `[${n.issue.number}]`) + (n.children.length > 0 ? `>(${draw(n.children)})` : ""))
    .join(",");
const flat = (nodes: PathNode[]): PathNode[] => nodes.flatMap((n) => [n, ...flat(n.children)]);

describe("tracker map", () => {
  const all = [
    issue(1, { subTotal: 9 }),
    issue(5, { parent: 1 }),
    issue(6, { parent: 1, blockedBy: [5, 90] }),
    issue(7, { parent: 1 }),
    issue(16, { parent: 1, blockedBy: [5, 6] }),
    issue(18, { parent: 1, blockedBy: [5] }),
    issue(22, { parent: 1, blockedBy: [5, 7] }),
    issue(23, { parent: 1, blockedBy: [7] }),
    issue(8, { parent: 1 }),
    issue(90, { parent: 1, closed: true }),
    issue(40, { subTotal: 1 }),
    issue(41, { parent: 40, blockedBy: [23] }),
    issue(50),
  ];
  const index = indexOf(all);

  it("puts first what unblocks most, with what follows under the last blocker", () => {
    const map = mapOf(index, all);
    expect(draw(map.paths)).toBe("5>(6>(16),18,22),7>(23>(41))");
    expect(map.paths.map((n) => n.unblocks)).toEqual([4, 3]);
    expect(numbers(map.free)).toEqual([8, 50]);
    expect(numbers(map.done)).toEqual([90]);
    const node = (n: number) => flat(map.paths).find((x) => x.issue.number === n)!;
    // #16 waits on #5 too, but #5 is already on the way to it; #22 also needs #7.
    expect(node(16).alsoWaits).toEqual([]);
    expect(node(22).alsoWaits).toEqual([7]);
    // A closed blocker blocks nothing.
    expect(node(6).alsoWaits).toEqual([]);
  });

  it("never moves an issue because of a filter: what leads to it stays, marked", () => {
    const map = mapOf(index, [index.byNumber.get(16)!]);
    expect(draw(map.paths)).toBe("[5]>([6]>(16))");
    expect(map.free).toEqual([]);
  });

  it("follows a chain both ways, through every link", () => {
    const chain = (n: number) => [...chainOf(n, index)].sort((a, b) => a - b);
    // #7 has no line to #22 on the Map, but #22 waits on it.
    expect(chain(22)).toEqual([5, 7, 22]);
    expect(chain(6)).toEqual([5, 6, 16]);
    expect(chain(7)).toEqual([7, 22, 23, 41]);
    expect([...chainOf(1, indexOf([issue(1, { blockedBy: [2] }), issue(2, { blockedBy: [1] })]))]).toEqual([1, 2]);
  });

  it("narrows to one parent, and lists the parents larger first", () => {
    expect(numbers(parentsOf(index, all))).toEqual([1, 40]);
    const map = mapOf(index, all, 40);
    expect(map.paths).toEqual([]);
    expect(numbers(map.free)).toEqual([41]);
    expect(draw(mapOf(index, all, 1).paths)).toBe("5>(6>(16),18,22),7>(23)");
  });

  it("shows every open issue exactly once, whatever the links, cycles included", () => {
    // Small linear congruential generator: the same graphs at every run.
    let seed = 7;
    const random = (max: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % max;
    for (let round = 0; round < 200; round++) {
      const size = 2 + random(9);
      const graph = Array.from({ length: size }, (_, i) =>
        issue(i + 1, { closed: random(5) === 0, blockedBy: Array.from({ length: random(4) }, () => 1 + random(size)) }),
      );
      const map = mapOf(indexOf(graph), graph);
      const seen = [...flat(map.paths).map((n) => n.issue), ...map.free].map((i) => i.number).sort((a, b) => a - b);
      expect(seen, JSON.stringify(graph.map((i) => [i.number, i.closed, i.blockedBy]))).toEqual(numbers(graph.filter((i) => !i.closed)));
    }
  });
});

describe("linking two issues", () => {
  const kinds = (from: number, to: number, issues: GithubIssue[]) => linkChoices(from, to, indexOf(issues)).map((c) => c.kind);

  it("offers an order, belonging, and undoing what is there", () => {
    expect(kinds(1, 2, [issue(1), issue(2)])).toEqual(["before", "after", "part"]);
    // 2 already waits on 1: the other way round would be a circle.
    expect(kinds(1, 2, [issue(1), issue(2, { blockedBy: [1] })])).toEqual(["part", "unlink"]);
    expect(kinds(1, 2, [issue(1, { parent: 2 }), issue(2)])).toEqual(["before", "after"]);
    expect(kinds(1, 2, [issue(1), issue(2, { parent: 1 })])).toEqual(["before", "after"]);
    expect(kinds(1, 1, [issue(1)])).toEqual([]);
  });

  it("changes the issue that waits, not the other", () => {
    const [before, after] = linkChoices(1, 2, indexOf([issue(1), issue(2, { blockedBy: [7] })]));
    expect([before.number, before.change, before.patch]).toEqual([2, { kind: "addBlocker", other: 1 }, { blockedBy: [7, 1] }]);
    expect([after.number, after.change]).toEqual([1, { kind: "addBlocker", other: 2 }]);
  });

  it("property: no offered link closes a circle", () => {
    const n = 6;
    // Only lower numbers as blockers and parents: no circle to start with.
    const issues = fc.tuple(
      ...Array.from({ length: n }, (_, i) =>
        fc.record({ blockedBy: fc.subarray(Array.from({ length: i }, (_, k) => k + 1)), parent: i === 0 ? fc.constant(null) : fc.option(fc.integer({ min: 1, max: i })) }).map((r) => issue(i + 1, r)),
      ),
    );
    const circular = (list: GithubIssue[], next: (i: GithubIssue) => number[]) => {
      const byNumber = new Map(list.map((i) => [i.number, i]));
      const visit = (at: number, path: number[]): boolean => path.includes(at) || next(byNumber.get(at)!).some((m) => visit(m, [...path, at]));
      return list.some((i) => visit(i.number, []));
    };
    fc.assert(
      fc.property(issues, fc.integer({ min: 1, max: n }), fc.integer({ min: 1, max: n }), (list, from, to) =>
        linkChoices(from, to, indexOf(list)).every((c) => {
          const after = list.map((i) => (i.number === c.number ? { ...i, ...c.patch } : i));
          return !circular(after, (i) => i.blockedBy) && !circular(after, (i) => (i.parent === null ? [] : [i.parent]));
        }),
      ),
    );
  });
});
