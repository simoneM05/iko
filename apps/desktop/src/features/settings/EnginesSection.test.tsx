import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({ list: [] as { name: string; args: unknown[] }[], answers: {} as Record<string, (...args: never[]) => unknown> }));
// Every command is counted: what the page must not ask for is part of the test.
vi.mock("@thock/ipc", () => ({
  ipc: new Proxy({}, {
    get: (_target, name: string) => async (...args: never[]) => {
      calls.list.push({ name, args });
      return calls.answers[name]?.(...args) ?? null;
    },
  }),
}));
const usage = vi.hoisted(() => ({ rows: [] as unknown[] }));
vi.mock("@thock/ipc/usage", async (original) => ({ ...(await original<object>()), usageSummary: async () => usage.rows }));
const openExternal = vi.hoisted(() => vi.fn());
const pick = vi.hoisted(() => ({ directory: vi.fn(), file: vi.fn() }));
vi.mock("@thock/ipc/platform", async (original) => ({ ...(await original<object>()), isWeb: false, openExternal, pickDirectory: pick.directory, pickFile: pick.file }));

import i18n from "@thock/i18n";
import type { EngineInfo } from "@thock/ipc";
import { CLI_NAV_ORDER_KEY } from "@thock/ipc/cli-nav-order";
import { readUiPrefs, resetUiPrefsCache, setUiPref } from "@thock/ui/kit/ui-prefs";
import { useChatStore } from "@thock/chat/features/chat/store";
import { useUsageLimitsStore } from "@thock/chat/features/chat/usage-limits";
import { OpenSettingsPageProvider } from "@thock/settings/components/application/settings/settings-nav";
import { EnginesSection } from "@thock/settings/features/settings/EnginesSection";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;

const t = (key: string, options?: Record<string, unknown>) => i18n.t(`pages.engines.${key}`, options);
const flush = () => act(async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); });

type Section = { current: string | null; providers: Record<string, unknown> };
let config: Record<string, Section>;
let missing: Set<string>;
let container: HTMLDivElement;
let root: Root;
const openPage = vi.fn();

const detect = () => useChatStore.setState({
  engines: ["claude", "codex", "kimi", "pi", "opencode", "grok", "dsh", "codebuddy"].map((id) => ({
    id, available: !missing.has(id), enabled: config[id]?.current !== "__disabled__", supportsImages: false, permissions: [],
  }) as EngineInfo),
});
const version = (engine: string, over: object = {}) => ({ engine, installed: !missing.has(engine), localVersion: missing.has(engine) ? null : "1.0.0", latestVersion: "1.0.0", updateAvailable: false, updateKind: "npm", ...over });
const plan = { kind: "npm", platform: "linux", command: ["npm", "i", "-g", "x"], manualCommand: "npm i -g x", terminalCommand: null, action: "install", canRun: true, blockers: [] };

beforeEach(async () => {
  await i18n.changeLanguage("en");
  localStorage.clear();
  resetUiPrefsCache();
  calls.list = [];
  usage.rows = [];
  openPage.mockReset();
  openExternal.mockReset();
  pick.directory.mockReset();
  pick.file.mockReset();
  missing = new Set(["grok", "dsh", "codebuddy"]);
  config = {
    claude: { current: null, providers: { a: { name: "Work", baseUrl: "https://ai.example/v1" }, b: { name: "Home", model: "m1" } } },
    codex: { current: null, providers: {} },
    kimi: { current: null, providers: {} },
    pi: { current: null, providers: {} },
    opencode: { current: "__disabled__", providers: {} },
  };
  calls.answers = {
    getCliConfig: () => structuredClone(config),
    getAppSettings: () => ({}),
    cliVersionStatus: (engine: string) => version(engine),
    cliUpdatePlan: () => plan,
    setEngineEnabled: (engine: string, on: boolean) => { config[engine]!.current = on ? null : "__disabled__"; },
    setCurrentProvider: (engine: string, id: string) => { config[engine]!.current = id; },
  };
  detect();
  useChatStore.setState({ activeEngine: "codex" });
  useUsageLimitsStore.setState({ byEngine: {} });
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  useChatStore.setState({ engines: [] });
});

async function render() {
  await act(async () => root.render(<OpenSettingsPageProvider value={openPage}><EnginesSection /></OpenSettingsPageProvider>));
  await flush();
}
const called = (name: string) => calls.list.filter((call) => call.name === name);
const bigIds = () => [...container.querySelectorAll<HTMLElement>("li[data-tile]")].map((tile) => tile.dataset.tile);
const smallIds = () => [...container.querySelectorAll<HTMLElement>("[data-tray] [data-tile]")].map((tile) => tile.dataset.tile);
const tile = (id: string) => container.querySelector<HTMLElement>(`[data-tile="${id}"]`)!;
const card = () => document.querySelector<HTMLElement>("[data-slot=dialog-content]");
const press = async (element: Element | null | undefined) => {
  expect(element).toBeTruthy();
  await act(async () => (element as HTMLElement).click());
  await flush();
};
const open = (id: string) => press(tile(id).matches("button") ? tile(id) : tile(id).querySelector("button"));
const button = (text: string, inside: ParentNode = card()!) => [...inside.querySelectorAll<HTMLButtonElement>("button")].find((el) => el.textContent?.trim() === text || el.getAttribute("aria-label") === text);
const close = async () => {
  await press(button(i18n.t("common.close")));
  await act(async () => { await new Promise((done) => setTimeout(done, 400)); });
};

describe("the page", () => {
  it("looks for no version, credential or sign-in by itself", async () => {
    await render();
    expect(new Set(calls.list.map((call) => call.name))).toEqual(new Set(["getCliConfig", "getAppSettings"]));
  });

  it("puts the chosen engine on top, else the last one used", async () => {
    await render();
    expect(bigIds()[0]).toBe("codex");
    expect(tile("codex").textContent).toContain(t("line.last"));
    await act(async () => setUiPref("newChatEngine", "claude"));
    expect(bigIds()[0]).toBe("claude");
    expect(tile("claude").textContent).toContain(t("line.first"));
  });

  it("keeps the user's order, the ones that are off before the missing ones", async () => {
    localStorage.setItem(CLI_NAV_ORDER_KEY, JSON.stringify(["cli:grok", "cli:pi", "cli:opencode", "cli:claude", "cli:kimi"]));
    await render();
    expect(bigIds()).toEqual(["codex", "pi", "claude", "kimi"]);
    expect(smallIds().slice(0, 2)).toEqual(["opencode", "grok"]);
  });

  it("shows limits for a plan, the month's cost for a key, nothing invented for the rest", async () => {
    usage.rows = [{ key: "kimi", billing: "spend", turns: 3, reportedCostUsd: 12.5, estimatedCostUsd: 0, unpricedTurns: 0, inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 }];
    useUsageLimitsStore.setState({ byEngine: { claude: { engine: "claude", receivedAt: Date.now(), windows: [{ id: "five_hour", usedPercent: 40, resetsAt: Date.now() / 1000 + 3600 }] } } });
    await render();
    expect(tile("claude").textContent).toContain("40%");
    expect(tile("kimi").textContent).toContain("12.5");
    expect(tile("codex").textContent).toContain(t("limitsLater"));
    expect(tile("pi").textContent).toContain(t("ready"));
    expect(tile("pi").textContent).not.toMatch(/\d/);
  });

  it("does not call an engine missing before anybody looked", async () => {
    useChatStore.setState({ engines: [] });
    await render();
    expect(bigIds()).toEqual([]);
    expect(container.textContent).toContain(t("unknown"));
    expect(smallIds()).toHaveLength(14);
  });

  it("finds an engine by name or maker", async () => {
    await render();
    const field = container.querySelector<HTMLInputElement>("input")!;
    const type = (value: string) => act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await type("anthropic");
    expect([...bigIds(), ...smallIds()]).toEqual(["claude"]);
    await type("nothing like it");
    expect(container.textContent).toContain(t("noMatch"));
  });

  it("turns one off and on; when it cannot, says why and goes back", async () => {
    await render();
    const toggle = () => container.querySelector<HTMLElement>(`[role=switch][aria-label="${t("toggle", { name: "Claude Code" })}"]`);
    await press(toggle());
    expect(called("setEngineEnabled")[0]!.args).toEqual(["claude", false]);
    expect(smallIds()).toContain("claude");

    calls.answers.setEngineEnabled = () => { throw new Error("read-only file"); };
    await press(container.querySelector(`[role=switch][aria-label="${t("toggle", { name: "Kimi CLI" })}"]`));
    expect(bigIds()).toContain("kimi");
    expect(container.querySelector("[role=alert]")?.textContent).toContain("read-only file");
  });
});

describe("the card", () => {
  it("asks for the version of the opened engine only, never for its sign-in", async () => {
    await render();
    await open("pi");
    expect(called("cliVersionStatus").map((call) => call.args[0])).toEqual(["pi"]);
    expect(calls.list.filter((call) => /auth|host|modelsConfig|official/i.test(call.name))).toEqual([]);
    await press(button(t("area.access")));
    await act(async () => { await new Promise((done) => setTimeout(done, 400)); });
    expect(openPage).toHaveBeenCalledWith("cli:pi");
  });

  it("starts new chats with it", async () => {
    await render();
    await open("claude");
    await press(button(t("startWith")));
    expect(readUiPrefs().newChatEngine).toBe("claude");
    expect(card()!.textContent).toContain(t("startsHere"));
    // Behind the open card nobody changes place.
    expect(bigIds()[0]).toBe("codex");
    await close();
    expect(bigIds()[0]).toBe("claude");
  });

  it("stays put when its own switch turns it off", async () => {
    await render();
    await open("claude");
    await press(card()!.querySelector("[role=switch]"));
    expect(config.claude!.current).toBe("__disabled__");
    expect(card()!.textContent).toContain(t("say.off"));
    expect(button(t("startWith"))).toBeUndefined();
    expect(bigIds()).toContain("claude");
    await close();
    expect(smallIds()).toContain("claude");
  });

  it("changes what the engine works with, and says so when it cannot", async () => {
    await render();
    await open("claude");
    await press(button("Work"));
    expect(called("setCurrentProvider")[0]!.args).toEqual(["claude", "a"]);
    expect(button("Work")!.getAttribute("aria-pressed")).toBe("true");
    expect(tile("claude").textContent).toContain(t("line.channel", { name: "Work" }));

    calls.answers.setCurrentProvider = () => { throw new Error("no room"); };
    await press(button("Home"));
    expect(button("Work")!.getAttribute("aria-pressed")).toBe("true");
    expect(card()!.querySelector("[role=alert]")!.textContent).toContain("no room");
  });

  it("adds, edits, moves and deletes channels, but not the one in use", async () => {
    config.claude!.current = "a";
    await render();
    await open("claude");
    expect(button(t("works.add"))).toBeTruthy();
    const items = async (name: string) => {
      const trigger = button(t("works.moreOf", { name }))!;
      await act(async () => { trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
      await flush();
      return [...document.querySelectorAll<HTMLElement>("[role=menuitem]")];
    };
    const first = await items("Work");
    expect(first.map((item) => item.textContent)).toEqual([i18n.t("settings.cliEdit"), t("works.down"), i18n.t("settings.cliDelete")]);
    expect(first[2]!.getAttribute("aria-disabled")).toBe("true");
    await press(first[1]);
    expect(called("reorderProviders")[0]!.args).toEqual(["claude", ["b", "a"]]);
    const second = await items("Home");
    expect(second.at(-1)!.getAttribute("aria-disabled")).toBeNull();
    await press(second.at(-1));
    // Asked first, not deleted on the press.
    expect(called("deleteProvider")).toEqual([]);
  });

  it("keeps the rest one step in", async () => {
    await render();
    await open("claude");
    await press(button(t("more")));
    for (const key of ["version", "path", "models", "connectors", "guide", "allSettings"]) expect(card()!.textContent).toContain(t(`detail.${key}`));
    expect(card()!.textContent).toContain(`1.0.0, ${t("detail.latest")}`);
    await press(card()!.querySelector("[role=switch]"));
    expect(JSON.stringify(called("updateAppSettings"))).toContain('"claudeAiConnectors":false');
    await press([...card()!.querySelectorAll("button")].find((el) => el.textContent?.includes(t("detail.path"))));
    expect(card()!.querySelector("input")).toBeTruthy();
    await press(button(t("back", { name: t("more") })));
    expect(card()!.textContent).toContain(t("detail.allSettings"));
  });

  it("lends Claude the browser only when asked, and says what is missing", async () => {
    calls.answers.setClaudeBrowser = (on: boolean) => (on ? "noExtension" : "unknown");
    await render();
    await open("claude");
    await press(button(t("more")));
    const control = () => card()!.querySelector(`[aria-label="${t("browser.name")}"]`)!;
    expect(control().getAttribute("aria-checked")).toBe("false");
    expect(called("setClaudeBrowser")).toEqual([]);
    await press(control());
    expect(called("setClaudeBrowser")[0]!.args).toEqual([true]);
    expect(control().getAttribute("aria-checked")).toBe("true");
    expect(card()!.textContent).toContain(t("browser.noExtension"));
    await press(control());
    expect(control().getAttribute("aria-checked")).toBe("false");
    expect(card()!.textContent).toContain(t("browser.about"));

    calls.answers.setClaudeBrowser = () => { throw new Error("disk full"); };
    await press(control());
    expect(control().getAttribute("aria-checked")).toBe("false");
    expect(card()!.querySelector("[role=alert]")!.textContent).toContain("disk full");
  });

  it("sends to the guide when Kitsubi cannot install it", async () => {
    calls.answers.cliVersionStatus = (engine: string) => version(engine, { updateKind: null, latestVersion: null });
    await render();
    await open("grok");
    expect(card()!.querySelector("[role=switch]")).toBeNull();
    expect(button(t("install"))).toBeUndefined();
    await press(button(t("guide")));
    expect(openExternal).toHaveBeenCalledOnce();
  });

  it("installs only after the command was shown, and can be left before", async () => {
    await render();
    await open("dsh");
    await press(button(t("install")));
    expect(card()!.textContent).toContain(plan.manualCommand);
    expect(called("cliUpdate")).toEqual([]);
    await press(button(i18n.t("common.cancel")));
    expect(called("cliUpdate")).toEqual([]);
    expect(button(t("install"))).toBeTruthy();
  });

  it("follows a running install after the card is closed", async () => {
    let finish = () => {};
    calls.answers.cliUpdate = () => new Promise<void>((done) => { finish = done; });
    await render();
    await open("codebuddy");
    await press(button(t("install")));
    await press(button(i18n.t("settings.cliUpdateConfirm")));
    expect(called("cliUpdate")).toHaveLength(1);
    await close();
    expect(card()).toBeNull();
    expect(tile("codebuddy").querySelector(`[aria-label="${t("busy.install")}"]`)).toBeTruthy();
    await open("codebuddy");
    expect(card()!.textContent).toContain(i18n.t("settings.cliUpdateRunning"));
    expect(called("cliUpdate")).toHaveLength(1);

    missing.delete("codebuddy");
    await act(async () => { finish(); detect(); });
    await flush();
    expect(card()!.textContent).toContain(i18n.t("settings.cliUpdateSucceeded"));
    await close();
    expect(bigIds()).toContain("codebuddy");
  });

  it("shows why an install failed and lets it be tried again", async () => {
    calls.answers.cliUpdate = () => { throw new Error("npm boom"); };
    await render();
    await open("dsh");
    await press(button(t("install")));
    await press(button(i18n.t("settings.cliUpdateConfirm")));
    expect(card()!.textContent).toContain("npm boom");
    expect(button(i18n.t("settings.cliUpdateRetry"))).toBeTruthy();
  });
});

describe("the card of the models on this computer", () => {
  let saved: Record<string, unknown>;
  const row = (text: string) => [...card()!.querySelectorAll("button")].find((el) => el.textContent?.includes(text));
  const withLocal = (available: boolean) => {
    config.local = { current: null, providers: {} };
    if (!available) missing.add("local");
    useChatStore.setState((state) => ({ engines: [...state.engines, { id: "local", available, enabled: true, supportsImages: false, permissions: ["manual"] } as EngineInfo] }));
  };
  beforeEach(() => {
    saved = {};
    calls.answers.getAppSettings = () => structuredClone(saved);
    calls.answers.updateAppSettings = (next: Record<string, unknown>) => { saved = next; };
    calls.answers.cliVersionStatus = (engine: string) => version(engine, { updateKind: null, latestVersion: null });
  });

  it("saves the chosen folder, shows it and tells the chat", async () => {
    const told = vi.fn();
    window.addEventListener("thock:cli-config-changed", told);
    withLocal(true);
    await render();
    await open("local");
    expect(card()!.textContent).toContain(t("local.on"));
    // Its models are files: nothing to pay for, no channel, no list by hand.
    expect(card()!.textContent).not.toContain(t("works.title"));
    pick.directory.mockResolvedValue("/home/me/models");
    await press(row(t("local.folderChoose")));
    expect(saved.localModelsDir).toBe("/home/me/models");
    expect(row(t("local.folder"))!.textContent).toContain("/home/me/models");
    expect(told).toHaveBeenCalledOnce();
    window.removeEventListener("thock:cli-config-changed", told);
    await press(button(t("more")));
    expect(card()!.textContent).toContain(t("detail.path"));
    expect(card()!.textContent).not.toContain(t("detail.models"));
  });

  it("changes nothing when the picker is closed", async () => {
    saved = { localModelsDir: "/home/me/models" };
    withLocal(true);
    await render();
    await open("local");
    pick.directory.mockResolvedValue(null);
    await press(row(t("local.folder")));
    expect(called("updateAppSettings")).toEqual([]);
    expect(row(t("local.folder"))!.textContent).toContain("/home/me/models");
    expect(card()!.querySelector("[role=alert]")).toBeNull();
  });

  it("says why a folder was refused and keeps the one there was", async () => {
    saved = { localModelsDir: "/home/me/models" };
    calls.answers.updateAppSettings = () => { throw new Error("no such folder"); };
    withLocal(true);
    await render();
    await open("local");
    pick.directory.mockResolvedValue("/gone");
    await press(row(t("local.folder")));
    expect(card()!.querySelector("[role=alert]")!.textContent).toContain("no such folder");
    expect(row(t("local.folder"))!.textContent).toContain("/home/me/models");
  });

  it("asks for the program when it is missing, with the guide beside it", async () => {
    withLocal(false);
    await render();
    await open("local");
    expect(card()!.textContent).toContain(t("local.missing"));
    expect(button(t("guide"))).toBeTruthy();
    await press(row(t("local.have")));
    expect(card()!.textContent).toContain(t("local.programAbout"));
    pick.file.mockResolvedValue("/opt/llama/llama-server");
    await press(button(i18n.t("settings.cliCustomPathChoose")));
    expect(pick.file.mock.calls[0]![0]).toBe(t("local.program"));
    await press(button(i18n.t("common.confirm")));
    expect(saved.localBin).toBe("/opt/llama/llama-server");
    // Back on the front of the card, not lost in the other choices.
    expect(card()!.querySelector("input")).toBeNull();
    expect(button(t("more"))).toBeTruthy();
  });
});
