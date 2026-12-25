import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import i18n from "@thock/i18n";
import { LimitsMenu } from "@thock/chat/components/application/ai-chat/limits-menu";
import { useUsageLimitsStore } from "@thock/chat/features/chat/usage-limits";
import { resetUiPrefsCache, setUiPref } from "@thock/ui/kit/ui-prefs";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("LimitsMenu", () => {
  let container: HTMLDivElement;
  let root: Root;
  const trigger = () => container.querySelector<HTMLButtonElement>("[data-limits-meter]")!;
  const panel = () => document.querySelector<HTMLElement>("[data-glass-panel]")!;
  const entry = (engine: string) => panel().querySelector<HTMLElement>(`[data-limits-engine=${engine}]`);
  const limits = (week = 58) => {
    const later = Date.now() / 1000 + 2.4 * 3600;
    useUsageLimitsStore.setState({
      byEngine: {
        claude: {
          engine: "claude",
          receivedAt: Date.now(),
          windows: [
            { id: "five_hour", usedPercent: 34, resetsAt: later },
            { id: "seven_day", usedPercent: week, resetsAt: later + 90 * 3600 },
          ],
        },
        codex: { engine: "codex", receivedAt: Date.now(), windows: [{ id: "codex:codex:300", usedPercent: 12, resetsAt: later }] },
      },
    });
  };
  const open = async (engine: string) => {
    await act(async () => root.render(<LimitsMenu engine={engine} />));
    await act(async () => trigger().click());
  };

  beforeEach(async () => {
    await i18n.changeLanguage("en");
    localStorage.clear();
    resetUiPrefsCache();
    useUsageLimitsStore.setState({ byEngine: {} });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it("is there before the first message, with a dash and the reason", async () => {
    await open("claude");
    expect(panel().textContent).toContain("5-hour limit");
    expect(panel().textContent).toContain("—");
    expect(panel().textContent).toContain("Appears after the first message");
  });

  it("does not promise figures an engine never sends", async () => {
    await open("grok");
    expect(panel().textContent).toContain("does not send its limits");
  });

  it("shows what is used of the 5 hours, one engine at a time", async () => {
    limits();
    await open("claude");
    expect(trigger().getAttribute("aria-label")).toBe("Plan limits: 34% used");
    const shown = () => panel().querySelector<HTMLElement>("[data-limits-shown]")!;
    expect(shown().textContent).toContain("34%");
    expect(shown().textContent).toMatch(/resets in 2 h 2\d min/);
    await act(async () => entry("codex")!.click());
    expect(shown().dataset.limitsShown).toBe("codex");
    expect(shown().textContent).toContain("12%");
  });

  it("names a week that ran out while the 5 hours still have room", async () => {
    limits(100);
    await open("claude");
    expect(trigger().querySelector("[data-limit-ring]")!.getAttribute("data-limit-ring")).toBe("out");
    expect(trigger().getAttribute("aria-label")).toContain("Week used up");
    expect(panel().querySelector("[data-limits-window=seven_day]")!.textContent).toMatch(/^Week.*used up/);
  });

  it("always shows the week too, with room left, in both looks", async () => {
    limits(41);
    await open("claude");
    const week = () => panel().querySelector("[data-limits-window=seven_day]")!.textContent;
    expect(week()).toMatch(/^Week41%.*\d\d:\d\d/);
    await act(async () => setUiPref("limitsStyle", "numbers"));
    expect(week()).toMatch(/^Week41%.*\d\d:\d\d/);
    // An engine without a week invents none.
    expect(entry("codex")!.querySelector("[data-limits-window]")).toBeNull();
  });

  it("lists every engine as figures when that is the choice", async () => {
    limits();
    setUiPref("limitsStyle", "numbers");
    await open("codex");
    expect(panel().textContent).toContain("resets at");
    expect(entry("claude")!.textContent).toContain("34%");
    expect(entry("codex")!.textContent).toMatch(/12%.*\d\d:\d\d/);
    expect(panel().querySelector("[data-limits-shown]")).toBeNull();
  });
});
