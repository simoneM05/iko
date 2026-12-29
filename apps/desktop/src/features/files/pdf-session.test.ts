import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { FilePart } from "@thock/ipc";

// The real library and viewer, with the worker on this thread. jsdom has no
// layout, so nothing is drawn: tests/browser/pdf-view.html is for that.
const seen = vi.hoisted(() => ({ file: "", viewers: [] as Record<string, unknown>[], buses: [] as { dispatch: (name: string, data: unknown) => void }[] }));
vi.mock("@thock/ipc", async (original) => ({
  ...(await original<typeof import("@thock/ipc")>()),
  ipc: {
    readFilePart: async (_path: string, start: number, length: number): Promise<FilePart> =>
      ({ size: seen.file.length, stamp: "1", data: btoa(seen.file.slice(start, start + length)) }),
  },
}));
vi.mock("pdfjs-dist/legacy/web/pdf_viewer.mjs", async (original) => {
  const real = await original<typeof import("pdfjs-dist/legacy/web/pdf_viewer.mjs")>();
  return {
    ...real,
    PDFViewer: class extends real.PDFViewer {
      constructor(options: ConstructorParameters<typeof real.PDFViewer>[0]) {
        super(options);
        seen.viewers.push(options as never);
        seen.buses.push(options.eventBus as never);
      }
    },
  };
});

import { openPdf, type PdfEvents, type PdfSession } from "@thock/files/features/files/pdf/pdf-session";

const PAGE = "<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>";

function pdf(tree: string, page = PAGE, padding = 0) {
  const draw = "BT /F1 12 Tf 20 100 Td (Total due) Tj ET";
  const objects = [
    "<</Type/Catalog/Pages 2 0 R>>", tree, page,
    `<</Length ${draw.length}>>stream\n${draw}\nendstream`,
    "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
    `<</Length ${padding}>>stream\n${"x".repeat(padding)}\nendstream`,
  ];
  let text = "%PDF-1.4\n";
  const at = objects.map((body, i) => {
    const offset = text.length;
    text += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return `${String(offset).padStart(10, "0")} 00000 n \n`;
  });
  const table = text.length;
  return `${text}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.join("")}trailer<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${table}\n%%EOF\n`;
}
const ONE_PAGE = "<</Type/Pages/Kids[3 0 R]/Count 1>>";

describe("a PDF opened with the real library", () => {
  const open: PdfSession[] = [];
  beforeAll(async () => {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    vi.stubGlobal("pdfjsWorker", await import("pdfjs-dist/legacy/build/pdf.worker.min.mjs" as string));
  });
  afterEach(() => {
    open.splice(0).forEach((session) => session.close());
    document.body.replaceChildren();
    seen.viewers.length = seen.buses.length = 0;
  });

  /** Resolves with what the view would be told first. */
  function start(file: string) {
    seen.file = file;
    const box = document.createElement("div");
    box.append(document.createElement("div"));
    document.body.append(box);
    const onFound = vi.fn();
    let session!: PdfSession;
    const told = new Promise<{ pages: number } | { problem: string }>((resolve) => {
      const events: PdfEvents = {
        onReady: (pages) => resolve({ pages }),
        onProblem: (problem) => resolve({ problem: problem.kind }),
        onPage: () => {}, onScale: () => {}, onPassword: () => {}, onFound,
        pageLabel: (page) => `Page ${page}`,
      };
      session = openPdf("/ws/a.pdf", box, events);
      open.push(session);
    });
    return { session, told, onFound, box };
  }

  it("opens it and reads its text", async () => {
    const { session, told, box } = start(pdf(ONE_PAGE));
    expect(await told).toEqual({ pages: 1 });
    expect(box.querySelector(".page")?.getAttribute("aria-label")).toBe("Page 1");
    expect(await session.readText()).toMatchObject({ text: "[Page 1]\nTotal due", pages: 1 });
  });

  it("opens a file read in more than one part", async () => {
    const { session, told } = start(pdf(ONE_PAGE, PAGE, 9 * 1024 * 1024));
    expect(await told).toEqual({ pages: 1 });
    expect((await session.readText())?.text).toContain("Total due");
  });

  it.each([
    ["a first page that is not one", pdf(ONE_PAGE, "42")],
    ["no pages", pdf("<</Type/Pages/Kids[]/Count 0>>")],
    ["pages only announced", pdf("<</Type/Pages/Kids[]/Count 3>>")],
    ["no PDF at all", "%PDF-1.4\nnothing here"],
  ])("says that a file is damaged instead of waiting forever: %s", async (_name, file) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await start(file).told).toEqual({ problem: "damaged" });
  });

  it("keeps the library from editing, and from sharing one PDF's end with the others", async () => {
    await start(pdf(ONE_PAGE)).told;
    // -1 = off; its default listens for images dropped anywhere in the window.
    expect(seen.viewers[0].annotationEditorMode).toBe(-1);
    // The selection listeners are shared by all open PDFs.
    expect(seen.viewers[0].abortSignal).toBeUndefined();
  });

  it("drops the count of a search that was closed", async () => {
    const { session, told, onFound } = start(pdf(ONE_PAGE));
    await told;
    const count = () => seen.buses[0].dispatch("updatefindmatchescount", { matchesCount: { current: 1, total: 4 } });
    session.find({ query: "due", caseSensitive: false, wholeWord: false });
    count();
    expect(onFound).toHaveBeenLastCalledWith(1, 4);
    session.endFind();
    onFound.mockClear();
    count();
    expect(onFound).not.toHaveBeenCalled();
  });
});
