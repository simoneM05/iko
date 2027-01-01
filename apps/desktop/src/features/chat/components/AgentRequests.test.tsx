// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import i18n from "@thock/i18n";
import { AgentRequests } from "@thock/chat/features/chat/components/AgentRequests";
import { useChatStore } from "@thock/chat/features/chat/store";
import type { ActiveSession } from "@thock/chat/features/chat/store/persistence";
import { raise, resetAgentRequests, type Wanted } from "@thock/workbench/features/agent-requests";
import { tabsOf, useSites } from "@thock/workbench/features/site/store";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const here = { engine: "codex", sessionId: "s1", workspacePath: "/w" } as ActiveSession;
const site: Wanted = { kind: "site", site: "https://example.com", uses: false };
const ask = (wanted: Wanted, yes: () => unknown = () => {}, project = "/w") => act(() => void raise(project, wanted, { yes }));
const pageOf = (url: string) => ({ "/w": { ...tabsOf(useSites.getState(), "/w"), list: [{ id: 1, url }], active: 1 } }) as unknown as ReturnType<typeof useSites.getState>["byProject"];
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
  useSites.setState({ shown: null, byProject: {} });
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
  await press("Until I close Kitsubi");
  expect(first).not.toHaveBeenCalled();
  later();
  await press("Until I close Kitsubi");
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

it("a question comes before what is only to be seen, and going to the project ends the offer", () => {
  show(here);
  ask({ kind: "show", what: "file", name: "/shop/a.ts" }, undefined, "/shop");
  ask({ kind: "file", path: "/tmp/p.html", publish: false });
  expect(cards()[0].textContent).toContain("/tmp/p.html");
  const there = { ...here, sessionId: "s9", workspacePath: "/shop" };
  act(() => useChatStore.setState({ active: there }));
  show(there);
  expect(cards()[0].textContent).not.toContain("1 more");
});

it("takes a yes for good for a site only", async () => {
  const [once, always] = [vi.fn(), vi.fn()];
  show(here);
  act(() => void raise("/w", site, { yes: once, always }));
  later();
  await press("Always");
  expect([once.mock.calls.length, always.mock.calls.length]).toEqual([0, 1]);
  ask({ kind: "file", path: "/tmp/p.html", publish: false });
  expect([button("Allow"), button("Always")].map(Boolean)).toEqual([true, false]);
});

it("stays with the reason when the yes could not be done", async () => {
  show(here);
  ask({ kind: "switch", off: "read" }, () => Promise.reject(new Error("disk full")));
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
  act(() => {
    useSites.setState({ shown: "/w", byProject: pageOf("https://other.example/") });
  });
  // The panel is on another page, where nobody asks for this one.
  expect(cards()).toHaveLength(1);
  act(() => useSites.setState({ byProject: pageOf("https://example.com/a") }));
  expect(cards()).toEqual([]);
});
