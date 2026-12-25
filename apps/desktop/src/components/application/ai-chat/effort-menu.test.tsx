import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@thock/i18n";
import { EffortMenu } from "@thock/chat/components/application/ai-chat/effort-menu";
import type { EffortLevel } from "@thock/chat/components/application/ai-chat/effort-levels";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const onChange = vi.fn();
const onTier = vi.fn(async () => {});

function Harness({ engine, model, start }: { engine: string; model: string; start: EffortLevel }) {
  const [value, setValue] = useState(start);
  return (
    <EffortMenu
      engine={engine}
      model={model}
      value={value}
      onChange={(level) => { onChange(level); setValue(level); }}
      serviceTier="priority"
      onServiceTierChange={onTier}
    />
  );
}

describe("EffortMenu", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.clearAllMocks();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  const render = (engine: string, model: string, start: EffortLevel) =>
    act(() => root.render(<Harness engine={engine} model={model} start={start} />));
  const effort = () => container.querySelector<HTMLButtonElement>("[data-effort-trigger]");
  const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
  const click = async (element: Element) => {
    await act(async () => (element as HTMLElement).click());
  };

  it("has its own button and ruler", async () => {
    render("claude", "opus", "high");
    expect(effort()!.getAttribute("aria-label")).toBe("Effort: high");
    await click(effort()!);
    const slider = dialog()!.querySelector<HTMLElement>('[role="slider"]')!;
    expect(document.activeElement).toBe(slider);
    await act(async () => {
      slider.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
    });
    expect(onChange.mock.calls).toEqual([["xhigh"]]);
    expect(effort()!.getAttribute("aria-label")).toBe("Effort: xhigh");
    // No speed tier for Claude.
    expect(dialog()!.querySelector("[aria-pressed]")).toBeNull();
  });

  it("no button when there is nothing to choose", () => {
    render("minimax", "m3", "medium");
    expect(effort()).toBeNull();
  });

  it("the speed tier of Codex is in the panel", async () => {
    render("codex", "sol", "medium");
    expect(effort()!.getAttribute("aria-label")).toBe("Effort: medium · Fast");
    await click(effort()!);
    const fast = dialog()!.querySelector("[aria-pressed]")!;
    expect(fast.getAttribute("aria-pressed")).toBe("true");
    await click(fast);
    expect(onTier).toHaveBeenCalledWith("default");
  });
});
