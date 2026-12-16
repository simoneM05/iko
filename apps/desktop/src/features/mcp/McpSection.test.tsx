import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  McpConfigEntry,
  McpEngineInventory,
  McpInventory,
  McpRuntimeSection,
} from "@thock/mcp/features/mcp/types";

const api = vi.hoisted(() => ({
  inventory: vi.fn(),
  setEnabled: vi.fn(),
  setLaunchMode: vi.fn(),
  probe: vi.fn(),
}));

vi.mock("@thock/mcp/features/mcp/api", () => ({
  McpHubError: class McpHubError extends Error {
    code: string;
    constructor(code: string, message: string) {
      super(message);
      this.code = code;
    }
  },
  mcpApi: api,
}));

// ipc.ts subscribes to settings://changed at module scope; the stub keeps
// that subscription inert (the real transport needs Tauri internals).
vi.mock("@thock/ipc/transport", () => ({
  isWeb: false,
  listen: async () => () => {},
}));

import i18n from "@thock/i18n";
import { useChatStore } from "@thock/chat/features/chat/store";
import { engineLabel } from "@thock/mcp/features/mcp/labels";
import { useMcpProbeStore } from "@thock/mcp/features/mcp/probe-store";
import { McpSection } from "@thock/mcp/features/mcp/McpSection";

declare global {
  // eslint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

function claudeUser(): McpConfigEntry {
  return {
    id: "claude_user:alpha",
    engine: "claude",
    name: "alpha",
    source: "claude_user",
    scope: "user",
    workspaceFile: false,
    path: "/home/u/.claude.json",
    format: "json",
    enabled: true,
    transport: "stdio",
    command: "npx",
    argsCount: 2,
    url: null,
    envKeys: ["API_KEY"],
    headerKeys: [],
    writable: false,
    updatable: true,
    deletable: true,
    readonlyReason: "Claude Code exposes no verifiable native disable switch for this source, so it is shown read-only",
    version: "v1",
  };
}

function claudeProject(): McpConfigEntry {
  return {
    id: "claude_project:beta",
    engine: "claude",
    name: "beta",
    source: "claude_project",
    scope: "project",
    workspaceFile: true,
    path: "/ws/.mcp.json",
    format: "json",
    enabled: false,
    transport: "http",
    command: null,
    argsCount: 0,
    url: "https://example.com/mcp?token=***",
    envKeys: [],
    headerKeys: ["Authorization"],
    writable: true,
    readonlyReason: null,
    version: "v2",
  };
}

function connectedProbe(tools = ["a"], toolCount = tools.length) {
  return {
    status: "connected" as const,
    message: null,
    tools,
    toolCount,
    serverName: "fake",
    protocolVersion: "2025-06-18",
    elapsedMs: 7,
  };
}

function noSession(): McpRuntimeSection {
  return {
    status: "no_session",
    reason: null,
    workspace: "/ws",
    sessionId: null,
    collectedAt: null,
    entries: [],
  };
}

/** One engine partition; defaults to a plain native engine with no config. */
function engine(
  id: McpEngineInventory["id"],
  overrides: Partial<McpEngineInventory> = {},
): McpEngineInventory {
  return {
    id,
    available: true,
    support: "native",
    sources: [],
    config: { entries: [], errors: [] },
    runtime: noSession(),
    ...overrides,
  };
}

function payload(overrides: Partial<McpInventory> = {}): McpInventory {
  return {
    engines: [
      engine("claude", {
        config: { entries: [claudeUser(), claudeProject()], errors: [] },
      }),
      engine("codex", {
        available: false,
        sources: [
          { source: "codex_user", path: "/home/u/.codex/config.toml", exists: true },
        ],
        config: {
          entries: [
            {
              ...claudeProject(),
              id: "codex_user:gamma",
              engine: "codex",
              name: "gamma",
              source: "codex_user",
              path: "/home/u/.codex/config.toml",
              format: "toml",
              enabled: true,
              writable: true,
              readonlyReason: null,
            },
          ],
          errors: [],
        },
        runtime: {
          status: "unsupported",
          reason: null,
          workspace: null,
          sessionId: null,
          collectedAt: null,
          entries: [],
        },
      }),
      engine("kimi", {
        sources: [
          {
            source: "kimi_user",
            path: "/home/u/.kimi-code/mcp.json",
            exists: false,
          },
          {
            source: "kimi_local",
            path: "/ws/.kimi-code/mcp.json",
            exists: false,
          },
        ],
      }),
      engine("pi", { available: false, support: "none" }),
    ],
    collectedAt: 1,
    ...overrides,
  };
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  api.inventory.mockReset();
  api.setEnabled.mockReset();
  api.setLaunchMode.mockReset();
  api.probe.mockReset();
  api.inventory.mockResolvedValue(payload());
  api.setEnabled.mockResolvedValue(claudeProject());
  api.setLaunchMode.mockResolvedValue(undefined);
  api.probe.mockResolvedValue(connectedProbe());
  useMcpProbeStore.setState({ results: {}, pending: {}, runningAll: false, error: null });
  useChatStore.setState({ active: null });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  useChatStore.setState({ active: null });
  window.location.hash = "";
});

async function renderSection() {
  await act(async () => {
    root.render(<McpSection />);
  });
}

function buttonExact(text: string): HTMLButtonElement {
  const button = [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (item) => item.textContent?.trim() === text,
  );
  if (!button) throw new Error(`button not found: ${text}`);
  return button;
}

/** Engine pill: label (+ optional count badge) inside an aria-pressed tab. */
function engineTab(label: string): HTMLButtonElement {
  const button = [
    ...document.querySelectorAll<HTMLButtonElement>('button[aria-pressed]'),
  ].find((item) => (item.textContent ?? "").trim().startsWith(label));
  if (!button) throw new Error(`engine tab not found: ${label}`);
  return button;
}

describe("McpSection", () => {
  it("offers configuration management only for sources and entries with permissions", async () => {
    const codexProject: McpConfigEntry = {
      ...claudeProject(), id: "codex_project:project", name: "project", engine: "codex", source: "codex_project",
    };
    const codexUser: McpConfigEntry = {
      ...codexProject,
      id: "codex_user:user",
      name: "user",
      source: "codex_user",
      scope: "user",
      workspaceFile: false,
      updatable: true,
      deletable: true,
    };
    api.inventory.mockResolvedValue(payload({ engines: [
      engine("claude", {
        sources: [{ source: "claude_user", path: "claude.json", exists: true }],
        config: { entries: [claudeProject()], errors: [] },
      }),
      engine("codex", {
        sources: [
          { source: "codex_user", path: "config.toml", exists: true, creatable: true,
            crudForm: { transports: ["stdio", "http"], enabledOnCreate: true, workingDirectory: true } },
          { source: "codex_project", path: ".codex/config.toml", exists: true, creatable: false, crudReasonCode: "unsafe_workspace_file" },
        ],
        config: { entries: [codexUser, codexProject], errors: [] },
      }),
    ] }));
    await renderSection();
    expect(document.body.textContent).not.toContain("Add server");
    expect(document.querySelector('[aria-label="Edit beta"]')).toBeNull();
    await act(async () => engineTab("Codex").click());
    expect(buttonExact("Add server")).toBeTruthy();
    expect(document.querySelector('li > button[aria-label="Edit user"]')).not.toBeNull();
    expect(document.querySelector('li > button[aria-label="Delete user"]')).not.toBeNull();
    expect(document.querySelector('[aria-label="Edit project"]')).toBeNull();
    expect(document.querySelector('[aria-label="Delete project"]')).toBeNull();
    expect(document.body.textContent).toContain("Servers cannot be changed through project config links or paths outside the workspace.");
  });

  it.each([
    ["codex", "codex_user", "codex_project", ".codex/config.toml"],
    ["omp", "omp_user", "omp_project", ".omp/mcp.json"],
  ] as const)("offers management for both %s scopes when the backend allows it", async (id, userSource, projectSource, projectPath) => {
    const userPath = `/home/u/${projectPath}`;
    const project: McpConfigEntry = {
      ...claudeProject(), id: `${projectSource}:project`, engine: id, name: "project", source: projectSource,
      path: projectPath, updatable: true, deletable: true,
    };
    const user: McpConfigEntry = {
      ...project, id: `${userSource}:user`, name: "user", source: userSource, scope: "user",
      workspaceFile: false, path: userPath,
    };
    api.inventory.mockResolvedValue(payload({ engines: [engine(id, {
      sources: [user, project].map(({ source, path }) => ({
        source, path, exists: true, creatable: true,
        crudForm: { transports: ["stdio", "http"], enabledOnCreate: true, workingDirectory: true },
      })),
      config: { entries: [user, project], errors: [] },
    })] }));
    await renderSection();
    await act(async () => {
      for (const type of ["pointerdown", "mousedown", "mouseup", "click"]) {
        buttonExact("Add server to…").dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
      }
    });
    const menu = document.querySelector('[role="dialog"][aria-label="Add server"]');
    const items = [...(menu?.querySelectorAll("button") ?? [])];
    expect(items.map((item) => item.textContent?.trim())).toEqual(
      [userSource, projectSource].map((source) => i18n.t(`mcp.source.${source}`)),
    );
    await act(async () => items[1].click());
    expect(document.body.textContent).toContain("Add MCP server");
    expect(document.body.textContent).toContain(projectPath);
    expect(document.querySelector('[role="dialog"][aria-label="Add server"]')).toBeNull();
    for (const name of ["user", "project"]) {
      expect(document.querySelector(`[aria-label="Edit ${name}"]`)).not.toBeNull();
      expect(document.querySelector(`[aria-label="Delete ${name}"]`)).not.toBeNull();
    }
    expect(document.body.textContent).not.toContain("Adding, editing, and deleting servers is unavailable");
    if (id === "codex") expect(document.body.textContent).toContain("trusted workspace only");
  });

  it("shows an unadapted source without managing or automatically checking its services", async () => {
    const kimi: McpConfigEntry = {
      ...claudeProject(),
      id: "kimi_user:example",
      engine: "kimi",
      name: "example",
      source: "kimi_user",
      scope: "user",
      workspaceFile: false,
      path: "/home/u/.kimi-code/mcp.json",
      enabled: true,
      writable: false,
      readonlyReasonCode: "unverified_write",
    };
    api.inventory.mockResolvedValue(payload({ engines: [
      engine("kimi", {
        sources: [
          { source: "kimi_user", path: kimi.path, exists: true, creatable: false, crudReasonCode: "unverified" },
        ],
        config: { entries: [kimi], errors: [] },
      }),
    ] }));
    await renderSection();
    expect(document.body.textContent).toContain("MCP configuration management is not available for this source. Existing configuration can still be viewed.");
    expect(document.body.textContent).toContain(kimi.name);
    expect(document.body.textContent).not.toContain("Add server");
    expect(document.querySelector('[aria-label="Edit example"], [aria-label="Delete example"]')).toBeNull();
    expect(api.probe).not.toHaveBeenCalled();
    await act(async () => buttonExact("Check all").click());
    expect(api.probe).toHaveBeenCalledWith(kimi, null);
  });

  it("keeps config and runtime separate; a read-only entry keeps an inert switch with its reason", async () => {
    await renderSection();
    expect(document.body.textContent).toContain("alpha");
    expect(document.body.textContent).toContain("beta");
    // Runtime section explains why it is empty instead of claiming no servers.
    expect(document.body.textContent).toContain("Runtime inventory");
    expect(document.body.textContent).toContain("No running session, so runtime state cannot be observed");
    // Read-only entry: the switch stays and shows the real state, but it is
    // inert and carries the reason — no lock icon in its place.
    const alphaRow = [...document.querySelectorAll("li")].find((row) =>
      row.textContent?.includes("alpha"),
    );
    const toggle = alphaRow?.querySelector<HTMLButtonElement>('button[aria-label="Enable alpha"]');
    expect(toggle?.getAttribute("aria-pressed")).toBe("true");
    expect(toggle?.getAttribute("aria-disabled")).toBe("true");
    expect(toggle?.getAttribute("title")).toContain("shown read-only");
    expect(alphaRow?.querySelector("svg.lucide-lock")).toBeNull();
    await act(async () => {
      toggle?.click();
    });
    expect(api.setEnabled).not.toHaveBeenCalled();
  });

  it("keeps the enable switch in the detail dialog for a read-only entry, disabled", async () => {
    await renderSection();
    await act(async () => {
      document.querySelector<HTMLButtonElement>('button[aria-label="View alpha details"]')?.click();
    });
    const dialogSwitch = document.querySelector<HTMLButtonElement>(
      '[role="dialog"] [role="switch"][aria-label="Enable alpha"]',
    );
    expect(dialogSwitch?.getAttribute("aria-checked")).toBe("true");
    expect(dialogSwitch?.disabled).toBe(true);
  });

  it("tells why a Claude entry's switch is inert when no workspace is open", async () => {
    // Claude records enable state per workspace: with no workspace the backend sends only a reason code, no literal text.
    api.inventory.mockResolvedValue(
      payload({
        engines: [
          engine("claude", {
            config: {
              entries: [
                { ...claudeUser(), readonlyReason: null, readonlyReasonCode: "needs_workspace" },
              ],
              errors: [],
            },
          }),
        ],
      }),
    );
    await renderSection();
    const toggle = document.querySelector<HTMLButtonElement>('button[aria-label="Enable alpha"]');
    expect(toggle?.getAttribute("aria-disabled")).toBe("true");
    // A bare "Read-only" leaves the user guessing why the switch does nothing.
    expect(toggle?.getAttribute("title")).not.toBe("Read-only");
    expect(toggle?.getAttribute("title")).toContain("workspace");
  });

  it("switches engines and shows the not-installed notice for Codex", async () => {
    await renderSection();
    await act(async () => {
      engineTab("Codex CLI").click();
    });
    expect(document.body.textContent).toContain("gamma");
    expect(document.body.textContent).not.toContain("alpha");
    expect(document.body.textContent).toContain("This CLI is not installed");
    expect(document.body.textContent).toContain("This engine does not expose runtime queries");
  });

  it("toggles a writable entry without opening its detail dialog", async () => {
    await renderSection();
    const betaRow = [...document.querySelectorAll("li")].find((row) =>
      row.textContent?.includes("beta"),
    );
    const toggle = betaRow?.querySelector<HTMLButtonElement>('button[aria-label="Enable beta"]');
    // Icon-only: the state lives in aria-pressed, not in visible text.
    expect(toggle?.getAttribute("aria-pressed")).toBe("false");
    expect(toggle?.textContent).toBe("");
    await act(async () => {
      toggle?.click();
    });
    expect(api.setEnabled).toHaveBeenCalledWith(
      expect.objectContaining({ id: "claude_project:beta" }),
      true,
      null,
    );
    expect(api.inventory).toHaveBeenCalledTimes(2);
    // The row click opens details; the switch must not.
    expect(document.querySelector('[aria-label="View beta details"]')).toBeTruthy();
    expect(
      [...document.querySelectorAll("h3")].some((heading) =>
        heading.textContent?.includes("beta"),
      ),
    ).toBe(false);
  });

  it("distinguishes a source parse error from an empty config list", async () => {
    api.inventory.mockResolvedValue(
      payload({
        engines: [
          engine("claude", {
            config: {
              entries: [],
              errors: [
                {
                  source: "claude_project",
                  path: "/ws/.mcp.json",
                  message: "/ws/.mcp.json: invalid JSON: boom",
                },
              ],
            },
          }),
          payload().engines[1],
        ],
      }),
    );
    await renderSection();
    expect(document.body.textContent).toContain("invalid JSON");
    expect(document.body.textContent).toContain("/ws/.mcp.json");
    expect(document.body.textContent).toContain("No MCP configuration to show for this engine");
  });

  it("renders a tab per engine, including ones without MCP", async () => {
    await renderSection();
    for (const label of ["Claude Code", "Codex CLI", "Kimi CLI", "PI CLI"]) {
      expect(engineTab(label)).toBeTruthy();
    }
    await act(async () => {
      engineTab("PI CLI").click();
    });
    expect(document.body.textContent).toContain("PI CLI does not ship MCP");
    // No config inventory is faked for an engine that has no MCP at all.
    expect(document.body.textContent).not.toContain("Config inventory");
  });

  it("covers every engine the backend drives (mirrors config::ENGINES)", async () => {
    const all = [
      "claude",
      "kimi",
      "grok",
      "codex",
      "pi",
      "omp",
      "dsh",
      "agy",
      "opencode",
      "qoder",
      "qoder-cn",
    ] as const;
    api.inventory.mockResolvedValue(payload({
      engines: all.map((id) => engine(id, { support: id === "pi" ? "none" : "native" })),
    }));
    await renderSection();
    const labels = all.map((id) => engineLabel(id));
    // Every engine has a tab and a brand name (backend ENGINES → CLI_DISPLAY_NAMES has no gaps).
    expect(labels).toHaveLength(11);
    expect(new Set(labels).size).toBe(11);
    for (const label of labels) {
      expect(engineTab(label)).toBeTruthy();
    }
  });

  it("lists the source files it reads when an engine has no entries yet", async () => {
    await renderSection();
    await act(async () => {
      engineTab("Kimi CLI").click();
    });
    expect(document.body.textContent).toContain("Files this page reads");
    expect(document.body.textContent).toContain("/home/u/.kimi-code/mcp.json");
    expect(document.body.textContent).toContain("/ws/.kimi-code/mcp.json");
    expect(document.body.textContent).toContain("(not created yet)");
  });

  it("localizes the read-only reason code and deep links the engine tab", async () => {
    api.inventory.mockResolvedValue(
      payload({
        engines: [
          payload().engines[0],
          engine("kimi", {
            config: {
              entries: [
                {
                  ...claudeProject(),
                  id: "kimi_user:alpha",
                  engine: "kimi",
                  source: "kimi_user",
                  path: "/home/u/.kimi-code/mcp.json",
                  writable: false,
                  readonlyReason: null,
                  readonlyReasonCode: "unverified_write",
                },
              ],
              errors: [],
            },
          }),
        ],
      }),
    );
    window.location.hash = "#/settings?page=mcp&engine=kimi";
    await renderSection();
    // The deep link selected Kimi without a click.
    expect(engineTab("Kimi CLI").getAttribute("aria-pressed")).toBe("true");
    // The switch's title carries the localized reason, not the raw code.
    expect(document.body.textContent).not.toContain("unverified_write");
    const toggle = document.querySelector<HTMLElement>('[title*="is not verified against the real CLI on this machine"]');
    expect(toggle?.tagName).toBe("BUTTON");
    expect(toggle?.getAttribute("aria-disabled")).toBe("true");
  });

  it("searches runtime entries too, with a distinct no-match message", async () => {
    api.inventory.mockResolvedValue(
      payload({
        engines: [
          {
            ...payload().engines[0],
            runtime: {
              status: "ready",
              reason: null,
              workspace: "/ws",
              sessionId: "s-1",
              collectedAt: Date.now(),
              entries: [
                {
                  name: "alpha-tools",
                  status: "connected",
                  toolNames: ["search", "fetch"],
                  resourcesCount: 0,
                  templatesCount: 0,
                },
                {
                  name: "beta-tools",
                  status: "failed",
                  toolNames: [],
                  resourcesCount: 0,
                  templatesCount: 0,
                },
              ],
            },
          },
          payload().engines[1],
        ],
      }),
    );
    await renderSection();
    expect(document.body.textContent).toContain("alpha-tools");
    expect(document.body.textContent).toContain("beta-tools");

    await act(async () => {
      const input = document.querySelector<HTMLInputElement>('input[placeholder]');
      if (!input) throw new Error("search input missing");
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value",
      )?.set;
      setter?.call(input, "alpha");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(document.body.textContent).toContain("alpha-tools");
    expect(document.body.textContent).not.toContain("beta-tools");

    await act(async () => {
      const input = document.querySelector<HTMLInputElement>('input[placeholder]');
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value",
      )?.set;
      setter?.call(input, "ghost");
      input?.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(document.body.textContent).toContain("No matching server");
  });

  it("filters to runtime only and hides the config section", async () => {
    await renderSection();
    await act(async () => {
      buttonExact("Runtime").click();
    });
    expect(document.body.textContent).not.toContain("alpha");
    expect(document.body.textContent).toContain("Runtime inventory");
  });

  it("checks on open, reuses fresh results, and re-checks only on demand", async () => {
    api.probe.mockImplementation(async (entry: McpConfigEntry) => {
      if (entry.name === "alpha") return connectedProbe(["a", "b"]);
      return {
        status: "needs_auth",
        message: "Server requires authentication (HTTP 401)",
        tools: [],
        toolCount: 0,
        serverName: null,
        protocolVersion: null,
        elapsedMs: 5,
      };
    });
    await renderSection();
    // Check on open: only enabled, checkable entries of the current engine run (beta is disabled in the fixture).
    await vi.waitFor(() => {
      expect(document.body.textContent).toContain("Connected · 2 tools");
    });
    expect(api.probe.mock.calls.map((call) => call[0].name)).toEqual(["alpha"]);

    // Mount again (≈ quickly reopening): fresh results are reused without starting the server again.
    act(() => root.unmount());
    root = createRoot(container);
    api.probe.mockClear();
    await renderSection();
    await act(async () => {
      await Promise.resolve();
    });
    expect(api.probe).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("Connected · 2 tools");

    // A manual "Check all" forces a re-run (again only for enabled entries).
    await act(async () => {
      buttonExact("Check all").click();
    });
    await vi.waitFor(() => {
      expect(api.probe).toHaveBeenCalledTimes(1);
      expect(api.probe.mock.calls[0][0].name).toBe("alpha");
    });
  });

  it("never auto-probes an on-demand entry: probing would start the server it defers", async () => {
    const gamma: McpConfigEntry = { ...claudeUser(), id: "claude_user:gamma", name: "gamma" };
    api.inventory.mockResolvedValue(
      payload({
        engines: [
          engine("claude", {
            config: {
              entries: [{ ...claudeUser(), launchMode: "onDemand" }, gamma],
              errors: [],
            },
          }),
        ],
      }),
    );
    await renderSection();
    // gamma (eager) is probed; once that lands the auto-probe pass is over.
    await vi.waitFor(() => {
      expect(api.probe).toHaveBeenCalled();
    });
    expect(api.probe.mock.calls.map((call) => call[0].name)).toEqual(["gamma"]);
    // The on-demand row says so instead of looking idle.
    const alphaRow = [...document.querySelectorAll("li")].find((li) =>
      li.textContent?.includes("alpha"),
    );
    const launch = alphaRow?.querySelector('button[aria-label="Start alpha on demand"]');
    expect(launch?.getAttribute("aria-pressed")).toBe("true");
    expect(launch?.textContent).toBe("");
  });

  it("switches launch mode from the row icon, and a blocked entry explains instead of writing", async () => {
    api.inventory.mockResolvedValue(
      payload({
        engines: [
          engine("claude", {
            config: {
              entries: [
                claudeUser(),
                { ...claudeProject(), enabled: true, launchModeUnsupported: "transport" },
              ],
              errors: [],
            },
          }),
        ],
      }),
    );
    await renderSection();
    const alphaLaunch = document.querySelector<HTMLButtonElement>(
      'button[aria-label="Start alpha on demand"]',
    );
    expect(alphaLaunch?.getAttribute("aria-pressed")).toBe("false");
    await act(async () => {
      alphaLaunch?.click();
    });
    expect(api.setLaunchMode).toHaveBeenCalledWith(
      expect.objectContaining({ id: "claude_user:alpha" }),
      "onDemand",
      null,
    );

    api.setLaunchMode.mockClear();
    const betaLaunch = document.querySelector<HTMLButtonElement>(
      'button[aria-label="Start beta on demand"]',
    );
    // Still hoverable/focusable so the reason tooltip shows; the click is inert.
    expect(betaLaunch?.getAttribute("aria-disabled")).toBe("true");
    expect(betaLaunch?.hasAttribute("disabled")).toBe(false);
    expect(
      betaLaunch?.getAttribute("title") || betaLaunch?.getAttribute("aria-description"),
    ).toContain("Only stdio servers can start on demand");
    await act(async () => {
      betaLaunch?.click();
    });
    expect(api.setLaunchMode).not.toHaveBeenCalled();
  });

  it("shows the declared tool count even when the name list is truncated", async () => {
    // The detail list caps at 40 names, but the count must be the real total the server declared.
    const names = Array.from({ length: 40 }, (_, index) => `tool-${index}`);
    api.probe.mockResolvedValue(connectedProbe(names, 139));
    await renderSection();
    await vi.waitFor(() => {
      expect(document.body.textContent).toContain("Connected · 139 tools");
    });
  });

  it("skips disabled entries and shows the needs-sign-in state", async () => {
    api.inventory.mockResolvedValue(
      payload({
        engines: [
          engine("claude", {
            config: {
              entries: [
                { ...claudeUser(), id: "claude_user:beta", name: "beta", enabled: true },
                { ...claudeUser(), enabled: false },
              ],
              errors: [],
            },
          }),
          payload().engines[1],
        ],
      }),
    );
    api.probe.mockImplementation(async (entry: McpConfigEntry) =>
      entry.name === "beta"
        ? {
            status: "needs_auth" as const,
            message: "Server requires authentication (HTTP 401)",
            tools: [],
            toolCount: 0,
            serverName: null,
            protocolVersion: null,
            elapsedMs: 5,
          }
        : connectedProbe(),
    );
    await renderSection();
    await vi.waitFor(() => {
      expect(document.body.textContent).toContain("Needs sign-in");
    });
    // The disabled alpha is not started; only the enabled beta is checked.
    expect(api.probe.mock.calls.map((call) => call[0].name)).toEqual(["beta"]);
  });

  it("never auto-probes a server whose config came with the workspace", async () => {
    api.inventory.mockResolvedValue(
      payload({
        engines: [
          engine("claude", {
            config: {
              entries: [{ ...claudeProject(), enabled: true }, claudeUser()],
              errors: [],
            },
          }),
          payload().engines[1],
        ],
      }),
    );
    api.probe.mockResolvedValue(connectedProbe());
    await renderSection();
    await vi.waitFor(() => {
      expect(api.probe).toHaveBeenCalled();
    });
    // Opening the page runs only the user's own server; the repo's `.mcp.json`
    // entry waits for an explicit, confirmed check.
    expect(api.probe.mock.calls.map((call) => call[0].name)).toEqual(["alpha"]);
  });

  it("surfaces a probe transport failure next to the row", async () => {
    api.probe.mockResolvedValue({
      status: "failed",
      message: "Failed to start: No such file or directory",
      tools: [],
      toolCount: 0,
      serverName: null,
      protocolVersion: null,
      elapsedMs: 3,
    });
    await renderSection();
    const alphaRow = [...document.querySelectorAll("li")].find((row) =>
      row.textContent?.includes("alpha"),
    );
    await vi.waitFor(() => {
      expect(alphaRow?.textContent).toContain("Failed");
    });
    // The failure reason goes in the title instead of filling the row with the error text.
    expect(
      alphaRow?.querySelector('[title*="Failed to start"]'),
    ).toBeTruthy();
  });

  it("workspace switches cannot be overwritten by a late response", async () => {
    let releaseA: (value: McpInventory) => void = () => undefined;
    api.inventory.mockImplementationOnce(
      () =>
        new Promise<McpInventory>((resolve) => {
          releaseA = resolve;
        }),
    );
    const workspace = (path: string) =>
      ({
        engine: "claude",
        sessionId: null,
        workspacePath: path,
      }) as never;
    useChatStore.setState({ active: workspace("/ws-a") });
    await act(async () => {
      root.render(<McpSection />);
    });

    api.inventory.mockResolvedValue(
      payload({
        engines: [
          {
            ...payload().engines[0],
            config: {
              entries: [{ ...claudeUser(), name: "from-b" }],
              errors: [],
            },
          },
          payload().engines[1],
        ],
      }),
    );
    await act(async () => {
      useChatStore.setState({ active: workspace("/ws-b") });
    });
    expect(document.body.textContent).toContain("from-b");

    // The late /ws-a response must not replace the newer /ws-b state.
    await act(async () => {
      releaseA(
        payload({
          engines: [
            {
              ...payload().engines[0],
              config: {
                entries: [{ ...claudeUser(), name: "from-a" }],
                errors: [],
              },
            },
            payload().engines[1],
          ],
        }),
      );
    });
    expect(document.body.textContent).toContain("from-b");
    expect(document.body.textContent).not.toContain("from-a");
  });
});
