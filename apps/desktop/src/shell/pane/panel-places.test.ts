// @vitest-environment node
import { expect, it } from "vitest";
import { CHAT_MIN, dock, EDGE, fit, MIN_H, MIN_W, pull, spawn, type Edge, type Rect } from "./panel-places";

const view = { w: 1440, h: 900 };
const inside = (r: Rect, v = view) => r.x >= EDGE && r.y >= EDGE && r.x + r.w <= v.w - EDGE && r.y + r.h <= v.h - EDGE;

it("opens under its button, their right edges in line", () => {
  expect(spawn({ right: 1300, bottom: 40 }, 440, [], view)).toEqual({ x: 860, y: 48 });
});

it("beside one already open; a step below when there is no room beside", () => {
  const open = { x: 860, y: 48, w: 440, h: 600 };
  expect(spawn({ right: 1400, bottom: 40 }, 720, [open], view)).toEqual({ x: 132, y: 48 });
  expect(spawn({ right: 1400, bottom: 40 }, 720, [{ ...open, x: 500 }], view)).toEqual({ x: 652, y: 76 });
});

it("whatever was kept, a panel is inside the window", () => {
  for (const v of [view, { w: 700, h: 420 }, { w: 380, h: 300 }])
    for (const at of [{ x: -900, y: -900 }, { x: 5000, y: 5000 }, { x: 300, y: 200 }])
      for (const kept of [{}, { w: 9000, h: 9000 }, { w: 10, h: 300 }]) expect(inside(fit(at, kept, "changes", v), v)).toBe(true);
});

it("a pull keeps the opposite edge still and never goes under the minimum or out of the window", () => {
  const from = { x: 500, y: 200, w: 440, h: 400 };
  for (const edge of ["n", "s", "e", "w", "ne", "nw", "se", "sw"] as Edge[])
    for (const [dx, dy] of [[-50, -30], [70, 60], [-5000, -5000], [5000, 5000]]) {
      const to = pull(from, edge, dx, dy, view);
      expect(inside(to)).toBe(true);
      expect([to.w >= MIN_W, to.h >= MIN_H]).toEqual([true, true]);
      expect(edge.includes("w") ? to.x + to.w : to.x).toBe(edge.includes("w") ? 940 : 500);
      expect(edge.includes("n") ? to.y + to.h : to.y).toBe(edge.includes("n") ? 600 : 200);
    }
});

it("beside the conversation they take the right side, and leave it its minimum", () => {
  const one = dock(["changes"], {}, 264, view);
  expect(one).toEqual({ rects: { changes: { x: 992, y: 8, w: 440, h: 884 } }, room: 448 });
  const two = dock(["changes", "terminal"], {}, 264, view);
  expect(view.w - 264 - two.room).toBeGreaterThanOrEqual(CHAT_MIN);
  expect(two.rects.changes!.x + two.rects.changes!.w + EDGE).toBe(two.rects.terminal!.x);
  expect(two.rects.changes!.w).toBeGreaterThanOrEqual(MIN_W);
  // No room for the second: it floats.
  expect(Object.keys(dock(["changes", "terminal"], {}, 264, { w: 1200, h: 800 }).rects)).toEqual(["changes"]);
  expect(dock(["changes"], {}, 264, { w: 900, h: 800 })).toEqual({ rects: {}, room: 0 });
});
