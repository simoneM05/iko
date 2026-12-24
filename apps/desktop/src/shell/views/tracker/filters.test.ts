import { describe, expect, it } from "vitest";
import { activeFacets, applyFilters, DEFAULT_FILTERS, facetOptions, matches, toggleValue } from "./filters";
import { indexOf } from "./map";
import { issue, labels } from "./test-issue";

const all = [
  issue(1, labels("bug", "area: ui")),
  issue(2, { ...labels("bug"), assignees: ["al"] }),
  issue(3, { ...labels("area: ui"), closed: true }),
  issue(4, { blockedBy: [1] }),
];
const index = indexOf(all);
const shown = (filters = DEFAULT_FILTERS, query = "") => applyFilters(all, filters, query, index).shown.map((i) => i.number);

describe("tracker filters", () => {
  it("hides finished issues by default and says how many", () => {
    expect(shown()).toEqual([1, 2, 4]);
    expect(applyFilters(all, DEFAULT_FILTERS, "", index).hiddenDone).toBe(1);
    expect(applyFilters(all, DEFAULT_FILTERS, "#1", index).hiddenDone).toBe(0);
    expect(activeFacets(DEFAULT_FILTERS)).toEqual([]);
  });

  it("widens within a facet and narrows across them", () => {
    const bugs = toggleValue(DEFAULT_FILTERS, "kind", "bug");
    expect(shown(bugs)).toEqual([1, 2]);
    expect(shown(toggleValue(bugs, "kind", "other"))).toEqual([1, 2, 4]);
    expect(shown(toggleValue(bugs, "area", "ui"))).toEqual([1]);
    expect(shown(toggleValue(bugs, "assignee", ""))).toEqual([1]);
    expect(activeFacets(bugs)).toEqual(["kind"]);
  });

  it("toggling twice goes back to the default, whatever the order", () => {
    const off = toggleValue(DEFAULT_FILTERS, "status", "doing");
    expect(activeFacets(off)).toEqual(["status"]);
    expect(toggleValue(off, "status", "doing")).toEqual(DEFAULT_FILTERS);
  });

  it("no value at all filters nothing", () => {
    expect(shown({ ...DEFAULT_FILTERS, status: [] })).toEqual([1, 2, 3, 4]);
  });

  it("lists every value with its count, and a chosen one nobody has", () => {
    const options = facetOptions(all, toggleValue(DEFAULT_FILTERS, "area", "gone"), index);
    expect(options.area).toEqual([{ value: "gone", count: 0 }, { value: "ui", count: 2 }, { value: "", count: 2 }]);
    expect(options.status.map((o) => o.value)).toEqual(["doing", "ready", "blocked", "done"]);
  });

  it("counts what GitHub found for the query as a match, filters still on", () => {
    // #2 has the text only in its description, which the Tracker does not load.
    expect(applyFilters(all, DEFAULT_FILTERS, "pricing", index).shown).toEqual([]);
    const found = new Set([2, 3]);
    const { shown, hiddenDone } = applyFilters(all, DEFAULT_FILTERS, "pricing", index, found);
    expect(shown.map((i) => i.number)).toEqual([2]);
    // #3 is done: hidden like any other, and counted.
    expect(hiddenDone).toBe(1);
    expect(applyFilters(all, toggleValue(DEFAULT_FILTERS, "area", "ui"), "pricing", index, found).shown).toEqual([]);
  });

  it("searches numbers, titles, labels and people", () => {
    const i = issue(12, { title: "Cost counter", ...labels("area: costi"), assignees: ["simone"] });
    for (const q of ["#12", "12", "COUNTER", "costi", "sim", "  "]) expect(matches(i, q)).toBe(true);
    for (const q of ["1", "other"]) expect(matches(i, q)).toBe(false);
  });
});
