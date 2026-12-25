import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@thock/i18n";

const THUMB = "data:image/png;base64,VElOVw==";
const FULL = "data:image/png;base64,RlVMTA==";
const loadSessionImage = vi.fn(
  async (_reference: string, full?: boolean): Promise<string> => (full ? FULL : THUMB),
);
const readFile = vi.fn(async (path: string) =>
  path.endsWith(".ts")
    ? { kind: "text" as const, text: "const answer = 42;", dataUrl: null }
    : { kind: "image" as const, text: null, dataUrl: "data:image/png;base64,RklMRQ==" },
);

vi.mock("@thock/ipc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@thock/ipc")>()),
  ipc: {
    loadSessionImage: (reference: string, full?: boolean) => loadSessionImage(reference, full),
    readFile: (path: string) => readFile(path),
  },
}));
vi.mock("@thock/files/features/files/store", () => ({
  joinPath: (root: string, path: string) => `${root}/${path}`,
  useFilesStore: { getState: () => ({ openFile: vi.fn() }) },
}));
vi.mock("@thock/chat/features/chat/open-chat-file", () => ({ openChatFilePath: vi.fn() }));
// The zoom machinery has tests of its own.
vi.mock("@thock/ui/components/base/image-lightbox", () => ({
  ImageLightbox: ({ src, onClose }: { src: string; onClose: () => void }) => (
    <button type="button" data-testid="lightbox" onClick={onClose}>{src}</button>
  ),
}));

import { attachmentRefs, composePrompt, readPrompt } from "@thock/chat/features/chat/attachment-refs";
import { MessageAttachments } from "@thock/chat/features/chat/components/MessageAttachments";
import { TimelineVisibleContext } from "@thock/chat/features/chat/components/timeline-visibility";

const refOf = (char: string) => `thock-image:${char.repeat(64)}.png`;
const labels = { image: (n: number) => `Photo ${n}`, text: (n: number) => `Text ${n}`, summary: "Summary" };
const BARE = readPrompt("hello");

let container: HTMLDivElement;
let root: Root;

beforeAll(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
});
beforeEach(() => {
  loadSessionImage.mockClear();
  readFile.mockClear();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

const render = (node: React.ReactNode) => act(async () => root.render(node));
const show = (images: string[], sent = BARE) =>
  render(<MessageAttachments sent={sent} images={images} workspacePath="/ws" />);
const sources = () => Array.from(container.querySelectorAll("img"), (img) => img.getAttribute("src"));
const faces = () => container.querySelectorAll<HTMLButtonElement>(".k-sheet-face");
const panel = () => document.querySelector<HTMLElement>("[data-attachment-preview]");
const press = (element: Element) =>
  act(async () => element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })));

describe("images of a sent message", () => {
  it("load as thumbnails, once for a remounted row", async () => {
    const ref = refOf("a");
    await show([ref]);
    expect(loadSessionImage).toHaveBeenCalledWith(ref, false);
    expect(sources()).toEqual([THUMB]);
    // Virtualized rows unmount on scroll: immutable content is not asked again.
    await render(null);
    await show([ref]);
    expect(sources()).toEqual([THUMB]);
    expect(loadSessionImage).toHaveBeenCalledTimes(1);
  });

  it("share a pending thumbnail across rows and remounts", async () => {
    const ref = refOf("c");
    const images = [ref];
    const pending = Promise.withResolvers<string>();
    loadSessionImage.mockImplementationOnce(() => pending.promise);
    const rows = (key: string) => (
      <div key={key}>
        <MessageAttachments sent={BARE} images={images} workspacePath="/ws" />
        <MessageAttachments sent={BARE} images={images} workspacePath="/ws" />
      </div>
    );
    await render(rows("first"));
    await render(rows("second"));
    await act(async () => pending.resolve(THUMB));
    expect(loadSessionImage).toHaveBeenCalledTimes(1);
    expect(sources()).toEqual([THUMB, THUMB]);
  });

  it("do not accumulate promise callbacks while a slow row keeps remounting", async () => {
    const images = [refOf("e")];
    let attached = 0;
    class ThumbnailPromise<T> extends Promise<T> {
      override then: Promise<T>["then"] = (...args) => {
        attached++;
        return super.then(...args);
      };
    }
    const pending = ThumbnailPromise.withResolvers<string>();
    loadSessionImage.mockImplementationOnce(() => pending.promise);
    const mount = (key: number) => render(<MessageAttachments key={key} sent={BARE} images={images} workspacePath="/ws" />);
    await mount(0);
    const initial = attached;
    for (let i = 1; i <= 10; i++) await mount(i);
    expect(loadSessionImage).toHaveBeenCalledTimes(1);
    expect(attached).toBe(initial);
    await act(async () => pending.resolve(THUMB));
    expect(sources()).toEqual([THUMB]);
  });

  it("retry a failed thumbnail after a remount", async () => {
    const images = [refOf("d")];
    loadSessionImage.mockRejectedValueOnce(new Error("missing"));
    await show(images);
    expect(sources()).toEqual([]);
    await render(null);
    await show(images);
    expect(loadSessionImage).toHaveBeenCalledTimes(2);
    expect(sources()).toEqual([THUMB]);
  });

  it("do not pin thumbnails beyond the cache limit", async () => {
    const refs = Array.from({ length: 49 }, (_, i) => `thock-image:${i.toString(16).padStart(64, "0")}.png`);
    await show(refs);
    await render(null);
    loadSessionImage.mockClear();
    await show([refs[0], refs[48]]);
    expect(loadSessionImage.mock.calls).toEqual([[refs[0], false]]);
  });

  it("keep data URLs and file paths on their own ways, and a sheet for what is gone", async () => {
    const inline = "data:image/png;base64,SU5MSU5F";
    await show([inline, "/tmp/pic.png", "thock-image:unavailable"]);
    expect(loadSessionImage).not.toHaveBeenCalled();
    expect(readFile).toHaveBeenCalledWith("/tmp/pic.png");
    expect(sources()).toEqual([inline, "data:image/png;base64,RklMRQ=="]);
    expect(faces()).toHaveLength(3);
  });

  it("ask for the original only when opened", async () => {
    const ref = refOf("b");
    await show([ref]);
    expect(loadSessionImage).not.toHaveBeenCalledWith(ref, true);
    await press(faces()[0]);
    expect(loadSessionImage).toHaveBeenLastCalledWith(ref, true);
    const image = panel()!.querySelector("img")!;
    expect(image.getAttribute("src")).toBe(FULL);
    await press(image);
    expect(container.querySelector('[data-testid="lightbox"]')?.textContent).toBe(FULL);
    expect(panel()).toBeNull();
  });

  it("show the thumbnail when the original fails", async () => {
    await show([refOf("b")]);
    loadSessionImage.mockRejectedValueOnce(new Error("no original"));
    await press(faces()[0]);
    expect(panel()!.querySelector("img")!.getAttribute("src")).toBe(THUMB);
  });

  it.each(["panel", "lightbox"])("closes the %s when its kept-alive timeline is hidden, for good", async (what) => {
    const images = [refOf("b")];
    const view = (visible: boolean) => (
      <TimelineVisibleContext.Provider value={visible}>
        <MessageAttachments sent={BARE} images={images} workspacePath="/ws" />
      </TimelineVisibleContext.Provider>
    );
    const open = () => panel() ?? container.querySelector('[data-testid="lightbox"]');
    await render(view(true));
    await press(faces()[0]);
    if (what === "lightbox") await press(panel()!.querySelector("img")!);
    expect(open()).not.toBeNull();
    await render(view(false));
    expect(open()).toBeNull();
    await render(view(true));
    expect(open()).toBeNull();
  });
});

describe("pile and references of a sent message", () => {
  const images = [refOf("b")];
  const texts = [{ id: "aa", text: "12:04 step 1 ok\n12:05 step 2 ok" }];
  const files = ["/ws/src/confirm.ts"];
  const refs = attachmentRefs({ images, texts, files }, labels);
  const sent = readPrompt(composePrompt("See [Text 1] and [Photo 1] in @/ws/src/confirm.ts now", refs, texts));
  const chips = () => Array.from(container.querySelectorAll<HTMLElement>(".k-ref"));

  it("fan out on a click, and close on Escape or a press elsewhere", async () => {
    await show(images, sent);
    const pile = container.querySelector<HTMLElement>("[data-attachment-pile]")!;
    const cover = () => container.querySelector<HTMLButtonElement>(".k-pile-cover");
    expect(pile.hasAttribute("data-open")).toBe(false);
    expect(faces()[0].tabIndex).toBe(-1);
    await press(cover()!);
    expect(pile.hasAttribute("data-open")).toBe(true);
    expect(cover()).toBeNull();
    expect(document.activeElement).toBe(faces()[0]);
    await act(async () => faces()[0].dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(pile.hasAttribute("data-open")).toBe(false);
    await press(cover()!);
    await act(async () => document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })));
    expect(pile.hasAttribute("data-open")).toBe(false);
  });

  it("the sentence cites them by name, lights their sheet and opens them", async () => {
    await show(images, sent);
    expect(chips().map((chip) => chip.textContent)).toEqual(["Text 1", "Photo 1", "confirm.ts"]);
    expect(container.textContent).not.toContain("<attachments");
    await act(async () => chips()[0].focus());
    expect(container.querySelector("[data-lit]")?.textContent).toContain("Text 1");
    await act(async () => chips()[0].dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(panel()?.textContent).toContain("12:05 step 2 ok");
    expect(panel()?.textContent).toContain("2 lines pasted");
  });

  it("a file is read where it is, and only once it is clicked", async () => {
    await show([], readPrompt(composePrompt("", attachmentRefs({ images: [], texts: [], files }, labels), [])));
    expect(readFile).not.toHaveBeenCalled();
    await press(faces()[0]);
    expect(panel()?.textContent).toContain("const answer = 42;");
    expect(panel()?.textContent).toContain("src");
  });

  it("a message without attachments has no pile, and words in brackets stay words", async () => {
    await show([], readPrompt("see [Photo 1]"));
    expect(container.querySelector("[data-attachment-pile]")).toBeNull();
    expect(chips()).toEqual([]);
    expect(container.textContent).toBe("see [Photo 1]");
  });
});
