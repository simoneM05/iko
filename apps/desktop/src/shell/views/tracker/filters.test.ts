import { describe, expect, it } from "vitest";
import { matches, searchIssues } from "./filters";
import { issue, labels } from "./test-issue";

describe("tracker search", () => {
  it("counts what GitHub found for the query as a match", () => {
    const all = [issue(1), issue(2), issue(3, { closed: true })];
    // #2 has the text only in its description, which the Tracker does not load.
    expect(searchIssues(all, "pricing")).toEqual([]);
    expect(searchIssues(all, "pricing", new Set([2, 3])).map((i) => i.number)).toEqual([2, 3]);
    expect(searchIssues(all, "")).toEqual(all);
  });

  it("searches numbers, titles, labels and people", () => {
    const i = issue(12, { title: "Cost counter", ...labels("area: costi"), assignees: ["simone"] });
    for (const q of ["#12", "12", "COUNTER", "costi", "sim", "  "]) expect(matches(i, q)).toBe(true);
    for (const q of ["1", "other"]) expect(matches(i, q)).toBe(false);
  });
});
