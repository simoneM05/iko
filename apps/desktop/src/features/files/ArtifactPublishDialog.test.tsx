import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ipc } from "@thock/ipc";
import { ArtifactPublishDialog } from "@thock/files/features/files/ArtifactPublishDialog";
import { canPublishArtifact, useArtifactPublish } from "@thock/files/features/files/artifact-publish";
import { useFilesStore } from "@thock/files/features/files/store";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bridge = vi.hoisted(() => ({
  progress: undefined as undefined | ((event: { jobId: string; stage: string }) => void),
  listening: undefined as undefined | Promise<void>,
  unlisten: vi.fn(),
  openExternal: vi.fn(),
}));
vi.mock("react-i18next", async (original) => ({
  ...(await original<object>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@thock/ipc/events", async (original) => ({
  ...(await original<object>()),
  listenArtifactProgress: (cb: typeof bridge.progress) => {
    bridge.progress = cb;
    return Promise.resolve(bridge.listening).then(() => bridge.unlisten);
  },
}));
vi.mock("@thock/ipc/platform", async (original) => ({
  ...(await original<object>()),
  openExternal: bridge.openExternal,
}));

const URL = "https://claude.ai/code/artifact/05f2520e-059b-4eef-9098-b9ffe8cf94d3";
const file = { path: "/repo/page.html", name: "page.html", bytes: 10, existingUrl: null };
const page = { url: URL, title: "T", updated: false, remembered: true };

describe("publish as artifact", () => {
  let container: HTMLDivElement;
  let root: Root;
  const inspect = vi.spyOn(ipc, "artifactInspect");
  const publish = vi.spyOn(ipc, "artifactPublish");
  const cancel = vi.spyOn(ipc, "artifactCancel");

  const text = () => document.body.textContent ?? "";
  const button = (label: string) =>
    [...document.body.querySelectorAll("button")].find((b) => b.textContent === label);
  const click = (label: string) => act(async () => button(label)!.click());
  const request = () => act(() => useArtifactPublish.getState().request("/repo/page.html"));
  const escape = () =>
    act(async () => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });

  beforeEach(() => {
    inspect.mockReset().mockResolvedValue(file);
    publish.mockReset();
    cancel.mockReset().mockResolvedValue(undefined);
    bridge.listening = undefined;
    bridge.unlisten.mockClear();
    bridge.openExternal.mockClear();
    useArtifactPublish.setState({ state: { phase: "closed" } });
    useFilesStore.setState({ dirtyPaths: {} });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root.render(<ArtifactPublishDialog />));
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("is offered for HTML and Markdown on desktop only", () => {
    for (const name of ["a.html", "a.HTM", "a.md"]) expect(canPublishArtifact(name, true)).toBe(true);
    for (const name of ["a.xhtml", "a.txt", "html"]) expect(canPublishArtifact(name, true)).toBe(false);
    expect(canPublishArtifact("a.html", false)).toBe(false);
  });

  it("publishes nothing until confirmed, and nothing on cancel", async () => {
    await request();
    expect(text()).toContain("/repo/page.html");
    expect(text()).toContain("files.artifact.destinationNew");
    expect(publish).not.toHaveBeenCalled();
    await click("common.cancel");
    expect(useArtifactPublish.getState().state.phase).toBe("closed");
    expect(publish).not.toHaveBeenCalled();
  });

  it("binds automatic updates to the confirmed version and inspected destination", async () => {
    const spec = { id: "page", session: "claude/s", version: 3, destination: null, confirm: true };
    inspect.mockResolvedValue({ ...file, existingUrl: URL });
    publish.mockResolvedValue(page);
    await act(() => useArtifactPublish.getState().request(file.path, spec));
    expect(text()).toContain("files.artifact.syncDetail");
    expect(text()).not.toContain("files.artifact.asNew");
    expect(publish).not.toHaveBeenCalled();
    await click("files.artifact.syncConfirm");
    expect(publish).toHaveBeenCalledWith(expect.any(String), file.path, false, { ...spec, destination: URL });
  });

  it("shows progress of its own run, then the link", async () => {
    let settle!: (value: typeof page) => void;
    publish.mockReturnValue(new Promise((resolve) => (settle = resolve)));
    await request();
    await click("files.artifact.publish");
    const [jobId, path, asNew] = publish.mock.calls[0];
    expect([path, asNew]).toEqual(["/repo/page.html", false]);
    expect(text()).toContain("files.artifact.stage.starting");
    act(() => bridge.progress!({ jobId: "other", stage: "publishing" }));
    expect(text()).toContain("files.artifact.stage.starting");
    act(() => bridge.progress!({ jobId, stage: "publishing" }));
    expect(text()).toContain("files.artifact.stage.publishing");

    // Neither Escape nor a second request can orphan the run.
    await escape();
    await request();
    expect(useArtifactPublish.getState().state.phase).toBe("running");

    await act(async () => settle(page));
    expect(text()).toContain(URL);
    expect(bridge.unlisten).toHaveBeenCalledTimes(1);
    await click("files.artifact.open");
    expect(bridge.openExternal).toHaveBeenCalledWith(URL);
  });

  it("cancels the run and closes once the backend confirms", async () => {
    let fail!: (error: unknown) => void;
    publish.mockReturnValue(new Promise((_, reject) => (fail = reject)));
    await request();
    await click("files.artifact.publish");
    await click("common.cancel");
    expect(cancel).toHaveBeenCalledWith(publish.mock.calls[0][0]);
    expect(useArtifactPublish.getState().state.phase).toBe("running");
    expect(button("files.artifact.cancelling")!.disabled).toBe(true);
    await act(async () => fail({ code: "cancelled" }));
    expect(useArtifactPublish.getState().state.phase).toBe("closed");
  });

  it("cancelled before the run starts, publishes nothing", async () => {
    let ready = () => {};
    bridge.listening = new Promise((resolve) => (ready = resolve));
    await request();
    await click("files.artifact.publish");
    await click("common.cancel");
    await act(async () => ready());
    expect(publish).not.toHaveBeenCalled();
    expect(text()).toBe("");
    expect(bridge.unlisten).toHaveBeenCalledOnce();
  });

  it("updates the known page by default, warns about unsaved edits", async () => {
    inspect.mockResolvedValue({ ...file, existingUrl: URL });
    publish.mockResolvedValue({ ...page, updated: true, remembered: false });
    useFilesStore.setState({ dirtyPaths: { "/repo/page.html": true } });
    await request();
    expect(text()).toContain(URL);
    expect(text()).toContain("files.artifact.unsaved");
    await act(async () => document.body.querySelector<HTMLInputElement>("input")!.click());
    expect(text()).not.toContain(URL);
    await click("files.artifact.publish");
    expect(publish.mock.calls[0][2]).toBe(true);
    expect(text()).toContain("files.artifact.notRemembered");
  });

  it("tells errors apart and keeps unknown ones visible", async () => {
    const cases: [unknown, string][] = [
      [{ code: "notLoggedIn" }, "files.artifact.errors.notLoggedIn"],
      [{ code: "invalidFile", detail: "encoding" }, "files.artifact.invalid.encoding"],
      [{ code: "declined", detail: "because" }, "because"],
      ["path is outside", "path is outside"],
      [{ code: "fileTooLargeToRead", detail: { bytes: 9, limit: 4, embedded: [{ mime: "image/png", line: 3, bytes: 5 }] } }, "files.artifact.embedded"],
    ];
    for (const [error, expected] of cases) {
      inspect.mockRejectedValue(error);
      await request();
      expect(text()).toContain(expected);
      await click("common.close");
    }
  });
});
