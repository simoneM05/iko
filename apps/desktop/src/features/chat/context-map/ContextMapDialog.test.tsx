import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@thock/i18n";
import { ipc, type ContextUsage } from "@thock/ipc";
import { getContextOff } from "@thock/chat/features/chat/context-off";
import { ContextMapDialog } from "@thock/chat/features/chat/context-map/ContextMapDialog";

vi.mock("@thock/ipc/transport", async (original) => ({ ...(await original<object>()), isWeb: false }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const KEY = "claude/s-1";
const PACK = "pack@mkt";
const usage: ContextUsage = {
  total: 60_000,
  max: 200_000,
  system: 14_000,
  messages: 40_000,
  mcp: [{ name: "github", tokens: 3_000, switchable: true }],
  skills: [
    { name: "pdf", tokens: 1_200, switchable: true },
    { name: "pack:tdd", tokens: 200, switchable: true, plugin: PACK },
    { name: "pack:pr", tokens: 100, switchable: true, plugin: PACK },
  ],
  instructions: [{ name: "/w/CLAUDE.md", tokens: 1_500, switchable: false }],
  projectOff: { skills: ["old"], mcp: [], plugins: [] },
  pending: 0,
};

describe("ContextMapDialog", () => {
  let container: HTMLDivElement;
  let root: Root;
  const measure = vi.fn<() => Promise<ContextUsage>>();
  const setProject = vi.fn<(...args: unknown[]) => Promise<void>>();
  const onClose = vi.fn();
  const onCompact = vi.fn();

  beforeEach(async () => {
    await i18n.changeLanguage("en");
    localStorage.clear();
    window.dispatchEvent(new StorageEvent("storage", { key: null }));
    for (const mock of [measure, setProject, onClose, onCompact]) mock.mockReset();
    measure.mockResolvedValue(usage);
    setProject.mockResolvedValue(undefined);
    vi.spyOn(ipc, "contextUsage").mockImplementation(measure);
    vi.spyOn(ipc, "contextSetProject").mockImplementation(setProject);
    vi.spyOn(ipc, "contextMessages").mockResolvedValue({ groups: { files: 9_000 }, files: { "/w/a.ts": 9_000 }, grown: {} });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  const open = () =>
    act(async () =>
      root.render(
        <ContextMapDialog
          target={{ workspacePath: "/w", sessionId: "s-1", model: null, providerId: null }}
          sessionKey={KEY}
          onCompact={onCompact}
          onClose={onClose}
        />,
      ),
    );
  const block = (id: string) => document.querySelector<HTMLElement>(`[data-context-block="${id}"]`);
  const click = (element: HTMLElement | null | undefined) => act(async () => element!.click());
  const section = (id: string) => click(document.querySelector<HTMLElement>(`[data-context-section="${id}"]`));
  const button = (text: string) => [...document.querySelectorAll<HTMLElement>("button")].find((entry) => entry.textContent === text);
  const escape = () =>
    act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));

  it("turns a skill off for the chat, takes it back, and widens it to the project", async () => {
    await open();
    await section("skill");
    expect(button("On 3")).toBeDefined();
    await click(block("pdf"));
    expect(getContextOff(KEY).skills).toEqual(["pdf"]);
    expect(block("pdf")).toBeNull();
    await click(button("Undo"));
    expect(getContextOff(KEY).skills).toEqual([]);
    expect(block("pdf")).not.toBeNull();

    await click(block("pdf"));
    await click(button("Turn off in the whole project"));
    expect(setProject).toHaveBeenCalledWith("/w", "skill", "pdf", false);
    // One place to turn it back on.
    expect(getContextOff(KEY).skills).toEqual([]);
    expect(block("pdf")).toBeNull();
    await click(button("Undo"));
    expect(setProject).toHaveBeenLastCalledWith("/w", "skill", "pdf", true);
    expect(block("pdf")).not.toBeNull();
    // Its weight was known all along.
    expect(measure).toHaveBeenCalledTimes(1);
  });

  it("opens a package: one skill goes off for the chat only, the whole of it also for the project", async () => {
    await open();
    await section("skill");
    await click(block("pack:"));
    await click(block("pack:tdd"));
    expect(getContextOff(KEY)).toMatchObject({ skills: ["pack:tdd"], plugins: [] });
    expect(button("Turn off in the whole project")).toBeUndefined();
    await click(button("Turn off the package"));
    expect(getContextOff(KEY).plugins).toEqual([PACK]);
    expect(block("pack:")).toBeNull();
    await click(button("Turn off in the whole project"));
    expect(setProject).toHaveBeenCalledWith("/w", "plugin", PACK, false);
  });

  it("lists what is off, and measures again only what it never weighed", async () => {
    await open();
    await section("skill");
    await click(block("pdf"));
    await click(button("Off 2"));
    expect(block("skill/pdf")).not.toBeNull();
    await click(block("skill/pdf"));
    expect(getContextOff(KEY).skills).toEqual([]);
    expect(measure).toHaveBeenCalledTimes(1);
    await click(block("skill/old"));
    expect(setProject).toHaveBeenCalledWith("/w", "skill", "old", true);
    expect(measure).toHaveBeenCalledTimes(2);
  });

  it("keeps the choice of the chat when the project cannot be written", async () => {
    setProject.mockRejectedValue("settings.local.json is not valid JSON");
    await open();
    await section("mcp");
    await click(block("github"));
    await click(button("Turn off in the whole project"));
    expect(document.querySelector("[role=alert]")?.textContent).toContain("not valid JSON");
    expect(getContextOff(KEY).mcp).toEqual(["github"]);
  });

  it("goes back one step at a time with Esc", async () => {
    await open();
    await section("messages");
    await click(block("files"));
    await click(block("/w/a.ts"));
    expect(document.querySelector("[data-context-told]")?.textContent).toContain("/w/a.ts");
    await escape();
    expect(document.querySelector("[data-context-told]")).toBeNull();
    await escape();
    expect(block("files")).not.toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    await escape();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("offers to ask again when the CLI does not answer", async () => {
    measure.mockRejectedValueOnce("the CLI did not answer in time");
    await open();
    expect(document.querySelector("[role=alert]")?.textContent).toContain("did not answer");
    await click(button("Try again"));
    expect(block("messages")).not.toBeNull();
  });
});
