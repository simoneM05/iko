import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@thock/i18n";
import { CliMenu } from "@thock/chat/components/application/ai-chat/cli-menu";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

const OPTIONS = [
  { id: "claude", label: "Claude Code", available: true },
  { id: "codex", label: "Codex", available: true },
  { id: "omp", label: "OMP", available: true },
];

const MODELS = {
  claude: [{ id: "default", label: "Default" }],
  codex: [{ id: "gpt-6-astra", label: "gpt-6-astra" }],
  omp: [{ id: "openai/gpt-5", label: "gpt-5" }],
};

const CHANNELS = {
  codex: [
    { id: "c1", label: "codex-one" },
    { id: "c2", label: "codex-two" },
  ],
};

const onOpened = vi.fn();

function Harness({ initialEngine = "claude" }: { initialEngine?: string }) {
  const [engine, setEngine] = useState(initialEngine);
  const [selectedChannels, setSelectedChannels] = useState({ codex: "c1" });
  return (
    <CliMenu
      options={OPTIONS}
      value={engine}
      onChange={setEngine}
      modelsByEngine={MODELS}
      models={{}}
      onModelChange={() => {}}
      efforts={{}}
      onEffortChange={() => {}}
      channelsByEngine={CHANNELS}
      selectedChannels={selectedChannels}
      onChannelChange={(engine, id) => {
        setSelectedChannels((channels) => ({ ...channels, [engine]: id }));
      }}
      ompServiceTier={null}
      onOmpServiceTierChange={async () => {}}
      codexServiceTier={null}
      onCodexServiceTierChange={async () => {}}
      onOpened={onOpened}
    />
  );
}

describe("CliMenu flyout switching", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    // jsdom has no matchMedia; desktop (no match) is the branch under test.
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }));
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    localStorage.clear();
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  const render = (initialEngine?: string) =>
    act(() => {
      root.render(<Harness initialEngine={initialEngine} />);
    });

  /** The flyout is the panel carrying the engine header. */
  const flyoutTitle = () =>
    [...document.querySelectorAll("span")]
      .map((span) => span.textContent ?? "")
      .find((text) => text.endsWith("Engine")) ?? null;

  /** Engine rows live in the popover's dialog; the composer chip is a button
   *  too and shares the engine's display name, so scope the lookup. */
  const engineRow = (label: string) => {
    const dialog = document.querySelector('[role="dialog"]');
    return (
      [...(dialog?.querySelectorAll("button") ?? [])].find((button) =>
        button.textContent?.trim().startsWith(label),
      ) ?? null
    );
  };

  const openMenu = async () => {
    const chip = container.querySelector<HTMLButtonElement>("button")!;
    await act(async () => {
      chip.click();
    });
  };
  /** The engine rows are one step in, behind "All models". */
  const openAll = async () => {
    await openMenu();
    await act(async () => {
      document.querySelector<HTMLElement>("[data-all-models]")!.click();
    });
  };

  it("reports the menu being opened, not being mounted", async () => {
    onOpened.mockClear();
    await render();
    expect(onOpened).not.toHaveBeenCalled();
    await openMenu();
    expect(onOpened).toHaveBeenCalledTimes(1);
  });

  const enter = async (element: Element) => {
    await act(async () => {
      element.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    });
  };
  const leave = async (element: Element) => {
    await act(async () => {
      element.dispatchEvent(new MouseEvent("mouseout", { bubbles: true }));
    });
  };
  /** Let the hover-intent timer (and then some) elapse. */
  const settleHover = async () => {
    const { promise, resolve } = Promise.withResolvers<void>();
    setTimeout(resolve, 400);
    await act(async () => {
      await promise;
    });
  };

  const click = async (element: Element) => {
    await act(async () => {
      (element as HTMLElement).click();
    });
  };

  it("the bottom trigger hint keeps the full model name and the distinct model ID", async () => {
    act(() => root.render(
      <CliMenu
        options={OPTIONS} value="claude" onChange={() => {}}
        modelsByEngine={{ claude: [{ id: "relay/deepseek-v4.1-flash", label: "deepseek-v4.1-flash" }] }}
        models={{ claude: "relay/deepseek-v4.1-flash" }} onModelChange={() => {}}
        efforts={{}} onEffortChange={() => {}}
        ompServiceTier={null} onOmpServiceTierChange={async () => {}}
        codexServiceTier={null} onCodexServiceTierChange={async () => {}}
      />,
    ));
    const chip = container.querySelector("button")!;
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
      chip.focus();
    });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 600)); });
    const tooltip = document.querySelector('[role="tooltip"]');
    expect(tooltip?.textContent).toContain("Claude Code / deepseek-v4.1-flash");
    expect(tooltip?.textContent).toContain("relay/deepseek-v4.1-flash");
  });

  it("clears the model search after closing by clicking outside the menu", async () => {
    render();
    await openAll();
    const search = () =>
      document.querySelector<HTMLInputElement>('[data-engine-flyout] input:not([type="range"])')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search(), "gpt");
      search().dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(search().value).toBe("gpt");
    // An outside click goes through close(), not onOpenChange.
    await act(async () => {
      document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    });
    expect(document.querySelector("[data-engine-flyout]")).toBeNull();
    await openAll();
    expect(search().value).toBe("");
  });

  it("switching the Codex channel keeps the panel and returns focus to the channel button", async () => {
    render("codex");
    await openAll();
    await click(engineRow("Codex")!);
    const trigger = document.querySelector<HTMLButtonElement>(
      "[data-engine-flyout] button[aria-expanded]",
    )!;
    await click(trigger);
    const list = document.getElementById(trigger.getAttribute("aria-controls")!)!;
    const row = [...list.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find(
      (button) => button.textContent?.trim() === "codex-two",
    )!;

    // A real pointer/keyboard activation focuses the row before selecting it.
    // A bare .click() misses the focus loss when the dropdown unmounts it.
    await act(async () => {
      row.focus();
      row.click();
    });

    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(trigger.textContent).toContain("codex-two");
    expect(document.activeElement).toBe(trigger);
    expect(flyoutTitle()).toBe("Codex CLI Engine");
    expect(engineRow("Codex")?.getAttribute("aria-pressed")).toBe("true");
  });

  it("a pointer sweeping across an engine row does not switch", async () => {
    render();
    await openAll();
    await click(engineRow("Codex")!);
    expect(flyoutTitle()).toBe("Codex CLI Engine");

    // A pointer crossing Claude's row on its way into the panel leaves
    // before the hover-intent delay, so the panel must stay put.
    await enter(engineRow("Claude")!);
    await leave(engineRow("Claude")!);
    await settleHover();
    expect(flyoutTitle()).toBe("Codex CLI Engine");
  });

  it("hovering and dwelling opens that engine's panel", async () => {
    render();
    await openAll();
    await click(engineRow("Codex")!);
    expect(flyoutTitle()).toBe("Codex CLI Engine");

    // Dwelling on a row past the intent delay pre-opens its flyout.
    await enter(engineRow("Claude")!);
    await settleHover();
    expect(flyoutTitle()).toBe("Claude Code Engine");
  });

  it("hovering does not switch panels while typing in the panel search box", async () => {
    render();
    await openAll();
    await click(engineRow("Codex")!);
    expect(flyoutTitle()).toBe("Codex CLI Engine");

    // While the user is typing in the panel's search field, a dwelling
    // hover must not yank the panel away; the click path still works.
    const search = document.querySelector<HTMLInputElement>(
      "[data-engine-flyout] input",
    )!;
    await act(async () => {
      search.focus();
    });
    await enter(engineRow("Claude")!);
    await settleHover();
    expect(flyoutTitle()).toBe("Codex CLI Engine");
  });

  it("clicking an engine row switches the panel", async () => {
    render();
    await openAll();
    await click(engineRow("Codex")!);
    expect(flyoutTitle()).toBe("Codex CLI Engine");

    await click(engineRow("Claude")!);
    expect(flyoutTitle()).toBe("Claude Code Engine");
  });

  const short = () =>
    [...document.querySelectorAll<HTMLElement>('[data-glass-panel] [role="radio"]')].map((row) => ({
      row,
      label: row.textContent,
      checked: row.getAttribute("aria-checked") === "true",
    }));

  it("the chip shows the model alone; engine and effort stay in its name", () => {
    render();
    const chip = container.querySelector("button")!;
    expect(chip.textContent).toBe("Claude Code"); // no model chosen: the engine
    act(() => root.render(
      <CliMenu
        options={OPTIONS} value="codex" onChange={() => {}}
        modelsByEngine={MODELS} models={{ codex: "gpt-6-astra" }} onModelChange={() => {}}
        efforts={{ codex: "high" }} onEffortChange={() => {}}
        ompServiceTier={null} onOmpServiceTierChange={async () => {}}
        codexServiceTier="priority" onCodexServiceTierChange={async () => {}}
      />,
    ));
    expect(container.querySelector("button")!.textContent).toBe("gpt-6-astra");
    expect(container.querySelector("button")!.getAttribute("aria-label")).toBe("Codex CLI / gpt-6-astra · high · Fast");
  });

  function Picker({ onPick, onEffort }: { onPick: (engine: string, id: string) => void; onEffort?: (level: string) => void }) {
    const [engine, setEngine] = useState("claude");
    const [models, setModels] = useState<Record<string, string>>({ claude: "default", codex: "gpt-6-astra", omp: "openai/gpt-5" });
    return (
      <CliMenu
        options={OPTIONS} value={engine} onChange={setEngine}
        modelsByEngine={MODELS} models={models}
        onModelChange={(e, id) => { setModels((m) => ({ ...m, [e]: id })); onPick(e, id); }}
        efforts={{}} onEffortChange={(_, level) => onEffort?.(level)}
        ompServiceTier={null} onOmpServiceTierChange={async () => {}}
        codexServiceTier={null} onCodexServiceTierChange={async () => {}}
      />
    );
  }

  it("opens on the short list; a pick there switches engine and closes the menu", async () => {
    act(() => root.render(<Picker onPick={() => {}} />));
    await openMenu();
    expect(short().map((r) => [r.label, r.checked])).toEqual([["Default", true], ["gpt-6-astra", false], ["gpt-5", false]]);
    await click(short()[1].row);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(container.querySelector("button")!.textContent).toBe("gpt-6-astra");
    // Same order when it opens again: only the check moved.
    await openMenu();
    expect(short().map((r) => [r.label, r.checked])).toEqual([["Default", false], ["gpt-6-astra", true], ["gpt-5", false]]);
  });

  it("the effort is beside the list and does not close it", async () => {
    const onEffort = vi.fn();
    act(() => root.render(<Picker onPick={() => {}} onEffort={onEffort} />));
    await openMenu();
    expect(document.querySelector("[data-glass-side]")).toBeNull();
    await click(document.querySelector("[data-effort-row]")!);
    const levels = [...document.querySelectorAll<HTMLElement>('[data-glass-side] [role="radio"]')];
    expect(levels.map((l) => l.textContent)).toContain("high");
    await click(levels.find((l) => l.textContent === "high")!);
    expect(onEffort).toHaveBeenCalledWith("high");
    expect(document.querySelector("[data-glass-side]")).not.toBeNull();
  });

  it("the way back from all the models leads to the short list", async () => {
    render();
    await openAll();
    expect(document.querySelector("[data-engine-flyout]")).not.toBeNull();
    await click(document.querySelector("[data-models-back]")!);
    expect(document.querySelector("[data-engine-flyout]")).toBeNull();
    expect(short().length).toBeGreaterThan(0);
  });
});
