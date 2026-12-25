// @vitest-environment node
import { describe, expect, it } from "vitest";
import { colorRows } from "@thock/git/features/git/panel/color-rows";
import { patchRows, type DiffRow } from "@thock/git/features/git/panel/diff-rows";

const PATCH = `diff --git a/a.ts b/a.ts
@@ -1,3 +1,3 @@
 const kept = 1;
-/* const old = "x";
+const now = "yy";
 return kept;
@@ -40,1 +40,1 @@
-const far = 2;
+const far = 3;
`;
const pieces = (rows: DiffRow[]) =>
  rows.flatMap((row) => (row.kind === "line" ? [(row.line.colors ?? []).map(([from, to]) => row.line.text.slice(from, to))] : []));

describe("the colours of a diff", () => {
  it("reads the old and the new side apart, and each hunk on its own", async () => {
    const before = patchRows(PATCH);
    const rows = await colorRows("src/a.ts", before);
    const [kept, old, now, end, far] = pieces(rows);
    expect(kept).toEqual(["const", "kept", "1"]);
    // The comment opened on the old side does not reach the new one...
    expect(old).toEqual(['/* const old = "x";']);
    expect(now).toEqual(["const", "now", '"yy"']);
    expect(end).toContain("return");
    // ...nor the next hunk.
    expect(far).toEqual(["const", "far", "2"]);
    expect(rows.map((row) => (row.kind === "line" ? row.line.text : row.kind))).toEqual(before.map((row) => (row.kind === "line" ? row.line.text : row.kind)));
  });

  it("leaves a file of an unknown kind as it is", async () => {
    const rows = patchRows(PATCH);
    expect(await colorRows("notes.unknownkind", rows)).toBe(rows);
  });
});
