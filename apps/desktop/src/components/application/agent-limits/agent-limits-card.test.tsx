import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AgentLimitsCard, type AgentLimitsCardProps } from "@thock/chat/components/application/agent-limits/agent-limits-card";

const actEnvironment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
actEnvironment.IS_REACT_ACT_ENVIRONMENT = true;

const baseText: AgentLimitsCardProps["text"] = {
  contextWindow: "Context window",
  freeSpace: "Free",
  planUsageLimits: "Plan usage limits",
  managePlan: "Manage plan",
  compactContext: "Compact",
  compactContextTooltip: "Send /compact to the session to condense the history context",
  compacting: "Compacting…",
  refreshUsage: "Refresh",
  autoCompactThreshold: "Auto-compact threshold",
  autoCompactEnable: "Enable auto-compact",
  autoCompactDisable: "Disable auto-compact",
  autoCompactNoSession: "Available after creating or opening a session; the threshold is saved per session",
  refreshUsageTooltip: "Fetch the current session's latest context usage again",
  refreshing: "Refreshing…",
};

describe("AgentLimitsCard", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  async function renderCard(props: Partial<AgentLimitsCardProps> = {}) {
    await act(async () => {
      root.render(
        <AgentLimitsCard
          context={{
            max: 200_000,
            segments: [
              { label: "Input", tokens: 50_000 },
              { label: "Output", tokens: 10_000 },
            ],
          }}
          text={baseText}
          {...props}
        />,
      );
    });
  }

  it("renders compact and refresh action buttons when callbacks provided", async () => {
    const onCompact = vi.fn();
    const onRefresh = vi.fn();

    await renderCard({ onCompact, onRefresh, canCompact: true });

    const compactBtn = container.querySelector<HTMLButtonElement>("[data-testid='compact-context-btn']");
    const refreshBtn = container.querySelector<HTMLButtonElement>("[data-testid='refresh-usage-btn']");

    expect(compactBtn).not.toBeNull();
    expect(refreshBtn).not.toBeNull();
    expect(compactBtn?.textContent).toContain("Compact");
    expect(refreshBtn?.textContent).toContain("Refresh");

    await act(async () => {
      compactBtn?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      refreshBtn?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(onCompact).toHaveBeenCalledTimes(1);
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it("renders a percentage threshold input and an icon-only toggle", async () => {
    const onEnabledChange = vi.fn();
    const onThresholdChange = vi.fn();

    await renderCard({
      autoCompact: {
        enabled: false,
        threshold: 80,
        onEnabledChange,
        onThresholdChange,
      },
    });

    const input = container.querySelector<HTMLInputElement>("[data-testid='auto-compact-threshold']");
    const toggle = container.querySelector<HTMLButtonElement>("[data-testid='auto-compact-toggle']");
    expect(input?.value).toBe("80");
    expect(input?.getAttribute("aria-label")).toBe("Auto-compact threshold");
    expect(container.textContent).toContain("%");
    expect(toggle?.textContent).toBe("");
    expect(toggle?.getAttribute("aria-pressed")).toBe("false");

    await act(async () => {
      input!.focus();
      input!.value = "95";
      input!.blur();
      toggle!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(onThresholdChange).toHaveBeenCalledWith(95);
    expect(onEnabledChange).toHaveBeenCalledWith(true);
  });

  it("clamps threshold values to one through one hundred on blur", async () => {
    const onThresholdChange = vi.fn();
    await renderCard({
      autoCompact: {
        enabled: true,
        threshold: 80,
        onEnabledChange: vi.fn(),
        onThresholdChange,
      },
    });

    const input = container.querySelector<HTMLInputElement>("[data-testid='auto-compact-threshold']")!;
    await act(async () => {
      input.focus();
      input.value = "150";
      input.blur();
    });
    expect(onThresholdChange).toHaveBeenCalledWith(100);
  });

  it("keeps the auto-compact controls visible but inert without a session", async () => {
    await renderCard({
      autoCompact: {
        enabled: false,
        threshold: 80,
        disabled: true,
        onEnabledChange: vi.fn(),
        onThresholdChange: vi.fn(),
      },
    });

    const input = container.querySelector<HTMLInputElement>("[data-testid='auto-compact-threshold']");
    const toggle = container.querySelector<HTMLButtonElement>("[data-testid='auto-compact-toggle']");
    expect(input).not.toBeNull();
    expect(toggle).not.toBeNull();
    expect(input?.disabled).toBe(true);
    expect(toggle?.getAttribute("aria-disabled")).toBe("true");
    expect(input?.value).toBe("80");
    // The hint rides the app tooltip (react-aria), never a native title: inside
    // the context popover a native title is painted under the overlay layer.
    expect(toggle?.getAttribute("title")).toBeNull();
    expect(toggle?.getAttribute("aria-label")).toBe("Enable auto-compact");

    // Keyboard focus opens the themed tooltip with the no-session hint.
    await act(async () => {
      toggle!.focus();
      const { promise, resolve } = Promise.withResolvers<void>();
      setTimeout(resolve, 50);
      await promise;
    });
    const tip = document.querySelector("[role='tooltip']");
    expect(tip?.textContent ?? "").toContain("creating or opening a session");
  });

  it("renders a one-million-token window as 1M", async () => {
    await renderCard({ context: { max: 1_000_000, segments: [{ label: "Input", tokens: 90_000 }] } });
    expect(container.textContent).toContain("90k / 1M (9%)");
    expect(container.textContent).toContain("Free910k91.0%");
  });

  it("disables compact button when compacting is true or canCompact is false", async () => {
    const onCompact = vi.fn();

    await renderCard({ onCompact, canCompact: false });
    let compactBtn = container.querySelector<HTMLButtonElement>("[data-testid='compact-context-btn']");
    expect(compactBtn?.getAttribute("aria-disabled")).toBe("true");
    await act(async () => {
      compactBtn?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onCompact).not.toHaveBeenCalled();

    await renderCard({ onCompact, canCompact: true, compacting: true });
    compactBtn = container.querySelector<HTMLButtonElement>("[data-testid='compact-context-btn']");
    expect(compactBtn?.getAttribute("aria-disabled")).toBe("true");
    expect(compactBtn?.textContent).toContain("Compacting…");
  });

  it("shows spinning state on refresh button when refreshing is true", async () => {
    const onRefresh = vi.fn();

    await renderCard({ onRefresh, refreshing: true });
    const refreshBtn = container.querySelector<HTMLButtonElement>("[data-testid='refresh-usage-btn']");
    expect(refreshBtn?.getAttribute("aria-disabled")).toBe("true");
    expect(refreshBtn?.textContent).toContain("Refreshing…");
    expect(refreshBtn?.querySelector(".animate-refresh-spin")).not.toBeNull();
  });
});
