/**
 * Agents page regressions: a tile shows "who / what it does", search hits the
 * title and the handle, an edit made in the card or in the full editor is
 * persisted (the debounced bot_update) and survives a failed write, and the
 * assembled preview marks empty blocks as "Omitted" instead of pretending they
 * have content.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BotConfig } from "@thock/ipc";

const bots = vi.hoisted(() => ({
  list: [] as unknown[],
}));

const memory = vi.hoisted(() => ({
  // Two empty ledgers by default; a test can swap in a view with entries.
  view: null as unknown,
  added: [] as Array<{ botId: string | null; target: string; content: string }>,
}));

const emptyLedger = (target: "memory" | "user", botId: string) => ({
  target,
  botId,
  entries: [],
  used: 0,
  limit: target === "user" ? 1375 : 2200,
});

const ipcMock = vi.hoisted(() => ({
  listBots: vi.fn(async (): Promise<unknown[]> => bots.list),
  createBot: vi.fn(),
  updateBot: vi.fn(async () => bots.list[0] ?? null),
  deleteBot: vi.fn(async () => true),
  duplicateBot: vi.fn(),
  memoryList: vi.fn(),
  memoryAdd: vi.fn(
    async (_args: { botId: string | null; target: string; content: string }) => ({
      id: "m-new",
      content: "x",
    }),
  ),
  memoryUpdate: vi.fn(async () => ({ id: "m-1", content: "x" })),
  memoryRemove: vi.fn(async () => undefined),
  memoryClear: vi.fn(async () => 0),
  memoryPendingApprove: vi.fn(async () => ({ kind: "applied" as const, entry: null, created: false })),
  memoryPendingReject: vi.fn(async () => ({ id: "p-1" })),
  memoryReview: vi.fn(async () => ({
    status: "empty" as const,
    applied: 0,
    staged: 0,
    failed: 0,
    at: Date.now(),
  })),
  setBuiltInAgentEnabled: vi.fn(),
  setBuiltInAgentDivisionEnabled: vi.fn(),
  getBuiltInAgentPrompt: vi.fn(),
  listBuiltInAgents: vi.fn(async (): Promise<unknown> => ({
    provider: {
      id: "p",
      displayName: "catalog",
      sourceUrl: "https://example.com",
      sourceRevision: "rev",
      license: "MIT",
    },
    divisions: [],
    agents: [],
  })),
}));

vi.mock("@thock/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@thock/ipc")>();
  return { ...actual, ipc: { ...actual.ipc, ...ipcMock } };
});

vi.mock("@thock/agents/features/skills/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@thock/agents/features/skills/api")>();
  return {
    ...actual,
    cachedInstalledSkills: vi.fn(async () => ({
      targets: [],
      skills: [
        {
          id: "s1",
          key: "pdf-translate",
          name: "pdf-translate",
          description: "Translate PDFs keeping the bilingual side-by-side text",
          directory: "pdf-translate",
          readmeUrl: null,
          repoOwner: null,
          repoName: null,
          repoBranch: null,
          installedAt: null,
          managed: true,
          sourceKind: "managed" as const,
          readonly: false,
          targets: [],
          targetStates: {},
        },
      ],
      generatedAt: Date.now(),
    })),
  };
});

import "@thock/i18n";
import { useBotStore } from "@thock/agents/features/bots/bot-store";
import { useMemoryStore } from "@thock/agents/features/bots/memory";
import { bindWorkbenchSession, workbenchSession } from "@thock/workbench/session";
import { useChatStore } from "@thock/chat/features/chat/store";
import { getSelectedBot } from "@thock/agents/features/bots/selected-bot";
import { BotsPane } from "@thock/settings/features/settings/agents-prompts/BotsPane";
import { PlannedSection } from "@thock/settings/features/settings/agents-prompts/bot-editor-sections";

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;
globalThis.IntersectionObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
  root = null;
  rootMargin = "";
  thresholds = [];
} as unknown as typeof IntersectionObserver;

// jsdom has neither matchMedia nor a 2D canvas context; the BoardUI avatar
// engine asks for both (it pauses on prefers-reduced-motion and draws to a
// canvas). The stubs render nothing but keep the real component mounted.
window.matchMedia ??= ((query: string) => ({
  matches: false,
  media: query,
  onchange: null,
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
  dispatchEvent: () => false,
})) as unknown as typeof window.matchMedia;
HTMLCanvasElement.prototype.getContext ??= (() =>
  new Proxy(
    { canvas: document.createElement("canvas") },
    {
      get: (target, prop) =>
        prop in target ? (target as Record<string, unknown>)[prop as string] : () => undefined,
      set: () => true,
    },
  )) as unknown as typeof HTMLCanvasElement.prototype.getContext;
globalThis.crypto.getRandomValues ??= ((array: Uint32Array) => {
  array.fill(1);
  return array;
}) as typeof crypto.getRandomValues;

declare global {
  // eslint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function makeBot(overrides: Partial<BotConfig> = {}): BotConfig {
  return {
    id: "bot-1",
    slug: "tainai",
    name: "Granny",
    title: "Patient explainer",
    description: "Explains complex things in plain words",
    avatar: { type: "generated", foldShape: "flower", hue: 181, saturation: 49, eyes: "happy" },
    soul: "Lead with the conclusion.",
    instructions: "",
    capabilities: { skills: ["pdf-translate"], tools: [], mcpServers: [] },
    runtime: {
      kind: "direct",
      model: null,
      cwd: null,
      extraArgs: [],
      permissionMode: "ask",
    },
    memory: {
      enabled: true,
      writeApproval: false,
      memoryCharLimit: 2200,
      reviewEnabled: true,
      reviewEveryNTurns: 5,
    },
    source: "custom",
    builtinId: null,
    pinned: false,
    hidden: false,
    schemaVersion: 1,
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  };
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  ipcMock.listBots.mockClear();
  ipcMock.updateBot.mockReset().mockImplementation(async () => bots.list[0] ?? null);
  ipcMock.createBot.mockReset();
  ipcMock.deleteBot.mockClear();
  ipcMock.memoryAdd.mockClear();
  memory.added = [];
  memory.view = {
    memory: emptyLedger("memory", "bot-1"),
    user: emptyLedger("user", ""),
    pending: [],
  };
  ipcMock.memoryList.mockImplementation(async (botId: string | null) => {
    const base = memory.view as { memory: ReturnType<typeof emptyLedger>; user: ReturnType<typeof emptyLedger> };
    return { ...base, memory: botId ? { ...base.memory, botId } : null };
  });
  ipcMock.memoryAdd.mockImplementation(
    async (args: { botId: string | null; target: string; content: string }) => {
      memory.added.push(args);
      return { id: "m-new", content: args.content };
    },
  );
  useMemoryStore.setState({ botId: null, view: null, loading: false, error: null });
  bots.list = [
    makeBot(),
    makeBot({ id: "bot-2", slug: "reviewer", name: "Code Reviewer", title: "Strict gatekeeper" }),
  ];
  useBotStore.setState({ bots: [], builtInAgents: [], builtInDivisions: [], loaded: false });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function render() {
  await act(async () => {
    root.render(<BotsPane />);
  });
  await act(async () => {});
}

/** The card is a dialog (portal), so assertions read the body. */
function text(): string {
  return document.body.textContent ?? "";
}

function findButton(predicate: (el: HTMLElement) => boolean): HTMLElement | undefined {
  return [...document.querySelectorAll("button")].find((el) =>
    predicate(el as HTMLElement),
  ) as HTMLElement | undefined;
}

/** React tracks the DOM value, so a plain `input.value = x` is swallowed.
 *  Going through the native setter is what makes onChange fire. */
async function typeInto(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )?.set;
  await act(async () => {
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

/** Same native-setter trick for the memory panel's textareas. */
async function typeIntoTextarea(input: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    "value",
  )?.set;
  await act(async () => {
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

/** Click the section tab by its exact label (Memory / Capabilities / …). */
async function openTab(label: string) {
  const tab = findButton((el) => el.textContent?.trim() === label);
  expect(tab).toBeTruthy();
  await act(async () => {
    tab!.click();
  });
  await act(async () => {});
}

/** A button by what it is called: its aria-label, or its text. */
const button = (name: string) =>
  findButton((el) => (el.getAttribute("aria-label") ?? el.textContent?.trim()) === name) as HTMLButtonElement | undefined;

async function press(name: string) {
  const found = button(name);
  expect(found, name).toBeTruthy();
  await act(async () => {
    found!.click();
  });
  await act(async () => {});
}

async function openCard(name = "Granny") {
  const tile = [...document.querySelectorAll<HTMLElement>('[data-testid="bot-tile"]')].find((el) => el.textContent?.includes(name));
  expect(tile, name).toBeTruthy();
  await act(async () => {
    tile!.click();
  });
  await act(async () => {});
}

async function openEditor() {
  await openCard();
  await press("Edit");
  await press("Personality, rules, memory");
}

const field = (label: string) => document.querySelector(`input[aria-label="${label}"]`) as HTMLInputElement;
const card = () => document.querySelector('[role="dialog"]');
const patches = () => ipcMock.updateBot.mock.calls.map((call) => (call as unknown as [string, Partial<BotConfig>])[1]);

describe("BotsPane", () => {
  it("lists each bot with its identity and filters by search", async () => {
    await render();
    expect(text()).toContain("Granny");
    expect(text()).toContain("Patient explainer");
    expect(text()).toContain("Code Reviewer");

    await typeInto(document.querySelector("input") as HTMLInputElement, "Review");
    expect(text()).toContain("Code Reviewer");
    expect(text()).not.toContain("Granny");
  });

  it("filters by @handle as well as by name", async () => {
    await render();
    await typeInto(document.querySelector("input") as HTMLInputElement, "tainai");
    expect(text()).toContain("Granny");
    expect(text()).not.toContain("Code Reviewer");
  });

  it("opens the full editor from the card and autosaves an edit", async () => {
    await render();
    await openEditor();
    // The editor's identity column and the section tabs are up.
    expect(text()).toContain("Personality (SOUL)");
    expect(text()).toContain("Working rules");
    expect(text()).toContain("Capabilities");

    // The identity column starts with the avatar studio (which has a colour
    // input), so pick the field by its current value rather than by order.
    const nameInput = [...document.querySelectorAll("input")].find(
      (input) => input.value === "Granny",
    ) as HTMLInputElement;
    expect(nameInput).toBeTruthy();
    await typeInto(nameInput, "Granny (edited)");
    await vi.waitFor(() => {
      expect(ipcMock.updateBot).toHaveBeenCalled();
    });
    const [id, patch] = ipcMock.updateBot.mock.calls[0] as unknown as [
      string,
      { name: string },
    ];
    expect(id).toBe("bot-1");
    expect(patch.name).toBe("Granny (edited)");
  });

  it("shuffles the avatar, silhouette and expression in one click", async () => {
    await render();
    await openEditor();
    const dice = findButton((el) => el.getAttribute("aria-label") === "Shuffle the avatar");
    expect(dice).toBeTruthy();
    await act(async () => {
      dice!.click();
    });
    await vi.waitFor(() => {
      expect(ipcMock.updateBot).toHaveBeenCalled();
    });
    const [, patch] = ipcMock.updateBot.mock.calls[0] as unknown as [
      string,
      { avatar: { type: string; foldShape?: string; eyes?: string } },
    ];
    expect(patch.avatar.type).toBe("generated");
    expect(patch.avatar.foldShape).toBeTruthy();
    expect(patch.avatar.eyes).toBeTruthy();
  });

  it("shows the prompt preview with the empty blocks marked omitted", async () => {
    await render();
    await openEditor();
    const toggle = findButton((el) => el.textContent?.includes("Prompt preview"));
    expect(toggle).toBeTruthy();
    await act(async () => {
      toggle?.click();
    });
    await act(async () => {});
    expect(text()).toContain("# Your personality");
    expect(text()).toContain("Working rules");
    // Working rules is blank for this bot: it must say so, not fake a block.
    expect(text()).toContain("Omitted · empty");
    expect(text()).toContain("# Available skills");
    // Memory is on and the memory tools have shipped: the usage notes are the real injected text, not "Coming soon".
    expect(text()).toContain("# How to use memory");
    expect(text()).not.toContain("Phase");
  });

  it("keeps Memory in the tab bar and hides the other unshipped sections", async () => {
    await render();
    await openEditor();
    // Memory has shipped, so its tab stays; Runtime / Routines / Collaboration are still hidden.
    expect(findButton((el) => el.textContent?.startsWith("Memory"))).toBeTruthy();
    for (const label of ["Runtime", "Routines", "Collaboration"] as const) {
      expect(findButton((el) => el.textContent?.startsWith(label))).toBeUndefined();
    }
    expect(findButton((el) => el.textContent === "Personality")).toBeTruthy();
    expect(findButton((el) => el.textContent === "Working rules")).toBeTruthy();
    expect(findButton((el) => el.textContent === "Capabilities")).toBeTruthy();
  });

  it("lists memory entries and adds one through the panel", async () => {
    const entry = {
      id: "m-1",
      target: "memory" as const,
      botId: "bot-1",
      content: "The project uses pnpm workspace",
      source: "agent" as const,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    (memory.view as { memory: unknown }).memory = {
      target: "memory",
      botId: "bot-1",
      entries: [entry],
      used: entry.content.length + 2,
      limit: 2200,
    };
    await render();
    await openEditor();
    await openTab("Memory");

    expect(text()).toContain("The project uses pnpm workspace");
    // The usage bar reads the injected character count (each entry carries a `- ` prefix), not the bare content length.
    expect(text()).toContain(`${entry.content.length + 2} / 2,200`);
    // Both switches are wired: no "Coming soon", and toggling goes through bot_update.
    expect(text()).toContain("Writes need approval");
    expect(text()).toContain("Review after the session ends");
    expect(text()).not.toContain("Coming soon");
    const approval = document.querySelector(
      '[role="switch"][aria-label="Writes need approval"]',
    ) as HTMLButtonElement;
    expect(approval).toBeTruthy();
    await act(async () => {
      approval.click();
    });
    await vi.waitFor(() => {
      expect(ipcMock.updateBot).toHaveBeenCalledWith(
        "bot-1",
        expect.objectContaining({
          memory: expect.objectContaining({ writeApproval: true }),
        }),
      );
    });

    // The left column's identity description is a textarea too; match only the memory ledger's one (by its placeholder).
    const addBox = document.querySelector(
      'textarea[placeholder^="Add one by hand"]',
    ) as HTMLTextAreaElement;
    expect(addBox).toBeTruthy();
    await typeIntoTextarea(addBox, "The user likes the conclusion first");
    const add = findButton((el) => el.textContent === "Add");
    expect(add).toBeTruthy();
    await act(async () => {
      add!.click();
    });
    await vi.waitFor(() => {
      expect(ipcMock.memoryAdd).toHaveBeenCalledWith({
        botId: "bot-1",
        target: "memory",
        content: "The user likes the conclusion first",
      });
    });

    // When the backend rejects it (over the limit): the error shows in place and the draft in the box must not be cleared.
    ipcMock.memoryAdd.mockRejectedValueOnce({
      code: "limit",
      message: "memory is full",
      used: 2410,
      limit: 2200,
    });
    await typeIntoTextarea(addBox, "One more and it overflows");
    await act(async () => {
      add!.click();
    });
    await vi.waitFor(() => {
      expect(text()).toContain("Over the limit");
    });
    const refreshedBox = document.querySelector(
      'textarea[placeholder^="Add one by hand"]',
    ) as HTMLTextAreaElement;
    expect(refreshedBox.value).toBe("One more and it overflows");
  });

  it("lists pending writes and approves one through the queue", async () => {
    const pending = {
      id: "p-1",
      op: "replace" as const,
      target: "memory" as const,
      botId: "bot-1",
      content: "The project uses pnpm workspace",
      oldText: "npm",
      targetEntryId: "m-1",
      targetSnapshot: "The project uses npm",
      origin: "review" as const,
      createdAt: Date.now(),
    };
    (memory.view as { pending: unknown[] }).pending = [pending];
    ipcMock.memoryPendingApprove.mockClear();
    await render();
    await openEditor();
    await openTab("Memory");

    expect(text()).toContain("Pending approval (1)");
    // A pending replace shows the before/after comparison.
    expect(text()).toContain("The project uses npm");
    expect(text()).toContain("The project uses pnpm workspace");
    expect(text()).toContain("Background review");

    const approve = findButton((el) => el.textContent === "Approve");
    expect(approve).toBeTruthy();
    await act(async () => {
      approve!.click();
    });
    await vi.waitFor(() => {
      expect(ipcMock.memoryPendingApprove).toHaveBeenCalledWith("p-1");
    });
  });

  it("keeps the planned sections as read-only Coming soon concept flows", async () => {
    // Rendered directly: the tab is hidden for now, not deleted, so the
    // section behind it has to stay presentable for when it comes back. Its
    // copy says Coming soon rather than a roadmap phase number — "Phase 3" read
    // like a version the user could wait for. The phases stay in the plan doc.
    // Memory is now a real panel (see the previous test), so this uses Runtime,
    // which is still a concept diagram.
    await act(async () => {
      root.render(<PlannedSection tab="runtime" avatar={null} name="Granny" />);
    });
    expect(text()).toContain("Coming soon");
    expect(text()).not.toContain("Phase");
    // The diagram is an illustration, not a disabled form.
    const diagram = document.querySelector('[data-testid="bot-concept"]');
    expect(diagram).toBeTruthy();
    expect(diagram!.textContent).toContain("Three runtimes, swappable at any time");
    expect(
      diagram!.querySelectorAll("input, textarea, button, [role='switch']"),
    ).toHaveLength(0);
  });

  it("carries what was typed in the card over to the full editor", async () => {
    await render();
    await openCard();
    await press("Edit");
    await typeInto(field("Name"), "Nonna");
    await press("Personality, rules, memory");
    expect(card()).toBeNull();
    expect((document.querySelector("#bot-name") as HTMLInputElement).value).toBe("Nonna");
    await press("All agents");
    await vi.waitFor(() => expect(patches().at(-1)?.name).toBe("Nonna"));
    // One draft, one write: nothing puts the old name back.
    expect(patches().every((patch) => patch.name === "Nonna")).toBe(true);
  });

  it("goes back to the agents with Escape", async () => {
    await render();
    await openEditor();
    const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    await act(async () => {
      document.body.dispatchEvent(escape);
    });
    // Handled here, so the settings themselves stay open.
    expect(escape.defaultPrevented).toBe(true);
    expect(document.querySelectorAll('[data-testid="bot-tile"]')).toHaveLength(2);
  });

  it("says a failed save and writes the same text on retry", async () => {
    ipcMock.updateBot.mockRejectedValueOnce("disk full");
    await render();
    await openCard();
    await press("Edit");
    await typeInto(field("Name"), "Nonna");
    await vi.waitFor(() => expect(text()).toContain("disk full"));
    expect(field("Name").value).toBe("Nonna");
    await press("Try again");
    await vi.waitFor(() => expect(ipcMock.updateBot).toHaveBeenCalledTimes(2));
    expect(patches()[1].name).toBe("Nonna");
    await vi.waitFor(() => expect(text()).not.toContain("disk full"));
  });

  it("keeps the edits when the save fails after the card was closed", async () => {
    ipcMock.updateBot.mockRejectedValueOnce("disk full");
    await render();
    await openCard();
    await press("Edit");
    await typeInto(field("Name"), "Nonna");
    await press("Close");
    await vi.waitFor(() => expect(text()).toContain("disk full"));
    expect(card()).toBeNull();
    await openCard();
    await press("Edit");
    expect(field("Name").value).toBe("Nonna");
    await press("Close");
    await vi.waitFor(() => expect(patches().at(-1)?.name).toBe("Nonna"));
    expect(ipcMock.updateBot).toHaveBeenCalledTimes(2);
  });

  it("never sends an empty name, and still saves the rest", async () => {
    await render();
    await openCard();
    await press("Edit");
    await typeInto(field("Name"), "");
    await typeInto(field("What it can do"), "Tells stories");
    expect(text()).toContain("It needs a name");
    await vi.waitFor(() => expect(ipcMock.updateBot).toHaveBeenCalled());
    expect(patches()[0]).toMatchObject({ name: undefined, title: "Tells stories" });
  });

  it("keeps a slow save and what is typed meanwhile in order", async () => {
    let finish!: () => void;
    ipcMock.updateBot.mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve(bots.list[0] as never); }));
    await render();
    await openCard();
    await press("Edit");
    await typeInto(field("Name"), "One");
    await vi.waitFor(() => expect(ipcMock.updateBot).toHaveBeenCalledTimes(1));
    await typeInto(field("Name"), "Two");
    await press("Close");
    // The second write waits for the first one.
    expect(ipcMock.updateBot).toHaveBeenCalledTimes(1);
    await act(async () => finish());
    await vi.waitFor(() => expect(patches().map((patch) => patch.name)).toEqual(["One", "Two"]));
  });

  it("deletes on the second press only", async () => {
    await render();
    await openCard();
    await press("Delete");
    expect(ipcMock.deleteBot).not.toHaveBeenCalled();
    // Leaving the button takes the first press back.
    await act(async () => {
      button("Sure?")!.dispatchEvent(new MouseEvent("mouseout", { bubbles: true, relatedTarget: document.body }));
    });
    await press("Delete");
    expect(ipcMock.deleteBot).not.toHaveBeenCalled();
    await press("Sure?");
    expect(ipcMock.deleteBot).toHaveBeenCalledWith("bot-1");
    expect(ipcMock.updateBot).not.toHaveBeenCalled();
    expect(card()).toBeNull();
  });

  it("writes a new agent only on Create, and keeps it when that fails", async () => {
    await render();
    await press("New agent");
    expect(button("Create")!.disabled).toBe(true);
    await typeInto(field("Name"), "Zoe");
    await press("Close");
    expect(ipcMock.createBot).not.toHaveBeenCalled();

    await press("New agent");
    await typeInto(field("Name"), "Zoe");
    ipcMock.createBot.mockRejectedValueOnce("disk full");
    await press("Create");
    expect(text()).toContain("disk full");
    expect(field("Name").value).toBe("Zoe");
    const zoe = makeBot({ id: "bot-3", slug: "zoe", name: "Zoe", description: "I find the errors" });
    ipcMock.createBot.mockImplementationOnce(async () => {
      bots.list = [...bots.list, zoe];
      return zoe;
    });
    await press("Create");
    await vi.waitFor(() => expect(card()?.textContent).toContain("I find the errors"));
    expect(ipcMock.createBot).toHaveBeenLastCalledWith(expect.objectContaining({ name: "Zoe" }));
  });

  it("keeps hidden agents out of sight but reachable", async () => {
    bots.list = [makeBot(), makeBot({ id: "bot-2", slug: "notes", name: "Notes", hidden: true })];
    await render();
    expect(text()).not.toContain("Notes");
    await press("Hidden: 1");
    await openCard("Notes");
    expect(card()?.textContent).toContain("#notes");
  });

  it("starts a chat with the agent, on the engine it asks for", async () => {
    bots.list = [makeBot({ runtime: { ...makeBot().runtime, kind: "codex" } })];
    const before = useChatStore.getState();
    const session = workbenchSession();
    const startNewChat = vi.fn((_root: string, _engine?: string, opened?: () => void) => opened?.());
    bindWorkbenchSession({ getState: () => ({ ...session, startNewChat }), subscribe: () => () => {} });
    useChatStore.setState({ workspaces: [{ id: "w", path: "/p", name: "p" }] as never, active: null });
    try {
      await render();
      await openCard();
      await press("Talk to it");
      expect(startNewChat).toHaveBeenCalledWith("/p", "codex", expect.any(Function));
      expect(getSelectedBot("/p", null)?.id).toBe("bot-1");
      expect(window.location.hash).toBe("#/");
    } finally {
      useChatStore.setState(before, true);
    }
  });
});

describe("ready-made agents", () => {
  const on = new Set<string>();
  const NAMES = { a1: "Systems architect", a2: "Code reviewer", b1: "Copy writer" } as Record<string, string>;
  const agent = (id: string) => ({ id, divisionId: id.startsWith("a") ? "engineering" : "marketing", name: NAMES[id], description: `About ${id}`, icon: "🏛", enabled: on.has(id) });
  const mini = (id: string) => document.querySelector(`[data-tile="division:${id}"]`) as HTMLElement | null;
  const open = async (id: string) => {
    await act(async () => mini(id)!.click());
    await act(async () => {});
  };
  const toggle = (name: string) => document.querySelector(`[role="switch"][aria-label*="${name}"]`) as HTMLElement;

  beforeEach(() => {
    on.clear();
    on.add("a1");
    bots.list = [];
    ipcMock.listBuiltInAgents.mockReset().mockImplementation(async () => {
      const agents = Object.keys(NAMES).map(agent);
      const division = (id: string, label: string, order: number) => {
        const own = agents.filter((item) => item.divisionId === id);
        return { id, label, order, icon: "x", color: "#3b82f6", count: own.length, enabledCount: own.filter((item) => item.enabled).length };
      };
      return { provider: { id: "p", displayName: "catalog", sourceUrl: "https://example.com", sourceRevision: "0123456789ab", license: "MIT" }, divisions: [division("engineering", "Engineering", 0), division("marketing", "Marketing", 1)], agents };
    });
    ipcMock.setBuiltInAgentEnabled.mockReset().mockImplementation(async (id: string, enabled: boolean) => void (enabled ? on.add(id) : on.delete(id)));
    ipcMock.setBuiltInAgentDivisionEnabled.mockReset().mockImplementation(async (id: string, enabled: boolean) => {
      for (const key of Object.keys(NAMES)) if (agent(key).divisionId === id) if (enabled) on.add(key); else on.delete(key);
    });
    ipcMock.getBuiltInAgentPrompt.mockReset().mockImplementation(async (id: string) => ({ id, prompt: "You review code.", promptHash: "x" }));
  });

  it("shows trades, and only the open one's agents with their switch", async () => {
    await render();
    expect(text()).not.toContain("Systems architect");
    await open("engineering");
    expect(card()?.textContent).toContain("Systems architect");
    expect(card()?.textContent).not.toContain("Copy writer");
    await act(async () => toggle("Code reviewer").click());
    await vi.waitFor(() => expect(ipcMock.setBuiltInAgentEnabled).toHaveBeenCalledWith("a2", true));
    await vi.waitFor(() => expect(toggle("Code reviewer").getAttribute("aria-checked")).toBe("true"));
  });

  it("switches a whole trade off", async () => {
    await render();
    await open("engineering");
    await press("All off");
    expect(ipcMock.setBuiltInAgentDivisionEnabled).toHaveBeenCalledWith("engineering", false);
    await vi.waitFor(() => expect(button("All off")!.disabled).toBe(true));
  });

  it("says a switch that failed and leaves it as it was", async () => {
    ipcMock.setBuiltInAgentEnabled.mockRejectedValueOnce("read only");
    await render();
    await open("marketing");
    await act(async () => toggle("Copy writer").click());
    await vi.waitFor(() => expect(card()?.textContent).toContain("read only"));
    expect(toggle("Copy writer").getAttribute("aria-checked")).toBe("false");
  });

  it("finds a trade by one of its agents", async () => {
    await render();
    await typeInto(document.querySelector("input") as HTMLInputElement, "copy writer");
    expect(mini("marketing")).toBeTruthy();
    expect(mini("engineering")).toBeNull();
  });

  it("shows what an agent is told and makes a copy of it", async () => {
    const copy = makeBot({ id: "bot-9", slug: "copy", name: "Code reviewer", soul: "You review code.", source: "builtin" });
    ipcMock.createBot.mockImplementationOnce(async () => {
      bots.list = [copy];
      return copy;
    });
    await render();
    await open("engineering");
    await press("What Code reviewer has been told");
    expect(card()?.textContent).toContain("You review code.");
    await press("Make it yours");
    expect(ipcMock.createBot).toHaveBeenCalledWith(expect.objectContaining({ name: "Code reviewer", description: "About a2", soul: "You review code.", source: "builtin", builtinId: "a2" }));
    // It opens in the full editor.
    await vi.waitFor(() => expect((document.querySelector("#bot-name") as HTMLInputElement | null)?.value).toBe("Code reviewer"));
  });

  it("cannot copy an agent whose text did not arrive", async () => {
    ipcMock.getBuiltInAgentPrompt.mockRejectedValueOnce("not found");
    await render();
    await open("engineering");
    await press("What Code reviewer has been told");
    expect(card()?.textContent).toContain("not found");
    expect(button("Make it yours")!.disabled).toBe(true);
  });

  it("offers to read the catalog again when it did not load", async () => {
    ipcMock.listBuiltInAgents.mockRejectedValueOnce("broken");
    await render();
    expect(text()).toContain("broken");
    await press("Try again");
    await vi.waitFor(() => expect(mini("engineering")).toBeTruthy());
  });
});
