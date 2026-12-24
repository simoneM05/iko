import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Artifact } from "@thock/ipc";
import "@thock/i18n";

vi.mock("@thock/ipc/preview-url", () => ({ openFilePreview: async () => "thock-preview://localhost/t/a.html" }));
const files = vi.hoisted(() => new Map<string, string>());
vi.mock("@thock/ipc", async (load) => {
  const real = await load<typeof import("@thock/ipc")>();
  return { ...real, ipc: { ...real.ipc, readFile: async (path: string) => ({ kind: "text", text: files.get(path) ?? "", dataUrl: null, truncated: false }) } };
});

import { useArtifacts } from "@thock/chat/features/chat/artifact-panel/store";
import { ArtifactSplit, useArtifactSplit } from "./ArtifactSplit";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const KEY = "claude/s1";
const PATH = "/ws/a.html";
const item: Artifact = {
  path: PATH, name: "a.html", title: "Page", session: KEY, workspace: "/ws", createdAt: 1, updatedAt: 1,
  versions: [{ n: 1, at: 1 }, { n: 2, at: 2 }], current: 2, hasScripts: true, placeholder: false, missing: false, publishedUrl: null,
};

let root: Root;
let container: HTMLDivElement;
let split: ReturnType<typeof useArtifactSplit>;
const closePane = vi.fn();

function Probe({ sessionKey, pane }: { sessionKey: string | null; pane: string | null }) {
  split = useArtifactSplit({ sessionKey, pane, closePane });
  return split.path && sessionKey
    ? <ArtifactSplit sessionKey={sessionKey} path={split.path} workspace="/ws" working={false} wide />
    : null;
}
const render = (sessionKey: string | null, pane: string | null = null) =>
  act(async () => root.render(<Probe sessionKey={sessionKey} pane={pane} />));
const show = () => act(async () => useArtifacts.setState({ items: { [PATH]: item }, openByKey: { [KEY]: PATH } }));
const frame = () => container.querySelector("iframe");

beforeEach(() => {
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  closePane.mockReset();
  useArtifacts.setState({ items: {}, openByKey: {}, reloads: {}, running: {}, drafts: {}, declined: {} });
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("artifact beside the conversation", () => {
  it("folds the sidebar and closes the pane, and gives the sidebar back on close", async () => {
    await render(KEY, "files");
    expect(split.foldsSidebar).toBe(false);
    await show();
    expect(split.foldsSidebar).toBe(true);
    expect(closePane).toHaveBeenCalled();
    await act(async () => useArtifacts.getState().close(KEY));
    expect(split.foldsSidebar).toBe(false);
  });

  it("lets the user open the sidebar again while the page stays", async () => {
    await render(KEY);
    await show();
    await act(async () => split.unfold());
    expect([split.path, split.foldsSidebar]).toEqual([PATH, false]);
  });

  it("belongs to its conversation: hidden elsewhere, back on return", async () => {
    await render(KEY);
    await show();
    await render("claude/s2");
    expect([split.path, split.foldsSidebar]).toEqual([null, false]);
    await render(KEY);
    expect([split.path, split.foldsSidebar]).toEqual([PATH, true]);
  });

  it("makes room for a pane the user opens", async () => {
    await render(KEY);
    await show();
    await render(KEY, "terminal");
    expect(split.path).toBeNull();
  });

  it("runs no script until the user says so, and never shares the app's origin", async () => {
    await render(KEY);
    await show();
    expect(frame()?.getAttribute("sandbox")).toBe("");
    await act(async () => frame()!.dispatchEvent(new Event("load")));
    const runButton = [...container.querySelectorAll("button")].find((b) => /^(Run|Avvia)$/.test(b.textContent ?? ""));
    await act(async () => runButton!.click());
    const frames = [...container.querySelectorAll("iframe")];
    // The old page stays until the new one has loaded.
    expect(frames).toHaveLength(2);
    expect(frames[1].getAttribute("sandbox")).toContain("allow-scripts");
    expect(frames[1].getAttribute("sandbox")).not.toContain("allow-same-origin");
    await act(async () => frames[1].dispatchEvent(new Event("load")));
    expect([...container.querySelectorAll("iframe")]).toEqual([frames[1]]);
  });

  // #102
  it("shows a new page as code while it is written, then the page itself", async () => {
    await render(KEY);
    await act(async () => {
      useArtifacts.getState().draft(KEY, PATH, "<!doctype html>\n<h1>Cas");
      useArtifacts.getState().draft(KEY, PATH, "co</h1>\n<script>alert(1)</script>");
    });
    expect(container.querySelector("pre")?.textContent).toBe("<!doctype html>\n<h1>Casco</h1>\n<script>alert(1)</script>");
    expect(frame()).toBeNull();
    // What `open` leaves once the write is done (follow-edits.test.ts drives it).
    await act(async () => useArtifacts.setState((s) => ({ items: { ...s.items, [PATH]: item }, drafts: {} })));
    expect(container.querySelector("pre")).toBeNull();
    expect(frame()?.getAttribute("sandbox")).toBe("");
  });

  it("shows a template's code while it waits for its build, and the page on request", async () => {
    files.set(PATH, "<script>/*BUNDLE*/</script>");
    await render(KEY);
    await act(async () => useArtifacts.setState({ items: { [PATH]: { ...item, placeholder: true } }, openByKey: { [KEY]: PATH } }));
    // The template's text is read from the file.
    await act(async () => {});
    expect(container.querySelector("pre")?.textContent).toBe("<script>/*BUNDLE*/</script>");
    expect(frame()).toBeNull();
    const showPage = [...container.querySelectorAll("button")].find((b) => /^(Show the page|Mostra la pagina)$/.test(b.textContent ?? ""));
    await act(async () => showPage!.click());
    expect(container.querySelector("pre")).toBeNull();
    expect(frame()?.getAttribute("sandbox")).toBe("");
  });

  it("closing a page being written keeps it closed once written", async () => {
    await render(KEY);
    await act(async () => useArtifacts.getState().draft(KEY, PATH, "<p>"));
    await act(async () => useArtifacts.getState().close(KEY));
    expect(split.path).toBeNull();
    expect(useArtifacts.getState().declined[PATH]).toBe(true);
    await act(async () => useArtifacts.getState().draft(KEY, PATH, "more"));
    expect(split.path).toBeNull();
  });
});
