import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import i18n from "@thock/i18n";
import { applyRateLimitsEvent, useUsageLimitsStore } from "@thock/chat/features/chat/usage-limits";
import { LimitsIndicator } from "./LimitsIndicator";
import { LIMITS_LEAVE_MS } from "./limits-popover";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * Top-bar limits icon (#110): closed look, the panel's content, and opening
 * and closing with the mouse and the keyboard. Data only from the store the
 * `rate_limits` event fills.
 */

function pointer(target: Element, type: "pointerover" | "pointerout", relatedTarget?: EventTarget | null) {
  const event = new MouseEvent(type, { bubbles: true, relatedTarget: relatedTarget ?? null });
  Object.defineProperty(event, "pointerType", { value: "mouse" });
  target.dispatchEvent(event);
}

const nowSec = () => Math.floor(Date.now() / 1000);

function limits(engine: string, windows: Array<{ id: string; usedPercent: number | null; resetsAt?: number; status?: string }>) {
  act(() =>
    applyRateLimitsEvent(
      {
        engine,
        windows: windows.map((w) => ({ resetsAt: nowSec() + 3600, ...w })),
        receivedAt: Date.now(),
      },
      engine,
    ),
  );
}

describe("LimitsIndicator", () => {
  let container: HTMLDivElement;
  let outside: HTMLButtonElement;
  let root: Root;

  beforeEach(async () => {
    await i18n.changeLanguage("en");
    useUsageLimitsStore.setState({ byEngine: {}, sessionCosts: {}, liveSpendUsd: 0 });
    container = document.createElement("div");
    outside = document.createElement("button");
    outside.textContent = "elsewhere";
    document.body.append(container, outside);
    root = createRoot(container);
  });

  afterEach(async () => {
    vi.useRealTimers();
    await act(async () => root.unmount());
    container.remove();
    outside.remove();
    useUsageLimitsStore.setState({ byEngine: {}, sessionCosts: {}, liveSpendUsd: 0 });
  });

  async function render() {
    await act(async () => root.render(<LimitsIndicator />));
  }
  const trigger = () => container.querySelector<HTMLButtonElement>("[data-limits-indicator]")!;
  const panel = () => document.body.querySelector<HTMLElement>("[data-limits-panel]");
  // Radix starts listening for outside presses one tick after opening.
  const tick = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

  it("without data: empty grey ring, no number, the panel says when limits arrive", async () => {
    await render();
    expect(trigger().dataset.limitsIndicator).toBe("empty");
    expect(trigger().getAttribute("aria-label")).toBe(i18n.t("usage.limitsIconEmpty"));
    expect(trigger().textContent).not.toContain("%");
    expect(container.querySelector("[data-limits-ring]")?.getAttribute("data-limits-ring")).toBe("empty");
    // No arc is drawn: only the track circle.
    expect(container.querySelectorAll("circle")).toHaveLength(1);

    act(() => pointer(trigger(), "pointerover"));
    expect(panel()?.textContent).toContain("Limits arrive with the first message");
    expect(panel()?.textContent).not.toContain("The other engines don't send their limits");
  });

  it("shows the highest percent of all engines and windows, coloured by its level", async () => {
    limits("claude", [
      { id: "five_hour", usedPercent: 42 },
      { id: "seven_day", usedPercent: 12 },
    ]);
    limits("codex", [{ id: "codex:codex:300", usedPercent: 76 }]);
    await render();
    expect(trigger().textContent).toBe("76%");
    expect(trigger().dataset.limitsIndicator).toBe("warn");
    expect(trigger().getAttribute("aria-label")).toBe("Plan limits: 76%");
    expect(trigger().querySelector("span")?.className).toContain("text-waiting");

    // A new event raises it to error without any fetch.
    limits("claude", [{ id: "five_hour", usedPercent: 90 }]);
    expect(trigger().textContent).toBe("90%");
    expect(trigger().dataset.limitsIndicator).toBe("full");
  });

  it("the panel lists every window per engine, a past reset as 0% 'reset at', and the closing line", async () => {
    // Noon, so "two minutes ago" stays on the same day ("reset at HH:MM", not "reset <day> HH:MM").
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 17, 12, 0, 0));
    onTestFinished(() => {
      vi.useRealTimers();
    });
    limits("claude", [
      { id: "seven_day", usedPercent: 12 },
      { id: "five_hour", usedPercent: 95, resetsAt: nowSec() - 120, status: "rejected" },
      { id: "seven_day_opus", usedPercent: 33 },
    ]);
    await render();
    act(() => pointer(trigger(), "pointerover"));
    const claude = panel()!.querySelector<HTMLElement>('[data-limits-engine="claude"]')!;
    expect(claude.textContent).toContain("Claude");
    const ids = [...claude.querySelectorAll<HTMLElement>("[data-limit-window]")].map((li) => li.dataset.limitWindow);
    expect(ids).toEqual(["five_hour", "seven_day", "seven_day_opus"]);
    const five = claude.querySelector('[data-limit-window="five_hour"]')!;
    expect(five.textContent).toContain("5-hour window");
    expect(five.textContent).toContain("0%");
    expect(five.textContent).toMatch(/reset at \d/);
    expect(five.querySelector(".text-error")).toBeNull();
    expect(claude.querySelector('[data-limit-window="seven_day_opus"]')!.textContent).toContain("Week · Opus");
    expect(panel()!.querySelector('[data-limits-engine="codex"]')).toBeNull();
    expect(panel()!.textContent).toContain("The other engines don't send their limits");
    // The reset passed: the ring shows the weekly peak, normal colour.
    expect(trigger().textContent).toBe("33%");
    expect(trigger().dataset.limitsIndicator).toBe("normal");
  });

  it("mouse: hover opens, leaving closes after a short delay, the panel keeps it open", async () => {
    limits("claude", [{ id: "five_hour", usedPercent: 10 }]);
    await render();
    vi.useFakeTimers();
    act(() => pointer(trigger(), "pointerover"));
    expect(panel()).not.toBeNull();
    // Opening on hover does not take the focus.
    expect(document.activeElement).not.toBe(panel());

    // Pointer moves from the icon onto the panel: it stays open.
    act(() => pointer(trigger(), "pointerout", panel()));
    act(() => pointer(panel()!, "pointerover", trigger()));
    act(() => vi.advanceTimersByTime(LIMITS_LEAVE_MS * 2));
    expect(panel()).not.toBeNull();

    // Pointer leaves the panel for the page: it closes after the delay.
    act(() => pointer(panel()!, "pointerout", document.body));
    act(() => vi.advanceTimersByTime(LIMITS_LEAVE_MS - 10));
    expect(panel()).not.toBeNull();
    act(() => vi.advanceTimersByTime(20));
    expect(panel()).toBeNull();
  });

  it("mouse: a click pins it open; leaving does not close it; a click outside does", async () => {
    limits("claude", [{ id: "five_hour", usedPercent: 10 }]);
    await render();
    act(() => pointer(trigger(), "pointerover"));
    act(() => trigger().click());
    expect(trigger().dataset.pinned).toBe("true");
    act(() => pointer(trigger(), "pointerout", document.body));
    await act(async () => new Promise((resolve) => setTimeout(resolve, LIMITS_LEAVE_MS + 30)));
    expect(panel()).not.toBeNull();

    await tick();
    // A real press: Radix dismisses on the click that follows a primary-button pointerdown.
    act(() => {
      outside.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
      outside.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, button: 0 }));
      outside.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 }));
    });
    await tick();
    expect(panel()).toBeNull();
    expect(trigger().dataset.pinned).toBeUndefined();
  });

  it("mouse: a second click on the icon closes the pinned panel", async () => {
    limits("claude", [{ id: "five_hour", usedPercent: 10 }]);
    await render();
    act(() => trigger().click());
    expect(panel()).not.toBeNull();
    await tick();
    act(() => trigger().click());
    expect(panel()).toBeNull();
  });

  it("keyboard: Tab to the icon and Enter pins it; Esc closes it and the focus stays on the icon", async () => {
    limits("claude", [{ id: "five_hour", usedPercent: 10 }]);
    await render();
    act(() => trigger().focus());
    expect(document.activeElement).toBe(trigger());
    // A button's Enter is its click in the browser.
    act(() => trigger().click());
    expect(panel()).not.toBeNull();
    expect(trigger().getAttribute("aria-expanded")).toBe("true");
    await tick();
    act(() => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
    });
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(trigger());
    expect(trigger().getAttribute("aria-expanded")).toBe("false");
  });
});
