import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CliConfig, EngineCatalog, EngineInfo, ProviderSection } from "@thock/ipc";
import { ipc } from "@thock/ipc";
import "@thock/i18n";
import { useEngineModels, type EngineModelsState } from "@thock/chat/features/chat/components/use-engine-models";

vi.mock("@thock/ipc", () => ({
  ipc: {
    getCliConfig: vi.fn(async () => ({})),
    getAppSettings: vi.fn(async () => ({})),
    listEngineModels: vi.fn(async () => ({ models: [], authoritative: false })),
  },
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const ENGINE = { id: "omp", enabled: true, available: true } as EngineInfo;
// Module-level stable reference, shaped like the engines the app's zustand store
// provides. Probe records live in a ref, so array identity churn no longer
// triggers repeated probes (see the probe effect in use-engine-models).
const ENGINES = [ENGINE];

let container: HTMLDivElement;
let root: Root;
// The engines for the current render (stable reference by default; probe tests swap it as needed).
let engines: EngineInfo[] = ENGINES;
let latest: EngineModelsState;

const engineInfo = (id: string, available: boolean, enabled = true): EngineInfo => ({
  id,
  available,
  enabled,
  supportsImages: false,
  permissions: [],
});

const noopPin = async () => {};

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  engines = ENGINES;
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.mocked(ipc.listEngineModels).mockReset();
});

function Harness({
  models,
  pinModels,
  providers = {},
}: {
  models: Record<string, string>;
  pinModels: (updates: Record<string, string>, persist?: boolean) => Promise<void>;
  /** Session-resolved channel per engine (what the picker refreshes on). */
  providers?: Record<string, string>;
}) {
  latest = useEngineModels(engines, models, pinModels, providers);
  return null;
}

async function render(props: Parameters<typeof Harness>[0]) {
  await act(async () => {
    root.render(<Harness {...props} />);
    // Let the probe promise resolve and the follow-up effect after the catalog enters the store run.
    await Promise.resolve();
    await Promise.resolve();
  });
}

/** Let queued promise callbacks and the re-renders after them all settle: a runaway
 *  probe loop would fire hundreds or thousands of calls within this window. */
const settle = () =>
  act(async () => {
    const { promise, resolve } = Promise.withResolvers<void>();
    setTimeout(resolve, 80);
    await promise;
  });

/** Render entry point for probe tests: engines can be swapped; waits for the window to settle after rendering. */
async function show(next: EngineInfo[] | null, providers?: Record<string, string>) {
  if (next) engines = next;
  await render({ models: {}, pinModels: noopPin, providers });
  await settle();
}

describe("useEngineModels channel models", () => {
  const EMPTY_SECTION: ProviderSection = { providers: {}, current: null };
  const cliConfigWith = (claude: ProviderSection): CliConfig => ({
    claude,
    kimi: EMPTY_SECTION,
    grok: EMPTY_SECTION,
    codex: EMPTY_SECTION,
    pi: EMPTY_SECTION,
    omp: EMPTY_SECTION,
    dsh: EMPTY_SECTION,
    agy: EMPTY_SECTION,
    opencode: EMPTY_SECTION,
    qoder: EMPTY_SECTION,
    "qoder-cn": EMPTY_SECTION,
    minimax: EMPTY_SECTION,
    codebuddy: EMPTY_SECTION,
    local: EMPTY_SECTION,
  });

  it("after switching provider, alias rows point at the models that provider maps", async () => {
    // Reported issue: after selecting provider ss2a the model list still showed rows
    // parsed from the official settings.json (the backend catalog only knows the
    // CLI's own config). The provider's own ANTHROPIC_DEFAULT_*_MODEL is the id this
    // choice actually runs, so switching provider must switch the alias rows too.
    vi.mocked(ipc.getCliConfig).mockResolvedValue(
      cliConfigWith({
        current: "c1",
        providers: {
          c1: {
            name: "one",
            settingsConfig: { env: { ANTHROPIC_DEFAULT_OPUS_MODEL: "one-opus" } },
          },
          c2: {
            name: "two",
            settingsConfig: { env: { ANTHROPIC_DEFAULT_OPUS_MODEL: "two-opus" } },
          },
        },
      }),
    );
    vi.mocked(ipc.listEngineModels).mockResolvedValue({
      models: [
        { id: "default", name: "Default", description: "Use the default model" },
        { id: "opus", name: "official-opus", description: "Custom Opus model" },
      ],
      authoritative: true,
    } as unknown as EngineCatalog);

    await show([engineInfo("claude", true)], { claude: "c1" });
    const opusLabel = () =>
      latest.modelsByEngine.claude?.find((model) => model.id === "opus")?.label;
    expect(opusLabel()).toBe("one-opus");

    await show(null, { claude: "c2" });
    expect(opusLabel()).toBe("two-opus");
  });

  it("CodeBuddy returns real models dynamically with provider-configured models on top", async () => {
    vi.mocked(ipc.getCliConfig).mockResolvedValue({
      ...cliConfigWith(EMPTY_SECTION),
      codebuddy: {
        current: "cb1",
        providers: {
          cb1: {
            name: "guomo",
            model: "glm-5.3",
          },
        },
      },
    });
    vi.mocked(ipc.listEngineModels).mockResolvedValue({
      models: [
        { id: "custom:kimi-k3", name: "Kimi K3" },
        { id: "hy4-preview", name: "Hunyuan 4 Preview" },
        { id: "deepseek-v4-pro", name: "DeepSeek V4 Pro" },
      ],
      authoritative: true,
    } as unknown as EngineCatalog);

    await show([engineInfo("codebuddy", true)], { codebuddy: "cb1" });
    const ids = latest.modelsByEngine.codebuddy?.map((m) => m.id);
    expect(ids).toEqual(["glm-5.3", "custom:kimi-k3", "hy4-preview", "deepseek-v4-pro"]);
  });

  it("DSH provider bare model id and the catalog's provider/model composite id merge into one row", async () => {
    // Reported issue: the DSH picker showed deepseek-v4-pro (the provider's bare id)
    // and DeepSeek-V4-Pro (the catalog's deepseek-official/deepseek-v4-pro) twice.
    vi.mocked(ipc.getCliConfig).mockResolvedValue({
      ...cliConfigWith(EMPTY_SECTION),
      dsh: {
        current: "ch1",
        providers: { ch1: { name: "Deepseek", model: "deepseek-v4-pro" } },
      },
    });
    vi.mocked(ipc.listEngineModels).mockResolvedValue({
      models: [
        {
          id: "deepseek-official/deepseek-v4-pro",
          name: "DeepSeek-V4-Pro",
          description: "Stronger agentic coding",
          provider: "deepseek-official",
        },
        {
          id: "deepseek-official/deepseek-flash",
          name: "DeepSeek-V41-Flash",
          provider: "deepseek-official",
        },
      ],
      authoritative: true,
    } as unknown as EngineCatalog);

    await show([engineInfo("dsh", true)]);
    const rows = latest.modelsByEngine.dsh ?? [];
    expect(rows).toHaveLength(2);
    expect(rows[0]?.id).toBe("deepseek-official/deepseek-v4-pro");
    expect(rows[0]?.label).toBe("DeepSeek-V4-Pro");
  });
});

describe("useEngineModels pin effect", () => {
  it("a local authoritative catalog still resets a stale stored pick (persisted default unchanged)", async () => {
    vi.mocked(ipc.listEngineModels).mockResolvedValue({
      models: [{ id: "m1", name: "M1" }],
      authoritative: true,
    } as unknown as EngineCatalog);
    const pinModels = vi.fn(async () => {});
    await render({ models: { omp: "stale-id" }, pinModels });
    expect(pinModels).toHaveBeenCalledWith({ omp: "m1" });
  });
});

describe("useEngineModels probe dispatch", () => {
  it("a failed probe is dispatched once: pending churn does not resend it", async () => {
    vi.mocked(ipc.listEngineModels).mockRejectedValue(new Error("DSH host not running"));
    await show([engineInfo("dsh", true)]);
    expect(ipc.listEngineModels).toHaveBeenCalledTimes(1);
    expect(latest.pendingEngines).toEqual({});
  });

  it("another engine's catalog landing does not retry the failed engine", async () => {
    vi.mocked(ipc.listEngineModels).mockImplementation(async (id: string) => {
      if (id === "dsh") throw new Error("DSH host not running");
      return { models: [{ id: "pi/m1", provider: "pi" }], authoritative: true };
    });
    await show([engineInfo("dsh", true), engineInfo("pi", true)]);
    expect(ipc.listEngineModels).toHaveBeenCalledTimes(2);
    expect(latest.catalogs.pi?.models[0]?.id).toBe("pi/m1");
    await settle();
    expect(ipc.listEngineModels).toHaveBeenCalledTimes(2);
  });

  it("refresh re-probes every engine (failed ones included)", async () => {
    vi.mocked(ipc.listEngineModels).mockRejectedValue(new Error("down"));
    await show([engineInfo("dsh", true)]);
    expect(ipc.listEngineModels).toHaveBeenCalledTimes(1);
    vi.mocked(ipc.listEngineModels).mockResolvedValue({
      models: [{ id: "deepseek/x", provider: "deepseek" }],
      authoritative: true,
    });
    await act(async () => {
      await latest.refresh();
    });
    expect(ipc.listEngineModels).toHaveBeenCalledTimes(2);
    expect(latest.catalogs.dsh?.models[0]?.id).toBe("deepseek/x");
  });

  it("allows one more probe after engine availability flips", async () => {
    vi.mocked(ipc.listEngineModels).mockRejectedValue(new Error("missing CLI"));
    await show([engineInfo("dsh", false)]);
    expect(ipc.listEngineModels).toHaveBeenCalledTimes(1);
    await show([engineInfo("dsh", true)]);
    expect(ipc.listEngineModels).toHaveBeenCalledTimes(2);
  });

  it("disabled engines are not probed (their CLI is not launched) and are probed again once re-enabled", async () => {
    // Reported issue: with opencode disabled, every app launch still ran
    // `opencode models` — probes went to every engine, ignoring the enable switch.
    // Disabling should not just block sending; it must not launch a CLI the user
    // explicitly turned off.
    vi.mocked(ipc.listEngineModels).mockResolvedValue({
      models: [{ id: "opencode/big-pickle", provider: "opencode" }],
      authoritative: true,
    });
    await show([engineInfo("opencode", true, false)]);
    expect(ipc.listEngineModels).not.toHaveBeenCalled();

    // A manual refresh also covers only enabled engines.
    await act(async () => {
      await latest.refresh();
    });
    expect(ipc.listEngineModels).not.toHaveBeenCalled();

    // Once re-enabled, it is probed again and gets its catalog.
    await show([engineInfo("opencode", true)]);
    expect(ipc.listEngineModels).toHaveBeenCalledTimes(1);
    expect(latest.catalogs.opencode?.models[0]?.id).toBe("opencode/big-pickle");
  });

});

describe("useEngineModels refresh", () => {
  it("after a refresh the catalog shows the new result", async () => {
    vi.mocked(ipc.listEngineModels).mockResolvedValue({
      models: [{ id: "stale-m", provider: "pi" }],
      authoritative: true,
    } as unknown as EngineCatalog);
    await show([engineInfo("omp", true)]);
    expect(latest.catalogs.omp?.models[0]?.id).toBe("stale-m");

    vi.mocked(ipc.listEngineModels).mockClear();
    vi.mocked(ipc.listEngineModels).mockResolvedValue({
      models: [{ id: "fresh-m", provider: "pi" }],
      authoritative: true,
    } as unknown as EngineCatalog);
    await act(async () => {
      await latest.refresh();
    });
    expect(ipc.listEngineModels).toHaveBeenCalledWith("omp", true);
    expect(latest.catalogs.omp?.models[0]?.id).toBe("fresh-m");
  });
});

describe("useEngineModels lists read when the picker opens", () => {
  const catalog = (ids: string[], authoritative: boolean): EngineCatalog => ({
    models: ids.map((id) => ({ id, provider: "claude" })),
    authoritative,
    askOnOpen: true,
  });

  it("asks the CLI once, on open, never on mount", async () => {
    vi.mocked(ipc.listEngineModels).mockImplementation(async (_engine, force) =>
      force ? catalog(["default", "claude-opus-4-8"], true) : catalog(["default"], false),
    );
    await show([engineInfo("claude", true), engineInfo("grok", false), engineInfo("kimi", true, false)]);
    expect(vi.mocked(ipc.listEngineModels).mock.calls.every(([, force]) => !force)).toBe(true);

    vi.mocked(ipc.listEngineModels).mockClear();
    await act(async () => latest.pickerOpened());
    await act(async () => latest.pickerOpened());
    await settle();
    expect(vi.mocked(ipc.listEngineModels).mock.calls).toEqual([["claude", true]]);
    expect(latest.modelsByEngine.claude.map((m) => m.id)).toEqual(["default", "claude-opus-4-8"]);
  });

  it("still asks when the picker opens before the first catalog lands", async () => {
    const first = Promise.withResolvers<EngineCatalog>();
    vi.mocked(ipc.listEngineModels).mockImplementation((_engine, force) =>
      force ? Promise.resolve(catalog(["default", "claude-opus-4-8"], true)) : first.promise,
    );
    await show([engineInfo("claude", true)]);
    await act(async () => latest.pickerOpened());
    expect(ipc.listEngineModels).toHaveBeenCalledTimes(1);
    await act(async () => first.resolve(catalog(["default"], false)));
    await settle();
    expect(latest.modelsByEngine.claude.map((m) => m.id)).toEqual(["default", "claude-opus-4-8"]);
  });

  it("does not ask engines whose catalog is already complete", async () => {
    vi.mocked(ipc.listEngineModels).mockResolvedValue({ models: [], authoritative: true });
    await show([engineInfo("codex", true)]);
    vi.mocked(ipc.listEngineModels).mockClear();
    await act(async () => latest.pickerOpened());
    expect(ipc.listEngineModels).not.toHaveBeenCalled();
  });

  it("keeps a stored version while only the aliases are known", async () => {
    vi.mocked(ipc.listEngineModels).mockResolvedValue(catalog(["default", "opus"], false));
    const pin = vi.fn(async () => {});
    engines = [engineInfo("claude", true)];
    await render({ models: { claude: "claude-opus-4-8" }, pinModels: pin });
    await settle();
    expect(pin).not.toHaveBeenCalled();
    expect(latest.modelsByEngine.claude.map((m) => m.id)).toContain("claude-opus-4-8");
  });
});

describe("useEngineModels with the models folder of the local engine", () => {
  const files = (...ids: string[]): EngineCatalog => ({ models: ids.map((id) => ({ id })), authoritative: true }) as EngineCatalog;
  const change = async (localModelsDir: string | null) => {
    vi.mocked(ipc.getAppSettings).mockResolvedValue({ localModelsDir } as never);
    await act(async () => { window.dispatchEvent(new Event("thock:cli-config-changed")); });
    await settle();
  };
  afterEach(() => { vi.mocked(ipc.getAppSettings).mockResolvedValue({} as never); });

  it("reads the list again only when the folder is another one", async () => {
    vi.mocked(ipc.getAppSettings).mockResolvedValue({ localModelsDir: "/a" } as never);
    vi.mocked(ipc.listEngineModels).mockResolvedValue(files("a.gguf"));
    await show([engineInfo("local", true)]);
    vi.mocked(ipc.listEngineModels).mockClear();

    await change("/a");
    expect(ipc.listEngineModels).not.toHaveBeenCalled();

    vi.mocked(ipc.listEngineModels).mockResolvedValue(files("b.gguf"));
    await change("/b");
    expect(vi.mocked(ipc.listEngineModels).mock.calls).toEqual([["local", true]]);
    expect(latest.modelsByEngine.local.map((m) => m.id)).toEqual(["b.gguf"]);
  });

  it("does not keep the models of the old folder when the new one cannot be read", async () => {
    vi.mocked(ipc.getAppSettings).mockResolvedValue({ localModelsDir: "/a" } as never);
    vi.mocked(ipc.listEngineModels).mockResolvedValue(files("a.gguf"));
    await show([engineInfo("local", true)]);
    vi.mocked(ipc.listEngineModels).mockRejectedValue(new Error("no models here"));
    await change("/empty");
    expect(latest.modelsByEngine.local).toEqual([]);
  });

  it("keeps apart two files with the same name", async () => {
    vi.mocked(ipc.listEngineModels).mockResolvedValue(files("m.gguf", "old/m.gguf"));
    const pin = vi.fn(async () => {});
    engines = [engineInfo("local", true)];
    await render({ models: { local: "m.gguf" }, pinModels: pin });
    await settle();
    expect(latest.modelsByEngine.local.map((m) => m.id)).toEqual(["m.gguf", "old/m.gguf"]);
    expect(pin).not.toHaveBeenCalled();
  });
});
