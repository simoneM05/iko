import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Artifact, Message } from "@thock/ipc";
import i18n from "@thock/i18n";

vi.mock("@thock/ipc/preview-url", () => ({
  LIVE_PAGE_URL: "thock-preview://localhost/live",
  openFilePreview: async (path: string) => `thock-preview://localhost/t${path}`,
  previewUrl: ({ token, name }: { token: string; name: string }) => `thock-preview://localhost/${token}/${name}`,
}));
const outside = vi.hoisted(() => [] as string[]);
vi.mock("@thock/ipc/platform", async (original) => ({ ...(await original<object>()), openExternal: (url: string) => void outside.push(url) }));
vi.mock("@thock/ipc", async (load) => {
  const real = await load<typeof import("@thock/ipc")>();
  return { ...real, ipc: { ...real.ipc, artifactList: async () => [], artifactTrack: async (path: string) => useArtifacts.getState().items[path] } };
});

import { publishedInChat } from "@thock/chat/features/chat/artifact-panel/published-in-chat";
import { useArtifacts } from "@thock/chat/features/chat/artifact-panel/store";
import { useChatStore } from "@thock/chat/features/chat/store";
import { EMPTY_SESSION } from "@thock/chat/features/chat/store/stream";
import { usePublished } from "@thock/workbench/features/site/published";
import { ArtifactsPanel } from "./ArtifactsPanel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const page = (path: string, over: Partial<Artifact> = {}): Artifact => ({
  path, name: path.split("/").pop()!, title: path, session: "claude/s1", workspace: "/ws", createdAt: 1, updatedAt: 1,
  versions: [{ n: 1, at: 1 }], current: 1, hasScripts: true, made: true, placeholder: false, missing: false, publishedUrl: null, ...over,
});
const say = (role: string, text: string, result?: unknown): Message => ({ seq: 1, role, text, result, ts: null });
const LINK = "https://claude.ai/code/artifact/45c1-08";

let root: Root;
let host: HTMLDivElement;
const render = (chat: string, workspacePath = "/ws") =>
  act(async () => root.render(<ArtifactsPanel workspacePath={workspacePath} chat={chat} visible onClose={() => {}} />));
const button = (name: RegExp) => [...host.querySelectorAll("button")].find((b) => name.test(b.getAttribute("aria-label") ?? b.textContent ?? ""))!;
const press = (el: Element) => act(async () => (el as HTMLElement).click());
const group = (name: string) => host.querySelector(`section[aria-label="${name}"]`)?.textContent ?? "";
const frame = () => host.querySelector<HTMLIFrameElement>("iframe:not([aria-hidden])");

beforeEach(async () => {
  await i18n.changeLanguage("en");
  outside.length = 0;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  usePublished.setState({ list: [] });
  useChatStore.setState({ bySession: {}, streamingByKey: {} });
  useArtifacts.setState({ loaded: true, running: {}, reloads: {}, items: { "/ws/moon.html": page("/ws/moon.html"), "/b/sun.html": page("/b/sun.html", { workspace: "/b", made: false }) } });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

it("lists the pages of every chat, this project's first", async () => {
  await render("claude/s1");
  expect(group("This project")).toContain("/ws/moon.html");
  expect(group("Other projects")).toContain("/b/sun.html");
});

it("keeps the page open while the chat and the project change, without loading it again", async () => {
  await render("claude/s1");
  await press(button(/moon/));
  const first = frame()!;
  expect(first.src).toContain("/ws/moon.html");
  await render("claude/s2", "/b");
  expect(frame()).toBe(first);
  await press(button(/All artifacts/));
  expect(group("This project")).toContain("/b/sun.html");
});

it("runs no script of a page the agent did not write until the user says so", async () => {
  await render("claude/s1");
  await press(button(/sun/));
  expect(frame()!.getAttribute("sandbox")).toBe("");
  await press(button(/^Run$/));
  expect([...host.querySelectorAll("iframe")].at(-1)!.getAttribute("sandbox")).toContain("allow-scripts");
});

it("adds what the chat published on claude.ai, and forgets it on request", async () => {
  useChatStore.setState({ bySession: { "claude/s1": { ...EMPTY_SESSION, messages: [say("tool", "Artifact", `{"title":"Plan","url":"${LINK}"}`)] } } });
  await render("claude/s1");
  expect(group("On claude.ai")).toContain("Plan");
  await press(button(/^Plan/));
  expect(outside).toEqual([LINK]);
  await press(button(/Remove Plan/));
  expect(group("On claude.ai")).toBe("");
});

it("takes published pages from what was published or said, not from lists or from the user", () => {
  expect(publishedInChat([say("assistant", `Here: [The plan](${LINK}?v=2).`)])).toEqual([{ url: LINK, title: "The plan" }]);
  expect(publishedInChat([say("tool", "mcp__claude-artifacts__publish_files", { url: LINK, title: "Plan" })])).toEqual([{ url: LINK, title: "Plan" }]);
  expect(publishedInChat([say("tool", "mcp__claude-artifacts__list_artifacts", { url: LINK }), say("tool", "Read", LINK), say("user", LINK)])).toEqual([]);
  expect(publishedInChat([say("assistant", "https://claude.ai/settings")])).toEqual([]);
});
