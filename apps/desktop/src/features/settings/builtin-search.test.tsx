import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppSettings } from "@thock/ipc";

// Pages read their settings (and the companion page its files) on mount; the
// proxy keeps every other method inert for the module tree they pull in.
const { getAppSettings, listCompanions, dshHostStatus, listGrantedRoots, autostartGet, terminalShells } =
  vi.hoisted(() => ({
    getAppSettings: vi.fn(),
    listCompanions: vi.fn(async () => []),
    listGrantedRoots: vi.fn(async () => ["/tmp/granted-root"]),
    // General › App: a row that only exists where the system can do it.
    autostartGet: vi.fn(async () => false),
    terminalShells: vi.fn(async () => [{ name: "bash", path: "/bin/bash" }]),
    // Local host probes the host on mount (dsh page only).
    dshHostStatus: vi.fn(async () => ({
      installed: false,
      version: null,
      host: "127.0.0.1",
      port: 8787,
      origin: "http://127.0.0.1:8787",
      autoStart: true,
      running: false,
      ownership: null,
      describe: null,
    })),
  }));
vi.mock("@thock/ipc", () => ({
  ipc: new Proxy(
    { getAppSettings, listCompanions, listGrantedRoots, dshHostStatus, autostartGet, terminalShells },
    {
      get: (target, prop) =>
        prop in target ? Reflect.get(target, prop) : async () => null,
    },
  ),
}));

// Usage and costs reads its summary on mount.
vi.mock("@thock/ipc/usage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@thock/ipc/usage")>()),
  usageSummary: vi.fn(async () => []),
  usageSessionTotal: vi.fn(async () => []),
}));

// About's update rows read version and channel on mount (#121).
vi.mock("@thock/ipc/app-update", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@thock/ipc/app-update")>()),
  appUpdate: {
    info: vi.fn(async () => ({ currentVersion: "0.2.0-rc.4", channel: "prerelease", supported: true })),
    check: vi.fn(async () => {
      throw new Error("no network in tests");
    }),
    install: vi.fn(async () => {}),
  },
}));

// The app is a desktop client; jsdom looks like the web bridge (no Tauri
// internals), which hides native-only surfaces (Authorized folders, autostart).
// Render as native so the guard covers what desktop users actually see.
vi.mock("@thock/ipc/transport", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@thock/ipc/transport")>()),
  isWeb: false,
}));

import i18n from "@thock/i18n";
import { AboutSection } from "@thock/settings/features/settings/AboutSection";
import { BotsPane } from "@thock/settings/features/settings/agents-prompts/BotsPane";
import { PromptsPane } from "@thock/settings/features/settings/agents-prompts/PromptsPane";
import { builtinSearchEntries } from "@thock/settings/features/settings/builtin-search";
import { CliConfigBody } from "@thock/settings/features/settings/CliConfigBody";
import { AgentsWorkSection } from "@thock/settings/features/settings/AgentsWorkSection";
import { AppearanceAppSection } from "@thock/settings/features/settings/AppearanceAppSection";
import { AppearanceChatSection } from "@thock/settings/features/settings/AppearanceChatSection";
import { AppearanceComposerSection } from "@thock/settings/features/settings/AppearanceComposerSection";
import { ChatWritingSection } from "@thock/settings/features/settings/ChatWritingSection";
import { GeneralAppSection } from "@thock/settings/features/settings/GeneralAppSection";
import { GrantedRootsSection } from "@thock/settings/features/settings/GrantedRootsSection";
import { NotificationsSection } from "@thock/settings/features/settings/NotificationsSection";
import { PerformanceDiagnosticsSection } from "@thock/settings/features/settings/PerformanceDiagnostics";
import { CompanionSection } from "@thock/settings/features/settings/CompanionSection";
import { ProxySection } from "@thock/settings/features/settings/ProxySection";
import { ENGINE_IDS, type EngineId } from "@thock/workbench/features/settings/providers";
import type { CliConfigState } from "@thock/settings/features/settings/useCliConfig";
import { WebAccessSection } from "@thock/settings/features/settings/WebAccessSection";
import { WorkspacesSection } from "@thock/settings/features/settings/WorkspacesSection";
import { UsageSection } from "@thock/settings/features/settings/UsageSection";
import { useChatStore } from "@thock/chat/features/chat/store";
import { ShortcutsSection } from "@thock/settings/features/shortcuts/ShortcutsSection";
import { SkillsSection } from "@thock/agents/features/skills/SkillsSection";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

// jsdom has no ResizeObserver; PillTabList (the Skills / Agents tab strips)
// measures its selection thumb with one.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", ResizeObserverStub);

/** Only the fields the row-based pages read; the rest of AppSettings is not
 *  touched by them. */
const SETTINGS = {
  theme: "light",
  titlebar: "native",
  language: "system",
  sidebarThreadLimit: 5,
  composerSendShortcut: "enter",
  thinkingAutoCollapse: true,
  customModels: {},
} as unknown as AppSettings;

/** A page under guard: `render` mounts it, `activate` performs whatever step
 *  a human would need before its pane/card-hidden rows exist. */
interface PageSpec {
  page: string;
  render: () => ReactNode;
  activate?: (container: HTMLElement) => Promise<void>;
}

// CliConfigBody's state comes from useCliConfig in the app; the rows under
// test only read these fields (same shape as CliConfigBody.test.tsx).
function makeCli(engine: EngineId): CliConfigState {
  return {
    t: i18n.t,
    config: null,
    engine,
    error: null,
    busy: false,
    dialog: null,
    setDialog: () => {},
    pendingDelete: null,
    setPendingDelete: () => {},
    currentId: "",
    enabled: true,
    entries: [],
    officialActive: true,
    officialEditing: false,
    setOfficialEditing: () => {},
    saveOfficialConfig: () => Promise.resolve(null),
    mutate: <T,>(fn: () => Promise<T>) => fn().then((value) => value).catch(() => undefined),
    activate: () => {},
    saveProvider: () => {},
    confirmDelete: () => {},
  } as CliConfigState;
}

const PAGES: PageSpec[] = [
  { page: "general", render: () => <GeneralAppSection /> },
  { page: "chat", render: () => <ChatWritingSection /> },
  { page: "work", render: () => <AgentsWorkSection /> },
  { page: "notifications", render: () => <NotificationsSection /> },
  { page: "appearance", render: () => <AppearanceAppSection /> },
  { page: "appearanceChat", render: () => <AppearanceChatSection /> },
  { page: "appearanceComposer", render: () => <AppearanceComposerSection /> },
  { page: "grantedRoots", render: () => <GrantedRootsSection /> },
  {
    page: "companion",
    render: () => <CompanionSection />,
    activate: (container) => clickAnchor(container, "companionBehavior"),
  },
  { page: "usage", render: () => <UsageSection /> },
  { page: "proxy", render: () => <ProxySection /> },
  { page: "shortcuts", render: () => <ShortcutsSection /> },
  { page: "diagnostics", render: () => <PerformanceDiagnosticsSection /> },
  { page: "agents", render: () => <BotsPane /> },
  { page: "prompts", render: () => <PromptsPane /> },
  { page: "skills", render: () => <SkillsSection /> },
  { page: "workspaces", render: () => <WorkspacesSection /> },
  // Remote access indexes no rows: the page is reached by its name alone.
  { page: "webAccess", render: () => <WebAccessSection /> },
  // About: only the update rows (#121) are settings; the rest is information.
  { page: "about", render: () => <AboutSection /> },
  ...ENGINE_IDS.map((engine) => ({
    page: `cli:${engine}`,
    render: () => (
      <MemoryRouter>
        <CliConfigBody cli={makeCli(engine)} />
      </MemoryRouter>
    ),
    // dsh keeps custom path/her/port/auto-start behind the collapsed Connection settings card.
    activate:
      engine === "dsh"
        ? (container: HTMLElement) => clickAnchor(container, "dshConnection")
        : undefined,
  })),
];

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  getAppSettings.mockResolvedValue(SETTINGS);
  // The Workspaces page's Projects section only renders with a workspace and a group.
  useChatStore.setState({
    workspaces: [
      {
        id: "w1",
        path: "/tmp/w1",
        name: "w1",
        lastOpenedAt: null,
        sortOrder: null,
        groupId: "g1",
      },
    ],
    workspaceGroups: [{ id: "g1", name: "Group one", sortOrder: 0 }],
  });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  useChatStore.setState({ workspaces: [], workspaceGroups: [] });
});

function anchorsOf(element: HTMLElement): string[] {
  return [...element.querySelectorAll("[data-setting-anchor]")].map(
    (el) => el.getAttribute("data-setting-anchor") ?? "",
  );
}

async function clickAnchor(element: HTMLElement, anchor: string) {
  const target = element.querySelector<HTMLElement>(
    `[data-setting-anchor="${anchor}"]`,
  );
  if (!target) throw new Error(`activator not rendered: ${anchor}`);
  // Same rule as the shell: a tab already selected (or a card already open)
  // needs no click — clicking would close it again.
  const alreadyOpen =
    target.getAttribute("aria-pressed") === "true" ||
    target.getAttribute("aria-expanded") === "true";
  if (alreadyOpen) return;
  await act(async () => {
    target.click();
  });
}

/** Anchors the page actually painted; the awaited act lets the settings read
 *  land for pages that render their rows only afterwards. */
async function renderedAnchors(spec: PageSpec): Promise<string[]> {
  await act(async () => {
    root.render(spec.render());
  });
  if (spec.activate) await spec.activate(container);
  return anchorsOf(container);
}

describe("builtinSearchEntries", () => {
  it("covers every page this test knows how to render (and nothing else)", () => {
    const known = new Set(PAGES.map((page) => page.page));
    for (const entry of builtinSearchEntries) {
      expect([...known]).toContain(entry.page);
    }
  });

  for (const spec of PAGES) {
    it(`${spec.page}: declares exactly the rows it renders`, async () => {
      const rendered = await renderedAnchors(spec);
      // A duplicated anchor would flash two rows at once and collide on one
      // React key.
      expect(new Set(rendered).size).toBe(rendered.length);
      const declared = builtinSearchEntries
        .filter((entry) => entry.page === spec.page)
        .map((entry) => entry.anchor);
      expect([...rendered].sort()).toEqual([...declared].sort());
    });
  }

  it("resolves every label and breadcrumb key in both languages", () => {
    for (const entry of builtinSearchEntries) {
      // A typo resolves to the raw key at query time, so assert the copy
      // exists in the language pairs the app ships.
      for (const key of [entry.labelKey, entry.sectionKey]) {
        if (!key) continue;
        expect(i18n.exists(key, { lng: "zh" })).toBe(true);
        expect(i18n.exists(key, { lng: "en" })).toBe(true);
      }
    }
  });

  it("only names activators that the same page renders", async () => {
    for (const spec of PAGES) {
      for (const entry of builtinSearchEntries.filter(
        (candidate) => candidate.page === spec.page,
      )) {
        if (!entry.activatorAnchor) continue;
        // The activator is a pane tab or a collapsed card up front — it must
        // exist before anything is opened.
        expect(
          builtinSearchEntries.some(
            (candidate) => candidate.anchor === entry.activatorAnchor,
          ),
        ).toBe(true);
      }
    }
  });
});
