import { act, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TFunction } from "i18next";
import type { Artifact, Message } from "@thock/ipc";
import "@thock/i18n";

const backend = vi.hoisted(() => ({ files: new Map<string, string>(), restored: [] as number[] }));
vi.mock("@thock/ipc/platform", async (load) => ({
  ...(await load<typeof import("@thock/ipc/platform")>()),
  isWeb: false,
}));
vi.mock("@thock/ipc/preview-url", () => ({
  LIVE_PAGE_URL: "thock-preview://localhost/live",
  openFilePreview: async () => "thock-preview://localhost/t/a.html",
  previewUrl: ({ token, name }: { token: string; name: string }) => `thock-preview://localhost/${token}/${name}`,
}));
vi.mock("@thock/ipc", async (load) => {
  const real = await load<typeof import("@thock/ipc")>();
  return {
    ...real,
    ipc: {
      ...real.ipc,
      readFile: async (path: string) => ({ kind: "text", text: backend.files.get(path) ?? "", dataUrl: null, truncated: false }),
      artifactTrack: async () => item,
      artifactRestore: async (_path: string, version: number) => {
        backend.restored.push(version);
        return { ...item, current: version };
      },
      artifactVersionOpen: async (_path: string, version: number) => ({ token: "copies", name: `${version}.html` }),
    },
  };
});

import { hasContent } from "@thock/chat/features/chat/artifact-panel/LivePage";
import { PageBar, pageEntries } from "@thock/chat/features/chat/artifact-panel/PageBar";
import { PageBlock, PageCard } from "@thock/chat/features/chat/artifact-panel/PageBlock";
import { useArtifacts } from "@thock/chat/features/chat/artifact-panel/store";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const KEY = "claude/s1";
const PATH = "/ws/a.html";
const item: Artifact = {
  path: PATH, name: "a.html", title: "Moon", session: KEY, workspace: "/ws", createdAt: 1, updatedAt: 1,
  versions: [{ n: 1, at: 10_000 }, { n: 2, at: 20_000 }], current: 2,
  hasScripts: true, made: true, placeholder: false, missing: false, publishedUrl: null,
};
const versions = [{ n: 1, at: 10_000, request: "Show me the moon" }, { n: 2, at: 20_000, request: "Warmer" }];
const questions: Message[] = [
  { seq: 1, role: "user", text: "Show me the moon", ts: "1970-01-01T00:00:05Z" },
  { seq: 2, role: "user", text: "Warmer", ts: "1970-01-01T00:00:15Z" },
];

let root: Root;
let container: HTMLDivElement;
const room = createRef<HTMLDivElement>();
const block = (over: Partial<Parameters<typeof PageBlock>[0]> = {}) => (
  <div ref={room}>
    <PageBlock sessionKey={KEY} path={PATH} workspace="/ws" versions={versions} working={false} visible room={room} {...over} />
  </div>
);
const render = (node: React.ReactNode) => act(async () => root.render(node));
const list = (over: Partial<Artifact> = {}) => act(async () => useArtifacts.setState({ items: { [PATH]: { ...item, ...over } }, drafts: {} }));
/** The page itself, without the small pictures of its versions. */
const frames = () => [...container.querySelectorAll<HTMLIFrameElement>("iframe:not([aria-hidden])")];
const button = (name: RegExp) => [...container.querySelectorAll("button")].find((b) => name.test(b.getAttribute("aria-label") ?? b.textContent ?? ""))!;
const press = (el: Element) => act(async () => (el as HTMLElement).click());
const loaded = (frame: Element) => act(async () => void frame.dispatchEvent(new Event("load")));

beforeEach(() => {
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  backend.files.clear();
  backend.restored.length = 0;
  useArtifacts.setState({ items: {}, openByKey: {}, reloads: {}, running: {}, drafts: {}, unsaved: {}, blocked: {}, inView: {}, reveal: null, asked: {} });
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("a page in its answer", () => {
  it("runs by itself when the agent made it, never with the app's origin", async () => {
    await list();
    await render(block());
    const sandbox = frames()[0].getAttribute("sandbox")!;
    expect(sandbox).toContain("allow-scripts");
    expect(sandbox).not.toContain("allow-same-origin");
    expect(button(/^(Run|Avvia)$/)).toBeUndefined();
  });

  it("waits for a click when it was already in the project", async () => {
    await list({ made: false });
    await render(block());
    expect(frames()[0].getAttribute("sandbox")).toBe("");
    await loaded(frames()[0]);
    await press(button(/^(Run|Avvia)$/));
    const all = [...container.querySelectorAll("iframe")].filter((frame) => frame.src.endsWith("/t/a.html"));
    // The old page stays until the new one has loaded.
    expect(all.map((frame) => frame.getAttribute("sandbox") === "")).toEqual([true, false]);
  });

  it("its versions are pictures without scripts, one click from coming back", async () => {
    await list();
    await render(block());
    const row = container.querySelector<HTMLElement>('[role="group"]')!;
    expect([...row.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["1Show me the moon", "2Warmer"]);
    expect([...row.querySelectorAll("iframe")].map((frame) => [frame.getAttribute("sandbox"), frame.src])).toEqual([
      ["", "thock-preview://localhost/copies/1.html"], ["", "thock-preview://localhost/copies/2.html"],
    ]);
    await press(row.querySelectorAll("button")[0]);
    expect(backend.restored).toEqual([1]);
    // Not while the agent may be writing the same file.
    await render(block({ working: true }));
    expect([...row.querySelectorAll("button")].map((b) => b.disabled)).toEqual([false, true]);
  });

  it("is drawn while it is written and stays until the finished one has loaded", async () => {
    await act(async () => useArtifacts.getState().draft(KEY, PATH, "<style>h1{color:red}</style>"));
    await render(block());
    expect(container.querySelector("pre")?.textContent).toContain("h1{color:red}");
    await act(async () => useArtifacts.getState().draft(KEY, PATH, "<h1>Moon"));
    expect(container.querySelector("pre")).toBeNull();
    const live = frames()[0];
    expect(live.src).toBe("thock-preview://localhost/live");
    await list();
    expect(live.isConnected).toBe(true);
    await loaded(frames().at(-1)!);
    expect(live.isConnected).toBe(false);
    expect(frames().map((frame) => frame.src)).toEqual(["thock-preview://localhost/t/a.html"]);
  });

  it("knows when there is something to draw", () => {
    expect(hasContent("<!doctype html><html><head><title>Moon</title><style>h1 {")).toBe(false);
    expect(hasContent("<head></head><body class='dark'>\n<script>let a = '<p>'")).toBe(false);
    expect(hasContent("<body><header>")).toBe(true);
    expect(hasContent("<p>Hi")).toBe(true);
  });

  it("grows to fill the conversation and goes back on Esc, without loading again", async () => {
    await list();
    await render(block());
    const frame = frames()[0];
    await loaded(frame);
    await press(button(/^(Open Moon|Apri Moon)/));
    expect(useArtifacts.getState().openByKey[KEY]).toBe(PATH);
    expect(frame.closest<HTMLElement>('[style*="fixed"]')).not.toBeNull();
    // Esc that something else already used is not for the page.
    const used = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
    used.preventDefault();
    await act(async () => void window.dispatchEvent(used));
    expect(useArtifacts.getState().openByKey[KEY]).toBe(PATH);
    await act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true })));
    expect(useArtifacts.getState().openByKey[KEY]).toBeUndefined();
    expect(frame.closest<HTMLElement>('[style*="fixed"]')).toBeNull();
    expect(frame.isConnected).toBe(true);
  });

  it("keeps nothing running in a hidden conversation", async () => {
    await list();
    await render(block({ visible: false, versions: [] }));
    expect(container.querySelector("iframe")).toBeNull();
  });

  it("shows a template's code while it waits for its build, and the page on request", async () => {
    backend.files.set(PATH, "<script>/*BUNDLE*/</script>");
    await list({ placeholder: true });
    await render(block());
    expect(container.querySelector("pre")?.textContent).toBe("<script>/*BUNDLE*/</script>");
    expect(frames()).toHaveLength(0);
    await press(button(/^(Show the page|Mostra la pagina)$/));
    expect(container.querySelector("pre")).toBeNull();
    expect(frames()).toHaveLength(1);
  });

  it("asks before reading a page outside the projects", async () => {
    await act(async () => useArtifacts.setState({ blocked: { [KEY]: PATH } }));
    await render(block());
    expect(container.textContent).toContain(PATH);
    expect(container.querySelector("iframe")).toBeNull();
    expect(button(/^(Allow and open|Consenti e apri)$/)).toBeDefined();
  });

  it("an earlier answer's card brings its version back and goes to the page", async () => {
    await list();
    await render(<PageCard sessionKey={KEY} path={PATH} version={1} request="Show me the moon" working={false} />);
    await press(container.querySelector("button")!);
    expect(backend.restored).toEqual([1]);
    expect(useArtifacts.getState().reveal).toEqual({ key: KEY, path: PATH });
  });
});

it("offers publishing for a finished page without sending it on mount", async () => {
  await list({ id: "p" });
  await render(block({ working: true }));
  expect(button(/claude.ai/i)).toBeUndefined();
  await render(block());
  expect(button(/claude.ai/i)).toBeDefined();
  await list({ id: "p", placeholder: true });
  expect(button(/claude.ai/i)).toBeUndefined();
});

it("the menu offers per-page publishing and a way to stop updates", () => {
  const ids = (page: Artifact) => pageEntries(((key: string) => key) as unknown as TFunction, page).map((entry) => (typeof entry === "string" ? entry : entry.id));
  expect(ids({ ...item, id: "p" })).toEqual(["publish-sync", "browser", "source", "separator", "forget"]);
  expect(ids({ ...item, id: "p", sync: { url: "https://claude.ai/code/artifact/x", version: 2 }, publishedUrl: "https://claude.ai/code/artifact/x" })).toEqual(["published", "stop-sync", "browser", "source", "separator", "forget"]);
});

describe("the row above the composer while a page is big", () => {
  const bar = (working = false) => <PageBar sessionKey={KEY} page={useArtifacts.getState().items[PATH]} messages={questions} workspace="/ws" working={working} />;
  const line = () => container.querySelector<HTMLInputElement>('input[type="range"]')!;

  it("goes through the versions, writing the file once per stop", async () => {
    vi.useFakeTimers();
    try {
      await list({ versions: [...item.versions, { n: 3, at: 30_000 }], current: 3 });
      await render(bar());
      expect(line().getAttribute("aria-valuetext")).toMatch(/3, Warmer$/);
      const drag = (value: string) => act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(line(), value);
        line().dispatchEvent(new Event("input", { bubbles: true }));
      });
      await drag("1");
      await drag("0");
      expect(line().getAttribute("aria-valuetext")).toMatch(/1, Show me the moon$/);
      expect(backend.restored).toEqual([]);
      await act(async () => void (await vi.advanceTimersByTimeAsync(500)));
      expect(backend.restored).toEqual([1]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("holds the versions still while the agent works, and goes back to the chat", async () => {
    await list();
    await act(async () => useArtifacts.setState({ openByKey: { [KEY]: PATH } }));
    await render(bar(true));
    expect(line().disabled).toBe(true);
    await press(button(/^(Back to the chat|Torna alla chat)/));
    expect(useArtifacts.getState().openByKey[KEY]).toBeUndefined();
  });
});
