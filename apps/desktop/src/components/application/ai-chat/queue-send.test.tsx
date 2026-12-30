import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import i18n from "@thock/i18n";
import { QueueSend } from "@thock/chat/components/application/ai-chat/queue-send";
import { setUiPref } from "@thock/ui/kit/ui-prefs";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
beforeEach(async () => {
  await i18n.changeLanguage("en");
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  setUiPref("whileRunning", "queue");
});
const usual = () => container.querySelector<HTMLButtonElement>("[data-queue-send]")!;
const ways = async () => {
  await act(async () => container.querySelector<HTMLButtonElement>("button[aria-label='Other ways to send']")!.click());
  return [...document.querySelectorAll<HTMLElement>("[data-way]")].map((row) => row.dataset.way);
};

it("queues unless the preference is to interrupt", async () => {
  const onSend = vi.fn();
  await act(async () => root.render(<QueueSend steers onSend={onSend} />));
  await act(async () => usual().click());
  await act(async () => setUiPref("whileRunning", "interrupt"));
  await act(async () => usual().click());
  expect(onSend.mock.calls).toEqual([["queue"], ["stop"]]);
});

it("offers to give it to the agent only where the agent can take it", async () => {
  const onSend = vi.fn();
  await act(async () => root.render(<QueueSend steers onSend={onSend} />));
  expect(await ways()).toEqual(["queue", "steer", "stop"]);
  await act(async () => document.querySelector<HTMLElement>("[data-way=steer]")!.click());
  expect(onSend).toHaveBeenCalledWith("steer");
  await act(async () => root.render(<QueueSend key="other" steers={false} onSend={onSend} />));
  expect(await ways()).toEqual(["queue", "stop"]);
});
