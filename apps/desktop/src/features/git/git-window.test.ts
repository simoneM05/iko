import fc from "fast-check";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fitRect, moveRect, resizeRect, usualRect, type Area, type Edge, type WindowRect } from "@thock/git/features/git/panel/window-rect";

const KEY = "thock.git.window";
const EDGES: Edge[] = ["left", "right", "top", "bottom", "top left", "top right", "bottom left", "bottom right"];
const area = fc.record({ width: fc.integer({ min: 200, max: 3000 }), height: fc.integer({ min: 150, max: 2000 }) });
const step = fc.integer({ min: -4000, max: 4000 });
const any = fc.record({ right: step, top: step, width: fc.integer({ min: 0, max: 5000 }), height: fc.integer({ min: 0, max: 5000 }) });

const inside = (rect: WindowRect, { width, height }: Area) => {
  expect(rect.right).toBeGreaterThanOrEqual(0);
  expect(rect.top).toBeGreaterThanOrEqual(0);
  expect(rect.right + rect.width).toBeLessThanOrEqual(width);
  expect(rect.top + rect.height).toBeLessThanOrEqual(height);
  expect(rect.width).toBeGreaterThanOrEqual(Math.min(380, width));
  expect(rect.height).toBeGreaterThanOrEqual(Math.min(260, height));
};

describe("the place of the floating window", () => {
  it("never leaves the area, nor gets too small to read", () => {
    fc.assert(fc.property(area, any, step, step, fc.constantFrom(...EDGES), (room, rect, dx, dy, edge) => {
      const start = fitRect(rect, room);
      inside(start, room);
      inside(moveRect(start, dx, dy, room), room);
      inside(resizeRect(start, edge, dx, dy, room), room);
      inside(usualRect(room, "left"), room);
      inside(usualRect(room, "right"), room);
    }));
  });

  it("moving keeps its size, and an edge leaves the other sides where they are", () => {
    fc.assert(fc.property(area, any, step, step, fc.constantFrom(...EDGES), (room, rect, dx, dy, edge) => {
      const start = fitRect(rect, room);
      expect(moveRect(start, dx, dy, room)).toMatchObject({ width: start.width, height: start.height });
      const end = resizeRect(start, edge, dx, dy, room);
      if (!edge.includes("right")) expect(end.right).toBe(start.right);
      if (!edge.includes("top")) expect(end.top).toBe(start.top);
      if (!edge.includes("left")) expect(end.right + end.width).toBe(start.right + start.width);
      if (!edge.includes("bottom")) expect(end.top + end.height).toBe(start.top + start.height);
    }));
  });
});

describe("how the window was left", () => {
  const load = async () => {
    vi.resetModules();
    return import("@thock/git/features/git/panel/window-state");
  };
  beforeEach(() => localStorage.clear());

  it("is the same the next time", async () => {
    const first = await load();
    expect(first.useWindow.getState()).toMatchObject({ rect: null, list: true, pinned: false, clear: false });
    first.placeWindow({ right: 10, top: 20, width: 600, height: 400 });
    first.togglePinned();
    first.toggleClear();
    first.toggleList();
    expect((await load()).useWindow.getState()).toMatchObject({ rect: { right: 10, top: 20, width: 600, height: 400 }, list: false, pinned: true, clear: true });
  });

  it("starts as usual when what was kept makes no sense", async () => {
    for (const bad of ["{", "null", '{"rect":{"right":"a"},"pinned":"yes"}']) {
      localStorage.setItem(KEY, bad);
      expect((await load()).useWindow.getState()).toMatchObject({ rect: null, list: true, pinned: false, clear: false });
    }
  });

  it("gives its place to a file or a tool, unless it is pinned", async () => {
    const { togglePinned } = await load();
    const { readFolder, useReading } = await import("@thock/git/features/git/panel/reading");
    const { dismissCenterSurfaces } = await import("@thock/workbench/features/chat/center-surfaces");
    readFolder("/a");
    togglePinned();
    dismissCenterSurfaces({ except: "file" });
    expect(useReading.getState().folder).toBe("/a");
    togglePinned();
    dismissCenterSurfaces({ except: "file" });
    expect(useReading.getState().folder).toBeNull();
  });

  it("follows the chat only when it is open", async () => {
    await load();
    const { followFolder, readFolder, useReading } = await import("@thock/git/features/git/panel/reading");
    followFolder("/a");
    expect(useReading.getState().folder).toBeNull();
    readFolder("/a");
    followFolder("/b");
    expect(useReading.getState().folder).toBe("/b");
    readFolder("/b");
    expect(useReading.getState().folder).toBeNull();
  });
});
