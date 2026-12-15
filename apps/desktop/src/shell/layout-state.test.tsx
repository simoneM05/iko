import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COMPACT_MAX, NARROW_MAX, useShellWidth, type ShellWidth } from "./layout-state";

/** matchMedia stub driven by a fake window width, with change events. */
function stubWidth(initial: number) {
  let width = initial;
  const lists: Array<{ max: number; listeners: Set<() => void> }> = [];
  vi.stubGlobal("matchMedia", (query: string) => {
    const max = Number(/max-width: (\d+)px/.exec(query)?.[1]);
    const entry = { max, listeners: new Set<() => void>() };
    lists.push(entry);
    return {
      get matches() {
        return width <= max;
      },
      addEventListener: (_: string, fn: () => void) => entry.listeners.add(fn),
      removeEventListener: (_: string, fn: () => void) => entry.listeners.delete(fn),
    };
  });
  return {
    resize(next: number) {
      width = next;
      for (const l of lists) for (const fn of l.listeners) fn();
    },
    listenerCount: () => lists.reduce((n, l) => n + l.listeners.size, 0),
  };
}

describe("useShellWidth", () => {
  let container: HTMLDivElement;
  let root: Root;
  let seen: ShellWidth[];

  function Probe() {
    seen.push(useShellWidth());
    return null;
  }

  beforeEach(() => {
    seen = [];
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    container.remove();
    vi.unstubAllGlobals();
  });

  it("classifies the window and follows resizes through change events", async () => {
    const win = stubWidth(1200);
    await act(async () => root.render(<Probe />));
    expect(seen.at(-1)).toBe("wide");

    await act(async () => win.resize(NARROW_MAX));
    expect(seen.at(-1)).toBe("narrow");

    await act(async () => win.resize(COMPACT_MAX));
    expect(seen.at(-1)).toBe("compact");

    await act(async () => win.resize(NARROW_MAX + 1));
    expect(seen.at(-1)).toBe("wide");

    await act(async () => root.unmount());
    expect(win.listenerCount()).toBe(0);
  });
});
