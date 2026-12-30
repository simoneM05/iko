import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { EditorSelection } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { SearchQuery, replaceNext, searchPanelOpen, setSearchQuery } from "@codemirror/search";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { FileContent, SessionFileDocument, SessionMeta } from "@thock/ipc";
import type * as Platform from "@thock/ipc/platform";
import i18n from "@thock/i18n";

const mocks = vi.hoisted(() => ({
  readFile: vi.fn(),
  writeFile: vi.fn(),
  saveTextAs: vi.fn(),
  readSessionFile: vi.fn(),
  writeSessionFile: vi.fn(),
  openSessionFileInDefaultEditor: vi.fn(),
}));
const platform = vi.hoisted(() => ({ isWeb: false }));
vi.mock("@thock/ipc", () => ({ ipc: mocks }));
vi.mock("@thock/ipc/platform", async (importOriginal) => ({
  ...await importOriginal<typeof Platform>(),
  get isWeb() { return platform.isWeb; },
}));

vi.mock("@thock/files/features/files/pdf/PdfView", () => ({
  default: ({ path, reference, name }: Record<string, string>) => <div data-pdf={path}>{reference} {name}</div>,
}));

import { useChatStore } from "@thock/chat/features/chat/store";
import { closeHandoff, useHandoff } from "@thock/workbench/handoff";
import { useFilesStore } from "@thock/files/features/files/store";
import { EditorPane } from "@thock/files/features/files/EditorPane";

// React's testing flag is a test-runner global, not part of the DOM globals.
const reactTestGlobal = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
reactTestGlobal.IS_REACT_ACT_ENVIRONMENT = true;

const sizeError = "native session document exceeds the complete-document limit (64 MiB); no editable prefix was returned";
const session: SessionMeta = {
  engine: "omp", sessionId: "edited", workspacePath: "/repo",
  filePath: "/home/me/.omp/agent/sessions/repo/timestamp_edited.jsonl",
  fileSize: 65 * 1024 * 1024, fileMtimeMs: 1, title: "Edited", preview: "",
  createdAt: 1, updatedAt: 1, messageCount: 2, pinned: false, customTitle: null,
};

// jsdom has no layout; the browser smoke checks actual wrapped line geometry.
const rangeRects = Object.getOwnPropertyDescriptor(Range.prototype, "getClientRects");
const rangeBounds = Object.getOwnPropertyDescriptor(Range.prototype, "getBoundingClientRect");
beforeAll(() => {
  Object.defineProperty(Range.prototype, "getClientRects", { configurable: true, value: () => [] });
  Object.defineProperty(Range.prototype, "getBoundingClientRect", { configurable: true, value: () => new DOMRect() });
});
afterAll(() => {
  if (rangeRects) Object.defineProperty(Range.prototype, "getClientRects", rangeRects);
  else Reflect.deleteProperty(Range.prototype, "getClientRects");
  if (rangeBounds) Object.defineProperty(Range.prototype, "getBoundingClientRect", rangeBounds);
  else Reflect.deleteProperty(Range.prototype, "getBoundingClientRect");
});

describe("session editor recovery and wrapping", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(async () => {
    vi.resetAllMocks();
    platform.isWeb = false;
    localStorage.clear();
    await i18n.changeLanguage("it");
    useFilesStore.setState({ openFiles: [], fileStates: {}, activeFilePath: null, drafts: {}, dirtyPaths: {}, glassFile: null, externalEditorLaunches: {} });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    useFilesStore.setState({ openFiles: [], fileStates: {}, activeFilePath: null, drafts: {}, dirtyPaths: {}, glassFile: null, externalEditorLaunches: {} });
  });

  const button = (key: string) =>
    container.querySelector<HTMLButtonElement>(`button[aria-label="${i18n.t(key)}"]`);

  async function openOversized(target = session, error = sizeError) {
    mocks.readSessionFile.mockRejectedValue(error);
    await useFilesStore.getState().openSessionFile(target);
    const key = useFilesStore.getState().activeFilePath!;
    await act(async () => root.render(<EditorPane path={key} />));
    return key;
  }

  it("a blank sheet takes the caret, is saved even when empty, and is never code", async () => {
    mocks.saveTextAs.mockResolvedValue(null);
    useFilesStore.getState().newSheet();
    await act(async () => root.render(<EditorPane path="untitled:1" />));
    const view = EditorView.findFromDOM(container.querySelector<HTMLElement>(".cm-editor")!)!;
    expect(container.contains(document.activeElement)).toBe(true);
    expect(container.textContent).toContain("Senza titolo 1");
    const save = [...container.querySelectorAll("button")].find((b) => b.textContent === i18n.t("files.saveFile"))!;
    expect(save.disabled).toBe(false);
    await act(async () => view.dispatch({ changes: { from: 0, insert: "notes.md\n1;2" } }));
    expect(container.textContent).not.toContain(i18n.t("files.preview"));
    await act(async () => save.click());
    expect(mocks.saveTextAs).toHaveBeenCalledWith("notes.md\n1;2", i18n.t("files.saveSheet"), "untitled-1.txt", null);
    expect(useFilesStore.getState().drafts["untitled:1"]).toBe("notes.md\n1;2");
  });

  it("a sheet named like a page is still a text, also once it is that file", async () => {
    mocks.saveTextAs.mockResolvedValue({ path: "/repo/notes.md", version: "v1" });
    localStorage.setItem("thock.sheet:1", "README.md");
    useFilesStore.getState().restoreSheets();
    useFilesStore.getState().activateFile("untitled:1");
    await act(async () => root.render(<EditorPane key="a" path="untitled:1" />));
    const wrap = () => container.querySelector(`[aria-label="${i18n.t("files.wordWrap")}"], [title="${i18n.t("files.wordWrap")}"]`);
    expect(wrap()).not.toBeNull();
    const view = EditorView.findFromDOM(container.querySelector<HTMLElement>(".cm-editor")!)!;
    await act(async () => view.dispatch({ selection: { anchor: 4 } }));
    const save = [...container.querySelectorAll("button")].find((b) => b.textContent === i18n.t("files.saveFile"))!;
    await act(async () => save.click());
    await act(async () => root.render(<EditorPane key="b" path="/repo/notes.md" />));
    expect(wrap()).not.toBeNull();
    const after = EditorView.findFromDOM(container.querySelector<HTMLElement>(".cm-editor")!)!;
    expect(after.state.selection.main.head).toBe(4);
  });

  it("says when a sheet is too long to be kept", async () => {
    useFilesStore.getState().newSheet();
    useFilesStore.setState((s) => ({ fileStates: { "untitled:1": { ...s.fileStates["untitled:1"], notKept: true } } }));
    await act(async () => root.render(<EditorPane path="untitled:1" />));
    // The editor's search panel may have a status of its own.
    const said = Array.from(container.querySelectorAll('[role="status"]'), (status) => status.textContent);
    expect(said).toContain(i18n.t("files.sheetNotKept"));
  });

  it("offers external editing without exposing a truncated editable document", async () => {
    await openOversized();
    expect(button("files.openInDefaultEditor")?.disabled).toBe(false);
    expect(container.querySelector(".cm-editor")).toBeNull();
  });

  it("blocks repeat external launches while opening and allows retry after a failure", async () => {
    const opening = Promise.withResolvers<void>();
    mocks.openSessionFileInDefaultEditor.mockReturnValueOnce(opening.promise);
    await openOversized();
    const open = button("files.openInDefaultEditor");
    expect(open).not.toBeNull();
    await act(async () => open!.click());
    expect(open!.disabled).toBe(true);
    await act(async () => opening.reject(new Error("Default text editor is unavailable")));
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Default text editor is unavailable");
    expect(button("files.openInDefaultEditor")?.disabled).toBe(false);
  });

  it.each(["reload", "close and reopen"])("keeps a pending external launch through %s", async (transition) => {
    const opening = Promise.withResolvers<void>();
    mocks.openSessionFileInDefaultEditor.mockReturnValueOnce(opening.promise);
    const key = await openOversized();
    await act(async () => button("files.openInDefaultEditor")!.click());
    await act(async () => {
      if (transition === "reload") {
        await useFilesStore.getState().reloadFile(key);
      } else {
        useFilesStore.getState().closeFile(key);
        await useFilesStore.getState().openSessionFile(session);
      }
    });
    expect(button("files.openInDefaultEditor")?.disabled).toBe(true);
    const joined = useFilesStore.getState().openSessionFileExternally(key);
    await act(async () => {
      opening.resolve();
      await joined;
    });
    expect(mocks.openSessionFileInDefaultEditor).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[role="status"]')).not.toBeNull();
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(button("files.openInDefaultEditor")?.disabled).toBe(false);
  });

  it.each([
    { ...session, engine: "dsh", filePath: "/data/session.jsonl.zstd" },
    { ...session, engine: "opencode", filePath: "/data/opencode.db\u001fedited" },
  ])("does not offer local text editing for $engine structured sources", async (target) => {
    await openOversized(target);
    expect(button("files.openInDefaultEditor")).toBeNull();
    expect(container.querySelector(".cm-editor")).toBeNull();
  });

  it("shows a PDF in its own view, not as a binary file", async () => {
    mocks.readFile.mockResolvedValue({ kind: "pdf", text: null, dataUrl: null, truncated: false } as unknown as FileContent);
    await useFilesStore.getState().openFile("/repo/report.pdf");
    await act(async () => root.render(<EditorPane path="/repo/report.pdf" />));
    await act(async () => { await vi.dynamicImportSettled(); });
    expect(container.querySelector("[data-pdf='/repo/report.pdf']")).not.toBeNull();
    expect(container.querySelector(".cm-editor")).toBeNull();
    expect(container.textContent).not.toContain(i18n.t("files.binaryFile"));
  });

  it("does not misclassify unavailable files as oversized", async () => {
    await openOversized(session, "native source is unavailable: Access denied");
    expect(button("files.openInDefaultEditor")).toBeNull();
  });

  it("offers the local external editor to repair invalid native JSONL", async () => {
    await openOversized(session, "invalid native JSONL on line 2: expected value");
    expect(button("files.openInDefaultEditor")?.disabled).toBe(false);
    await act(async () => button("files.openInDefaultEditor")!.click());
    expect(mocks.openSessionFileInDefaultEditor).toHaveBeenCalledWith("omp", "edited");
  });

  it.each(["it", "en"])("keeps the draft and version after a conflict in %s", async (language) => {
    await i18n.changeLanguage(language);
    mocks.readSessionFile.mockResolvedValue({ path: session.filePath, name: "edited.jsonl", text: "A", version: "version-A" });
    await useFilesStore.getState().openSessionFile(session);
    const key = useFilesStore.getState().activeFilePath!;
    await act(async () => root.render(<EditorPane path={key} />));
    const view = EditorView.findFromDOM(container.querySelector<HTMLElement>(".cm-editor")!)!;
    await act(async () => view.dispatch({ changes: { from: 1, insert: " draft" } }));
    mocks.writeSessionFile.mockRejectedValueOnce(new Error("SESSION_EDIT_CONFLICT"));
    const save = [...container.querySelectorAll<HTMLButtonElement>("button")].find((node) => node.textContent?.trim() === i18n.t("files.saveFile"))!;
    await act(async () => save.click());
    expect(view.state.doc.toString()).toBe("A draft");
    expect(container.textContent).toContain(i18n.t("files.sessionEditConflict"));
    expect(i18n.t("files.sessionEditConflict")).not.toBe("files.sessionEditConflict");
    expect(useFilesStore.getState().fileStates[key].version).toBe("version-A");
    await act(async () => useFilesStore.getState().openSessionFile(session));
    expect(EditorView.findFromDOM(container.querySelector<HTMLElement>(".cm-editor")!)).toBe(view);
    expect(view.state.doc.toString()).toBe("A draft");
    expect(mocks.readSessionFile).toHaveBeenCalledTimes(1);
  });

  it("uses the new version for a second save without replacing edits typed during saving", async () => {
    mocks.readSessionFile.mockResolvedValue({ path: session.filePath, name: "edited.jsonl", text: "A", version: "v1" });
    await useFilesStore.getState().openSessionFile(session);
    const key = useFilesStore.getState().activeFilePath!;
    await act(async () => root.render(<EditorPane path={key} />));
    const view = EditorView.findFromDOM(container.querySelector<HTMLElement>(".cm-editor")!)!;
    const save = [...container.querySelectorAll<HTMLButtonElement>("button")].find((node) => node.textContent?.trim() === i18n.t("files.saveFile"))!;
    const pending = Promise.withResolvers<SessionFileDocument>();
    mocks.writeSessionFile.mockReturnValueOnce(pending.promise);
    await act(async () => view.dispatch({ changes: { from: 1, insert: " first" } }));
    await act(async () => save.click());
    await act(async () => view.dispatch({ changes: { from: view.state.doc.length, insert: " second" } }));
    await act(async () => pending.resolve({ path: session.filePath, name: "edited.jsonl", text: "A first", version: "v2" }));
    expect(view.state.doc.toString()).toBe("A first second");
    expect(useFilesStore.getState().dirtyPaths[key]).toBe(true);
    mocks.writeSessionFile.mockResolvedValueOnce({ path: session.filePath, name: "edited.jsonl", text: "A first second", version: "v3" });
    await act(async () => save.click());
    expect(mocks.writeSessionFile).toHaveBeenLastCalledWith("omp", "edited", "A first second", "v2");
    expect(useFilesStore.getState().fileStates[key].version).toBe("v3");
    expect(useFilesStore.getState().dirtyPaths[key]).toBeUndefined();
  });

  it("reopens a clean editor with the newly appended turn", async () => {
    mocks.readSessionFile.mockResolvedValueOnce({ path: session.filePath, name: "edited.jsonl", text: "A", version: "A" })
      .mockResolvedValueOnce({ path: session.filePath, name: "edited.jsonl", text: "A+B", version: "AB" });
    await useFilesStore.getState().openSessionFile(session);
    const key = useFilesStore.getState().activeFilePath!;
    await act(async () => root.render(<EditorPane path={key} />));
    await act(async () => useFilesStore.getState().openSessionFile(session));
    const view = EditorView.findFromDOM(container.querySelector<HTMLElement>(".cm-editor")!)!;
    expect(view.state.doc.toString()).toBe("A+B");
  });

  it("does not offer a host editor launch from the browser client", async () => {
    platform.isWeb = true;
    await openOversized();
    expect(button("files.openInDefaultEditor")).toBeNull();
    expect(container.querySelector(".cm-editor")).toBeNull();
  });

  it.each([1, 2, 3])("selects and deletes only logical line %i from its line number", async (lineNumber) => {
    const path = `session:${session.engine}/${session.sessionId}`;
    const rows = [JSON.stringify({ text: "第一行🦀" }), JSON.stringify({ text: "第二行正文" }), JSON.stringify({ text: "末行无换行" })];
    const original = rows.join("\n");
    useFilesStore.setState({
      openFiles: [path], activeFilePath: path,
      fileStates: { [path]: { path, session, sourcePath: session.filePath, content: { kind: "text", text: original, dataUrl: null, truncated: false }, loading: false, error: null, loadNonce: 1 } },
    });
    await act(async () => root.render(<EditorPane path={path} />));
    const view = EditorView.findFromDOM(container.querySelector<HTMLElement>(".cm-editor")!)!;
    const line = view.state.doc.line(lineNumber);
    const block = view.lineBlockAt(line.from);
    const gutter = [...container.querySelectorAll<HTMLElement>(".cm-lineNumbers .cm-gutterElement")].find((node) => node.textContent === String(lineNumber))!;
    // Give jsdom the line geometry that a browser measures for this gutter cell.
    vi.spyOn(gutter, "getBoundingClientRect").mockReturnValue(new DOMRect(0, view.documentTop + block.top, 40, block.height));
    await act(async () => gutter.dispatchEvent(new MouseEvent("mousedown", { button: 0, bubbles: true, cancelable: true })));
    const selected = view.state.selection.main;
    expect(view.state.sliceDoc(selected.from, selected.to)).toBe(rows[lineNumber - 1] + (lineNumber < rows.length ? "\n" : ""));
    expect(view.state.doc.toString()).toBe(original);
    await act(async () => view.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", code: "Delete", bubbles: true, cancelable: true })));
    const remaining = lineNumber === rows.length ? rows.slice(0, -1).join("\n") + "\n" : rows.filter((_, index) => index !== lineNumber - 1).join("\n");
    expect(view.state.doc.toString()).toBe(remaining);
    await act(async () => view.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: "z", code: "KeyZ", ctrlKey: true, bubbles: true, cancelable: true })));
    expect(view.state.doc.toString()).toBe(original);
  });

  it("keeps edited Unicode text, selection and undo history across wrap toggles", async () => {
    const path = session.filePath;
    const original = `${JSON.stringify({ text: "正文汉🦀".repeat(80) })}\n`;
    const content: FileContent = { kind: "text", text: original, dataUrl: null, truncated: false };
    useFilesStore.setState({
      openFiles: [path], activeFilePath: path,
      fileStates: { [path]: { path, content, loading: false, error: null, loadNonce: 1 } },
    });
    await act(async () => root.render(<EditorPane path={path} />));
    const view = EditorView.findFromDOM(container.querySelector<HTMLElement>(".cm-editor")!)!;
    await act(async () => view.dispatch({ changes: { from: 10, insert: "修改🦀" }, selection: { anchor: 15 } }));
    const edited = view.state.doc.toString();
    const selection = view.state.selection.main.head;
    const wrap = button("files.wordWrap");
    expect(wrap).not.toBeNull();
    await act(async () => wrap!.click());
    expect(wrap!.getAttribute("aria-pressed")).toBe("true");
    expect(view.state.doc.toString()).toBe(edited);
    expect(view.state.selection.main.head).toBe(selection);
    await act(async () => wrap!.click());
    expect(wrap!.getAttribute("aria-pressed")).toBe("false");
    expect(view.state.doc.toString()).toBe(edited);
    await act(async () => {
      view.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: "z", code: "KeyZ", ctrlKey: true, bubbles: true, cancelable: true }));
    });
    expect(view.state.doc.toString()).toBe(original);
    expect(useFilesStore.getState().dirtyPaths[path]).toBeUndefined();
  });

  it.each(["LICENSE", "main.ts", "data.json"])(
    "uses the new find card instead of CodeMirror's native panel for %s",
    async (name) => {
      const path = `/repo/${name}`;
      const content: FileContent = { kind: "text", text: "needle\nneedle\n", dataUrl: null, truncated: false };
      useFilesStore.setState({
        openFiles: [path],
        activeFilePath: path,
        fileStates: { [path]: { path, content, loading: false, error: null, loadNonce: 1, name } },
      });
      await act(async () => root.render(<EditorPane path={path} />));
      const view = EditorView.findFromDOM(container.querySelector<HTMLElement>(".cm-editor")!)!;

      await act(async () => {
        view.contentDOM.dispatchEvent(
          new KeyboardEvent("keydown", { key: "f", code: "KeyF", ctrlKey: true, bubbles: true, cancelable: true }),
        );
      });

      expect(container.querySelector(".cm-panel.cm-search")).toBeNull();
      const panel = container.querySelector<HTMLElement>('[role="search"]');
      expect(panel).not.toBeNull();
      expect(panel!.classList.contains("hidden")).toBe(false);
    },
  );

  it("closes the find card when another file tab becomes active", async () => {
    const path = "/repo/data.json";
    const nextPath = "/repo/note.md";
    const content: FileContent = { kind: "text", text: '{"a": 1}', dataUrl: null, truncated: false };
    useFilesStore.setState({
      openFiles: [path, nextPath],
      activeFilePath: path,
      fileStates: {
        [path]: { path, content, loading: false, error: null, loadNonce: 1, name: "data.json" },
        [nextPath]: { path: nextPath, content, loading: false, error: null, loadNonce: 1, name: "note.md" },
      },
    });
    await act(async () => root.render(<EditorPane path={path} />));
    const view = EditorView.findFromDOM(container.querySelector<HTMLElement>(".cm-editor")!)!;

    await act(async () => {
      view.contentDOM.dispatchEvent(
        new KeyboardEvent("keydown", { key: "f", code: "KeyF", ctrlKey: true, bubbles: true, cancelable: true }),
      );
    });
    const panel = container.querySelector<HTMLElement>('[role="search"]');
    expect(panel).not.toBeNull();
    expect(panel!.classList.contains("hidden")).toBe(false);
    expect(searchPanelOpen(view.state)).toBe(true);

    const expand = container.querySelector<HTMLButtonElement>(
      `button[aria-label="${i18n.t("files.editorSearch.expandReplace")}"]`,
    );
    await act(async () => expand!.click());
    expect(
      container.querySelector(`input[placeholder="${i18n.t("files.editorSearch.replace")}"]`),
    ).not.toBeNull();

    // The hidden tab keeps its FileEditor mounted; its expanded replace row
    // must not stay painted over the newly active file.
    await act(async () => useFilesStore.setState({ activeFilePath: nextPath }));
    expect(panel!.classList.contains("hidden")).toBe(true);
    expect(searchPanelOpen(view.state)).toBe(false);
  });

  const passButton = () => [...document.querySelectorAll<HTMLButtonElement>('[role="toolbar"] button')]
    .find((button) => button.textContent === i18n.t("handoff.pass"));
  /** The bar is placed in the next frame, when the editor can be measured. */
  const nextFrame = () => act(async () => void await new Promise((resolve) => requestAnimationFrame(resolve)));

  it("passes the selected lines, unsaved text included, and can locate them again", async () => {
    const path = "/repo/src/file.ts";
    const previous = useChatStore.getState().active;
    const content: FileContent = { kind: "text", text: "one\ntwo\nthree", dataUrl: null, truncated: false };
    useChatStore.setState({ active: { engine: "claude", sessionId: "target", workspacePath: "/repo" } });
    try {
      useFilesStore.setState({
        openFiles: [path],
        activeFilePath: path,
        fileStates: { [path]: { path, content, loading: false, error: null, loadNonce: 1 } },
      });
      await act(async () => root.render(<EditorPane path={path} />));
      const view = EditorView.findFromDOM(container.querySelector<HTMLElement>(".cm-editor")!)!;
      await act(async () => view.dispatch({ changes: { from: 4, to: 7, insert: "unsaved" } }));
      await nextFrame();
      expect(passButton()).toBeUndefined();

      await act(async () => view.dispatch({ selection: { anchor: 11, head: 4 }, userEvent: "select.pointer" }));
      await nextFrame();
      await act(async () => passButton()!.click());
      expect(useHandoff.getState().request?.item).toEqual({
        kind: "text", name: "file.ts:2", text: "src/file.ts:2\n\nunsaved",
      });
      // The file stays open: the agent is chosen in a list over it.
      expect(useFilesStore.getState().activeFilePath).toBe(path);
      expect(passButton()).toBeUndefined();

      await act(async () => view.dispatch({ selection: { anchor: 0 } }));
      await act(async () => useFilesStore.getState().openFile(path, { from: 2, to: 2 }));
      expect(view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to)).toBe("unsaved");
      expect(useFilesStore.getState().lineLocation).toBeNull();
      // A selection the app made asks for nothing.
      await nextFrame();
      expect(passButton()).toBeUndefined();
    } finally {
      closeHandoff();
      await act(async () => useChatStore.setState({ active: previous }));
    }
  });

  it.each([
    ["outside the project of the conversation", "/elsewhere", "/repo/blocked.ts"],
    ["with a name a reference cannot carry", "/repo", "/repo/a\nb.ts"],
  ])("offers nothing for a file %s", async (_label, workspacePath, path) => {
    const previous = useChatStore.getState().active;
    const content: FileContent = { kind: "text", text: "one\ntwo", dataUrl: null, truncated: false };
    useChatStore.setState({ active: { engine: "claude", sessionId: "other", workspacePath } });
    try {
      useFilesStore.setState({
        openFiles: [path],
        activeFilePath: path,
        fileStates: { [path]: { path, content, loading: false, error: null, loadNonce: 1 } },
      });
      await act(async () => root.render(<EditorPane path={path} />));
      const view = EditorView.findFromDOM(container.querySelector<HTMLElement>(".cm-editor")!)!;
      await act(async () => view.dispatch({ selection: { anchor: 0, head: 3 }, userEvent: "select.pointer" }));
      await nextFrame();
      expect(document.querySelector('[role="toolbar"]')).toBeNull();
    } finally {
      await act(async () => useChatStore.setState({ active: previous }));
    }
  });

  it("opens the find card with F3 instead of a search behind the hidden panel", async () => {
    const path = "/repo/f3.ts";
    const content: FileContent = { kind: "text", text: "alpha foo beta foo\n", dataUrl: null, truncated: false };
    useFilesStore.setState({
      openFiles: [path],
      activeFilePath: path,
      fileStates: { [path]: { path, content, loading: false, error: null, loadNonce: 1, name: "f3.ts" } },
    });
    await act(async () => root.render(<EditorPane path={path} />));
    const view = EditorView.findFromDOM(container.querySelector<HTMLElement>(".cm-editor")!)!;
    await act(async () => view.dispatch({ selection: { anchor: 6, head: 9 } }));

    await act(async () => {
      view.contentDOM.dispatchEvent(
        new KeyboardEvent("keydown", { key: "F3", code: "F3", bubbles: true, cancelable: true }),
      );
    });

    const panel = container.querySelector<HTMLElement>('[role="search"]');
    expect(panel!.classList.contains("hidden")).toBe(false);
    expect(
      container.querySelector<HTMLInputElement>(`input[placeholder="${i18n.t("files.editorSearch.find")}"]`)!.value,
    ).toBe("foo");
  });

  it("keeps the cursors from select-all-matches when the card closes", async () => {
    const path = "/repo/multi.ts";
    const content: FileContent = { kind: "text", text: "one two one\n", dataUrl: null, truncated: false };
    useFilesStore.setState({
      openFiles: [path],
      activeFilePath: path,
      fileStates: { [path]: { path, content, loading: false, error: null, loadNonce: 1, name: "multi.ts" } },
    });
    await act(async () => root.render(<EditorPane path={path} />));
    const view = EditorView.findFromDOM(container.querySelector<HTMLElement>(".cm-editor")!)!;
    const pressInEditor = (init: KeyboardEventInit) =>
      act(async () => {
        view.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
      });

    await pressInEditor({ key: "f", code: "KeyF", ctrlKey: true });
    // What "select all matches" leaves behind: one cursor per match.
    await act(async () => view.dispatch({ selection: EditorSelection.create([
      EditorSelection.range(0, 3),
      EditorSelection.range(8, 11),
    ]) }));
    await pressInEditor({ key: "Escape", code: "Escape" });

    expect(container.querySelector<HTMLElement>('[role="search"]')!.classList.contains("hidden")).toBe(true);
    expect(view.state.selection.ranges.map((range) => [range.from, range.to])).toEqual([[0, 3], [8, 11]]);

    // A single match selection still collapses, as before.
    await pressInEditor({ key: "f", code: "KeyF", ctrlKey: true });
    await act(async () => view.dispatch({ selection: { anchor: 8, head: 11 } }));
    await pressInEditor({ key: "Escape", code: "Escape" });
    expect(view.state.selection.ranges.map((range) => [range.from, range.to])).toEqual([[11, 11]]);
  });

  it("clears the unsaved state after undoing a find/replace edit", async () => {
    const path = "/repo/replace.ts";
    const original = "const test = 1;\nconst other = test;\n";
    const content: FileContent = { kind: "text", text: original, dataUrl: null, truncated: false };
    useFilesStore.setState({
      openFiles: [path],
      activeFilePath: path,
      fileStates: { [path]: { path, content, loading: false, error: null, loadNonce: 1, name: "replace.ts" } },
    });
    await act(async () => root.render(<EditorPane path={path} />));
    const view = EditorView.findFromDOM(container.querySelector<HTMLElement>(".cm-editor")!)!;

    await act(async () => {
      view.dispatch({ selection: { anchor: 6, head: 10 } });
      view.dispatch({
        effects: setSearchQuery.of(new SearchQuery({ search: "test", replace: "TEST" })),
      });
    });
    expect(replaceNext(view)).toBe(true);
    expect(view.state.doc.toString()).toBe("const TEST = 1;\nconst other = test;\n");

    await act(async () => {
      view.contentDOM.dispatchEvent(
        new KeyboardEvent("keydown", { key: "z", code: "KeyZ", ctrlKey: true, bubbles: true, cancelable: true }),
      );
    });
    expect(view.state.doc.toString()).toBe(original);
    expect(useFilesStore.getState().dirtyPaths[path]).toBeUndefined();
  });

  it.each(["it", "en"])("reports the first unrepresentable character and line in %s", async (language) => {
    await i18n.changeLanguage(language);
    const path = "/repo/notes.txt";
    const content: FileContent = {
      kind: "text", text: "first line\nsecond line", dataUrl: null, truncated: false,
      encoding: "gbk", bom: false, decodeError: false, lineEnding: "lf",
    };
    useFilesStore.setState({
      openFiles: [path], activeFilePath: path,
      fileStates: { [path]: { path, content, loading: false, error: null, loadNonce: 1, name: "notes.txt" } },
    });
    await act(async () => root.render(<EditorPane path={path} />));
    const view = EditorView.findFromDOM(container.querySelector<HTMLElement>(".cm-editor")!)!;
    await act(async () => view.dispatch({ changes: { from: view.state.doc.length, insert: "✓" } }));
    mocks.writeFile.mockRejectedValueOnce(new Error("file_encoding_unrepresentable:2:✓"));
    const save = [...container.querySelectorAll<HTMLButtonElement>("button")]
      .find((node) => node.textContent?.trim() === i18n.t("files.saveFile"))!;
    await act(async () => save.click());
    const expected = i18n.t("files.encodingCannotRepresent", { line: "2", character: "✓", codePoint: "2713" });
    expect(container.textContent).toContain(expected);
    expect(useFilesStore.getState().fileStates[path].content?.text).toBe("first line\nsecond line");
  });

  it("asks before saving over a change made by someone else", async () => {
    const path = "/repo/notes.txt";
    const content: FileContent = { kind: "text", text: "old", dataUrl: null, truncated: false, version: "v1" };
    useFilesStore.setState({
      openFiles: [path], activeFilePath: path,
      fileStates: { [path]: { path, content, loading: false, error: null, loadNonce: 1, name: "notes.txt" } },
    });
    await act(async () => root.render(<EditorPane path={path} />));
    const view = () => EditorView.findFromDOM(container.querySelector<HTMLElement>(".cm-editor")!)!;
    await act(async () => view().dispatch({ changes: { from: 3, insert: " mine" } }));
    const button = (key: string) => [...container.querySelectorAll<HTMLButtonElement>("button")].find((node) => node.textContent?.trim() === i18n.t(key))!;
    mocks.writeFile.mockRejectedValueOnce(new Error("FILE_CHANGED_ON_DISK"));
    await act(async () => button("files.saveFile").click());
    expect(container.textContent).toContain(i18n.t("files.changedOnDisk"));
    expect(view().state.doc.toString()).toBe("old mine");
    mocks.writeFile.mockResolvedValueOnce("v3");
    await act(async () => button("files.changedOverwrite").click());
    expect(mocks.writeFile.mock.lastCall?.slice(1)).toEqual(["old mine", "utf-8", false, "lf", null]);
    expect(container.textContent).not.toContain(i18n.t("files.changedOnDisk"));

    await act(async () => view().dispatch({ changes: { from: 8, insert: "!" } }));
    mocks.writeFile.mockRejectedValueOnce(new Error("FILE_CHANGED_ON_DISK"));
    await act(async () => button("files.saveFile").click());
    mocks.readFile.mockResolvedValueOnce({ ...content, text: "theirs", version: "v4" });
    await act(async () => button("files.changedReload").click());
    expect(view().state.doc.toString()).toBe("theirs");
    expect(container.textContent).not.toContain(i18n.t("files.changedOnDisk"));
  });

  it("preserves Markdown edit mode while reloading with another encoding", async () => {
    const path = "/repo/README.md";
    const content: FileContent = { kind: "text", text: "# Heading", dataUrl: null, truncated: false, encoding: "utf-8" };
    useFilesStore.setState({
      openFiles: [path], activeFilePath: path,
      fileStates: { [path]: { path, content, loading: false, error: null, loadNonce: 1, name: "README.md" } },
    });
    await act(async () => root.render(<EditorPane path={path} />));
    expect(container.querySelector(".cm-editor")).toBeNull();
    const edit = [...container.querySelectorAll<HTMLButtonElement>("button")]
      .find((node) => node.textContent?.includes(i18n.t("files.editMode")))!;
    await act(async () => edit.click());
    expect(container.querySelector(".cm-editor")).not.toBeNull();

    mocks.readFile.mockResolvedValueOnce({ ...content, text: "# 새 제목", encoding: "gbk" });
    await act(async () => useFilesStore.getState().reloadFile(path, "gbk"));
    expect(container.querySelector(".cm-editor")).not.toBeNull();
    expect(EditorView.findFromDOM(container.querySelector<HTMLElement>(".cm-editor")!)!.state.doc.toString()).toBe("# 새 제목");
  });
});
