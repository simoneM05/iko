import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@thock/i18n";
import { ModelPanel } from "@thock/chat/components/application/ai-chat/engine-model-panel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OPTIONS = [
  { id: "claude", label: "Claude Code" },
  { id: "codex", label: "Codex" },
  { id: "omp", label: "OMP" },
];
const MODELS = {
  claude: [{ id: "opus", label: "Opus 5.6" }, { id: "sonnet", label: "Sonnet 5.6" }],
  codex: [{ id: "sol", label: "GPT-5.6 Sol" }],
  omp: [
    { id: "wang/opus", label: "Opus 5.6", provider: "Wang Relay" },
    { id: "router/gpt", label: "GPT-5.6", provider: "router" },
  ],
};
/** A machine with a dozen relays. */
const CHANNELS = Array.from({ length: 11 }, (_, i) => ({ id: `p${i + 1}`, label: `provider-${i + 1}` }));

type Props = Parameters<typeof ModelPanel>[0];

describe("ModelPanel", () => {
  let container: HTMLDivElement;
  let root: Root;
  const onPickModel = vi.fn();
  const onPickEngine = vi.fn();
  const onPickChannel = vi.fn();
  const onClose = vi.fn();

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

  const render = (props: Partial<Props> = {}) =>
    act(() => {
      root.render(
        <ModelPanel
          options={OPTIONS}
          value="claude"
          modelsByEngine={MODELS}
          models={{ claude: "sonnet", codex: "sol" }}
          onPickModel={onPickModel}
          onPickEngine={onPickEngine}
          onPickChannel={onPickChannel}
          onClose={onClose}
          {...props}
        />,
      );
    });

  const field = () => container.querySelector("input")!;
  const type = (value: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(), value);
      field().dispatchEvent(new Event("input", { bubbles: true }));
    });
  const press = (key: string) => {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
    act(() => void document.activeElement!.dispatchEvent(event));
    return event;
  };
  const group = (id: string) => container.querySelector<HTMLElement>(`[data-engine="${id}"]`);
  const header = (id: string) => group(id)!.querySelector<HTMLElement>("[data-engine-row]")!;
  const click = (element: Element) => act(() => (element as HTMLElement).click());
  /** Rows that can be seen, by engine. */
  const shown = () =>
    [...container.querySelectorAll('[data-fold="open"] [data-model]')].map(
      (row) => `${row.closest<HTMLElement>("[data-engine]")!.dataset.engine}/${row.getAttribute("data-model")}`,
    );
  const channelToggle = () => container.querySelector<HTMLElement>("[data-channel-toggle]")!;
  const channelRows = () =>
    [...container.querySelectorAll<HTMLElement>(`[role="radiogroup"][aria-label="${i18n.t("chat.channelPicker")}"] [role="radio"]`)];

  it("opens on the engine in use, in catalog order, with a check on its model", () => {
    render();
    expect(shown()).toEqual(["claude/opus", "claude/sonnet"]);
    const checked = [...container.querySelectorAll('[aria-checked="true"]')];
    expect(checked.map((row) => row.textContent)).toEqual(["Sonnet 5.6"]);
  });

  it("opens one group at a time; the engine in use then shows its model on the header", () => {
    render();
    click(header("codex"));
    expect(shown()).toEqual(["codex/sol"]);
    expect(header("claude").textContent).toContain("Sonnet 5.6");
    expect(onPickModel).not.toHaveBeenCalled();
    expect(onPickEngine).not.toHaveBeenCalled();
    click(header("codex"));
    expect(shown()).toEqual([]);
  });

  it("a click picks and leaves the panel open", () => {
    render();
    click(header("codex"));
    click(group("codex")!.querySelector("[data-model]")!);
    expect(onPickModel).toHaveBeenCalledWith("codex", "sol");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("searches every engine by model, provider and engine name", () => {
    render();
    type("opus");
    expect(shown()).toEqual(["claude/opus", "omp/wang/opus"]);
    expect(group("codex")).toBeNull();
    type("wang");
    expect(shown()).toEqual(["omp/wang/opus"]);
    // Down to one relay, the rows still say which.
    expect(group("omp")!.querySelector("[data-section-title]")!.textContent).toBe("Wang Relay");
    type("codex");
    expect(shown()).toEqual(["codex/sol"]);
    type("nothing like it");
    expect(shown()).toEqual([]);
    expect(container.textContent).toContain(i18n.t("chat.noMatchingModels"));
  });

  it("Escape clears the search and goes no further; without one it is left to the popover", () => {
    render();
    act(() => field().focus());
    type("opus");
    const outer = vi.fn();
    document.addEventListener("keydown", outer, true);
    press("Escape");
    expect(field().value).toBe("");
    expect(outer).not.toHaveBeenCalled();
    press("Escape");
    expect(outer).toHaveBeenCalledTimes(1);
    document.removeEventListener("keydown", outer, true);
  });

  it("walks with the arrows, from the field to the model in use and back", () => {
    render();
    act(() => field().focus());
    press("ArrowDown");
    expect(document.activeElement!.textContent).toBe("Sonnet 5.6");
    press("ArrowDown");
    expect(document.activeElement).toBe(header("codex"));
    press("ArrowRight");
    expect(shown()).toEqual(["codex/sol"]);
    press("ArrowDown");
    expect(document.activeElement!.getAttribute("data-model")).toBe("sol");
    press("Home");
    expect(document.activeElement).toBe(header("claude"));
    press("ArrowUp");
    expect(document.activeElement).toBe(field());
    press("ArrowUp");
    expect(document.activeElement).toBe(header("omp"));
    press("x");
    expect(document.activeElement).toBe(field());
  });

  it("Enter picks and closes: the first result from the field, or the row in focus", () => {
    render();
    act(() => field().focus());
    press("Enter");
    expect(onClose).not.toHaveBeenCalled();
    type("sol");
    press("Enter");
    expect(onPickModel).toHaveBeenLastCalledWith("codex", "sol");
    expect(onClose).toHaveBeenCalledTimes(1);
    type("");
    press("ArrowDown");
    press("Enter");
    expect(onPickModel).toHaveBeenLastCalledWith("claude", "sonnet");
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("the engines a started conversation cannot use say why and pick nothing", () => {
    render({
      options: OPTIONS.map((o) => (o.id === "claude" ? o : { ...o, disabled: true, disabledReason: "stays with Claude" })),
      channelsByEngine: { codex: CHANNELS },
    });
    expect(header("codex").title).toBe("stays with Claude");
    click(header("codex"));
    expect(shown()).toEqual(["claude/opus", "claude/sonnet"]);
    // Found by the search, still not to be picked, by click or by Enter.
    type("sol");
    click(group("codex")!.querySelector("[data-model]")!);
    act(() => field().focus());
    press("Enter");
    type("provider-9");
    click(channelRows()[0]);
    expect(onPickModel).not.toHaveBeenCalled();
    expect(onPickChannel).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("an engine without a catalog is picked by its name, once its list is not on the way", () => {
    render({ modelsByEngine: { claude: MODELS.claude }, loadingEngines: ["omp"] });
    click(header("omp"));
    expect(onPickEngine).not.toHaveBeenCalled();
    expect(group("omp")!.textContent).toContain(i18n.t("chat.modelsLoading"));
    click(header("codex"));
    expect(onPickEngine).toHaveBeenCalledWith("codex");
  });

  it("titles the sections only when the catalog mixes providers, the enterprise one last", () => {
    const titles = () => [...container.querySelectorAll('[data-fold="open"] [data-section-title]')].map((el) => el.textContent);
    render({
      options: [{ id: "codebuddy", label: "CodeBuddy" }],
      value: "codebuddy",
      models: { codebuddy: "custom:glm" },
      modelsByEngine: {
        codebuddy: [
          { id: "custom:glm", label: "GLM", provider: "enterprise" },
          { id: "hy4", label: "Hunyuan 4", provider: "hunyuan" },
        ],
      },
    });
    expect(titles()).toEqual(["hunyuan", i18n.t("chat.modelGroupEnterprise")]);
    type(i18n.t("chat.modelGroupEnterprise"));
    expect(shown()).toEqual(["codebuddy/custom:glm"]);
    type("");
    render({ modelsByEngine: { claude: MODELS.claude.map((m) => ({ ...m, provider: "anthropic" })) } });
    expect(titles()).toEqual([]);
  });

  it("shows long names whole", () => {
    render();
    expect(container.querySelector("[data-model] .truncate")).toBeNull();
  });

  describe("channels", () => {
    const props = { channelsByEngine: { claude: CHANNELS, codex: [] }, selectedChannels: { claude: "p2" } };

    it("one row with the current one, until it is opened", () => {
      render(props);
      expect(channelToggle().textContent).toContain("provider-2");
      expect(channelRows()).toEqual([]);
      click(channelToggle());
      expect(channelRows()).toHaveLength(CHANNELS.length);
    });

    it("a pick closes the list and leaves the focus in the panel", () => {
      render(props);
      click(channelToggle());
      const row = channelRows().find((r) => r.textContent === "provider-9")!;
      act(() => {
        row.focus();
        row.click();
      });
      expect(onPickChannel).toHaveBeenCalledWith("claude", "p9");
      expect(channelRows()).toEqual([]);
      expect(document.activeElement).toBe(channelToggle());
    });

    it("the search finds them by name", () => {
      render(props);
      type("provider-9");
      expect(channelRows().map((r) => r.textContent)).toEqual(["provider-9"]);
      expect(shown()).toEqual([]);
    });

    it("no row for an engine without channels", () => {
      render(props);
      click(header("codex"));
      expect(group("codex")!.querySelector("[data-channel-toggle]")).toBeNull();
    });
  });
});
