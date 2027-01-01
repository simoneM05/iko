import type * as Pdfjs from "pdfjs-dist";
import type { PDFViewer } from "pdfjs-dist/legacy/web/pdf_viewer.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import { ipc } from "@thock/ipc";
import { errorText } from "@thock/ipc/errors";
import { CHUNK_BYTES, openPdfSource, PdfFileChanged } from "./pdf-source";
import { pageText, readPdfText, type PdfText } from "./pdf-text";

export type PdfProblem = { kind: "damaged" | "changed" } | { kind: "failed"; detail: string };

export interface PdfSearch {
  query: string;
  caseSensitive: boolean;
  wholeWord: boolean;
}

export interface PdfEvents {
  onReady: (pages: number) => void;
  onPage: (page: number) => void;
  onScale: (scale: number) => void;
  onFound: (current: number, total: number) => void;
  /** Protected file; `again` after a wrong password. */
  onPassword: (again: boolean, answer: (password: string) => void) => void;
  onProblem: (problem: PdfProblem) => void;
  pageLabel: (page: number) => string;
}

export interface PdfSession {
  goTo: (page: number) => void;
  /** Steps in or out, around `origin` when given. */
  zoom: (steps: number, origin?: [number, number]) => void;
  fitWidth: () => void;
  /** `again`: the next match, or the previous one with `back`. */
  find: (search: PdfSearch, again?: boolean, back?: boolean) => void;
  endFind: () => void;
  readText: () => Promise<PdfText | null>;
  close: () => void;
}

type Api = typeof Pdfjs;
type Viewer = typeof import("pdfjs-dist/legacy/web/pdf_viewer.mjs");

let library: Promise<{ api: Api; view: Viewer }> | null = null;

/** The legacy build: the system webviews Kitsubi runs in can be years old. */
function loadLibrary() {
  library ??= (async () => {
    const api = (await import("pdfjs-dist/legacy/build/pdf.mjs")) as unknown as Api;
    api.GlobalWorkerOptions.workerSrc = workerUrl;
    // The viewer takes the library from here as soon as it is read.
    (globalThis as { pdfjsLib?: Api }).pdfjsLib = api;
    return { api, view: await import("pdfjs-dist/legacy/web/pdf_viewer.mjs") };
  })().catch((error: unknown) => {
    library = null;
    throw error;
  });
  return library;
}

/** Served by `pdfAssets` in vite.config.ts. */
const asset = (folder: string) => new URL(`/pdfjs/${folder}/`, document.baseURI).href;

/** The viewer's own strings are replaced by ours (`pageLabel`). */
const NO_STRINGS = {
  getLanguage: () => "en-us",
  getDirection: () => "ltr",
  get: async () => "",
  translate: async () => {},
  translateOnce: async () => {},
  destroy: async () => {},
  pause: () => {},
  resume: () => {},
};

/** Shows the PDF at `path` in `container`, whose first child holds the pages. */
export function openPdf(path: string, container: HTMLDivElement, events: PdfEvents): PdfSession {
  const closing = new AbortController();
  let task: Pdfjs.PDFDocumentLoadingTask | null = null;
  let pdf: Pdfjs.PDFDocumentProxy | null = null;
  let viewer: PDFViewer | null = null;
  let bus: InstanceType<Viewer["EventBus"]> | null = null;
  let width: ResizeObserver | null = null;
  let searching = false;

  const close = () => {
    if (closing.signal.aborted) return;
    closing.abort();
    width?.disconnect();
    viewer?.setDocument(null as unknown as Pdfjs.PDFDocumentProxy);
    void task?.destroy();
  };
  const fail = (error: unknown, damaged = false) => {
    if (closing.signal.aborted) return;
    close();
    const name = error instanceof Error ? error.name : "";
    events.onProblem(
      error instanceof PdfFileChanged ? { kind: "changed" }
        : damaged || name === "InvalidPDFException" ? { kind: "damaged" }
          : { kind: "failed", detail: errorText(error) },
    );
  };

  const start = async () => {
    const [{ api, view }, source] = await Promise.all([
      loadLibrary(),
      openPdfSource((from, length) => ipc.readFilePart(path, from, length)),
    ]);
    if (closing.signal.aborted) return;

    bus = new view.EventBus();
    const links = new view.PDFLinkService({ eventBus: bus });
    viewer = new view.PDFViewer({
      container,
      eventBus: bus,
      linkService: links,
      findController: new view.PDFFindController({ linkService: links, eventBus: bus }),
      // Links work; forms show what they hold but are not filled in here.
      annotationMode: api.AnnotationMode.ENABLE,
      // Even with no tool chosen, the editor takes images dropped anywhere.
      annotationEditorMode: api.AnnotationEditorType.DISABLE,
      // No `abortSignal`: all open PDFs share one set of selection listeners,
      // which would end with the first one closed. `setDocument(null)` cleans up.
      l10n: NO_STRINGS as never,
    } as ConstructorParameters<Viewer["PDFViewer"]>[0]);
    links.setViewer(viewer);

    const shown = viewer;
    let preset = "auto";
    const applyPreset = () => {
      // A hidden tab has no width to fit.
      if (preset && container.clientWidth > 0) shown.currentScaleValue = preset;
    };
    bus.on("pagesinit", () => {
      for (let i = 0; i < shown.pagesCount; i++) {
        (shown.getPageView(i) as { div: HTMLElement }).div.setAttribute("aria-label", events.pageLabel(i + 1));
      }
      applyPreset();
      let last = container.clientWidth;
      width = new ResizeObserver(() => {
        if (container.clientWidth === last) return;
        last = container.clientWidth;
        applyPreset();
      });
      width.observe(container);
      events.onReady(shown.pagesCount);
    });
    bus.on("pagechanging", (event: { pageNumber: number }) => events.onPage(event.pageNumber));
    bus.on("scalechanging", (event: { scale: number; presetValue?: string }) => {
      preset = event.presetValue ?? "";
      events.onScale(event.scale);
    });
    const onCount = (event: { matchesCount: { current: number; total: number } }) => {
      // The count of a search just closed can still arrive.
      if (searching) events.onFound(event.matchesCount.current, event.matchesCount.total);
    };
    bus.on("updatefindmatchescount", onCount);
    bus.on("updatefindcontrolstate", onCount);

    let range: Pdfjs.PDFDataRangeTransport | undefined;
    if (source.size > source.head.length) {
      const transport = new api.PDFDataRangeTransport(source.size, source.head);
      transport.requestDataRange = (begin, end) => {
        source.read(begin, end).then((bytes) => {
          if (!closing.signal.aborted) transport.onDataRange(begin, bytes);
        }, (error: unknown) => fail(error));
      };
      range = transport;
    }
    task = api.getDocument({
      ...(range ? { range } : { data: source.head }),
      rangeChunkSize: CHUNK_BYTES,
      // Only the pages looked at are read from a large file.
      disableAutoFetch: true,
      disableStream: true,
      cMapUrl: asset("cmaps"),
      standardFontDataUrl: asset("standard_fonts"),
      wasmUrl: asset("wasm"),
      // The app's CSP allows no WebAssembly: the JavaScript decoders are used.
      useWasm: false,
      useWorkerFetch: false,
      // Not to be relied on in the older system webviews.
      isOffscreenCanvasSupported: false,
      isImageDecoderSupported: false,
      verbosity: api.VerbosityLevel.ERRORS,
    });
    task.onPassword = (answer: (password: string) => void, reason: number) => {
      if (!closing.signal.aborted) events.onPassword(reason === api.PasswordResponses.INCORRECT_PASSWORD, answer);
    };
    const opened = await task.promise;
    if (closing.signal.aborted) return;
    // Without a first page the viewer would only log it, and wait forever.
    try {
      await opened.getPage(1);
    } catch (error) {
      return fail(error, true);
    }
    if (closing.signal.aborted) return;
    pdf = opened;
    links.setDocument(opened);
    // The viewer gives the document to the search itself, after the first page.
    viewer.setDocument(opened);
  };
  start().catch((error: unknown) => fail(error));

  return {
    close,
    goTo: (page) => {
      if (viewer && pdf) viewer.currentPageNumber = Math.min(Math.max(1, page), pdf.numPages);
    },
    zoom: (steps, origin) => viewer?.updateScale({ steps, origin, drawingDelay: 200 } as never),
    fitWidth: () => {
      if (viewer && container.clientWidth > 0) viewer.currentScaleValue = "page-width";
    },
    find: ({ query, caseSensitive, wholeWord }, again = false, back = false) => {
      searching = true;
      bus?.dispatch("find", {
        source: container,
        type: again ? "again" : "",
        query,
        caseSensitive,
        entireWord: wholeWord,
        highlightAll: true,
        findPrevious: back,
        matchDiacritics: false,
      });
    },
    endFind: () => {
      searching = false;
      bus?.dispatch("findbarclose", { source: container });
    },
    readText: async () => {
      if (!pdf || !viewer) return null;
      const opened = pdf;
      return readPdfText(opened.numPages, viewer.currentPageNumber, async (number) => {
        const page = await opened.getPage(number);
        return pageText((await page.getTextContent()).items);
      });
    },
  };
}
