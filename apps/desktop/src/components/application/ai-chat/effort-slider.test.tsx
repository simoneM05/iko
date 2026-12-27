import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@thock/i18n";
import { EffortSlider } from "@thock/chat/components/application/ai-chat/effort-slider";
import {
  EFFORT_LEVELS,
  effortIndex,
  effortLevels,
  type EffortLevel,
} from "@thock/chat/components/application/ai-chat/effort-levels";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("effort levels", () => {
  it("offers only what changes something for the engine and model", () => {
    expect(effortLevels("claude", "opus")).toEqual(EFFORT_LEVELS);
    expect(effortLevels("minimax", "m3")).toEqual([]);
    expect(effortLevels("local", "m.gguf")).toEqual([]);
    expect(effortLevels("agy", "gemini-3.8-flash-high")).toEqual([]);
    expect(effortLevels("agy", "gemini-3.8-flash")).toEqual(EFFORT_LEVELS);
    expect(effortLevels("qoder", "x").at(-1)).toBe("max");
  });

  it("a level that is not offered falls to the closest below", () => {
    expect(effortIndex(effortLevels("qoder", "x"), "ultra")).toBe(4);
    expect(effortIndex(["low", "high"], "medium")).toBe(0);
    expect(effortIndex(["high", "max"], "low")).toBe(0);
  });
});

describe("EffortSlider", () => {
  let container: HTMLDivElement;
  let root: Root;
  const onChange = vi.fn();

  beforeEach(() => {
    onChange.mockClear();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  function Harness({ levels, start }: { levels: readonly EffortLevel[]; start: EffortLevel }) {
    const [value, setValue] = useState(start);
    return <EffortSlider levels={levels} value={value} onChange={(next) => { setValue(next); onChange(next); }} />;
  }
  const render = (levels: readonly EffortLevel[], start: EffortLevel) =>
    act(() => root.render(<Harness levels={levels} start={start} />));
  const slider = () => container.querySelector<HTMLElement>('[role="slider"]')!;
  const press = (key: string) =>
    act(() => void slider().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
  /** 104px wide: the marks span 2 to 102. */
  const pointer = (kind: string, clientX: number, buttons = 1) => {
    vi.spyOn(slider(), "getBoundingClientRect").mockReturnValue({ left: 0, width: 104 } as DOMRect);
    act(() => void slider().dispatchEvent(new MouseEvent(kind, { clientX, buttons, button: 0, bubbles: true })));
  };

  it("draws a mark per level, whatever their number", () => {
    for (const levels of [EFFORT_LEVELS, EFFORT_LEVELS.slice(0, 5), EFFORT_LEVELS.slice(0, 2)]) {
      act(() => root.unmount());
      root = createRoot(container);
      render(levels, "low");
      expect(container.querySelectorAll("[data-mark]")).toHaveLength(levels.length);
      expect(slider().getAttribute("aria-valuemax")).toBe(String(levels.length));
    }
  });

  it("moves with the keys and stops at the ends", () => {
    render(EFFORT_LEVELS, "high");
    press("ArrowRight");
    expect(onChange).toHaveBeenLastCalledWith("xhigh");
    press("ArrowDown");
    expect(onChange).toHaveBeenLastCalledWith("high");
    press("End");
    expect(onChange).toHaveBeenLastCalledWith("ultra");
    onChange.mockClear();
    press("ArrowUp");
    expect(onChange).not.toHaveBeenCalled();
    press("Home");
    expect(onChange).toHaveBeenLastCalledWith("low");
  });

  it("snaps to the closest level on click and while dragging, reporting each once", () => {
    render(EFFORT_LEVELS, "low");
    pointer("pointerdown", 45);
    expect(onChange.mock.calls).toEqual([["high"]]);
    pointer("pointermove", 47);
    expect(onChange).toHaveBeenCalledTimes(1);
    pointer("pointermove", 400);
    expect(onChange).toHaveBeenLastCalledWith("ultra");
    onChange.mockClear();
    pointer("pointermove", 2, 0); // no button held
    expect(onChange).not.toHaveBeenCalled();
  });
});
