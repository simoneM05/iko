import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@thock/i18n";
import { CliMenu, type EffortLevel } from "@thock/chat/components/application/ai-chat/cli-menu";
import { resetUiPrefsCache, setUiPref } from "@thock/ui/kit/ui-prefs";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OPTIONS = [
  { id: "claude", label: "Claude Code", available: true },
  { id: "codex", label: "Codex", available: true },
  { id: "minimax", label: "MiniMax", available: true },
];
const MODELS = {
  claude: [{ id: "opus", label: "Opus 5.6" }, { id: "relay/sonnet", label: "Sonnet 5.6" }],
  codex: [{ id: "sol", label: "GPT-5.6 Sol" }],
  minimax: [{ id: "m3", label: "M3" }],
};
const CHANNELS = { codex: [{ id: "c1", label: "one" }, { id: "c2", label: "two" }] };

const calls: string[] = [];
const onOpened = vi.fn();
const onTier = vi.fn(async () => {});

function Harness({ start = "claude" }: { start?: string }) {
  const [engine, setEngine] = useState(start);
  const [models, setModels] = useState<Record<string, string>>({ claude: "opus", codex: "sol", minimax: "m3" });
  const [efforts, setEfforts] = useState<Record<string, EffortLevel>>({ claude: "high" });
  return (
    <CliMenu
      options={OPTIONS}
      value={engine}
      onChange={(id) => { calls.push(`engine ${id}`); setEngine(id); }}
      modelsByEngine={MODELS}
      models={models}
      onModelChange={(e, id) => { calls.push(`model ${e}/${id}`); setModels((m) => ({ ...m, [e]: id })); }}
      efforts={efforts}
      onEffortChange={(e, level) => { calls.push(`effort ${e}/${level}`); setEfforts((all) => ({ ...all, [e]: level })); }}
      channelsByEngine={CHANNELS}
      selectedChannels={{ codex: "c1" }}
      onChannelChange={(e, id) => calls.push(`channel ${e}/${id}`)}
      ompServiceTier={null}
      onOmpServiceTierChange={async () => {}}
      codexServiceTier="priority"
      onCodexServiceTierChange={onTier}
      onOpened={onOpened}
    />
  );
}

describe("CliMenu", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    resetUiPrefsCache();
    calls.length = 0;
    vi.clearAllMocks();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  const render = (start?: string) => act(() => root.render(<Harness start={start} />));
  const model = () => container.querySelector<HTMLButtonElement>("[data-model-trigger]")!;
  const effort = () => container.querySelector<HTMLButtonElement>("[data-effort-trigger]");
  const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
  const click = async (element: Element) => {
    await act(async () => (element as HTMLElement).click());
  };
  const press = async (key: string) => {
    await act(async () => {
      document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    });
  };
  const row = (engine: string, id: string) =>
    dialog()!.querySelector(`[data-engine="${engine}"] [data-model="${id}"]`)!;

  it("shows the model, its mark, or both, as set in the settings", () => {
    render();
    expect(model().textContent).toBe("Opus 5.6");
    expect(model().querySelector("img, svg")).not.toBeNull();
    expect(model().getAttribute("aria-label")).toBe("Claude Code / Opus 5.6");
    act(() => setUiPref("modelLabel", "name"));
    expect(model().querySelector("img, svg")).toBeNull();
    act(() => setUiPref("modelLabel", "icon"));
    expect(model().textContent).toBe("");
    expect(model().querySelector("img, svg")).not.toBeNull();
    expect(model().getAttribute("aria-label")).toBe("Claude Code / Opus 5.6");
  });

  it("the tooltip of the button adds the model id when it says more", async () => {
    render();
    await click(model());
    await click(row("claude", "relay/sonnet"));
    await press("Escape");
    act(() => model().blur());
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
      model().focus();
    });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 600)); });
    const tooltip = document.querySelector('[role="tooltip"]');
    expect(tooltip?.textContent).toContain("Claude Code / Sonnet 5.6");
    expect(tooltip?.textContent).toContain("relay/sonnet");
  });

  it("reports the menu being opened, not being mounted", async () => {
    render();
    expect(onOpened).not.toHaveBeenCalled();
    await click(model());
    expect(onOpened).toHaveBeenCalledTimes(1);
  });

  it("the search has the focus, Escape closes and gives it back to the button", async () => {
    render();
    act(() => model().focus());
    await click(model());
    expect(document.activeElement).toBe(dialog()!.querySelector("input"));
    await press("Escape");
    expect(dialog()).toBeNull();
    // Radix hands the focus back on a timer, after the panel is gone.
    await vi.waitFor(() => expect(document.activeElement).toBe(model()));
  });

  it("switches the engine before the model, and stays open on it", async () => {
    render();
    await click(model());
    await click(dialog()!.querySelector('[data-engine="codex"] [data-engine-row]')!);
    expect(calls).toEqual([]);
    await click(row("codex", "sol"));
    expect(calls).toEqual(["engine codex", "model codex/sol"]);
    expect(model().textContent).toBe("GPT-5.6 Sol");
    expect(row("codex", "sol").getAttribute("aria-checked")).toBe("true");
    // The model already in use is not picked again.
    await click(row("codex", "sol"));
    expect(calls).toHaveLength(2);
  });

  it("a channel of another engine switches to that engine", async () => {
    render();
    await click(model());
    await click(dialog()!.querySelector('[data-engine="codex"] [data-engine-row]')!);
    await click(dialog()!.querySelector("[data-channel-toggle]")!);
    await click([...dialog()!.querySelectorAll('[role="radio"]')].find((r) => r.textContent === "two")!);
    expect(calls).toEqual(["channel codex/c2", "engine codex"]);
  });

  it("the effort has its own button and ruler", async () => {
    render();
    expect(effort()!.getAttribute("aria-label")).toBe("Effort: high");
    await click(effort()!);
    const slider = dialog()!.querySelector<HTMLElement>('[role="slider"]')!;
    expect(document.activeElement).toBe(slider);
    await press("ArrowRight");
    expect(calls).toEqual(["effort claude/xhigh"]);
    expect(effort()!.getAttribute("aria-label")).toBe("Effort: xhigh");
    // No speed tier for Claude.
    expect(dialog()!.querySelector("[aria-pressed]")).toBeNull();
  });

  it("no effort button when there is nothing to choose", () => {
    render("minimax");
    expect(effort()).toBeNull();
  });

  it("the speed tier of Codex is in the effort panel", async () => {
    render("codex");
    expect(effort()!.getAttribute("aria-label")).toBe("Effort: medium · Fast");
    await click(effort()!);
    const fast = dialog()!.querySelector("[aria-pressed]")!;
    expect(fast.getAttribute("aria-pressed")).toBe("true");
    await click(fast);
    expect(onTier).toHaveBeenCalledWith("default");
  });
});
