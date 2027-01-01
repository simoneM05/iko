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
  setAccess: vi.fn(),
  createEntry: vi.fn(),
  deleteEntry: vi.fn(),
  login: vi.fn(),
  cancelLogin: vi.fn(),
  logout: vi.fn(),
  loginLink: vi.fn(),
  loginAnswer: vi.fn(),
  probe: vi.fn(),
}));
const probeConfirm = vi.hoisted(() => ({
  confirmWorkspaceProbe: vi.fn(),
  confirmedFingerprint: vi.fn(),
  forgetProbeConfirm: vi.fn(),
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

vi.mock("@thock/mcp/features/mcp/probe-confirm", () => probeConfirm);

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
import { useSignInStore } from "@thock/mcp/features/mcp/sign-in-store";
import { McpPage } from "@thock/mcp/features/mcp/McpPage";
import { openPanelPage, usePanelPage } from "@thock/workbench/panel-page";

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
const onClose = vi.fn();

beforeEach(() => {
  for (const mock of Object.values(api)) mock.mockReset();
  onClose.mockReset();
  usePanelPage.setState({ page: null, requests: 0, engine: null });
  probeConfirm.confirmWorkspaceProbe.mockReset().mockResolvedValue(false);
  probeConfirm.confirmedFingerprint.mockReset();
  probeConfirm.forgetProbeConfirm.mockReset();
  api.inventory.mockResolvedValue(payload());
  api.setEnabled.mockResolvedValue(claudeProject());
  api.setLaunchMode.mockResolvedValue(undefined);
  api.probe.mockResolvedValue(connectedProbe());
  useMcpProbeStore.setState({ results: {}, pending: {}, runningAll: false, error: null });
  useSignInStore.setState({ waiting: {}, done: {}, errors: {}, latest: null });
  localStorage.clear();
  useChatStore.setState({ active: null, drafts: {} });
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
    root.render(<McpPage onClose={onClose} />);
  });
}

const byLabel = (label: string, within: ParentNode = document) =>
  within.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
const tile = (id: string) => document.querySelector<HTMLElement>(`[data-tile="${id}"]`)!;
const card = () => document.querySelector<HTMLElement>('[role="dialog"]')!;
const texts = (selector: string, within: ParentNode = document) =>
  [...within.querySelectorAll(selector)].map((node) => node.textContent?.trim());

async function click(target: Element | null | undefined) {
  if (!target) throw new Error("nothing to click");
  await act(async () => (target as HTMLElement).click());
}
async function clickText(text: string, within: ParentNode = document) {
  await click([...within.querySelectorAll("button")].find((item) => item.textContent?.trim() === text));
}
async function openTile(id: string) {
  await click(tile(id).querySelector('button[aria-haspopup="dialog"]'));
}
/** Radix menus open on pointerdown. */
async function openMenu(trigger: Element | null) {
  await act(async () => {
    trigger!.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 }));
  });
  return [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
}
async function type(text: string, input = document.querySelector<HTMLInputElement>("label input")!) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const engineTab = (label: string) => document.querySelector<HTMLButtonElement>(`button[aria-pressed][aria-label="${label}"]`);
const oneEngine = (overrides: Partial<McpEngineInventory>) => payload({ engines: [engine("claude", overrides)] });
const entries = (...list: McpConfigEntry[]) => oneEngine({ config: { entries: list, errors: [] } });
const FORM = { transports: ["stdio", "http"] as ("stdio" | "http")[], enabledOnCreate: true, workingDirectory: false };
const claudeSource = { source: "claude_user" as const, path: "/home/u/.claude.json", exists: true, creatable: true, crudForm: FORM };
const needsAuth = { ...connectedProbe([]), status: "needs_auth" as const, message: "HTTP 401" };
const linear = (): McpConfigEntry => ({
  ...claudeUser(), id: "claude_user:linear", name: "linear", transport: "http", command: null,
  url: "https://mcp.linear.app/mcp", writable: true, readonlyReason: null,
});

describe("McpPage", () => {
  it("has its title with how many servers there are, the search, and the way back", async () => {
    await renderSection();
    const title = document.querySelector("h1")!;
    expect(title.firstChild?.textContent).toBe("MCP");
    expect(title.querySelector("span")?.textContent).toBe("2");
    expect(document.querySelectorAll("label input")).toHaveLength(1);
    expect(onClose).not.toHaveBeenCalled();
    await click(byLabel("Back to the chats"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("shows one tile per server, lit only when it is on", async () => {
    await renderSection();
    expect(tile("claude_user:alpha").dataset.lit).toBe("true");
    expect(tile("claude_project:beta").dataset.lit).toBe("false");
    expect(tile("claude_project:beta").textContent).toContain("Off");
  });

  it("keeps the switch of a read-only entry, inert and with its reason", async () => {
    await renderSection();
    const toggle = byLabel("Enable alpha", tile("claude_user:alpha"))!;
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(toggle.disabled).toBe(true);
    expect(toggle.parentElement?.title).toContain("shown read-only");
    await openTile("claude_user:alpha");
    expect(byLabel("Enable alpha", card())!.disabled).toBe(true);
  });

  it("tells why a Claude entry's switch is inert when no workspace is open", async () => {
    api.inventory.mockResolvedValue(entries({ ...claudeUser(), readonlyReason: null, readonlyReasonCode: "needs_workspace" }));
    await renderSection();
    const reason = byLabel("Enable alpha")!.parentElement!.title;
    expect(reason).not.toBe("Read-only");
    expect(reason).toContain("workspace");
  });

  it("switches a writable entry from its tile without opening it, then reads the file again", async () => {
    await renderSection();
    await click(byLabel("Enable beta"));
    expect(api.setEnabled).toHaveBeenCalledWith(expect.objectContaining({ id: "claude_project:beta" }), true, null);
    expect(api.inventory).toHaveBeenCalledTimes(2);
    expect(card()).toBeNull();
  });

  it("says why a switch did not work and reads the file again after a conflict", async () => {
    api.setEnabled.mockRejectedValue(Object.assign(new Error("config_changed"), { code: "conflict" }));
    await renderSection();
    await click(byLabel("Enable beta"));
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("Another program changed this server");
    expect(api.inventory).toHaveBeenCalledTimes(2);
  });

  it("switches engines and says when the CLI is not installed", async () => {
    await renderSection();
    await click(engineTab("Codex CLI"));
    expect(document.body.textContent).toContain("gamma");
    expect(document.body.textContent).not.toContain("alpha");
    expect(document.body.textContent).toContain("This CLI is not installed");
  });

  it("distinguishes a source parse error from an empty config list", async () => {
    api.inventory.mockResolvedValue(oneEngine({
      config: { entries: [], errors: [{ source: "claude_project", path: "/ws/.mcp.json", message: "/ws/.mcp.json: invalid JSON: boom" }] },
    }));
    await renderSection();
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("invalid JSON");
    expect(document.body.textContent).toContain("Claude Code has no service yet");
  });

  it("says so for an engine without MCP instead of showing an empty page", async () => {
    await renderSection();
    await click(engineTab("PI CLI"));
    expect(document.body.textContent).toContain("PI CLI does not ship MCP");
    expect(document.body.textContent).not.toContain("has no service yet");
  });

  it("reaches every engine the backend drives (mirrors config::ENGINES)", async () => {
    const all = ["claude", "kimi", "grok", "codex", "pi", "omp", "dsh", "agy", "opencode", "qoder", "qoder-cn"] as const;
    api.inventory.mockResolvedValue(payload({ engines: all.map((id) => engine(id, { support: id === "pi" ? "none" : "native" })) }));
    await renderSection();
    expect(document.querySelectorAll("button[aria-pressed]")).toHaveLength(4);
    const items = await openMenu(byLabel("7 more engines"));
    const labels = items.map((item) => item.textContent?.trim());
    for (const id of all) expect(labels).toContain(engineLabel(id));
    // One chosen from the menu takes a place in the row.
    await click(items.find((item) => item.textContent?.includes(engineLabel("qoder-cn"))));
    expect(engineTab(engineLabel("qoder-cn"))?.getAttribute("aria-pressed")).toBe("true");
    expect(document.querySelectorAll("button[aria-pressed]")).toHaveLength(4);
  });

  it("lists the source files it reads when an engine has no entries yet", async () => {
    await renderSection();
    await click(engineTab("Kimi CLI"));
    for (const text of ["Files this page reads", "/home/u/.kimi-code/mcp.json", "/ws/.kimi-code/mcp.json", "(not created yet)"]) {
      expect(document.body.textContent).toContain(text);
    }
  });

  it("opens on the engine of the link and localizes the read-only reason", async () => {
    api.inventory.mockResolvedValue(payload({ engines: [
      payload().engines[0],
      engine("kimi", { config: { entries: [{
        ...claudeProject(), id: "kimi_user:alpha", engine: "kimi", source: "kimi_user", writable: false, readonlyReasonCode: "unverified_write",
      }], errors: [] } }),
    ] }));
    openPanelPage("mcp", "kimi");
    expect(usePanelPage.getState()).toMatchObject({ page: "mcp", engine: "kimi" });
    await renderSection();
    expect(engineTab("Kimi CLI")?.getAttribute("aria-pressed")).toBe("true");
    expect(byLabel("Enable beta")!.parentElement!.title).toContain("is not verified against the real CLI on this machine");
  });

  it("opens on the engine of the conversation when the link names none", async () => {
    useChatStore.setState({ active: { engine: "codex", sessionId: null, workspacePath: "/ws" } as never });
    openPanelPage("mcp");
    await renderSection();
    expect(engineTab("Codex CLI")?.getAttribute("aria-pressed")).toBe("true");
  });

  it("changes engine when one is asked for while it is open, and asks only once", async () => {
    await renderSection();
    expect(engineTab("Claude Code")?.getAttribute("aria-pressed")).toBe("true");
    await act(async () => openPanelPage("mcp", "kimi"));
    expect(engineTab("Kimi CLI")?.getAttribute("aria-pressed")).toBe("true");
    // Opened by hand later, the page starts from the conversation again.
    expect(usePanelPage.getState().engine).toBeNull();
  });

  it("shows and searches what only a session knows, without a switch", async () => {
    const seen = (name: string, status: string, toolNames: string[]) => ({ name, status, toolNames, resourcesCount: 0, templatesCount: 0 });
    api.inventory.mockResolvedValue(oneEngine({ runtime: {
      ...noSession(), status: "ready", sessionId: "s-1", collectedAt: Date.now(),
      entries: [seen("connector-a", "connected", ["search", "fetch"]), seen("connector-b", "needs-auth", [])],
    } }));
    await renderSection();
    expect(tile("runtime:connector-a").textContent).toContain("2 tools");
    expect(tile("runtime:connector-b").textContent).toContain("Needs a sign-in in Claude Code");
    expect(document.querySelector('[role="switch"]')).toBeNull();
    await type("connector-a");
    expect(tile("runtime:connector-a")).not.toBeNull();
    expect(tile("runtime:connector-b")).toBeNull();
    await type("ghost");
    expect(document.body.textContent).toContain("No service with this name");
  });

  it("checks on open, reuses fresh results, and checks again only on demand", async () => {
    api.probe.mockResolvedValue(connectedProbe(["a", "b"]));
    await renderSection();
    await vi.waitFor(() => expect(tile("claude_user:alpha").textContent).toContain("2 tools"));
    // beta is off: not started.
    expect(api.probe.mock.calls.map((call) => call[0].name)).toEqual(["alpha"]);

    act(() => root.unmount());
    root = createRoot(container);
    api.probe.mockClear();
    await renderSection();
    expect(api.probe).not.toHaveBeenCalled();
    expect(tile("claude_user:alpha").textContent).toContain("2 tools");

    await openTile("claude_user:alpha");
    const items = await openMenu(byLabel("More", card()));
    await click(items.find((item) => item.textContent === "Check again"));
    expect(api.probe.mock.calls.map((call) => call[0].name)).toEqual(["alpha"]);
  });

  it("never auto-probes an on-demand entry, and says it starts when needed", async () => {
    api.inventory.mockResolvedValue(entries({ ...claudeUser(), launchMode: "onDemand" }, { ...claudeUser(), id: "claude_user:gamma", name: "gamma" }));
    await renderSection();
    await vi.waitFor(() => expect(api.probe).toHaveBeenCalled());
    expect(api.probe.mock.calls.map((call) => call[0].name)).toEqual(["gamma"]);
    expect(tile("claude_user:alpha").textContent).toContain("Starts when needed");
  });

  it("changes the launch mode in the details, and a blocked entry explains instead", async () => {
    api.inventory.mockResolvedValue(entries(claudeUser(), { ...claudeProject(), enabled: true, launchModeUnsupported: "transport" }));
    await renderSection();
    const details = async (id: string) => {
      await openTile(id);
      await click((await openMenu(byLabel("More", card()))).find((item) => item.textContent === "Details"));
    };
    await details("claude_user:alpha");
    expect(card().textContent).toContain("API_KEY");
    await click(byLabel("Start alpha on demand", card()));
    expect(api.setLaunchMode).toHaveBeenCalledWith(expect.objectContaining({ id: "claude_user:alpha" }), "onDemand", null);
    await click(byLabel("Close", card()));
    await details("claude_project:beta");
    expect(byLabel("Start beta on demand", card())!.disabled).toBe(true);
    expect(card().textContent).toContain("Only stdio servers can start on demand");
  });

  it("shows the declared tool count even when the list is cut", async () => {
    api.probe.mockResolvedValue(connectedProbe(Array.from({ length: 40 }, (_, index) => `tool-${index}`), 139));
    await renderSection();
    await vi.waitFor(() => expect(tile("claude_user:alpha").textContent).toContain("139 tools"));
    await openTile("claude_user:alpha");
    await clickText("139 tools", card());
    expect(card().querySelectorAll("li")).toHaveLength(40);
    expect(card().textContent).toContain("And 99 more, not listed.");
  });

  it("never runs a server that came with the workspace without the confirmation", async () => {
    // Named like a known service: its name proves nothing in a project file.
    const beta = { ...claudeProject(), id: "claude_project:github", name: "github", enabled: true };
    api.inventory.mockResolvedValue(entries(beta, claudeUser()));
    await renderSection();
    await vi.waitFor(() => expect(api.probe).toHaveBeenCalled());
    expect(api.probe.mock.calls.map((call) => call[0].name)).toEqual(["alpha"]);
    expect(tile(beta.id).textContent).toContain("Comes from this project");
    expect(tile(beta.id).textContent).not.toContain("GitHub");

    api.probe.mockClear();
    await click(byLabel("Check github"));
    expect(probeConfirm.confirmWorkspaceProbe).toHaveBeenCalledWith([beta], null);
    expect(api.probe).not.toHaveBeenCalled();
    probeConfirm.confirmWorkspaceProbe.mockResolvedValue(true);
    await click(byLabel("Check github"));
    expect(api.probe).toHaveBeenCalledTimes(1);
  });

  it("says why a server does not start and tries again", async () => {
    api.probe.mockResolvedValue({ ...connectedProbe([]), status: "failed", message: "Failed to start: No such file or directory" });
    await renderSection();
    await vi.waitFor(() => expect(tile("claude_user:alpha").textContent).toContain("Does not start"));
    await openTile("claude_user:alpha");
    expect(card().textContent).toContain("No such file or directory");
    await clickText("Retry", card());
    expect(api.probe).toHaveBeenCalledTimes(2);
  });

  describe("sign-in", () => {
    beforeEach(() => api.probe.mockResolvedValue(needsAuth));

    it("offers it only where this app can start it", async () => {
      api.inventory.mockResolvedValue(entries(linear(), { ...linear(), id: "claude_user:own", name: "own", headerKeys: ["Authorization"] }));
      await renderSection();
      await vi.waitFor(() => expect(tile("claude_user:own").textContent).toContain("Needs a sign-in"));
      expect(byLabel("Sign in to linear")).not.toBeNull();
      expect(byLabel("Sign in to own")).toBeNull();
    });

    it("lights the tile when it worked and remembers it", async () => {
      api.inventory.mockResolvedValue(entries(linear()));
      let finish = (_: unknown) => {};
      api.login.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
      await renderSection();
      await vi.waitFor(() => expect(byLabel("Sign in to linear")).not.toBeNull());
      await click(byLabel("Sign in to linear"));
      expect(tile("claude_user:linear").textContent).toContain("Finish signing in in the browser");
      await click(byLabel("Cancel signing in to linear"));
      expect(api.cancelLogin).toHaveBeenCalledTimes(1);
      await act(async () => finish({ status: "connected", message: null }));
      expect(tile("claude_user:linear").dataset.lit).toBe("true");
      expect(localStorage.getItem("kitsubi.mcp.signedIn")).toContain("claude_user:linear");
    });

    it("says why it failed", async () => {
      api.inventory.mockResolvedValue(entries(linear()));
      api.login.mockResolvedValue({ status: "failed", message: "address refused" });
      await renderSection();
      await vi.waitFor(() => expect(byLabel("Sign in to linear")).not.toBeNull());
      await click(byLabel("Sign in to linear"));
      expect(document.querySelector('[role="alert"]')?.textContent).toContain("address refused");
      expect(byLabel("Sign in to linear")).not.toBeNull();
    });

    it("checks the server again, reads the page again and says that open chats follow", async () => {
      api.inventory.mockResolvedValue(entries(linear()));
      api.login.mockResolvedValue({ status: "connected", message: null });
      await renderSection();
      await vi.waitFor(() => expect(byLabel("Sign in to linear")).not.toBeNull());
      await openTile("claude_user:linear");
      const [checks, reads] = [api.probe.mock.calls.length, api.inventory.mock.calls.length];
      await clickText("Sign in", card());
      expect(api.probe).toHaveBeenCalledTimes(checks + 1);
      expect(api.inventory).toHaveBeenCalledTimes(reads + 1);
      expect(card().textContent).toContain("Chats already open get its tools");
    });

    it("gives the link and takes the return address when no browser opened", async () => {
      api.inventory.mockResolvedValue(entries(linear()));
      api.login.mockReturnValue(new Promise(() => {}));
      api.loginLink.mockResolvedValueOnce(null).mockResolvedValue("https://auth.example/authorize?state=s1");
      api.loginAnswer.mockRejectedValueOnce(new Error("invalid")).mockResolvedValue(undefined);
      await renderSection();
      await vi.waitFor(() => expect(byLabel("Sign in to linear")).not.toBeNull());
      await openTile("claude_user:linear");
      await clickText("Sign in", card());
      expect(api.loginLink).not.toHaveBeenCalled();
      await clickText("The browser did not open?", card());
      expect(card().textContent).toContain("The link is not ready yet");
      await clickText("The browser did not open?", card());
      expect(card().querySelector<HTMLInputElement>('[aria-label="Sign-in link"]')!.value).toBe("https://auth.example/authorize?state=s1");
      const field = card().querySelector<HTMLInputElement>('[aria-label="Return address"]')!;
      await type("http://localhost:1/other", field);
      await clickText("Confirm", card());
      expect(card().querySelector('[role="alert"]')?.textContent).toContain("not the address of this sign-in");
      await type(" http://localhost:1/callback?code=c&state=s1 ", field);
      await clickText("Confirm", card());
      expect(api.loginAnswer).toHaveBeenLastCalledWith(expect.objectContaining({ name: "linear" }), null, "http://localhost:1/callback?code=c&state=s1");
      expect(field.value).toBe("");
      expect(card().textContent).toContain("Received");
    });

    it("signs in to a server that already answers, and out of it, from its menu", async () => {
      api.probe.mockResolvedValue(connectedProbe());
      api.inventory.mockResolvedValue(entries(linear()));
      api.login.mockResolvedValue({ status: "connected", message: null });
      api.logout.mockResolvedValueOnce({ status: "failed", message: "no token" }).mockResolvedValue({ status: "signedOut", message: null });
      await renderSection();
      await openTile("claude_user:linear");
      const pick = async (label: string) => {
        const items = await openMenu(byLabel("More", card()));
        await click(items.find((item) => item.textContent === label));
      };
      await pick("Sign in");
      expect(localStorage.getItem("kitsubi.mcp.signedIn")).toContain("claude_user:linear");
      await pick("Sign out");
      expect(card().querySelector('[role="alert"]')?.textContent).toContain("Signing out did not work. no token");
      expect(localStorage.getItem("kitsubi.mcp.signedIn")).toContain("claude_user:linear");
      await pick("Sign out");
      expect(localStorage.getItem("kitsubi.mcp.signedIn")).not.toContain("claude_user:linear");
    });

    it("asks before signing in to a server of the project, and sends what was confirmed", async () => {
      const project = { ...linear(), id: "claude_project:linear", source: "claude_project" as const, scope: "project" as const, workspaceFile: true };
      api.inventory.mockResolvedValue(entries(project));
      useMcpProbeStore.setState({ results: { [project.id]: { result: needsAuth, checkedAt: Date.now(), version: project.version } } });
      api.login.mockRejectedValue(Object.assign(new Error("changed"), { code: "conflict" }));
      await renderSection();
      await openTile(project.id);
      expect(card().textContent).toContain("https://mcp.linear.app/mcp");
      await clickText("Sign in", card());
      expect(api.login).not.toHaveBeenCalled();
      probeConfirm.confirmWorkspaceProbe.mockResolvedValue(true);
      probeConfirm.confirmedFingerprint.mockReturnValue("f1");
      await clickText("Sign in", card());
      expect(api.login).toHaveBeenCalledWith(project, null, "f1");
      expect(probeConfirm.forgetProbeConfirm).toHaveBeenCalledWith(project, null);
    });
  });

  it("connects a service of the catalog, and takes it away again if the sign-in is given up", async () => {
    api.inventory.mockResolvedValue(oneEngine({ sources: [claudeSource] }));
    const created = { ...linear(), id: "claude_user:perplexity", name: "perplexity" };
    api.createEntry.mockResolvedValue(created);
    api.login.mockResolvedValue({ status: "cancelled", message: null });
    await renderSection();
    await click(byLabel("Connect Perplexity"));
    expect(api.createEntry).toHaveBeenCalledWith("claude_user", expect.objectContaining({
      name: "perplexity", transport: "http", url: "https://api.perplexity.ai/mcp", headers: [],
    }), null);
    expect(api.login).toHaveBeenCalledWith(created, null);
    expect(api.deleteEntry).toHaveBeenCalledWith(created, null);
  });

  it("offers no catalog for other engines nor for a service already there", async () => {
    api.inventory.mockResolvedValue(payload({ engines: [
      engine("claude", { sources: [claudeSource], config: { entries: [linear()], errors: [] } }),
      engine("codex", { sources: [{ ...claudeSource, source: "codex_user" }] }),
    ] }));
    await renderSection();
    expect(byLabel("Connect Perplexity")).not.toBeNull();
    expect(byLabel("Connect Linear")).toBeNull();
    await click(engineTab("Codex CLI"));
    expect(byLabel("Connect Perplexity")).toBeNull();
    expect(document.body.textContent).toContain("works only with Claude Code");
  });

  it("adds a pasted address or command to the user's own config", async () => {
    api.inventory.mockResolvedValue(oneEngine({ sources: [{ ...claudeSource, source: "claude_project", path: "/ws/.mcp.json" }, claudeSource] }));
    api.createEntry.mockResolvedValue(claudeUser());
    await renderSection();
    await type("npx -y @acme/mcp-weather");
    await clickText("Add");
    expect(api.createEntry).toHaveBeenCalledWith("claude_user", expect.objectContaining({
      name: "mcp-weather", transport: "stdio", command: "npx", args: ["-y", "@acme/mcp-weather"],
    }), null);
    expect(document.querySelector<HTMLInputElement>("label input")!.value).toBe("");

    // Any other destination opens the form, already filled in.
    await type("https://example.com/mcp");
    const items = await openMenu([...document.querySelectorAll("button")].find((item) => item.textContent?.trim() === "Options")!);
    expect(items.map((item) => item.textContent)).toEqual(["claude_user", "claude_project"].map((source) => i18n.t(`mcp.source.${source}`)));
    await click(items[1]);
    expect(document.body.textContent).toContain("Add MCP server");
    expect(document.body.textContent).toContain("/ws/.mcp.json");
    expect([...document.querySelectorAll("input")].map((input) => input.value)).toContain("https://example.com/mcp");
  });

  it("does not add, edit or remove where the backend does not allow it", async () => {
    const kimi: McpConfigEntry = { ...claudeProject(), id: "kimi_user:example", engine: "kimi", name: "example", source: "kimi_user",
      scope: "user", workspaceFile: false, enabled: true, writable: false, readonlyReasonCode: "unverified_write" };
    api.inventory.mockResolvedValue(payload({ engines: [engine("kimi", {
      sources: [{ source: "kimi_user", path: kimi.path, exists: true, creatable: false, crudReasonCode: "unverified" }],
      config: { entries: [kimi], errors: [] },
    })] }));
    await renderSection();
    // Nor is it checked by itself.
    expect(api.probe).not.toHaveBeenCalled();
    await type("npx some-server");
    expect(document.body.textContent).toContain("MCP configuration management is not available for this source.");
    expect(texts("button")).not.toContain("Add");
    await type("");
    await openTile(kimi.id);
    expect(texts("button", card())).not.toContain("Remove");
    expect((await openMenu(byLabel("More", card()))).map((item) => item.textContent)).not.toContain("Edit");
  });

  it("removes only after a second click, and stays open with the reason when it fails", async () => {
    await renderSection();
    await openTile("claude_user:alpha");
    await clickText("Remove", card());
    expect(api.deleteEntry).not.toHaveBeenCalled();
    api.deleteEntry.mockRejectedValueOnce(Object.assign(new Error("config_changed"), { code: "conflict" }));
    await clickText("Sure?", card());
    expect(card().querySelector('[role="alert"]')?.textContent).toContain("Another program changed this server");
    // The list was read again: the next try goes against the new version.
    expect(api.inventory).toHaveBeenCalledTimes(2);
    api.deleteEntry.mockResolvedValue(undefined);
    await clickText("Sure?", card());
    expect(api.deleteEntry).toHaveBeenCalledTimes(2);
    expect(card()).toBeNull();
  });

  describe("how free it is", () => {
    const tool = (name: string, readOnly: boolean | null) => ({ name, description: null, readOnly });
    const show = async (tools: ReturnType<typeof tool>[], overrides: Partial<McpConfigEntry> = {}) => {
      const github = { ...claudeUser(), id: "claude_user:github", name: "github", accessLevel: null, accessUnsupported: null, ...overrides };
      api.inventory.mockResolvedValue(entries(github));
      api.probe.mockResolvedValue({ ...connectedProbe(tools.map((item) => item.name)), toolDetails: tools });
      await renderSection();
      await vi.waitFor(() => expect(api.probe).toHaveBeenCalled());
      await openTile(github.id);
    };
    const checked = () => texts('[role="radio"][aria-checked="true"]', card());

    it("claims nothing until something is chosen", async () => {
      await show([tool("read_issue", true), tool("create_issue", false)]);
      expect(checked()).toEqual([]);
      expect(card().textContent).toContain("following the chat's permissions");
      await clickText("Read only", card());
      expect(api.setAccess).toHaveBeenCalledWith(expect.objectContaining({ id: "claude_user:github" }), "read", null);
    });

    it("says what the choice means, tool by tool; a tool that does not say counts as one that changes things", async () => {
      await show([tool("read_issue", true), tool("create_issue", false), tool("odd_one", null)], { accessLevel: "read" });
      expect(checked()).toEqual(["Read only"]);
      expect(card().textContent).toContain("It cannot change anything.");
      await clickText("3 tools", card());
      expect(texts("li", card())).toEqual(["Read issue", "Create issueBlocked", "Odd oneBlocked"]);
    });

    it("is not offered when it would do nothing", async () => {
      await show([tool("read_issue", true)]);
      expect(card().querySelector('[role="radiogroup"]')).toBeNull();
    });

    it("leaves out only Read only while the tools are not known", async () => {
      await show([], { accessUnsupported: "tools_unknown" });
      const read = [...card().querySelectorAll('[role="radio"]')].find((item) => item.textContent === "Read only")!;
      expect(read.getAttribute("aria-disabled")).toBe("true");
      await click(read);
      expect(api.setAccess).not.toHaveBeenCalled();
      await clickText("Asks first", card());
      expect(api.setAccess).toHaveBeenCalledWith(expect.objectContaining({ id: "claude_user:github" }), "ask", null);
    });

    it("is not offered when the backend cannot apply it", async () => {
      await show([tool("create_issue", false)], { accessUnsupported: "workspace_file" });
      expect(card().querySelector('[role="radiogroup"]')).toBeNull();
    });
  });

  it("starts a chat with the phrase, keeping what was already written there", async () => {
    const startNewChat = vi.fn((workspacePath: string, engineId?: string) => {
      useChatStore.setState({ active: { engine: engineId, sessionId: null, workspacePath } as never });
    });
    const original = useChatStore.getState().startNewChat;
    useChatStore.setState({ startNewChat, active: { engine: "claude", sessionId: "s", workspacePath: "/ws" } as never, drafts: { "new:claude:/ws": "mine" } });
    try {
      api.inventory.mockResolvedValue(entries({ ...claudeUser(), id: "claude_user:github", name: "github" }));
      await renderSection();
      await openTile("claude_user:github");
      await clickText("Which issues are still open?", card());
      expect(startNewChat).toHaveBeenCalledWith("/ws", "claude");
      expect(useChatStore.getState().drafts["new:claude:/ws"]).toBe("mine\nWhich issues are still open?");
      expect(window.location.hash).toBe("#/");
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      useChatStore.setState({ startNewChat: original });
    }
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
      root.render(<McpPage onClose={onClose} />);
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
