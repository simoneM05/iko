// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  LIMITS_POPOVER_CLOSED,
  nextLimitsPopover,
  type LimitsPopoverEvent,
  type LimitsPopoverState,
} from "./limits-popover";

const run = (events: LimitsPopoverEvent[], from: LimitsPopoverState = LIMITS_POPOVER_CLOSED) =>
  events.reduce(nextLimitsPopover, from);

describe("limits panel open/pinned state (#110)", () => {
  it("hover opens, leaving closes", () => {
    expect(run(["hover"])).toEqual({ open: true, pinned: false });
    expect(run(["hover", "leave"])).toEqual(LIMITS_POPOVER_CLOSED);
  });

  it("a press pins it: leaving no longer closes it", () => {
    expect(run(["hover", "press"])).toEqual({ open: true, pinned: true });
    expect(run(["hover", "press", "leave"])).toEqual({ open: true, pinned: true });
    // Keyboard: Tab + Enter is a press without any hover.
    expect(run(["press"])).toEqual({ open: true, pinned: true });
  });

  it("hovering again keeps it pinned", () => {
    expect(run(["press", "leave", "hover"])).toEqual({ open: true, pinned: true });
  });

  it("a second press closes it", () => {
    expect(run(["press", "press"])).toEqual(LIMITS_POPOVER_CLOSED);
  });

  it("Esc or a click outside closes it, pinned or not", () => {
    expect(run(["hover", "dismiss"])).toEqual(LIMITS_POPOVER_CLOSED);
    expect(run(["press", "dismiss"])).toEqual(LIMITS_POPOVER_CLOSED);
  });

  it("every event sequence ends in a consistent state (pinned only while open)", () => {
    const events: LimitsPopoverEvent[] = ["hover", "leave", "press", "dismiss"];
    // All sequences up to length 5: 4^5 = 1024.
    const walk = (state: LimitsPopoverState, depth: number) => {
      expect(!state.pinned || state.open).toBe(true);
      if (depth === 0) return;
      for (const e of events) walk(nextLimitsPopover(state, e), depth - 1);
    };
    walk(LIMITS_POPOVER_CLOSED, 5);
  });
});
