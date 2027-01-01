import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EngineInfo } from "@thock/ipc";

// The settings page never probes IPC for the rail itself (engine states come
// from the chat store); the proxy resolves any method to null so section
// module imports and the stub page stay inert.
vi.mock("@thock/ipc", () => ({
  ipc: new Proxy(
    {},
    {
      get: (target, prop) =>
        prop in target ? Reflect.get(target, prop) : async () => null,
    },
  ),
}));

import { settingsRegistry } from "@thock/ipc/registry";
import i18n from "@thock/i18n";
import { useChatStore } from "@thock/chat/features/chat/store";
import { menuEntryOf, PAGE_ALIASES, SETTINGS_MENU } from "@thock/settings/features/settings/menu";
import { usePanelPage } from "@thock/workbench/panel-page";
import SettingsPage from "@thock/settings/features/settings/SettingsPage";

// React 18's act() requires this flag to be set by the test environment.
declare global {
  // eslint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// jsdom has no ResizeObserver; PillTabList (the capability pages' tab strip)
// measures its selection thumb with one.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", ResizeObserverStub);

// Landing page for every render: a registered stub keeps real section bodies
// (General/Usage/…) unmounted while the rail lists every registered section.
settingsRegistry.register({
  id: "stub",
  key: "stub",
  label: () => "Stub",
  group: "settings",
  order: 99,
  component: () => <div>stub page</div>,
});

const engine = (id: string, available: boolean, enabled: boolean): EngineInfo => ({
  id,
  available,
  enabled,
  supportsImages: false,
  permissions: [],
});

/** Menu rows, top to bottom, without the "back to app" one. */
function menuLabels(): string[] {
  const back = i18n.t("settings.backToApp");
  return [...document.querySelectorAll("nav button")]
    .map((el) => el.textContent?.trim() ?? "")
    .filter((label) => label && !label.startsWith(back));
}

const tabs = () => [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
const tabLabels = () => tabs().map((tab) => tab.textContent?.trim());
const openTab = () => tabs().find((tab) => tab.getAttribute("aria-selected") === "true")?.textContent?.trim();

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  useChatStore.setState({ engines: [] });
});

/** Rail item button carrying the given label (the icon slot holds no text). */
function railRow(label: string): HTMLButtonElement | null {
  return (
    [...document.querySelectorAll<HTMLButtonElement>("nav button")].find(
      (button) => button.textContent?.trim() === label,
    ) ?? null
  );
}

async function render(engines: EngineInfo[], page = "stub") {
  useChatStore.setState({ engines });
  await act(async () => {
    root.render(
      <MemoryRouter initialEntries={[`/settings?page=${page}`]}>
        <SettingsPage />
      </MemoryRouter>,
    );
  });
}

describe("SettingsPage menu", () => {
  it("lists the eleven entries in their order, then what nobody's entry holds", async () => {
    await render([]);
    expect(menuLabels()).toEqual([
      i18n.t("prefs.menu.general"),
      i18n.t("prefs.menu.appearance"),
      i18n.t("prefs.menu.companion"),
      i18n.t("prefs.menu.usage"),
      i18n.t("prefs.menu.engines"),
      i18n.t("settings.agents"),
      i18n.t("settings.prompts"),
      i18n.t("settings.workspaces"),
      i18n.t("shortcuts.sectionTitle"),
      i18n.t("prefs.menu.network"),
      i18n.t("settings.about"),
      "Stub",
    ]);
    // They are pages of the left panel.
    expect(menuLabels()).not.toContain(i18n.t("settings.skills"));
    expect(menuLabels()).not.toContain(i18n.t("settings.mcp"));
    expect(settingsRegistry.get("skills")).toBeUndefined();
    expect(settingsRegistry.get("mcp")).toBeUndefined();
  });

  it("reaches every registered page from an entry", () => {
    const held = SETTINGS_MENU.flat().flatMap((entry) => entry.pages);
    for (const def of settingsRegistry.getSnapshot()) {
      if (def.key === "stub") continue;
      if (def.key.startsWith("cli:")) expect(menuEntryOf(def.key)).toBe("engines");
      else expect(held).toContain(def.key);
    }
  });

  it("opens an old deep link on its entry and tab", async () => {
    await render([], "proxy");
    expect(railRow(i18n.t("prefs.menu.network"))?.getAttribute("aria-current")).toBe("page");
    expect(document.querySelector("h1")?.textContent).toBe(i18n.t("prefs.menu.network"));
    expect(tabLabels()).toEqual([
      i18n.t("settings.webAccess"),
      i18n.t("prefs.tabs.mcpServer"),
      i18n.t("prefs.tabs.proxy"),
    ]);
    expect(openTab()).toBe(i18n.t("prefs.tabs.proxy"));
  });

  it("shows no tab bar on an entry with a single page", async () => {
    await render([]);
    expect(tabs()).toEqual([]);
  });

  it("takes the old names of a page to the new one", () => {
    expect(PAGE_ALIASES.pet).toBe("companion");
    expect(PAGE_ALIASES.dsh).toBe("cli:dsh");
    expect(PAGE_ALIASES.agentsPrompts).toBe("agents");
  });
});

describe("SettingsPage engine pages", () => {
  // An engine page with an unknown id: it stands among the engines with a
  // stub body instead of a real config page.
  let dispose: () => void;
  beforeEach(() => {
    dispose = settingsRegistry.register({
      id: "cli:stubcli",
      key: "cli:stubcli",
      label: () => "Stub CLI",
      group: "engines",
      order: 98,
      component: () => <div>stub cli page</div>,
    });
  });
  afterEach(async () => {
    // Dropping the page moves the open settings to General: flush it.
    await act(async () => dispose());
  });

  const heading = () => document.querySelector("h1")?.textContent;
  const enginesRow = () => railRow(i18n.t("prefs.menu.engines"));

  it("opens one engine under Engines, with a way back and no tab bar", async () => {
    await render([engine("claude", true, true)], "cli:stubcli");
    expect(document.body.textContent).toContain("stub cli page");
    expect(heading()).toBe("Stub CLI");
    expect(enginesRow()?.getAttribute("aria-current")).toBe("page");
    expect(tabs()).toEqual([]);

    const back = document.querySelector<HTMLButtonElement>(
      `button[aria-label="${i18n.t("pages.engines.backTo", { name: i18n.t("prefs.menu.engines") })}"]`,
    );
    expect(back).not.toBeNull();
    await act(async () => back!.click());
    expect(document.body.textContent).not.toContain("stub cli page");
    expect(heading()).toBe(i18n.t("prefs.menu.engines"));
  });

  it("takes both names of the Engines page to it", async () => {
    expect(PAGE_ALIASES.cliConfig).toBe("engines");
    for (const name of ["engines", "cliConfig"]) {
      await act(async () => root.unmount());
      root = createRoot(container);
      await render([], name);
      expect(enginesRow()?.getAttribute("aria-current")).toBe("page");
      expect(heading()).toBe(i18n.t("prefs.menu.engines"));
      expect(tabs()).toEqual([]);
    }
  });
});

describe("the old addresses of Skills and MCP", () => {
  const Where = () => <output>{useLocation().pathname}</output>;
  const openOld = (address: string) => act(async () => {
    root.render(
      <MemoryRouter initialEntries={[address]}>
        <Where />
        <Routes>
          <Route path="/" element={null} />
          <Route path="/settings" element={<SettingsPage />} />
        </Routes>
      </MemoryRouter>,
    );
  });
  beforeEach(() => usePanelPage.setState({ page: null, requests: 0, engine: null }));

  it.each([
    ["/settings?page=skills", { page: "skills", engine: null }],
    ["/settings?page=mcp", { page: "mcp", engine: null }],
    ["/settings?page=mcp&engine=codex", { page: "mcp", engine: "codex" }],
  ])("%s closes the settings and asks the left panel for the page", async (address, asked) => {
    await openOld(address);
    expect(usePanelPage.getState()).toEqual({ ...asked, requests: 1 });
    expect(document.querySelector("output")?.textContent).toBe("/");
    expect(document.querySelector("nav")).toBeNull();
  });

  it("other pages ask the panel for nothing", async () => {
    await openOld("/settings?page=stub");
    expect(document.body.textContent).toContain("stub page");
    expect(usePanelPage.getState().requests).toBe(0);
  });
});
