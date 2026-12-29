import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@thock/i18n";
import { resetUiPrefsCache, setUiPref } from "@thock/ui/kit/ui-prefs";
import {
  ContextMeter,
  type AutoCompactControl,
  type ContextMeterProps,
} from "@thock/chat/components/application/ai-chat/context-meter";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("ContextMeter", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(async () => {
    await i18n.changeLanguage("en");
    localStorage.clear();
    resetUiPrefsCache();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  const at = <T extends HTMLElement>(id: string) => document.querySelector<T>(`[data-testid='${id}']`);
  const trigger = () => container.querySelector<HTMLButtonElement>("button");
  const click = (element: HTMLElement | null) => act(async () => element!.click());
  const render = (props: Partial<ContextMeterProps>) =>
    act(async () =>
      root.render(
        <ContextMeter
          pct={30}
          max={200_000}
          segments={[{ label: "Input", tokens: 50_000 }, { label: "Output", tokens: 10_000 }]}
          {...props}
        />,
      ),
    );
  /** Rendered with its panel open. */
  async function open(props: Partial<ContextMeterProps> = {}) {
    await render(props);
    if (trigger()?.getAttribute("aria-expanded") !== "true") await click(trigger());
  }
  const autoCompact = (over: Partial<AutoCompactControl> = {}): AutoCompactControl => ({
    enabled: false,
    threshold: 80,
    onEnabledChange: vi.fn(),
    onThresholdChange: vi.fn(),
    ...over,
  });

  it("says how full it is and compacts and refreshes on request", async () => {
    const onCompact = vi.fn();
    const onRefresh = vi.fn();
    await open({ onCompact, onRefresh });
    expect(trigger()!.textContent).toBe("30%");
    expect(document.body.textContent).toContain("60k of 200k");
    await click(at("compact-context-btn"));
    await click(at("refresh-usage-btn"));
    expect(onCompact).toHaveBeenCalledTimes(1);
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it("draws the chosen icon, and keeps the figure for a screen reader without it", async () => {
    await render({ pct: 30 });
    const icon = () => trigger()!.querySelector("[data-context-icon]")!;
    expect(icon().getAttribute("data-context-icon")).toBe("lines");
    expect(icon().querySelectorAll("rect[opacity='1']")).toHaveLength(1);
    await render({ pct: 90 });
    expect(icon().querySelectorAll("rect[opacity='1']")).toHaveLength(4);
    for (const look of ["box", "bar"] as const) {
      await act(async () => setUiPref("contextStyle", look));
      expect(icon().getAttribute("data-context-icon")).toBe(look);
    }
    await act(async () => setUiPref("contextPercent", false));
    expect(trigger()!.textContent).toBe("");
    expect(trigger()!.getAttribute("aria-label")).toContain("90%");
  });

  it("types the threshold in place and switches auto-compact", async () => {
    const control = autoCompact({ enabled: true });
    await open({ autoCompact: control });
    const input = at<HTMLInputElement>("auto-compact-threshold")!;
    expect(input.value).toBe("80");
    expect(input.getAttribute("aria-label")).toBe("Auto-compact threshold");
    await act(async () => {
      input.focus();
      input.value = "95";
      input.blur();
    });
    expect(control.onThresholdChange).toHaveBeenCalledWith(95);
    await click(at("auto-compact-toggle"));
    expect(control.onEnabledChange).toHaveBeenCalledWith(false);
    await open({ autoCompact: autoCompact() });
    expect(at("auto-compact-threshold")).toBeNull();
  });

  it("says that this agent cannot sum up, and leaves the way out", async () => {
    const onCompact = vi.fn();
    const onFreshStart = vi.fn();
    const control = autoCompact({ enabled: true });
    await open({ onCompact, onFreshStart, autoCompact: control, compactUnsupported: true });
    const button = at("compact-context-btn")!;
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(button.getAttribute("aria-description")).toBe(i18n.t("chat.compactUnsupported"));
    await click(button);
    await click(at("auto-compact-toggle"));
    expect(onCompact).not.toHaveBeenCalled();
    expect(control.onEnabledChange).not.toHaveBeenCalled();
    expect(at("auto-compact-threshold")).toBeNull();
    expect(document.querySelector("[data-context-threshold]")).toBeNull();
    await click(at("fresh-start"));
    expect(onFreshStart).toHaveBeenCalledTimes(1);
  });

  it("marks on the bar where it will compact by itself, only when it will", async () => {
    const mark = () => document.querySelector<HTMLElement>("[data-context-threshold]");
    await open({ autoCompact: autoCompact() });
    expect(mark()).toBeNull();
    await open({ autoCompact: autoCompact({ enabled: true, threshold: 65 }) });
    expect(mark()!.style.left).toBe("65%");
    await open({ autoCompact: autoCompact({ enabled: true, disabled: true }) });
    expect(mark()).toBeNull();
  });

  it("clamps the threshold to one through one hundred", async () => {
    const control = autoCompact({ enabled: true });
    await open({ autoCompact: control });
    const input = at<HTMLInputElement>("auto-compact-threshold")!;
    await act(async () => {
      input.focus();
      input.value = "150";
      input.blur();
    });
    expect(control.onThresholdChange).toHaveBeenCalledWith(100);
  });

  it("keeps the auto-compact row inert without a session, and says why", async () => {
    const control = autoCompact({ enabled: true, disabled: true });
    await open({ autoCompact: control });
    expect(at<HTMLInputElement>("auto-compact-threshold")!.disabled).toBe(true);
    const toggle = at("auto-compact-toggle")!;
    expect(toggle.getAttribute("aria-disabled")).toBe("true");
    await click(toggle);
    expect(control.onEnabledChange).not.toHaveBeenCalled();
    await act(async () => toggle.focus());
    expect(document.querySelector("[role='tooltip']")?.textContent).toContain("saved per session");
  });

  it("does not compact while it cannot or already is", async () => {
    const onCompact = vi.fn();
    await open({ onCompact, canCompact: false });
    expect(at("compact-context-btn")!.getAttribute("aria-disabled")).toBe("true");
    await click(at("compact-context-btn"));
    await open({ onCompact, compacting: true });
    expect(at("compact-context-btn")!.textContent).toContain("Compacting…");
    await click(at("compact-context-btn"));
    expect(onCompact).not.toHaveBeenCalled();
  });

  it("spins the refresh button while refreshing", async () => {
    await open({ onRefresh: vi.fn(), refreshing: true });
    const refresh = at("refresh-usage-btn")!;
    expect(refresh.getAttribute("aria-disabled")).toBe("true");
    expect(refresh.querySelector(".animate-refresh-spin")).not.toBeNull();
  });

  it("opens the map in place of the figures, also on a chat with nothing in it", async () => {
    await render({ pct: 0 });
    expect(trigger()).toBeNull();
    const onManage = vi.fn();
    await open({ pct: 0, onManage });
    expect(at("context-detail")).toBeNull();
    await click(at("context-manage"));
    expect(onManage).toHaveBeenCalledTimes(1);
  });
});
