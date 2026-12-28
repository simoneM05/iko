import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import i18n from "@thock/i18n";

const mocks = vi.hoisted(() => ({ getAppSettings: vi.fn(), setAppControl: vi.fn() }));
vi.mock("@thock/ipc", () => ({ ipc: mocks }));

import { AppControlOffer } from "./AppControlOffer";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  mocks.setAppControl.mockReset().mockResolvedValue(undefined);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

const show = async (appControl?: boolean | null) => {
  mocks.getAppSettings.mockResolvedValue({ appControl });
  await act(async () => root.render(<AppControlOffer />));
};
const dialog = () => document.querySelector('[role="dialog"]');
const click = (key: string) =>
  act(async () => [...document.querySelectorAll("button")].find((b) => b.textContent === i18n.t(`prefs.work.app.${key}`))!.click());

it.each([
  ["yes", true],
  ["no", false],
])("%s is saved and closes it", async (key, on) => {
  await show(null);
  expect(dialog()).not.toBeNull();
  expect(document.activeElement?.tagName).not.toBe("BUTTON");
  await click(key);
  expect(mocks.setAppControl.mock.calls).toEqual([[on]]);
  expect(dialog()).toBeNull();
});

it("closed with Esc is a no", async () => {
  await show(null);
  await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  expect(mocks.setAppControl.mock.calls).toEqual([[false]]);
});

it.each([true, false])("is not asked again after %s", async (answered) => {
  await show(answered);
  expect(dialog()).toBeNull();
});

it("stays, with the reason, when the yes cannot be saved", async () => {
  mocks.setAppControl.mockRejectedValue("disk full");
  await show(null);
  await click("yes");
  expect(dialog()?.textContent).toContain("disk full");
});
