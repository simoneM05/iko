import { describe, expect, it } from "vitest";
import { indexOf, openBlockers, openDependents } from "./map";
import { issue } from "./test-issue";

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
