import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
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

/** Row labels currently rendered in the nav rail (exact text, no substring
 *  collisions like "Qoder CLI" vs "Qoder CLI CN"). */
function navLabels(): string[] {
  const nav = document.querySelector("nav");
  if (!nav) throw new Error("nav rail not rendered");
  return [...nav.querySelectorAll("button, span")]
    .map((el) => el.textContent?.trim() ?? "")
    .filter(Boolean);
}

/** Item labels under one section heading. The rail renders every group as a
 *  heading directly above its item buttons, so the heading scopes the
 *  lookup: a static heading span's parent is the group, a collapsible
 *  heading is a chevron toggle wrapping the label. Folded items stay in the
 *  DOM (the md+ rail hides the list with a class), so they still count. */
function itemsUnder(labelKey: string): string[] {
  const label = i18n.t(labelKey);
  const heading = [...document.querySelectorAll("nav span")].find(
    (el) => el.textContent?.trim() === label,
  );
  if (!heading) throw new Error(`section heading not rendered: ${labelKey}`);
  const group =
    heading.closest("button")?.parentElement ?? heading.parentElement;
  return [
    ...(group?.querySelectorAll("button:not([aria-expanded])") ?? []),
  ].map((button) => button.textContent?.trim() ?? "");
}

/** Chevron toggle of a collapsible group (item rows never carry the
 *  attribute, so it identifies the heading button on its own). */
function groupToggle(labelKey: string): HTMLButtonElement {
  const label = i18n.t(labelKey);
  const toggle = [
    ...document.querySelectorAll<HTMLButtonElement>("nav button[aria-expanded]"),
  ].find((button) => button.textContent?.trim() === label);
  if (!toggle) throw new Error(`group toggle not rendered: ${labelKey}`);
  return toggle;
}

/** Item list a group heading owns (the heading's next sibling). */
function itemsContainerOf(labelKey: string): HTMLElement {
  const label = i18n.t(labelKey);
  const heading = [...document.querySelectorAll("nav button, nav span")].find(
    (el) => el.textContent?.trim() === label,
  );
  const container = heading?.nextElementSibling;
  if (!(container instanceof HTMLElement)) {
    throw new Error(`item list not rendered: ${labelKey}`);
  }
  return container;
}

/** Rail block that owns a section heading (the block carries the group's
 *  spacing classes). */
function groupBlock(labelKey: string): HTMLElement {
  const label = i18n.t(labelKey);
  const heading = [...document.querySelectorAll("nav button, nav span")].find(
    (el) => el.textContent?.trim() === label,
  );
  const block =
    heading?.closest("button")?.parentElement ?? heading?.parentElement;
  if (!(block instanceof HTMLElement)) {
    throw new Error(`group block not rendered: ${labelKey}`);
  }
  return block;
}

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



describe("SettingsPage misc rail", () => {
  it("lists About and Performance diagnostics in that order, without Beta features", async () => {
    await render([]);

    const labels = navLabels();
    const aboutAt = labels.indexOf(i18n.t("settings.about"));
    const diagnosticsAt = labels.indexOf(i18n.t("diagnostics.title"));
    expect(labels).not.toContain(i18n.t("settings.betaFeatures"));
    expect(aboutAt).toBeGreaterThan(-1);
    expect(diagnosticsAt).toBeGreaterThan(aboutAt);
  });
});

describe("SettingsPage sections", () => {
  it("groups every page into the six sections, in rail order", async () => {
    await render([]);

    const labels = navLabels();
    // Shortcuts is a single-page group: it keeps its rail slot (between
    // Agents and tools and Advanced) but carries no heading, which would only
    // repeat the page name — so its slot is located by the page row.
    const order = [
      labels.indexOf(i18n.t("settings.groupGeneral")),
      labels.indexOf(i18n.t("settings.groupEngines")),
      labels.indexOf(i18n.t("settings.groupProjects")),
      labels.indexOf(i18n.t("settings.groupAgents")),
      labels.indexOf(i18n.t("settings.mcp")),
      labels.indexOf(i18n.t("shortcuts.sectionTitle")),
      labels.indexOf(i18n.t("settings.groupAdvanced")),
    ];
    expect(order.every((at) => at > -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);

    expect(itemsUnder("settings.groupGeneral")).toEqual([
      i18n.t("settings.general"),
      i18n.t("settings.pet"),
      i18n.t("usage.pageTitle"),
    ]);
    expect(itemsUnder("settings.groupProjects")).toEqual([
      i18n.t("settings.workspaces"),
      i18n.t("settings.archivedSessions"),
    ]);
    expect(itemsUnder("settings.groupAgents")).toEqual([
      i18n.t("settings.agents"),
      i18n.t("settings.prompts"),
      i18n.t("settings.skills"),
      i18n.t("settings.mcp"),
    ]);
    // The Shortcuts page is the only row of its own group block, with no
    // heading above its item list.
    const shortcutsRow = railRow(i18n.t("shortcuts.sectionTitle"));
    expect(shortcutsRow).not.toBeNull();
    const shortcutsList = shortcutsRow!.parentElement!;
    expect(shortcutsList.querySelectorAll("button").length).toBe(1);
    expect(shortcutsList.parentElement!.firstElementChild).toBe(shortcutsList);
    expect(itemsUnder("settings.groupAdvanced")).toEqual([
      i18n.t("settings.proxy"),
      i18n.t("settings.webAccess"),
      i18n.t("settings.mcpServer"),
      i18n.t("settings.about"),
      i18n.t("diagnostics.title"),
    ]);
  });
});

describe("SettingsPage CLI rail", () => {
  it("buckets uninstalled CLIs under Not installed, disabled ones under Disabled", async () => {
    await render([
      engine("claude", true, true),
      engine("codex", true, false),
      engine("qoder", false, true),
      engine("agy", false, false),
    ]);

    // Headings stay visible while folded, so every bucket is discoverable.
    const labels = navLabels();
    expect(labels).toContain("Claude Code");
    expect(labels).toContain("Codex CLI");
    expect(labels).toContain("Qoder CLI");
    expect(labels).toContain("Antigravity CLI");

    // Main rail holds only the installed+enabled CLI.
    expect(itemsUnder("settings.groupEngines")).toEqual(["Claude Code"]);

    // Not installed holds every uninstalled CLI (the probe lists 4 engines, the
    // rail registers all of them); Disabled only the installed disabled one — an
    // uninstalled CLI never lands in the disabled bucket.
    const missingItems = itemsUnder("settings.cliNotInstalledGroup");
    expect(missingItems).toEqual(
      expect.arrayContaining(["Qoder CLI", "Antigravity CLI"]),
    );
    expect(missingItems).not.toContain("Claude Code");
    expect(missingItems).not.toContain("Codex CLI");
    expect(itemsUnder("settings.cliDisabledGroup")).toEqual(["Codex CLI"]);

    // Not installed sorts before Disabled in the rail.
    const missingAt = labels.indexOf(i18n.t("settings.cliNotInstalledGroup"));
    const disabledAt = labels.indexOf(i18n.t("settings.cliDisabledGroup"));
    expect(missingAt).toBeGreaterThan(-1);
    expect(disabledAt).toBeGreaterThan(missingAt);
  });

  it("tucks the two buckets under the CLI Management rail (tighter gap than a section)", async () => {
    await render([
      engine("claude", true, true),
      engine("codex", true, false),
      engine("qoder", false, true),
    ]);

    // Both buckets carry the negative top margin that shrinks the 24px
    // section gap to 12px; full rail sections never do — PI CLI
    // (≡ the last main-rail row) must stay 24px above Not installed.
    for (const key of [
      "settings.cliNotInstalledGroup",
      "settings.cliDisabledGroup",
    ]) {
      expect(groupBlock(key).className).toContain("md:-mt-3");
    }
    expect(groupBlock("settings.groupEngines").className).not.toContain(
      "md:-mt-3",
    );
    expect(groupBlock("settings.groupGeneral").className).not.toContain(
      "md:-mt-3",
    );
  });

  it("keeps every CLI while the engine probe is out (empty list = unknown)", async () => {
    await render([]);

    const labels = navLabels();
    expect(labels).toContain("Claude Code");
    expect(labels).toContain("Qoder CLI");
    expect(labels).toContain("Antigravity CLI");
  });

  it("folds the two buckets by default and toggles them on click", async () => {
    await render([
      engine("claude", true, true),
      engine("codex", true, false),
      engine("qoder", false, true),
    ]);

    // CLI Management starts open; Not installed and Disabled start folded (their lists carry
    // the md+ hide class so the mobile rail keeps every item).
    expect(groupToggle("settings.groupEngines").getAttribute("aria-expanded")).toBe(
      "true",
    );
    for (const key of [
      "settings.cliNotInstalledGroup",
      "settings.cliDisabledGroup",
    ]) {
      expect(groupToggle(key).getAttribute("aria-expanded")).toBe("false");
      expect(itemsContainerOf(key).className).toContain("md:hidden");
    }

    act(() => groupToggle("settings.cliNotInstalledGroup").click());
    expect(groupToggle("settings.cliNotInstalledGroup").getAttribute("aria-expanded")).toBe(
      "true",
    );
    expect(itemsContainerOf("settings.cliNotInstalledGroup").className).not.toContain(
      "md:hidden",
    );

    act(() => groupToggle("settings.cliNotInstalledGroup").click());
    expect(groupToggle("settings.cliNotInstalledGroup").getAttribute("aria-expanded")).toBe(
      "false",
    );
  });

  it("leaves the other rail groups as static headings", async () => {
    await render([
      engine("claude", true, true),
      engine("codex", true, false),
      engine("qoder", false, true),
    ]);

    // The three CLI sections fold; other groups stay static.
    expect(document.querySelectorAll("nav button[aria-expanded]").length).toBe(3);
    const systemHeading = [...document.querySelectorAll("nav span")].find(
      (el) => el.textContent?.trim() === i18n.t("settings.groupGeneral"),
    );
    expect(systemHeading).toBeTruthy();
    expect(systemHeading?.closest("button")).toBeNull();
  });

  it("trails the fold chevron after the heading label", async () => {
    await render([
      engine("claude", true, true),
      engine("codex", true, false),
      engine("qoder", false, true),
    ]);

    // The chevron is the heading row's trailing element, so the label keeps
    // the rail's left text inset (same column as a static heading like System)
    // instead of sitting in the item-icon column.
    for (const key of [
      "settings.groupEngines",
      "settings.cliNotInstalledGroup",
      "settings.cliDisabledGroup",
    ]) {
      const toggle = groupToggle(key);
      expect(toggle.firstElementChild?.textContent).toBe(i18n.t(key));
      expect(toggle.lastElementChild?.tagName.toLowerCase()).toBe("svg");
    }
  });


describe("SettingsPage capabilities rail", () => {
  it("keeps Skills and MCP in the static Agents and tools section", async () => {
    await render([]);

    const labels = navLabels();
    const enginesAt = labels.indexOf(i18n.t("settings.groupEngines"));
    const agentsAt = labels.indexOf(i18n.t("settings.groupAgents"));
    expect(enginesAt).toBeGreaterThan(-1);
    expect(agentsAt).toBeGreaterThan(enginesAt);
    expect(labels.indexOf(i18n.t("settings.skills"))).toBeGreaterThan(agentsAt);
    expect(labels.indexOf(i18n.t("settings.mcp"))).toBeGreaterThan(
      labels.indexOf(i18n.t("settings.skills")),
    );
    // A static heading (no fold toggle), like every section but the engines.
    const agentsHeading = [...document.querySelectorAll("nav span")].find(
      (el) => el.textContent?.trim() === i18n.t("settings.groupAgents"),
    );
    expect(agentsHeading).toBeTruthy();
    expect(agentsHeading?.closest("button")).toBeNull();
  });

  it("does not load the Skills page (or its IPC) when ordinary settings open", async () => {
    await render([]);
    // Only the landing stub is mounted; the capability sections stay behind
    // React.lazy and their data hooks never run.
    expect(document.body.textContent).toContain("stub page");
    expect(document.body.textContent).not.toContain(i18n.t("skills.tabs.installed"));
  });

  it(
    "deep-links to the Skills page through the lazy loader",
    async () => {
      useChatStore.setState({ engines: [] });
      await act(async () => {
        root.render(
          <MemoryRouter initialEntries={[`/settings?page=skills`]}>
            <SettingsPage />
          </MemoryRouter>,
        );
      });
      // The rail selection is immediate; the body loads lazily (Vitest
      // transforms the chunk on demand) through the Suspense fallback. jsdom
      // reports as a web runtime, so the page's own desktop-only gate is the
      // loaded evidence.
      const skillsRow = railRow(i18n.t("settings.skills"));
      expect(skillsRow?.getAttribute("aria-current")).toBe("page");
      expect(document.body.textContent).toContain(i18n.t("common.loading"));
      // The wait covers an on-demand transform, not a timeout we expect to hit:
      // inside a saturated full-suite run (many workers, cold cache) the Skills
      // chunk has taken >10s to appear. The assertion is unchanged — only the
      // window it is allowed to need is.
      await vi.waitFor(
        () => {
          expect(document.body.textContent).toContain(i18n.t("skills.desktopOnly"));
        },
        { timeout: 40000, interval: 50 },
      );
    },
    60000,
  );
});

  it("unfolds the bucket that holds a deep-linked page", async () => {
    // A CLI-keyed stub section (unknown engine id) lands in Not installed once the
    // probe is in, and renders a stub body instead of a real config page.
    const dispose = settingsRegistry.register({
      id: "cli:stubcli",
      key: "cli:stubcli",
      label: () => "Stub CLI",
      group: "cli",
      order: 98,
      component: () => <div>stub cli page</div>,
    });
    try {
      await render([engine("claude", true, true)], "cli:stubcli");

      expect(
        groupToggle("settings.cliNotInstalledGroup").getAttribute("aria-expanded"),
      ).toBe("true");
      // The fold is user-owned: collapsing it now must stick.
      act(() => groupToggle("settings.cliNotInstalledGroup").click());
      expect(
        groupToggle("settings.cliNotInstalledGroup").getAttribute("aria-expanded"),
      ).toBe("false");
    } finally {
      // Dropping the stub re-renders the open page back to General (the
      // unknown-key fallback) and GeneralSection reads settings on mount;
      // flush both inside act like every other render in this file.
      await act(async () => {
        dispose();
      });
    }
  });
});

