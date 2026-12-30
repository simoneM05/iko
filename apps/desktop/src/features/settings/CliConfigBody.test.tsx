import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const updateAppSettings = vi.hoisted(() => vi.fn(async (_settings: unknown) => {}));
vi.mock("@thock/ipc", () => ({
  ipc: {
    // The bin-path / custom-models rows read AppSettings on mount.
    getAppSettings: () => Promise.resolve({ customModels: {} }),
    updateAppSettings,
  },
}));
// The auth section owns its own ipc state; CliConfigBody only places it.
vi.mock("@thock/settings/features/settings/PiFamilyAuthSection", () => ({
  PiFamilyAuthSection: () => <div data-testid="pi-auth-section" />,
}));

import { CLI_DISPLAY_NAMES } from "@thock/ui/components/foundations/icons/engine-brands";
import i18n from "@thock/i18n";
import { CliConfigBody } from "@thock/settings/features/settings/CliConfigBody";
import type { CliConfigState } from "@thock/settings/features/settings/useCliConfig";

// React 18's act() requires this flag to be set by the test environment.
declare global {
  // eslint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function makeCli(over: Partial<CliConfigState> = {}): CliConfigState {
  return {
    t: i18n.t,
    config: null,
    engine: "pi",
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
    reload: vi.fn(),
    mutate: vi.fn(),
    activate: () => {},
    saveProvider: () => {},
    confirmDelete: () => {},
    ...over,
  } as CliConfigState;
}

describe("CliConfigBody disabled overlay", () => {
  let container: HTMLDivElement;
  let root: Root | null;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = null;
  });

  afterEach(async () => {
    if (root) await act(async () => root?.unmount());
    container.remove();
  });

  async function render(cli: CliConfigState) {
    root = createRoot(container);
    await act(async () => root?.render(<CliConfigBody cli={cli} />));
  }

  function overlay(): HTMLElement | null {
    const text = i18n.t("settings.cliDisabledOverlay");
    const node = Array.from(container.querySelectorAll("p")).find(
      (p) => p.textContent === text,
    );
    return (node?.parentElement as HTMLElement) ?? null;
  }

  it("disabled: overlay keeps config and channels, the auth section is not mounted, the enable switch stays reachable", async () => {
    await render(makeCli({ enabled: false }));

    const mask = overlay();
    expect(mask).not.toBeNull();
    const wrapper = mask!.parentElement!;
    // The mask is absolutely positioned over the wrapper, not inside a card.
    expect(mask!.className).toContain("absolute");
    expect(mask!.className).toContain("inset-0");

    // Config rows stay visible under the mask; the auth section is not even
    // mounted: it reads the CLI's credential store, and a disabled engine
    // must not trigger that (the mask is visual only).
    expect(wrapper.textContent).toContain(i18n.t("settings.cliOfficial"));
    expect(container.querySelector("[data-testid='pi-auth-section']")).toBeNull();
    expect(wrapper.textContent).toContain(i18n.t("settings.cliChannels"));

    // The enable switch sits above the mask, still reachable.
    const enableTitle = i18n.t("settings.cliEnableTitle", { name: "PI CLI" });
    expect(wrapper.textContent).not.toContain(enableTitle);
    expect(container.textContent).toContain(enableTitle);
  });

  it("enabled: no overlay is rendered", async () => {
    await render(makeCli({ enabled: true }));
    expect(overlay()).toBeNull();
    expect(container.querySelector("[data-testid='pi-auth-section']")).not.toBeNull();
  });
});

describe("CliEngineSettingsCard official edit entry", () => {
  let container: HTMLDivElement;
  let root: Root | null;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = null;
  });

  afterEach(async () => {
    if (root) await act(async () => root?.unmount());
    container.remove();
  });

  async function render(cli: CliConfigState) {
    root = createRoot(container);
    await act(async () => root?.render(<CliConfigBody cli={cli} />));
  }

  function editButton(): HTMLButtonElement {
    const label = i18n.t("settings.cliEdit");
    const button = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === label,
    );
    expect(button).toBeDefined();
    return button as HTMLButtonElement;
  }

  it("file-managed engine: Edit stays available while a custom channel is current", async () => {
    await render(makeCli({ engine: "claude", officialActive: false, currentId: "chan-a" }));
    expect(editButton().disabled).toBe(false);
  });

  it("file-managed engine: Edit opens the generic editor when the official config is active", async () => {
    const setOfficialEditing = vi.fn();
    await render(makeCli({ engine: "claude", officialActive: true, setOfficialEditing }));
    expect(editButton().disabled).toBe(false);
    await act(async () => editButton().click());
    expect(setOfficialEditing).toHaveBeenCalledWith(true);
  });

  it("pi/omp: Edit is never gated (files are not thock-managed)", async () => {
    await render(makeCli({ engine: "pi", officialActive: false, currentId: "chan-a" }));
    expect(editButton().disabled).toBe(false);
  });

  it("dsh: no official config row at all (no native config file)", async () => {
    await render(makeCli({ engine: "dsh" }));
    expect(container.textContent).not.toContain(i18n.t("settings.cliOfficial"));
  });

  it("codex: one path row (config home), not a separate binary override", async () => {
    await render(makeCli({ engine: "codex" }));
    expect(container.textContent).toContain(
      i18n.t("settings.cliCustomHome", { name: CLI_DISPLAY_NAMES.codex }),
    );
    expect(container.textContent).not.toContain(i18n.t("settings.cliCustomPathUnset"));
  });

  it("claude: the claude.ai connectors switch is on by default and saves the choice", async () => {
    await render(makeCli({ engine: "claude" }));
    const label = i18n.t("settings.claudeConnectors");
    const control = container.querySelector<HTMLInputElement>(`[aria-label="${label}"]`);
    expect(control).not.toBeNull();
    const isOn = () =>
      control!.checked || control!.getAttribute("aria-checked") === "true";
    expect(isOn()).toBe(true);
    await act(async () => control!.click());
    expect(updateAppSettings).toHaveBeenCalledExactlyOnceWith({
      customModels: {},
      claudeAiConnectors: false,
    });
    expect(isOn()).toBe(false);
  });

  it("other engines have no claude.ai connectors switch", async () => {
    await render(makeCli({ engine: "codex" }));
    expect(container.textContent).not.toContain(i18n.t("settings.claudeConnectors"));
  });

  it("claude: does not show a Codex config-home row", async () => {
    await render(makeCli({ engine: "claude" }));
    expect(container.textContent).not.toContain(
      i18n.t("settings.cliCustomHome", { name: CLI_DISPLAY_NAMES.codex }),
    );
  });
});
