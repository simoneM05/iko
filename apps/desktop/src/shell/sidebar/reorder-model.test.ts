// @vitest-environment node
import { describe, expect, it } from "vitest";
import { gapAt } from "./reorder-model";

describe("gapAt", () => {
  // Three rows 30px high, 4px apart, from 100.
  const rows = [0, 1, 2].map((i) => ({ top: 100 + i * 34, bottom: 130 + i * 34 }));

  it("gives the gap nearest to the pointer, counted without the row itself", () => {
    expect(gapAt(rows, 2, 101)).toEqual({ index: 0, y: 99 });
    expect(gapAt(rows, 2, 125)).toEqual({ index: 1, y: 132 });
    expect(gapAt(rows, 0, 195)).toEqual({ index: 2, y: 199 });
  });

  it("is nothing on its own place, or far from the list", () => {
    expect(gapAt(rows, 1, 120)).toBeNull();
    expect(gapAt(rows, 1, 160)).toBeNull();
    expect(gapAt(rows, 0, 400)).toBeNull();
    expect(gapAt([], -1, 100)).toBeNull();
  });
});
