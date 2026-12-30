// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import i18n from "@thock/i18n";
import { AgentRequests } from "@thock/chat/features/chat/components/AgentRequests";
import { useChatStore } from "@thock/chat/features/chat/store";
import type { ActiveSession } from "@thock/chat/features/chat/store/persistence";
import { raise, resetAgentRequests, type Wanted } from "@thock/workbench/features/agent-requests";
import { useSites } from "@thock/workbench/features/site/store";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const here = { engine: "codex", sessionId: "s1", workspacePath: "/w" } as ActiveSession;
const site: Wanted = { kind: "site", site: "https://example.com", uses: false };
const ask = (wanted: Wanted, yes: () => unknown = () => {}, project = "/w") => act(() => void raise(project, wanted, { yes }));
let root: Root;
let container: HTMLDivElement;
const show = (session: ActiveSession) => act(() => root.render(<AgentRequests session={session} />));
const cards = () => [...container.querySelectorAll("[role=group]")];
const button = (name: string) => [...container.querySelectorAll("button")].find((each) => each.textContent === name);
const press = (name: string) => act(async () => button(name)!.click());
const later = () => act(() => void vi.advanceTimersByTime(600));

beforeEach(async () => {
  await i18n.changeLanguage("en");
  vi.useFakeTimers();
  resetAgentRequests();
  useSites.setState({ shown: null });
  useChatStore.setState({ active: here });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});

it("asks one thing at a time, the oldest first, and takes no click meant for what was there before", async () => {
  const [first, second] = [vi.fn(), vi.fn()];
  show(here);
  expect(cards()).toEqual([]);
  ask(site, first);
  ask({ kind: "file", path: "/tmp/page.html", publish: true }, second);
  expect(cards()).toHaveLength(1);
  expect(cards()[0].textContent).toContain("1 more");
  expect(document.activeElement).toBe(document.body);
  await press("Allow");
  expect(first).not.toHaveBeenCalled();
  later();
  await press("Allow");
  expect(first).toHaveBeenCalledTimes(1);
  // The second click of a double one lands on the next question.
  await press("Allow");
  expect(second).not.toHaveBeenCalled();
  expect(cards()[0].textContent).toContain("/tmp/page.html");
  later();
  await press("Don't allow");
  expect(second).not.toHaveBeenCalled();
  expect(cards()).toEqual([]);
});

it("says which project it is from, and offers to go there", () => {
  show(here);
  ask({ kind: "show", what: "file", name: "/home/me/shop/src/a.ts" }, undefined, "/home/me/shop");
  expect(cards()[0].textContent).toContain("“shop” wants to show you: a.ts");
  expect(button("Open")).toBeTruthy();
});

it("stays with the reason when the yes could not be done", async () => {
  show(here);
  ask({ kind: "switch", uses: false }, () => Promise.reject(new Error("disk full")));
  later();
  await press("Turn on");
  expect(container.querySelector("[role=alert]")!.textContent).toContain("disk full");
  expect(cards()).toHaveLength(1);
});

it("shows only in the conversation in front, and not what the Browser panel asks", () => {
  show({ ...here, sessionId: "s2" });
  ask(site);
  expect(cards()).toEqual([]);
  show(here);
  expect(cards()).toHaveLength(1);
  act(() => useSites.setState({ shown: "/w" }));
  expect(cards()).toEqual([]);
});
