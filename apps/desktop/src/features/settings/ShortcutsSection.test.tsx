import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppSettings } from "@thock/ipc";

const { getAppSettings, updateAppSettings } = vi.hoisted(() => ({ getAppSettings: vi.fn(), updateAppSettings: vi.fn() }));
vi.mock("@thock/ipc", () => ({
  ipc: new Proxy(
    { getAppSettings, updateAppSettings },
    { get: (target, prop) => (prop in target ? Reflect.get(target, prop) : async () => null) },
  ),
}));

import i18n from "@thock/i18n";
import { ShortcutsSection } from "@thock/settings/features/shortcuts/ShortcutsSection";
import { defaultShortcutFor, shortcutActions } from "@thock/workbench/features/shortcuts/actions";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let stored: Record<string, unknown>;
let container: HTMLDivElement;
let root: Root;
const newSession = shortcutActions.find((action) => action.id === "newSession")!;
const closeTab = shortcutActions.find((action) => action.id === "closeTab")!;

beforeEach(async () => {
  stored = {};
  getAppSettings.mockReset().mockImplementation(async () => ({ ...stored }));
  updateAppSettings.mockReset().mockImplementation(async (next: AppSettings) => {
    stored = next as unknown as Record<string, unknown>;
  });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root.render(<ShortcutsSection />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

const row = (id: string) => container.querySelector<HTMLElement>(`[data-setting-anchor="${id}"]`);
const keys = (id: string) => [...row(id)!.querySelectorAll("button")].at(-1)!;
const press = (el: HTMLElement, init: KeyboardEventInit) =>
  act(async () => void el.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })));
const record = async (id: string, init: KeyboardEventInit) => {
  await act(async () => keys(id).focus());
  await press(keys(id), init);
};
const button = (name: string) =>
  [...container.querySelectorAll("button")].find((el) => (el.getAttribute("aria-label") ?? el.textContent) === name);
const search = (text: string) =>
  act(async () => {
    const input = container.querySelector("input")!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

describe("Settings › Shortcuts", () => {
  it("finds a shortcut by its name or by its keys", async () => {
    const all = container.querySelectorAll("[data-setting-anchor]").length;
    await search(i18n.t(newSession.labelKey).toUpperCase());
    expect(row("newSession")).not.toBeNull();
    expect(row("closeTab")).toBeNull();
    await search("+N");
    expect(row("newSession")).not.toBeNull();
    expect(row("closeTab")).toBeNull();
    await search("zzzz");
    expect(container.querySelector('[role="status"]')?.textContent).toBe(i18n.t("pages.simple.shortcuts.none"));
    await search("");
    expect(container.querySelectorAll("[data-setting-anchor]")).toHaveLength(all);
  });

  it("records new keys, and gives the old ones back", async () => {
    await record("newSession", { key: "y", code: "KeyY", ctrlKey: true, altKey: true });
    const saved = stored[newSession.setting] as string;
    expect(saved).toBeTruthy();
    expect(saved).not.toBe(defaultShortcutFor(newSession));
    expect(document.activeElement).not.toBe(keys("newSession"));
    await act(async () => button(`${i18n.t("shortcuts.reset")}: ${i18n.t(newSession.labelKey)}`)!.click());
    expect(stored[newSession.setting]).toBe(defaultShortcutFor(newSession));
    expect(button(i18n.t("shortcuts.resetAll"))).toBeUndefined();
  });

  it("Esc leaves the keys, Backspace takes them away, and all can be put back", async () => {
    await record("newSession", { key: "Escape", code: "Escape" });
    expect(updateAppSettings).not.toHaveBeenCalled();
    await record("newSession", { key: "Backspace", code: "Backspace" });
    expect(stored[newSession.setting]).toBe("");
    expect(keys("newSession").textContent).toContain(i18n.t("shortcuts.notSet"));
    await act(async () => button(i18n.t("shortcuts.resetAll"))!.click());
    expect(stored[newSession.setting]).toBe(defaultShortcutFor(newSession));
  });

  it("refuses keys another action has, and says which", async () => {
    await record("closeTab", { key: "y", code: "KeyY", ctrlKey: true, altKey: true });
    updateAppSettings.mockClear();
    await record("newSession", { key: "y", code: "KeyY", ctrlKey: true, altKey: true });
    expect(updateAppSettings).not.toHaveBeenCalled();
    expect(row("newSession")!.textContent).toContain(i18n.t(closeTab.labelKey));
  });

  it("refuses the default keys of another action, however they are written", async () => {
    // Defaults say "cmd+w"; on this system that is Ctrl W.
    await record("newSession", { key: "w", code: "KeyW", ctrlKey: true });
    expect(updateAppSettings).not.toHaveBeenCalled();
    expect(row("newSession")!.textContent).toContain(i18n.t(closeTab.labelKey));
  });

  it("says so when the keys cannot be saved, and keeps the old ones", async () => {
    updateAppSettings.mockRejectedValueOnce(new Error("disk full"));
    const before = keys("newSession").textContent;
    await record("newSession", { key: "y", code: "KeyY", ctrlKey: true, altKey: true });
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("disk full");
    expect(keys("newSession").textContent).toBe(before);
  });
});
