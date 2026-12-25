// @vitest-environment node
import { describe, expect, it } from "vitest";
import { commitGraph } from "@thock/git/features/git/commit-graph";
import { indexAt, placeAt, rowOffsets, rowsBetween, scrollFor } from "@thock/git/features/git/panel/diff-layout";
import { fileRows, linesOf, openGap, patchRows, type DiffRow } from "@thock/git/features/git/panel/diff-rows";
import { railOf, trunkTone } from "@thock/git/features/git/panel/rail";
import { changeRows, orderFiles } from "@thock/git/features/git/panel/rows";
import type { ChangedFile } from "@thock/git/features/git/changed-files";

const PATCH = `diff --git a/a.ts b/a.ts
--- a/a.ts
+++ b/a.ts
@@ -4,3 +4,4 @@ fn
 four
--- five
+5
+5b
 six
@@ -30,2 +31,1 @@
 thirty
-gone
\\ No newline at end of file
`;
const old = (n: number) => ({ 4: "four", 5: "-- five", 6: "six", 30: "thirty", 31: "gone" })[n] ?? `line ${n}`;
const WHOLE = `diff --git a/a.ts b/a.ts\n@@ -1,31 +1,31 @@\n${Array.from({ length: 31 }, (_, i) => i + 1)
  .map((n) => (n === 5 ? "--- five\n+5\n+5b" : n === 31 ? "-gone" : ` ${old(n)}`)).join("\n")}\n`;
const gaps = (rows: DiffRow[]) => rows.flatMap((row, at) => (row.kind === "gap" ? [{ at, count: row.count, from: [row.oldFrom, row.newFrom] }] : []));

describe("the rows of a diff", () => {
  it("numbers the lines, and says how many are left out between two pieces", () => {
    const rows = patchRows(PATCH);
    expect(gaps(rows)).toEqual([{ at: 0, count: 3, from: [1, 1] }, { at: 6, count: 23, from: [7, 8] }]);
    const lines = rows.flatMap((row) => (row.kind === "line" ? [[row.line.oldNo, row.line.newNo, row.line.text]] : []));
    // A removed "-- five" reads like a file header, and is not one.
    expect(lines).toEqual([[4, 4, " four"], [5, null, "--- five"], [null, 5, "+5"], [null, 6, "+5b"], [6, 7, " six"], [30, 31, " thirty"], [31, null, "-gone"]]);
  });

  it("a new file and a deleted one leave nothing out", () => {
    expect(gaps(patchRows("@@ -0,0 +1,2 @@\n+a\n+b\n"))).toEqual([]);
    expect(gaps(patchRows("@@ -1,2 +0,0 @@\n-a\n-b\n"))).toEqual([]);
  });

  it("opens a gap with the lines of the file, and leaves it shut when the file changed since", () => {
    const rows = patchRows(PATCH);
    const opened = openGap(rows, 6, WHOLE);
    expect(opened).toHaveLength(rows.length - 1 + 23);
    expect(opened.slice(6, 29).every((row, i) => row.kind === "line" && row.line.oldNo === 7 + i && row.line.newNo === 8 + i && row.line.text === ` line ${7 + i}`)).toBe(true);
    const stuck = openGap(rows, 6, "@@ -1,2 +1,2 @@\n one\n two\n");
    expect(stuck).toHaveLength(rows.length);
    expect(stuck[6]).toMatchObject({ kind: "gap", count: 23, stuck: true });
  });

  it("names both halves of a file staged in part, and says when a file was cut", () => {
    expect(fileRows([PATCH, "@@ -1 +1 @@\n-a\n+b\n"]).flatMap((row) => (row.kind === "label" ? [row.label] : []))).toEqual(["staged", "unstaged"]);
    expect(patchRows("@@ -1,9 +1,9 @@\n a\n[... diff truncated: file too large to preview ...]\n").at(-1)).toEqual({ kind: "cut" });
    expect(patchRows("Binary files a/x and b/x differ\n")).toEqual([]);
  });

  it("passes lines with the numbers of the new file, or the old ones when all are gone", () => {
    const rows = patchRows(PATCH);
    expect(linesOf(rows.slice(1, 5))).toEqual({ from: 4, to: 6, text: " four\n--- five\n+5\n+5b" });
    expect(linesOf([rows[2]])).toMatchObject({ from: 5, to: 5 });
    expect(linesOf([rows[0]])).toBeNull();
  });
});

describe("where things are in the diff", () => {
  it("finds the rows on screen by their heights", () => {
    const offsets = rowOffsets(patchRows(PATCH));
    expect(offsets.slice(0, 3)).toEqual([0, 30, 50]);
    expect(indexAt(offsets, 49)).toBe(1);
    expect(rowsBetween(offsets, 30, 60)).toEqual([1, 3]);
    expect(rowsBetween(offsets, -100, 5000)).toEqual([0, offsets.length - 1]);
  });

  it("keeps the place being read when a file above it grows, and lets go of a file that left", () => {
    const place = placeAt(["a", "b"], [0, 100, 300], 150)!;
    expect(place).toEqual({ path: "b", into: 50 });
    expect(scrollFor(place, ["a", "b"], [0, 900, 1100])).toBe(950);
    expect(scrollFor(place, ["a"], [0, 900])).toBeNull();
  });
});

const file = (path: string): ChangedFile => ({ path, status: "modified", untracked: false, inWorktree: true, inIndex: false });
const show = (files: ChangedFile[], more: Partial<Parameters<typeof changeRows>[1]> = {}) =>
  changeRows(files, { view: "tree", searching: false, openGroup: null, closed: new Set(), ...more })
    .map((row) => (row.kind === "folder" ? `${row.open ? "v" : ">"} ${row.name}` : row.kind === "change" ? `${row.name}${row.folder ? ` (${row.folder})` : ""}` : row.kind));

describe("the changed files", () => {
  it("past twelve go by folder, one open; the ones at the root come last", () => {
    const many = [...Array.from({ length: 7 }, (_, i) => file(`src/ui/f${i}.ts`)), ...Array.from({ length: 5 }, (_, i) => file(`api/ui/g${i}.ts`)), file("README.md")];
    expect(show(many)).toEqual(["> api/ui", "> src/ui", "> "]);
    expect(show(many, { openGroup: "api/ui" }).slice(0, 3)).toEqual(["v api/ui", "g0.ts", "g1.ts"]);
    expect(show(many.slice(0, 12))).not.toContain("> src/ui");
    expect(orderFiles(many, "tree").map((f) => f.path)[0]).toBe("api/ui/g0.ts");
    expect(orderFiles(many, "tree")).toHaveLength(many.length);
  });

  it("a list writes the folder only beside a name used twice", () => {
    expect(show([file("a/x.ts"), file("b/x.ts"), file("b/y.ts")], { view: "flat" })).toEqual(["x.ts (a)", "x.ts (b)", "y.ts"]);
  });
});

it("above the last commit the line is dashed while there is something to commit, and grey where a newer branch meets it", () => {
  const graph = commitGraph([{ id: "x", parents: ["h"] }, { id: "o", parents: [] }, { id: "h", parents: ["p"] }, { id: "p", parents: [] }], "h");
  const rail = railOf(graph, 2, true);
  expect(graph.map((row) => row.lane)).toEqual([1, 1, 0, 0]);
  expect([trunkTone(rail, 0, "above"), trunkTone(rail, 1, "above"), trunkTone(rail, 2, "above"), trunkTone(rail, 2, "below")]).toEqual(["draft", "other", "other", "trunk"]);
  expect(trunkTone(railOf(graph.slice(1), 1, false), 0, "above")).toBe("none");
});
