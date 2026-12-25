import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const { handlers, emitTo } = vi.hoisted(() => ({
  handlers: new Map<string, (event: { payload: unknown }) => void>(),
  emitTo: vi.fn(async (_target: string, _event: string, _payload: unknown) => {}),
}));
vi.mock("@tauri-apps/api/event", () => ({
  emitTo,
  listen: vi.fn(async (name: string, handler: (event: { payload: unknown }) => void) => {
    handlers.set(name, handler);
    return () => handlers.delete(name);
  }),
}));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ onMoved: async () => () => {}, startDragging: async () => {} }),
}));
vi.mock("@thock/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@thock/ipc")>();
  return {
    ...actual,
    ipc: { ...actual.ipc, setCompanionShown: async () => {}, companionPlace: async () => null, companionMoved: async () => null, setCompanionHitAreas: async () => {} },
  };
});

import CompanionOverlayApp from "@thock/pet/features/companion/CompanionOverlayApp";
import { ACTION_EVENT, VIEW_EVENT, type OverlayView } from "@thock/pet/features/companion/overlay-view";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const view: OverlayView = {
  companion: "net-orange", size: "medium", lively: true, shown: true, state: "done", label: "Done",
  card: { chat: "a", title: "Chat a", line: "Done", more: null, ask: null },
  menu: { open: "Open the chat", kill: "Kill" },
};
const actions = () => emitTo.mock.calls.filter(([, name]) => name === ACTION_EVENT).map(([, , action]) => action);
const entry = (text: string) => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((el) => el.textContent === text);
const rightClick = (el: Element) => act(async () => void el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));

let container: HTMLDivElement;
let root: Root;
beforeEach(async () => {
  vi.clearAllMocks();
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root.render(<CompanionOverlayApp />));
  await act(async () => handlers.get(VIEW_EVENT)!({ payload: view }));
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it("right click on the body opens the menu in the place of the card", async () => {
  expect(entry("Kill")).toBeUndefined();
  await rightClick(container.querySelector("canvas")!);
  expect(entry("Kill")).toBeDefined();
  expect(container.textContent).not.toContain("Chat a");
  await act(async () => entry("Open the chat")!.click());
  expect(actions()).toEqual([{ kind: "open", chat: "a" }]);
  expect(entry("Kill")).toBeUndefined();
});

it("kills it once, and only from the menu", async () => {
  await rightClick(container.querySelector("canvas")!);
  await act(async () => entry("Kill")!.click());
  expect(actions()).toEqual([{ kind: "kill" }]);
  expect(entry("Kill")).toBeUndefined();
});
