import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commandRegistry } from "@thock/ipc/registry";
import type { Disposer } from "@thock/ipc/registry";
import type { MessageSearchHit } from "@thock/ipc";
import { CommandPalette } from "@thock/chat/features/commands/CommandPalette";
import { registerMessageSearch } from "@thock/chat/features/commands/message-search";
import { startShortcutRuntime } from "@thock/workbench/features/shortcuts/runtime";
import i18n from "@thock/i18n";

const searchMessages = vi.hoisted(() => vi.fn());
vi.mock("@thock/ipc", () => ({
  ipc: { getAppSettings: vi.fn(async () => ({})), searchMessages },
}));
vi.mock("@thock/ipc/events", () => ({ listenSettingsChanged: vi.fn(async () => () => {}) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const hit = (sessionId: string, text: string): MessageSearchHit => ({
  engine: "claude", sessionId, workspacePath: "/ws", workspaceName: "ws", title: `Chat ${sessionId}`,
  customTitle: null, updatedAt: null, role: "user",
  snippet: [{ text: "say ", marked: false }, { text, marked: true }],
});
const answer = (hits: MessageSearchHit[], pending = 0) => ({ hits, hasMore: false, pending, elapsedUs: 1, totalMessages: 9 });

const keydown = (init: KeyboardEventInit) => act(() => {
  document.body.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
});
const type = (value: string) => act(() => {
  const input = document.querySelector("input")!;
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(150); });
const rows = () => [...document.querySelectorAll('[role="option"]')];
const selected = () => document.querySelector('[aria-selected="true"]')?.textContent;
const dialog = () => document.querySelector('[role="dialog"]');

describe("CommandPalette message search", () => {
  let root: Root;
  let container: HTMLDivElement;
  let disposers: Disposer[];
  const onOpen = vi.fn();
  const near = { engine: "claude", sessionId: "here", paths: ["/ws"] };

  beforeEach(async () => {
    await i18n.changeLanguage("en");
    vi.useFakeTimers();
    searchMessages.mockReset();
    onOpen.mockReset();
    Object.defineProperty(window.navigator, "platform", { value: "Linux", configurable: true });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root.render(<CommandPalette />));
    disposers = [
      startShortcutRuntime(),
      registerMessageSearch({ near: () => near, placeOf: () => "my-project", onOpen }),
    ];
    keydown({ key: "k", ctrlKey: true });
  });
  afterEach(() => {
    act(() => disposers.forEach((dispose) => dispose()));
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
  });

  it("asks once per pause with the open place, and shows its hit first", async () => {
    searchMessages.mockResolvedValue(answer([hit("here", "zebra"), hit("far", "zebra")], 3));
    type("z");
    type("zeb");
    type("zebra");
    expect(dialog()!.textContent).toContain("Searching…");
    await settle();
    expect(searchMessages.mock.calls).toEqual([["zebra", 20, 0, near]]);
    expect(rows().map((r) => r.textContent)).toEqual(["Chat heresay zebra", "Chat farmy-projectsay zebra"]);
    const text = dialog()!.textContent!;
    expect(text.indexOf("In this conversation")).toBeLessThan(text.indexOf("Matching messages"));
    expect(text).toContain("3 sessions left");
    expect(text).toContain("2 results");

    keydown({ key: "ArrowDown" });
    keydown({ key: "Enter" });
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ sessionId: "far" }), "zebra");
    expect(dialog()).toBeNull();
  });

  it("keeps the title match as the default row when messages arrive above it", async () => {
    act(() => {
      disposers.push(commandRegistry.register({ id: "t", title: () => "Zebra plan", group: "conversation", run: () => {} }));
    });
    searchMessages.mockResolvedValue(answer([hit("here", "zebra")]));
    type("zebra");
    expect(selected()).toBe("Zebra plan");
    await settle();
    expect(rows()[0].textContent).toBe("Chat heresay zebra");
    expect(selected()).toBe("Zebra plan");
  });

  it("does not open a hit of the previous query with Enter", async () => {
    searchMessages.mockResolvedValue(answer([hit("far", "zebra")]));
    type("zebra");
    await settle();
    type("zebra crossing");
    keydown({ key: "Enter" });
    expect(onOpen).not.toHaveBeenCalled();
    searchMessages.mockResolvedValue(answer([hit("other", "zebra crossing")]));
    await settle();
    keydown({ key: "Enter" });
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ sessionId: "other" }), "zebra crossing");
  });

  it("says when the search failed, and leaves the commands usable", async () => {
    searchMessages.mockRejectedValue(new Error("db"));
    type("settings");
    await settle();
    expect(dialog()!.textContent).toContain("Message search failed");
    expect(rows().length).toBeGreaterThan(0);
  });

  it("does not search for one character", async () => {
    type("z");
    await settle();
    expect(searchMessages).not.toHaveBeenCalled();
  });
});
