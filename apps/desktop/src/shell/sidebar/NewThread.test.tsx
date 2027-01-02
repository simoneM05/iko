import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@thock/i18n";
import type { AiChatRepo } from "@thock/chat/components/application/ai-chat/sidebar-types";
import { NewThread } from "./NewThread";

const repos = (...names: string[]): AiChatRepo[] => names.map((label) => ({ id: label, path: `/${label}`, label, threads: [] }));

describe("New thread", () => {
  let box: HTMLDivElement;
  let root: Root;
  const on = { onNew: vi.fn(), onPick: vi.fn(), onAdd: vi.fn(), onClose: vi.fn() };
  const show = (projects: AiChatRepo[], asking: boolean, here?: string) =>
    act(async () => root.render(<NewThread projects={projects} here={here} asking={asking} {...on} />));
  const button = () => box.querySelector<HTMLButtonElement>("[data-new-thread]")!;
  const rows = () => [...box.querySelectorAll<HTMLElement>("[role=option]")];
  const names = () => rows().map((row) => row.textContent!.replace("↵", ""));
  const chosen = () => rows().findIndex((row) => row.getAttribute("aria-selected") === "true");
  const key = (target: Element, name: string) =>
    act(async () => void target.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })));
  const type = (field: HTMLInputElement, value: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });

  beforeEach(async () => {
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
    await i18n.changeLanguage("en");
    Object.values(on).forEach((each) => each.mockClear());
    box = document.body.appendChild(document.createElement("div"));
    root = createRoot(box);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    box.remove();
    vi.unstubAllGlobals();
  });

  it("is a button until it has to ask, and adds a project when there is none", async () => {
    await show(repos("shop", "web"), false);
    expect(button().textContent).toContain("New thread");
    expect(rows()).toEqual([]);
    await act(async () => button().click());
    expect(on.onNew).toHaveBeenCalledOnce();
    await show([], false);
    expect(button().textContent).toContain("Add project");
    await act(async () => button().click());
    expect(on.onAdd).toHaveBeenCalledOnce();
    expect(on.onNew).toHaveBeenCalledOnce();
  });

  it("starts from the project on screen: Enter is enough, the arrows go elsewhere", async () => {
    await show(repos("api", "shop", "web"), true, "shop");
    expect(names()).toEqual(["api", "shop", "web", "Add project"]);
    expect(chosen()).toBe(1);
    const list = box.querySelector("[role=listbox]")!;
    expect(document.activeElement).toBe(list);
    await key(list, "Enter");
    expect(on.onPick.mock.calls).toEqual([["shop"]]);
    await key(list, "ArrowDown");
    await key(list, "ArrowDown");
    await key(list, "ArrowDown");
    expect(chosen()).toBe(3);
    await key(list, "Enter");
    expect(on.onAdd).toHaveBeenCalledOnce();
  });

  it("closes with Esc, a press elsewhere or a second press, never one inside", async () => {
    await show(repos("shop", "web"), true);
    await act(async () => void rows()[0].dispatchEvent(new Event("pointerdown", { bubbles: true })));
    expect(on.onClose).not.toHaveBeenCalled();
    await act(async () => void document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })));
    expect(on.onClose).toHaveBeenCalledTimes(1);
    const outside = vi.fn();
    window.addEventListener("keydown", outside);
    await key(box.querySelector("[role=listbox]")!, "Escape");
    window.removeEventListener("keydown", outside);
    expect(on.onClose).toHaveBeenCalledTimes(2);
    expect(outside).not.toHaveBeenCalled();
    await act(async () => button().click());
    expect(on.onClose).toHaveBeenCalledTimes(3);
  });

  it("with many projects, typing finds one", async () => {
    await show(repos("a1", "a2", "a3", "a4", "a5", "a6", "a7"), true);
    expect(box.querySelector("input")).toBeNull();
    await act(async () => root.unmount());
    root = createRoot(box);
    await show(repos("a1", "a2", "a3", "a4", "a5", "a6", "a7", "shop"), true);
    const field = box.querySelector("input")!;
    expect(document.activeElement).toBe(field);
    await type(field, "SHO");
    expect(names()).toEqual(["shop", "Add project"]);
    await key(field, "Enter");
    expect(on.onPick.mock.calls).toEqual([["shop"]]);
    await type(field, "zzz");
    expect(names()).toEqual(["Add project"]);
    expect(box.querySelector("[role=status]")!.textContent).toBe("No project found");
  });
});
