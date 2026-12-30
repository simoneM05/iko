import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import CodeMirror from "@uiw/react-codemirror";
import { EditorSelection, type Extension } from "@codemirror/state";
import { closeSearchPanel, openSearchPanel } from "@codemirror/search";
import { LanguageDescription } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import ExternalLink from "@thock/ui/icons/external-link";
import { useTranslation } from "react-i18next";
import { ipc, type FileContent } from "@thock/ipc";
import { errorText } from "@thock/ipc/errors";
import { Button } from "@thock/ui/components/base/buttons/button";
import { cx } from "@thock/ui/utils/cx";
import { useUiPrefs } from "@thock/ui/kit/ui-prefs";
import { useActionFeedback } from "@thock/ui/components/base/action-feedback";
import { CenteredSpinner, EmptyState } from "@thock/ui/components/base/empty-state";
import { IS_MAC, isWeb } from "@thock/ipc/platform";
import { isSheet } from "./blank-sheet";
import { FileChangedOnDisk, fileName, useFilesStore } from "./store";
import type { OpenFileState } from "./store";
import { BinaryFileView, ImageFileView } from "./EditorFallbackViews";
import {
  EditorSearchPanel,
  type EditorSearchDirection,
  type EditorSearchFocusRequest,
} from "./EditorSearchPanel";
import {
  clearEditorSearchQuery,
  createEditorSearchExtensions,
  type EditorSearchKeymapActions,
} from "./editor-search";
import { SelectionBar } from "@thock/workbench/components/application/selection-bar";
import { linesItem } from "@thock/workbench/handoff";
import { useEditorSelectionBox } from "./editor-selection";
import { workspaceRelativePrefix } from "./file-search";
import { isTextReferencePath, selectedLines } from "./text-reference";
import { FileEditorHeader } from "./FileEditorHeader";
import { HtmlPreview } from "./HtmlPreview";
import { MarkdownPreview } from "./MarkdownPreview";
import {
  canPreviewFile,
  isHtmlFile,
  isMarkdownFile,
  opensInPreview,
  type EditorViewMode,
} from "./editor-view-mode";
import { registerShortcutHandler } from "@thock/workbench/features/shortcuts/runtime";
import { EditorView, lineNumbers } from "@codemirror/view";
import { FONT_CHANGE_EVENT } from "@thock/workbench/features/settings/font";
import { TYPOGRAPHY_CHANGE_EVENT } from "@thock/workbench/features/settings/interface-typography";
import { useWorkbenchSession } from "@thock/workbench/session";

/** pdf.js is over a megabyte: it loads with the first PDF. */
const PdfView = lazy(() => import("./pdf/PdfView"));

const AUTO_SAVE_DELAY_MS = 1000;
/** Same text apart from the line endings, which the editor does not keep. */
const sameText = (a: string, b: string) => a.replace(/\r\n?/g, "\n") === b.replace(/\r\n?/g, "\n");
const CM_BASIC_SETUP = { foldGutter: false, highlightActiveLine: true };
const CM_LINE_SELECTION = lineNumbers({
  domEventHandlers: {
    mousedown(view, block, event) {
      if ((event as MouseEvent).button !== 0) return false;
      const line = view.state.doc.lineAt(block.from);
      const end = line.to < view.state.doc.length ? line.to + 1 : line.to;
      view.focus();
      view.dispatch({ selection: { anchor: line.from, head: end }, userEvent: "select.pointer" });
      return true;
    },
  },
});

/** Tracks the app theme class on <html> so CodeMirror follows light/dark. */
function useIsDark(): boolean {
  const [dark, setDark] = useState(() =>
    document.documentElement.classList.contains("dark"),
  );
  useEffect(() => {
    const observer = new MutationObserver(() =>
      setDark(document.documentElement.classList.contains("dark")),
    );
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });
    return () => observer.disconnect();
  }, []);
  return dark;
}

/** What a header can do with the file; null while there is no text to edit. */
export interface EditorControls {
  dirty: boolean;
  saving: boolean;
  save: () => void;
  /** Only for the files that have a preview. */
  preview: { on: boolean; toggle: () => void } | null;
}
export type EditorHeaderSlot = (editor: EditorControls | null) => ReactNode;

/**
 * The editor of an open file. Its unsaved text is in the files store, so the
 * same file shown twice (a tab and the glass of the Files panel) is one
 * document. `header` is the glass: it draws its own first row, and that editor
 * is the one in use while it is there.
 */
export function EditorPane({ path, header }: { path: string; header?: EditorHeaderSlot }) {
  const entry = useFilesStore((s) => s.fileStates[path]);
  const [wordWrap, setWordWrap] = useState(false);
  const [viewMode, setViewMode] = useState<EditorViewMode | null>(null);
  const name = entry?.name ?? fileName(path);
  // A sheet is a text whatever its first line says, and one just saved goes on
  // being written. As it was at the start: the caret is dropped once it is placed.
  const [written] = useState(() => isSheet(path) || entry?.caret !== undefined);
  const defaultViewMode = !written && canPreviewFile(name, !isWeb) && opensInPreview(name) ? "preview" : "edit";

  useEffect(() => {
    if (entry?.content) setViewMode((current) => current ?? defaultViewMode);
  }, [entry?.content, defaultViewMode]);

  const framed = (body: ReactNode) => header ? (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {header(null)}
      {body}
    </div>
  ) : body;
  if (!entry || entry.loading) {
    return framed(<CenteredSpinner />);
  }
  if (entry.error) {
    return framed(<FileLoadError key={`${path}:${entry.error}`} path={path} entry={entry} />);
  }
  if (!entry.content) {
    return framed(<CenteredSpinner />);
  }
  // Remount the editor draft on reload while keeping the view mode above it.
  return (
    <FileEditor
      key={`${path}:${entry.loadNonce}`}
      path={path}
      header={header}
      content={entry.content}
      viewMode={viewMode ?? defaultViewMode}
      onViewModeChange={setViewMode}
      wordWrap={wordWrap}
      onToggleWordWrap={() => setWordWrap((wrap) => !wrap)}
    />
  );
}

function FileLoadError({ path, entry }: { path: string; entry: OpenFileState }) {
  const { t } = useTranslation();
  const reloadFile = useFilesStore((s) => s.reloadFile);
  const openSessionFileExternally = useFilesStore((s) => s.openSessionFileExternally);
  const launch = useFilesStore((s) => s.externalEditorLaunches[path]);
  const opening = launch?.status === "opening";
  const opened = launch?.status === "opened";
  const openError = launch?.status === "error" ? launch.error : null;

  // Native read commands return strings; all document-size guards name the
  // same limit, including compressed and database read paths.
  const tooLarge = entry.session !== undefined && /\bexceeds\b[^\n]*\b64 MiB\b/.test(entry.error ?? "");
  const invalidJsonl = entry.session !== undefined && /(?:invalid native JSONL on line|native JSONL line \d+ must be an object)/.test(entry.error ?? "");
  const externalRecovery = tooLarge || invalidJsonl;
  const unavailableReason = isWeb
    ? "files.externalEditorDesktopOnly"
    : ["dsh", "opencode", "agy"].includes(entry.session?.engine ?? "")
      ? "files.externalEditorStructured"
      : null;

  const openExternalEditor = async () => {
    if (opening || unavailableReason) return;
    try {
      await openSessionFileExternally(path);
    } catch {
      // The store retains the failure for this tab, including across reloads.
    }
  };

  return (
    <EmptyState className="flex-col gap-3 p-6">
      <p className={tooLarge ? "text-body-medium text-text-primary" : "text-body-medium text-text-error-primary"}>
        {t(tooLarge ? "files.sessionFileTooLargeTitle" : "files.fileNotFound")}
      </p>
      <p className="max-w-md break-all text-caption-1-regular text-text-tertiary">
        {tooLarge ? t("files.sessionFileTooLarge") : entry.error}
      </p>
      {externalRecovery && unavailableReason && (
        <p className="max-w-md text-caption-1-regular text-text-tertiary">{t(unavailableReason)}</p>
      )}
      {externalRecovery && entry.sourcePath && (
        <p className="max-w-md break-all text-caption-1-regular text-text-tertiary">{entry.sourcePath}</p>
      )}
      <div className="flex flex-wrap justify-center gap-2">
        {externalRecovery && !unavailableReason && (
          <Button
            variant="secondary"
            size="small"
            leadingIcon={ExternalLink}
            aria-label={t("files.openInDefaultEditor")}
            aria-busy={opening}
            disabled={opening}
            onClick={() => void openExternalEditor()}
          >
            {t(opening ? "files.externalEditorOpening" : "files.openInDefaultEditor")}
          </Button>
        )}
        <Button variant="secondary" size="small" onClick={() => void reloadFile(path)}>
          {t("common.refresh")}
        </Button>
      </div>
      {openError && (
        <p role="alert" className="max-w-md break-all text-caption-1-regular text-text-error-primary">
          {t("files.externalEditorFailed", { error: openError })}
        </p>
      )}
      {opened && (
        <p role="status" className="max-w-md text-caption-1-regular text-text-tertiary">{t("files.externalEditorOpened")}</p>
      )}
    </EmptyState>
  );
}

function FileEditor({ path, header, content, viewMode, onViewModeChange, wordWrap, onToggleWordWrap }: {
  path: string;
  header?: EditorHeaderSlot;
  content: FileContent;
  viewMode: EditorViewMode;
  onViewModeChange: (mode: EditorViewMode) => void;
  wordWrap: boolean;
  onToggleWordWrap: () => void;
}) {
  const { t } = useTranslation();
  const reloadFile = useFilesStore((s) => s.reloadFile);
  const entry = useFilesStore((s) => s.fileStates[path]);
  const saveFile = useFilesStore((s) => s.saveFile);
  // Inactive (invisible) editors stay mounted; only the visible tab may
  // answer Cmd/Ctrl+S, or every open file would save at once. The glass comes
  // before the tab of the same file.
  const underGlass = useFilesStore((s) => header === undefined && s.glassFile === path);
  const isActiveTab = useFilesStore((s) => header !== undefined || s.activeFilePath === path) && !underGlass;
  const dark = useIsDark();
  const editorRef = useRef<EditorView | null>(null);
  useEffect(() => {
    const measure = () => {
      const view = editorRef.current;
      if (view?.dom.isConnected) view.requestMeasure();
    };
    window.addEventListener(FONT_CHANGE_EVENT, measure);
    window.addEventListener(TYPOGRAPHY_CHANGE_EVENT, measure);
    return () => {
      window.removeEventListener(FONT_CHANGE_EVENT, measure);
      window.removeEventListener(TYPOGRAPHY_CHANGE_EVENT, measure);
      editorRef.current = null;
    };
  }, []);

  const name = entry?.name ?? fileName(path);
  // The title of a sheet is its first line: "notes.md" there says nothing about the text.
  const sheet = isSheet(path);
  const kindName = sheet ? "" : name;
  const isMarkdown = isMarkdownFile(kindName);
  const isHtml = isHtmlFile(kindName);
  // HTML gets the preview toggle only where the preview protocol exists
  // (desktop), and opens as code: rendering runs the page's scripts, so it
  // waits for an explicit click (see editor-view-mode.ts).
  const canPreview = canPreviewFile(kindName, !isWeb);

  const savedText = content.text ?? "";
  const draft = useFilesStore((s) => s.drafts[path] ?? savedText);
  const editDraft = useCallback((text: string) => useFilesStore.getState().setDraft(path, text), [path]);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [changedOnDisk, setChangedOnDisk] = useState(false);
  // Read again, or saved from another editor of the same file.
  const readVersion = content.version;
  useEffect(() => setChangedOnDisk(false), [readVersion]);
  // HTML preview reload: bumped to remount the iframe (the frame reads the
  // saved file itself, so there is nothing else to refresh).
  const [previewReloadKey, setPreviewReloadKey] = useState(0);
  // Find bar for the markdown preview (⌘F / header button); closing the
  // preview drops it so switching back to read mode starts clean.
  const [previewSearchOpen, setPreviewSearchOpen] = useState(false);
  const [langExt, setLangExt] = useState<Extension[]>([]);
  // Truncated files are partial; remote files are unwritable; decode failures
  // show replacement characters and must never be saved over the source bytes.
  const readOnly = content.truncated || content.readOnly === true || content.decodeError === true;

  // Editor find/replace: React owns the visible card, CodeMirror owns the
  // search state, match highlighting and navigation commands. The native
  // panel is replaced by a hidden element (see editor-search.ts).
  const [editorView, setEditorView] = useState<EditorView | null>(null);
  // Selected lines can go to an agent when their file has a path in the
  // project: not transcripts, files elsewhere, or names a reference cannot carry.
  const treeRoot = useFilesStore((s) => s.root);
  const activeWorkspace = useWorkbenchSession((s) => s.active?.workspacePath) ?? treeRoot;
  const referencePath = entry?.session ? null : workspaceRelativePrefix(activeWorkspace, path);
  const canPass = isActiveTab && viewMode === "edit" && referencePath !== null && isTextReferencePath(referencePath);
  const selection = useEditorSelectionBox(editorView, canPass);
  // A new sheet, or one just saved: the caret is in it.
  const caret = entry?.caret;
  useEffect(() => {
    if (caret === undefined || !isActiveTab || !editorView?.dom.isConnected) return;
    editorView.dispatch({ selection: { anchor: Math.min(caret, editorView.state.doc.length) } });
    editorView.focus();
    useFilesStore.setState((s) => s.fileStates[path]
      ? { fileStates: { ...s.fileStates, [path]: { ...s.fileStates[path], caret: undefined } } }
      : s);
  }, [caret, isActiveTab, editorView, path]);
  const lineLocation = useFilesStore((s) => s.lineLocation?.path === path ? s.lineLocation : null);

  useEffect(() => {
    if (!isActiveTab || !lineLocation) return;
    if (viewMode !== "edit") {
      onViewModeChange("edit");
      return;
    }
    if (!editorView?.dom.isConnected) return;
    const { doc } = editorView.state;
    const first = doc.line(Math.min(lineLocation.from, doc.lines));
    const last = doc.line(Math.min(lineLocation.to, doc.lines));
    editorView.dispatch({
      selection: { anchor: first.from, head: last.to },
      scrollIntoView: true,
    });
    useFilesStore.setState((s) => s.lineLocation === lineLocation ? { lineLocation: null } : s);
  }, [editorView, isActiveTab, lineLocation, onViewModeChange, viewMode]);

  const selected = () => (editorRef.current ? selectedLines(editorRef.current.state) : null);
  const [editorSearchOpen, setEditorSearchOpen] = useState(false);
  const [editorSearchReplace, setEditorSearchReplace] = useState(false);
  const [editorSearchFocus, setEditorSearchFocus] = useState<EditorSearchFocusRequest>({
    target: "find",
    token: 0,
  });
  const editorSearchOpenRef = useRef(false);
  const editorSearchNavigateRef = useRef<((direction: EditorSearchDirection) => void) | null>(null);
  const readOnlyRef = useRef(readOnly);
  useEffect(() => {
    readOnlyRef.current = readOnly;
  });

  const openEditorSearch = useCallback((view: EditorView, replace: boolean) => {
    if (replace && readOnlyRef.current) return;
    // Opening the CodeMirror panel state also enables cm-searchMatch
    // highlighting; the panel element itself is the hidden span.
    openSearchPanel(view);
    editorSearchOpenRef.current = true;
    setEditorSearchOpen(true);
    setEditorSearchReplace(replace);
    setEditorSearchFocus((current) => ({
      target: replace ? "replace" : "find",
      token: current.token + 1,
    }));
  }, []);

  const closeEditorSearchInternal = useCallback((focusEditor: boolean) => {
    if (!editorSearchOpenRef.current) return false;
    editorSearchOpenRef.current = false;
    setEditorSearchOpen(false);
    setEditorSearchReplace(false);
    const view = editorRef.current;
    if (view?.dom.isConnected) {
      closeSearchPanel(view);
      // Clear the query and collapse a single selection to its head like dbx
      // does, so the match highlight does not outlive the dismissed search.
      // Cursors from "select all matches" are kept: closing the card first
      // and then typing is how they get edited.
      clearEditorSearchQuery(view);
      const { selection } = view.state;
      if (selection.ranges.length === 1) {
        view.dispatch({ selection: EditorSelection.single(selection.main.head) });
      }
      // Switching tabs must not pull focus into the now-hidden editor.
      if (focusEditor) view.focus();
    }
    return true;
  }, []);
  const closeEditorSearch = useCallback(
    () => closeEditorSearchInternal(true),
    [closeEditorSearchInternal],
  );
  const dismissEditorSearch = useCallback(
    () => closeEditorSearchInternal(false),
    [closeEditorSearchInternal],
  );

  // The find card belongs to the active editor. Close it when another tab
  // becomes active, before the old SurfaceItem turns invisible: its expanded
  // replace row is a Collapsible, and content kept mounted there used to stay
  // painted over the newly active file.
  useLayoutEffect(() => {
    if (isActiveTab) return;
    dismissEditorSearch();
    // The preview find bar belongs to this tab too; do not bring it back
    // when the tab is activated again.
    setPreviewSearchOpen(false);
  }, [isActiveTab, dismissEditorSearch]);

  // F3 / Mod-G: step through the card (keeps its counter current), or open it
  // when it is closed.
  const stepEditorSearch = useCallback(
    (view: EditorView, direction: EditorSearchDirection) => {
      if (!editorSearchOpenRef.current) {
        openEditorSearch(view, false);
        return true;
      }
      editorSearchNavigateRef.current?.(direction);
      return true;
    },
    [openEditorSearch],
  );

  // Stable source for the CodeMirror keymap, which is built once but must
  // always call the latest callbacks.
  const searchActionsRef = useRef<EditorSearchKeymapActions>({
    openFind: (view) => {
      openEditorSearch(view, false);
      return true;
    },
    openReplace: (view) => {
      // Consume the shortcut in read-only files without offering mutation.
      if (readOnlyRef.current) return true;
      openEditorSearch(view, true);
      return true;
    },
    findNext: (view) => stepEditorSearch(view, "next"),
    findPrevious: (view) => stepEditorSearch(view, "prev"),
    close: () => closeEditorSearch(),
  });
  const searchExtensions = useMemo(
    () => createEditorSearchExtensions(searchActionsRef, IS_MAC),
    [],
  );
  const extensions = useMemo(
    () => [
      CM_LINE_SELECTION,
      ...langExt,
      ...searchExtensions,
      ...(wordWrap ? [EditorView.lineWrapping] : []),
    ],
    [langExt, wordWrap, searchExtensions],
  );
  const dirty = !readOnly && draft !== savedText;

  const handleViewModeChange = useCallback((mode: EditorViewMode) => {
    setPreviewSearchOpen(false);
    // Close before the CodeMirror view unmounts, otherwise the open-panel
    // state and match highlights would be dropped without a teardown.
    closeEditorSearch();
    onViewModeChange(mode);
  }, [closeEditorSearch, onViewModeChange]);

  // Refresh follows §4.1 spinner → check mark: an iframe remount has no completion event to await, so the check = the
  // reload command has been issued.
  const reloadPreview = useActionFeedback({ spin: true });
  const handleReloadPreview = () => {
    void reloadPreview.start(() => {
      setPreviewReloadKey((key) => key + 1);
      return Promise.resolve();
    });
  };

  // Resolve a CodeMirror grammar from the file extension (lazy-loaded).
  useEffect(() => {
    let cancelled = false;
    setLangExt([]);
    const desc = LanguageDescription.matchFilename(languages, kindName);
    if (!desc) return;
    void desc.load().then((ext) => {
      if (!cancelled) setLangExt([ext]);
    });
    return () => {
      cancelled = true;
    };
  }, [kindName]);

  const save = useCallback(async (overwrite = false) => {
    setSaving(true);
    setSaveError(null);
    setChangedOnDisk(false);
    try {
      // The tab goes on as the file's, in a new editor: the caret stays where it is.
      if (sheet) await saveFile(path, draft, overwrite, () => editorRef.current?.state.selection.main.head);
      else await saveFile(path, draft, overwrite);
    } catch (e) {
      if (e instanceof FileChangedOnDisk) return setChangedOnDisk(true);
      const message = errorText(e);
      setSaveError(
        (() => {
          const match = /^file_encoding_unrepresentable:(\d+):(.*)$/.exec(message);
          if (match) {
            const codePoint = match[2].codePointAt(0)?.toString(16).toUpperCase().padStart(4, "0") ?? "?";
            return t("files.encodingCannotRepresent", { line: match[1], character: match[2], codePoint });
          }
          return message.includes("file_encoding_unrepresentable")
            ? t("files.encodingCannotRepresentGeneric")
            : message;
        })(),
      );
    } finally {
      setSaving(false);
    }
  }, [path, draft, saveFile, sheet]);

  // Cmd/Ctrl+S saves from anywhere while this editor is mounted. The listener
  // subscribes once; refs keep it reading the latest save/canSave/saving so it
  // isn't re-attached on every keystroke. The refs sync after commit; the
  // only reader is the keydown handler, which always fires post-commit.
  const saveRef = useRef(save);
  // An empty sheet can be saved too: it makes an empty file.
  const canSave = dirty || sheet;
  const canSaveRef = useRef(canSave);
  const savingRef = useRef(saving);
  const activeRef = useRef(isActiveTab);
  useEffect(() => {
    saveRef.current = save;
    canSaveRef.current = canSave;
    savingRef.current = saving;
    activeRef.current = isActiveTab;
  });
  // Settings › General: save by itself shortly after the last keystroke. Not
  // the file of a conversation or a blank sheet, and never over a file that changed on disk
  // meanwhile (an agent may be writing it): that choice stays with the user.
  const { autoSaveFiles } = useUiPrefs();
  const autoSave = autoSaveFiles && dirty && !saving && !underGlass && !entry?.session && !sheet;
  const triedRef = useRef<string | null>(null);
  useEffect(() => {
    // One try per text: a failure must not repeat every second.
    if (!autoSave || triedRef.current === draft) return;
    let live = true;
    const timer = setTimeout(() => {
      void ipc
        .readFile(path, content.encoding ?? undefined)
        .then((disk) => {
          if (!live) return;
          triedRef.current = draft;
          if (sameText(disk.text ?? "", savedText)) return saveRef.current();
          setSaveError(t("files.autoSaveStopped"));
        })
        .catch((e: unknown) => {
          if (!live) return;
          triedRef.current = draft;
          setSaveError(errorText(e));
        });
    }, AUTO_SAVE_DELAY_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [autoSave, draft, savedText, path, content.encoding, t]);
  // Save key lives in the shortcut runtime (default ⌘S, configurable in
  // Settings → Shortcuts). Refs keep the handler reading the latest
  // save/canSave/saving so it isn't re-registered on every keystroke.
  useEffect(() => {
    if (readOnly) return;
    return registerShortcutHandler("saveFile", () => {
      if (!activeRef.current) return;
      if (canSaveRef.current && !savingRef.current) void saveRef.current();
    });
  }, [readOnly]);

  if (content.kind === "image") {
    return <ImageFileView name={name} dataUrl={content.dataUrl} header={header?.(null)} />;
  }

  if (content.kind === "pdf") {
    return (
      <Suspense fallback={<>{header?.(null)}<CenteredSpinner /></>}>
        <PdfView path={path} reference={referencePath ?? path} name={name} header={header?.(null)} active={isActiveTab} />
      </Suspense>
    );
  }

  if (content.kind === "binary") {
    return <BinaryFileView name={name} header={header?.(null)} />;
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {header ? header({
        dirty,
        saving,
        save: () => void save(),
        preview: canPreview
          ? { on: viewMode === "preview", toggle: () => handleViewModeChange(viewMode === "preview" ? "edit" : "preview") }
          : null,
      }) : <FileEditorHeader
        path={entry?.sourcePath ?? path}
        name={name}
        encoding={content.encoding ?? "utf-8"}
        decodeError={content.decodeError === true}
        truncated={content.truncated}
        encodingChangeDisabled={dirty || content.readOnly === true || content.truncated || sheet || Boolean(entry?.session)}
        onEncodingChange={(encoding) => void reloadFile(path, encoding)}
        dirty={dirty}
        canSave={canSave}
        readOnly={readOnly}
        canPreview={canPreview}
        isMarkdown={isMarkdown}
        isHtml={isHtml}
        viewMode={viewMode}
        onViewModeChange={handleViewModeChange}
        reloadFeedback={reloadPreview.feedback}
        onReloadPreview={handleReloadPreview}
        saving={saving}
        onSave={() => save()}
        searchOpen={previewSearchOpen}
        onToggleSearch={() => setPreviewSearchOpen((open) => !open)}
        wordWrap={wordWrap}
        onToggleWordWrap={onToggleWordWrap}
      />}
      {header && (content.truncated || content.decodeError) && (
        <p className="shrink-0 px-4 pb-2 text-[12.5px] text-muted-foreground">
          {t(content.decodeError ? "files.encodingDecodeError" : "files.fileTruncated")}
        </p>
      )}
      {changedOnDisk && (
        <div role="alert" className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-border-button-default px-3 py-1.5 text-caption-1-regular text-text-primary">
          <span className="min-w-40 flex-1">{t("files.changedOnDisk")}</span>
          <Button variant="secondary" size="small" onClick={() => void reloadFile(path)}>{t("files.changedReload")}</Button>
          <Button variant="secondary" size="small" disabled={saving} onClick={() => void save(true)}>{t("files.changedOverwrite")}</Button>
        </div>
      )}
      {entry?.notKept && (
        <p role="status" className="shrink-0 border-b border-border-button-default px-3 py-1.5 text-caption-1-regular text-text-secondary">
          {t("files.sheetNotKept")}
        </p>
      )}
      {saveError && (
        <p className="shrink-0 break-all border-b border-border-button-default px-3 py-1.5 text-caption-1-regular text-text-error-primary">
          {saveError}
        </p>
      )}
      {canPreview && viewMode === "preview" ? (
        isMarkdown ? (
          <MarkdownPreview
            path={path}
            draft={draft}
            active={isActiveTab}
            searchOpen={previewSearchOpen}
            onSearchOpenChange={setPreviewSearchOpen}
            bindSearchShortcut={isActiveTab}
          />
        ) : (
          <HtmlPreview
            path={path}
            name={name}
            reloadKey={previewReloadKey}
            active={isActiveTab}
          />
        )
      ) : (
        <div className="relative flex min-h-0 min-w-0 flex-1">
          <CodeMirror
            className={cx(
              "min-h-0 flex-1 overflow-hidden [&_.cm-editor]:h-full",
              // On glass the editor has no ground of its own.
              header && "[&_.cm-editor]:bg-transparent! [&_.cm-gutters]:border-transparent! [&_.cm-gutters]:bg-transparent!",
            )}
            height="100%"
            value={draft}
            onCreateEditor={(view) => {
              editorRef.current = view;
              setEditorView(view);
            }}
            onUpdate={selection.onUpdate}
            onChange={editDraft}
            extensions={extensions}
            theme={dark ? "dark" : "light"}
            readOnly={readOnly || (entry?.session !== undefined && saving)}
            basicSetup={CM_BASIC_SETUP}
          />
          <EditorSearchPanel
            view={editorView}
            open={editorSearchOpen}
            showReplace={editorSearchReplace}
            readOnly={readOnly}
            isMac={IS_MAC}
            focusRequest={editorSearchFocus}
            documentText={draft}
            onShowReplaceChange={setEditorSearchReplace}
            onClose={closeEditorSearch}
            navigateRef={editorSearchNavigateRef}
          />
          <SelectionBar
            at={selection.box}
            text={() => selected()?.text ?? ""}
            item={() => {
              const lines = selected();
              return lines && referencePath ? linesItem(referencePath, lines.from, lines.to, lines.text) : null;
            }}
            onDone={selection.clear}
          />
        </div>
      )}
    </div>
  );
}

export default EditorPane;
