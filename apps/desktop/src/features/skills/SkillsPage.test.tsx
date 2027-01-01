import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ClaudeSkills, SkillMutationResult, SkillRow, SkillsInstalledResult } from "@thock/agents/features/skills/types";

const api = vi.hoisted(() => ({
  installed: vi.fn(),
  arriving: vi.fn(),
  setClaude: vi.fn(),
  updates: vi.fn(),
  content: vi.fn(),
  install: vi.fn(),
  uninstall: vi.fn(),
  restore: vi.fn(),
  setTargets: vi.fn(),
  importLocal: vi.fn(),
  deleteLocal: vi.fn(),
}));
const engines = vi.hoisted(() => ({ list: vi.fn() }));
const platform = vi.hoisted(() => ({ pickDirectory: vi.fn(), openExternal: vi.fn() }));

vi.mock("@thock/agents/features/skills/api", () => ({ skillsHubApi: api }));
vi.mock("@thock/ipc/transport", () => ({ isWeb: false, listen: async () => () => {} }));
vi.mock("@thock/ipc", async (original) => ({ ...(await original<object>()), ipc: { listEngines: engines.list } }));
vi.mock("@thock/ipc/platform", async (original) => ({ ...(await original<object>()), ...platform }));
vi.mock("@thock/files/features/files/MarkdownPreview", () => ({
  MarkdownPreview: ({ draft }: { draft: string }) => <pre data-testid="markdown">{draft}</pre>,
}));

import "@thock/i18n";
import { SkillsPage } from "@thock/agents/features/skills/SkillsPage";

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

declare global {
  // eslint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const TARGETS = [
  {
    id: "claude",
    label: "Claude",
    path: "/home/u/.claude/skills",
    readonly: false,
    available: true,
  },
  {
    id: "codex",
    label: "Codex",
    path: "/home/u/.codex/skills",
    readonly: false,
    available: true,
  },
  {
    id: "grok",
    label: "Grok",
    path: "/home/u/.grok/skills",
    readonly: false,
    available: true,
  },
  // Not installed and no copy anywhere: never offered.
  {
    id: "hermes",
    label: "Hermes",
    path: "/home/u/.hermes/skills",
    readonly: false,
    available: false,
  },
];

function managedSkill(overrides: Partial<SkillRow> = {}): SkillRow {
  return {
    id: "anthropics/skills:alpha",
    key: "anthropics/skills:alpha",
    name: "alpha",
    description: "managed skill",
    directory: "alpha",
    sourceDirectory: "alpha",
    readmeUrl: "https://github.com/anthropics/skills/blob/main/alpha/SKILL.md",
    repoOwner: "anthropics",
    repoName: "skills",
    repoBranch: "main",
    installedAt: 1,
    managed: true,
    sourceKind: "managed",
    readonly: false,
    targets: ["claude"],
    targetStates: { claude: "synced", codex: "off", grok: "off", hermes: "off" },
    ...overrides,
  };
}

function localSkill(overrides: Partial<SkillRow> = {}): SkillRow {
  return {
    id: "local:beta",
    key: "local:beta",
    name: "beta",
    description: "local skill",
    directory: "beta",
    readmeUrl: null,
    repoOwner: null,
    repoName: null,
    repoBranch: null,
    installedAt: null,
    managed: false,
    sourceKind: "local",
    readonly: false,
    targets: ["claude"],
    targetStates: { claude: "synced", codex: "orphan", grok: "off", hermes: "off" },
    targetPaths: { claude: "/home/u/.claude/skills/beta" },
    ...overrides,
  };
}

function installedPayload(skills: SkillRow[]): SkillsInstalledResult {
  return { targets: TARGETS, skills, generatedAt: Date.now() };
}

function claudeSays(overrides: Partial<ClaudeSkills> = {}): ClaudeSkills {
  return {
    available: true,
    error: null,
    usage: { beta: { count: 4, lastUsedAt: Date.now() } },
    off: [],
    bundled: { on: true, skills: ["batch", "loop"].map((name) => ({ name, description: "", directory: "" })) },
    account: { on: true, skills: [{ name: "pdf", description: "Works with PDF. Use it often.", directory: "synced/a/pdf" }] },
    plugins: [{ id: "site@market", name: "site", on: true, skills: [{ name: "charts", description: "Clear charts.", directory: "charts" }] }],
    ...overrides,
  };
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  for (const fn of [onClose, ...Object.values(api), ...Object.values(platform), engines.list]) fn.mockReset();
  api.installed.mockResolvedValue(installedPayload([managedSkill(), localSkill()]));
  api.arriving.mockResolvedValue(claudeSays());
  api.setClaude.mockResolvedValue({ ok: true });
  api.updates.mockResolvedValue({ updates: {}, checkedAt: Date.now(), cached: false });
  api.content.mockResolvedValue({
    directory: "alpha",
    path: "/home/u/.claude/skills/alpha/SKILL.md",
    markdown: "---\nname: alpha\n---\nbody",
    truncated: false,
  });
  engines.list.mockResolvedValue([]);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const onClose = vi.fn();
const render = () => act(async () => root.render(<SkillsPage onClose={onClose} />));
const press = (element: Element | null | undefined) => {
  if (!element) throw new Error("nothing to press");
  return act(async () => (element as HTMLElement).click());
};
const tile = (id: string) => document.querySelector<HTMLElement>(`[data-tile="${id}"]`);
const ALPHA = "skill:anthropics/skills:alpha";
const BETA = "skill:local:beta";
const names = () => [...document.querySelectorAll('li[data-tile^="skill:"]')].map((item) => item.querySelector("[title]")?.textContent);
const card = () => {
  const dialog = document.querySelector<HTMLElement>("[role=dialog]");
  if (!dialog) throw new Error("no card is open");
  return dialog;
};
const open = (id: string) => press(tile(id)?.matches("button") ? tile(id) : tile(id)?.querySelector("button"));
const button = (text: string, scope: ParentNode = document.body) => {
  const found = [...scope.querySelectorAll<HTMLButtonElement>("button")].find((item) => item.textContent?.trim() === text || item.getAttribute("aria-label") === text);
  if (!found) throw new Error(`button not found: ${text}`);
  return found;
};
const switchOf = (scope: ParentNode | null) => scope?.querySelector<HTMLButtonElement>("[role=switch]");
const isOn = (id: string) => switchOf(tile(id))?.getAttribute("aria-checked") === "true";
const type = (label: string, value: string) => act(async () => {
  const field = document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
  field.dispatchEvent(new Event("input", { bubbles: true }));
});
const ok = (target: string, more = {}): SkillMutationResult => ({ ok: true, targetResults: [{ target, ok: true, error: null, ...more }] });

describe("the page", () => {
  it("has its title with how many skills there are, the search, and the way back", async () => {
    await render();
    const title = document.querySelector("h1")!;
    expect(title.firstChild?.textContent).toBe("Skills");
    expect(title.querySelector("span")?.textContent).toBe("2");
    expect(document.querySelector('input[aria-label="Search a skill"]')).not.toBeNull();
    // The count is of all of them, whatever is being looked for.
    await type("Search a skill", "alph");
    expect(title.querySelector("span")?.textContent).toBe("2");
    expect(onClose).not.toHaveBeenCalled();
    await press(button("Back to the chats"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("the user's skills", () => {
  it("shows each one lit for the chosen engine, the most used first", async () => {
    await render();
    expect(names()).toEqual(["beta", "alpha"]);
    expect([isOn(ALPHA), isOn(BETA)]).toEqual([true, true]);
    await press(button("Codex CLI"));
    // beta's copy for Codex is missing: it is not on there.
    expect([isOn(ALPHA), isOn(BETA)]).toEqual([false, false]);
    expect(names()).toEqual(["beta", "alpha"]);
  });

  it("offers only the engines that are on this computer and not switched off", async () => {
    engines.list.mockResolvedValue([{ id: "grok", enabled: false }]);
    await render();
    const bar = document.querySelector('[role=group][aria-label="Engine"]')!;
    expect([...bar.querySelectorAll("button")].map((item) => item.getAttribute("aria-label"))).toEqual(["Claude Code", "Codex CLI"]);
  });

  it("finds one by name and says when there is none", async () => {
    await render();
    await type("Search a skill", "alph");
    expect(names()).toEqual(["alpha"]);
    await type("Search a skill", "nothing like this");
    expect(names()).toEqual([]);
    expect(document.body.textContent).toContain("No skill with this name.");
  });

  it("gives a skill to a second engine from its card", async () => {
    api.setTargets.mockResolvedValue(ok("codex"));
    await render();
    await open(ALPHA);
    await press(button("Codex CLI", card()));
    expect(api.setTargets).toHaveBeenCalledWith("anthropics/skills:alpha", ["claude", "codex"]);
    expect([...card().querySelectorAll("button")].some((item) => item.textContent?.includes("Hermes"))).toBe(false);
  });

  it("takes Kitsubi's copy away with the switch of the tile, without opening it", async () => {
    api.setTargets.mockResolvedValue(ok("claude"));
    await render();
    await press(switchOf(tile(ALPHA)));
    expect(api.setTargets).toHaveBeenCalledWith("anthropics/skills:alpha", []);
    expect(api.setClaude).not.toHaveBeenCalled();
    expect(document.querySelector("[role=dialog]")).toBeNull();
  });

  it("switches the user's own folder off in Claude Code and never touches the folder", async () => {
    api.arriving.mockResolvedValueOnce(claudeSays()).mockResolvedValue(claudeSays({ off: ["beta"] }));
    await render();
    await press(switchOf(tile(BETA)));
    expect(api.setClaude).toHaveBeenLastCalledWith({ kind: "skill", names: ["beta"], enabled: false });
    expect(isOn(BETA)).toBe(false);
    await press(switchOf(tile(BETA)));
    expect(api.setClaude).toHaveBeenLastCalledWith({ kind: "skill", names: ["beta"], enabled: true });
    for (const write of [api.setTargets, api.importLocal, api.deleteLocal, api.uninstall]) expect(write).not.toHaveBeenCalled();
  });

  it("locks the user's own folder on the other engines and says why", async () => {
    api.installed.mockResolvedValue(installedPayload([localSkill({ targets: ["codex"], targetStates: { codex: "synced" } })]));
    await render();
    await press(button("Codex CLI"));
    const control = switchOf(tile(BETA));
    expect(control?.disabled).toBe(true);
    expect(control?.closest("[title]")?.getAttribute("title")).toContain("This folder is yours");
  });

  it("keeps a missing copy in sight and puts it back", async () => {
    api.importLocal.mockResolvedValue(ok("codex"));
    await render();
    await open(BETA);
    expect(card().textContent).toContain("The copy for Codex CLI is gone");
    await press(button("Codex CLI", card()));
    expect(api.importLocal).toHaveBeenCalledWith("beta", ["claude", "codex"]);
  });

  it("says that the user's own copy stayed instead of calling it gone", async () => {
    api.installed.mockResolvedValue(installedPayload([managedSkill({ targets: ["claude", "grok"], targetStates: { claude: "synced", grok: "synced" } })]));
    api.setTargets.mockResolvedValue(ok("grok", { kept: true }));
    await render();
    await open(ALPHA);
    await press([...card().querySelectorAll("button")].find((item) => item.textContent?.startsWith("Grok")));
    expect(card().textContent).toMatch(/The folder for Grok.* is yours: Kitsubi left it there/);
  });

  it("says on the card which engine failed and why", async () => {
    api.setTargets.mockResolvedValue({ ok: true, targetResults: [{ target: "codex", ok: false, error: "permission denied" }] });
    await render();
    await open(ALPHA);
    await press(button("Codex CLI", card()));
    expect(card().querySelector("[role=alert]")?.textContent).toContain("Codex CLI: permission denied");
  });

  it("removes with a second press and can put it back", async () => {
    api.uninstall.mockResolvedValue({ ok: true, trashed: true, restoreId: "anthropics/skills:alpha" });
    api.restore.mockResolvedValue({ ok: true });
    api.installed.mockResolvedValueOnce(installedPayload([managedSkill(), localSkill()])).mockResolvedValue(installedPayload([localSkill()]));
    await render();
    await open(ALPHA);
    await press(button("Remove", card()));
    expect(api.uninstall).not.toHaveBeenCalled();
    await press(button("Are you sure?", card()));
    expect(api.uninstall).toHaveBeenCalledWith("anthropics/skills:alpha");
    expect(names()).toEqual(["beta"]);
    await press(button("Put it back"));
    expect(api.restore).toHaveBeenCalledWith("anthropics/skills:alpha");
  });

  it("takes the question back when the button is left", async () => {
    await render();
    await open(ALPHA);
    await press(button("Remove", card()));
    await act(async () => { button("Are you sure?", card()).dispatchEvent(new FocusEvent("focusout", { bubbles: true })); });
    expect(button("Remove", card())).toBeTruthy();
    expect(api.uninstall).not.toHaveBeenCalled();
  });

  it("shows which folders go before it deletes the user's own", async () => {
    api.deleteLocal.mockResolvedValue(ok("claude"));
    await render();
    await open(BETA);
    await press(button("Remove", card()));
    expect(card().textContent).toContain("/home/u/.claude/skills/beta");
    await press(button("Are you sure?", card()));
    expect(api.deleteLocal).toHaveBeenCalledWith("beta", ["claude"]);
  });

  it("keeps the card open when it could not be removed everywhere", async () => {
    api.uninstall.mockResolvedValue({ ok: true, targetResults: [{ target: "claude", ok: false, error: "busy" }] });
    await render();
    await open(ALPHA);
    await press(button("Remove", card()));
    await press(button("Are you sure?", card()));
    expect(card().querySelector("[role=alert]")?.textContent).toContain("Claude Code: busy");
    expect(document.body.textContent).not.toContain("alpha removed.");
  });

  it("makes only the skill that is being changed wait", async () => {
    let release: (value: SkillMutationResult) => void = () => undefined;
    api.setTargets.mockImplementation(() => new Promise<SkillMutationResult>((resolve) => { release = resolve; }));
    await render();
    await press(switchOf(tile(ALPHA)));
    expect(switchOf(tile(ALPHA))?.disabled).toBe(true);
    expect(switchOf(tile(BETA))?.disabled).toBe(false);
    await act(async () => release(ok("claude")));
    expect(switchOf(tile(ALPHA))?.disabled).toBe(false);
  });

  it("reads the instructions only when asked, without the heading for the engines", async () => {
    await render();
    await open(ALPHA);
    expect(api.content).not.toHaveBeenCalled();
    await press(button("Read the instructions", card()));
    expect(api.content).toHaveBeenCalledWith("alpha", undefined);
    expect(card().querySelector('[data-testid="markdown"]')?.textContent).toBe("body");
    await press(button("Back to alpha", card()));
    expect(button("Read the instructions", card())).toBeTruthy();
  });

  it("says how much it is used, and nothing when no count can be read", async () => {
    await render();
    await open(BETA);
    expect(card().textContent).toContain("4 times with Claude Code, last today.");
    act(() => root.unmount());
    root = createRoot(container);
    api.arriving.mockResolvedValue(claudeSays({ usage: null }));
    await render();
    await open(BETA);
    expect(card().textContent).not.toContain("How much you use it");
  });

  it("asks before an update throws the user's changes away", async () => {
    api.updates.mockResolvedValue({ updates: { "anthropics/skills:alpha": true }, checkedAt: 1, cached: false });
    api.install.mockRejectedValueOnce(Object.assign(new Error("changed"), { code: "conflict" })).mockResolvedValue({ ok: true });
    await render();
    expect(api.updates).not.toHaveBeenCalled();
    await press(button("Look for updates"));
    expect(tile(ALPHA)?.textContent).toContain("Update ready");
    await open(ALPHA);
    await press(button("Update", card()));
    expect(api.install).toHaveBeenLastCalledWith(expect.objectContaining({ directory: "alpha", repoName: "skills" }), ["claude"], false);
    expect(card().textContent).toContain("your changes are lost");
    await press(button("Update anyway", card()));
    expect(api.install).toHaveBeenLastCalledWith(expect.anything(), ["claude"], true);
    expect(card().textContent).toContain("Updated.");
  });
});

describe("adding from a folder", () => {
  it("offers the engines that are here and copies the folder to the chosen ones", async () => {
    api.importLocal.mockResolvedValue(ok("claude"));
    await render();
    await open("import-skill");
    const offered = [...card().querySelectorAll("button[aria-pressed]")].map((item) => item.textContent);
    expect(offered).toHaveLength(3);
    expect(offered.join()).not.toContain("Hermes");
    expect(button("Add", card()).disabled).toBe(true);
    await press(button("Codex CLI", card()));
    await type("Folder of the skill", "group/mine");
    await press(button("Add", card()));
    expect(api.importLocal).toHaveBeenCalledWith("group/mine", ["claude"]);
    expect(document.body.textContent).toContain("mine added");
  });

  it("refuses a folder outside the engines' own and says which ones are good", async () => {
    platform.pickDirectory.mockResolvedValue("/home/u/elsewhere/mine");
    await render();
    await open("import-skill");
    await press(button("Choose", card()));
    expect(card().querySelector("[role=alert]")?.textContent).toContain("/home/u/.claude/skills");
    expect(button("Add", card()).disabled).toBe(true);
  });
});

describe("the ones that arrive with Claude", () => {
  it("shows them apart, by where they come from", async () => {
    await render();
    for (const title of ["From Claude Code", "From your Claude account", "From the site pack"]) expect(document.body.textContent).toContain(title);
    expect(names()).not.toContain("pdf");
    await press(button("Codex CLI"));
    expect(document.body.textContent).not.toContain("From your Claude account");
  });

  it("switches one bundled skill, or a whole group", async () => {
    await render();
    await open("bundled/loop");
    expect(card().textContent).toContain("you can turn it off, not remove it");
    await press(switchOf(card()));
    expect(api.setClaude).toHaveBeenLastCalledWith({ kind: "skill", names: ["loop"], enabled: false });
    for (const [title, change] of [
      ["From Claude Code", { kind: "bundled" }],
      ["From your Claude account", { kind: "account" }],
      ["From the site pack", { kind: "plugin", id: "site@market" }],
    ] as const) {
      await press(document.querySelector(`[role=switch][aria-label="${title}"]`));
      expect(api.setClaude).toHaveBeenLastCalledWith({ ...change, enabled: false });
    }
  });

  it("reads a pack's skill from its pack and has no switch for it alone", async () => {
    await render();
    await open("plugin:site@market/charts");
    expect(switchOf(card())).toBeNull();
    await press(button("Read the instructions", card()));
    expect(api.content).toHaveBeenCalledWith("charts", "site@market");
  });

  it("switches nothing while Claude Code's settings file is broken, and says so", async () => {
    api.arriving.mockResolvedValue(claudeSays({ error: "bad json" }));
    await render();
    expect(document.querySelector("[role=alert]")?.textContent).toContain("Claude Code’s settings file has an error");
    // Kitsubi's own copy does not need that file.
    expect(switchOf(tile(ALPHA))?.disabled).toBe(false);
    expect(switchOf(tile(BETA))?.disabled).toBe(true);
    expect(document.querySelector<HTMLButtonElement>('[role=switch][aria-label="From Claude Code"]')?.disabled).toBe(true);
  });

  it("says when a switch did not work and shows what is still true", async () => {
    api.setClaude.mockRejectedValue(new Error("no permission"));
    await render();
    await press(switchOf(tile(BETA)));
    expect(document.querySelector("[role=alert]")?.textContent).toContain("no permission");
    expect(isOn(BETA)).toBe(true);
  });
});
