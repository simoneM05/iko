import { MemoryRouter } from "react-router-dom";
import { act, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Composer, type ComposerInputHandle } from "@thock/chat/components/application/ai-chat/ai-chat-composer";
import { extractText } from "@thock/chat/components/application/ai-chat/file-tags";
import { EditorPane } from "@thock/files/features/files/EditorPane";
import { useFilesStore } from "@thock/files/features/files/store";
import type { EngineEventPayload } from "@thock/ipc/events";
import type { FileContent, Message, SessionMeta } from "@thock/ipc";
import i18n from "@thock/i18n";
import { sessionKey, useChatStore } from "@thock/chat/features/chat/store";
import { EMPTY_SESSION } from "@thock/chat/features/chat/store/stream";
import { MessageRow } from "@thock/chat/features/chat/components/MessageTimeline";
import { useComposerActions } from "@thock/chat/features/chat/components/use-composer-actions";
import { deliver } from "@thock/chat/features/chat/handoff/deliver";
import { attachmentLabels, attachmentRefs } from "@thock/chat/features/chat/attachment-refs";
import { EMPTY_ATTACHMENTS } from "@thock/chat/features/chat/store/attachments";
import { closeHandoff, useHandoff } from "@thock/workbench/handoff";

const transport = vi.hoisted(() => ({
  deliver: null as ((events: EngineEventPayload[]) => void) | null,
  readFile: vi.fn(),
  sendMessage: vi.fn(),
  loadSessionPage: vi.fn(),
}));

vi.mock("@thock/ipc", () => ({
  ipc: {
    ...transport,
    listWorkspaces: vi.fn(async () => []),
    listPendingPlanReviews: vi.fn(async () => []),
    listSessions: vi.fn(async () => []),
    listArchivedSessions: vi.fn(async () => []),
    listEngines: vi.fn(async () => []),
    listPlanReviews: vi.fn(async () => []),
    rememberSessionModel: vi.fn(async () => {}),
    getAppSettings: vi.fn(async () => ({})),
    updateAppSettings: vi.fn(async () => {}),
    rescanSessions: vi.fn(async () => {}),
  },
}));

vi.mock("@thock/ipc/events", () => ({
  listenEngineEvents: vi.fn(async (deliver: typeof transport.deliver) => {
    transport.deliver = deliver;
    return () => {};
  }),
  listenSessionsChanged: vi.fn(async () => () => {}),
}));

const A = { engine: "claude", sessionId: "reference-a", workspacePath: "/repo" };
const B = { ...A, sessionId: "reference-b", workspacePath: "/repo-other" };
const keyOf = (tab: typeof A) => sessionKey(tab.engine, tab.sessionId, tab.workspacePath);
const KEY_A = keyOf(A);
const KEY_B = keyOf(B);
const FILE = "/repo/源 文件.md";
const HEADER = "./源 文件.md#L2-L3";
const QUOTE = `${HEADER}\n>   中文🙂\n>     unsaved\n> `;
/** What the agent reads of a passed selection, and how the message cites it. */
const PASSED = "源 文件.md:2-3\n\n  中文🙂\n    unsaved\n";
const CHIP = "[源 文件.md:2-3]";
const noop = () => {};
const file = (text: string): FileContent => ({ kind: "text", text, dataUrl: null, truncated: false });

function Fixture() {
  const active = useChatStore((s) => s.active)!;
  const key = sessionKey(active.engine, active.sessionId, active.workspacePath);
  const draft = useChatStore((s) => s.drafts[key] ?? "");
  const session = useChatStore((s) => s.bySession[key]);
  // Open editors stay mounted behind the chat, as in ChatCenterPane.
  const openFiles = useFilesStore((s) => s.openFiles);
  const inputRef = useRef<ComposerInputHandle>(null);
  const streaming = session?.streaming ?? false;
  const { images, texts = [], files = [] } = useChatStore((s) => s.composerAttachments[key] ?? EMPTY_ATTACHMENTS);
  const actions = useComposerActions({
    active, sessionKey: key, streaming, images, texts,
    refs: attachmentRefs({ images, texts, files }, attachmentLabels(i18n.t)),
    clearImages: () => useChatStore.getState().setComposerAttachments(key, EMPTY_ATTACHMENTS),
    importImageFiles: noop, supportsImages: false, composerInputRef: inputRef,
  });
  return <>
    {openFiles.map((path) => <EditorPane key={path} path={path} />)}
    <Composer inputRef={inputRef} value={draft} onValueChange={actions.handleDraftChange}
      onSubmit={actions.submit} streaming={streaming} />
    {session?.messages.map((message) => (
      <MessageRow key={message.seq} message={message} workspacePath={active.workspacePath} turnFinal />
    ))}
  </>;
}

describe("#1521 text reference acceptance", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeAll(async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    await i18n.changeLanguage("it");
    await useChatStore.getState().init();
  });

  beforeEach(async () => {
    vi.clearAllMocks();
    Object.defineProperty(Range.prototype, "getClientRects", { configurable: true, value: () => [] });
    Object.defineProperty(Range.prototype, "getBoundingClientRect", { configurable: true, value: () => new DOMRect() });
    transport.readFile.mockReset().mockResolvedValue(file("top\n  中文🙂\n    saved\nbottom"));
    transport.sendMessage.mockReset().mockImplementation(async ({ runId }) => ({ runId, sessionId: null }));
    transport.loadSessionPage.mockReset().mockResolvedValue({ messages: [], nextBefore: null, subagentHistory: [] });
    useChatStore.setState({
      active: A, openTabs: [A, B], drafts: { [KEY_A]: "first draft", [KEY_B]: "second draft" },
      bySession: { [KEY_A]: { ...EMPTY_SESSION }, [KEY_B]: { ...EMPTY_SESSION } },
      composerAttachments: {}, streamingByKey: {}, models: { claude: "claude-sonnet-4" },
    });
    useFilesStore.setState({ openFiles: [], fileStates: {}, activeFilePath: null, lineLocation: null, drafts: {}, dirtyPaths: {}, glassFile: null });
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => root.render(<MemoryRouter><Fixture /></MemoryRouter>));
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    closeHandoff();
    vi.restoreAllMocks();
  });

  const button = (label: string) => Array.from(container.querySelectorAll("button"))
    .find((element) => element.textContent === label || element.getAttribute("aria-label") === label);
  const passButton = () => [...document.querySelectorAll<HTMLButtonElement>('[role="toolbar"] button')]
    .find((element) => element.textContent === i18n.t("handoff.pass"));
  /** The bar is placed in the next frame, when the editor can be measured. */
  const nextFrame = () => act(async () => void await new Promise((resolve) => requestAnimationFrame(resolve)));
  const box = () => container.querySelector<HTMLElement>("[data-placeholder]")!;
  const editor = () => EditorView.findFromDOM(container.querySelector<HTMLElement>(".cm-editor")!)!;
  const selectedText = () => {
    const { state } = editor();
    return state.sliceDoc(state.selection.main.from, state.selection.main.to);
  };

  async function selectLines() {
    const view = editor();
    await act(async () => view.dispatch({
      selection: { anchor: view.state.doc.line(4).from, head: view.state.doc.line(2).from },
      userEvent: "select.pointer",
    }));
    await nextFrame();
  }

  /** Selects two lines, one with unsaved text, and gives them to A. */
  async function pass() {
    await act(async () => useFilesStore.getState().openFile(FILE));
    await act(async () => button(i18n.t("files.editMode"))?.click());
    const view = editor();
    const third = view.state.doc.line(3);
    await act(async () => view.dispatch({ changes: { from: third.from + 4, to: third.to, insert: "unsaved" } }));
    expect(passButton()).toBeUndefined();
    await selectLines();
    expect(selectedText()).toBe("  中文🙂\n    unsaved\n");
    await act(async () => passButton()!.click());
    const { item } = useHandoff.getState().request!;
    expect(item).toEqual({ kind: "text", name: "源 文件.md:2-3", text: PASSED });
    // Nothing is written until a conversation is chosen.
    expect(useChatStore.getState().drafts[KEY_A]).toBe("first draft");
    await act(async () => {
      deliver(KEY_A, item);
      closeHandoff();
    });
    expect(extractText(box())).toContain(`first draft ${CHIP}`);
  }

  async function send() {
    await act(async () => box().dispatchEvent(new KeyboardEvent("keydown", {
      key: "Enter", bubbles: true, cancelable: true,
    })));
  }

  it("passes the unsaved reverse selection, isolates drafts and allows editing after switching back", async () => {
    await pass();
    await act(async () => useChatStore.setState({ active: B }));
    expect(extractText(box())).toBe("second draft");
    // The file is in another project than this conversation.
    await selectLines();
    expect(passButton()).toBeUndefined();
    await act(async () => useChatStore.setState({ active: A }));
    expect(extractText(box())).toContain(CHIP);
    await act(async () => {
      box().append(document.createTextNode("revision"));
      box().dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(useChatStore.getState().drafts[KEY_A]).toContain("revision");
    expect(useChatStore.getState().drafts[KEY_B]).toBe("second draft");
  });

  it("sends the passed lines through the composer and IPC", async () => {
    await pass();
    await send();
    expect(transport.sendMessage).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ sessionId: A.sessionId, workspacePath: A.workspacePath }),
    );
    const { prompt } = transport.sendMessage.mock.calls[0][0];
    expect(prompt).toContain(`first draft ${CHIP}`);
    expect(prompt).toContain(PASSED);
  });

  it("drains the queued lines once to their original session after editing and switching away", async () => {
    await pass();
    await act(async () => useChatStore.setState((s) => ({
      bySession: { ...s.bySession, [KEY_A]: { ...s.bySession[KEY_A], streaming: true } },
    })));
    await send();
    expect(transport.sendMessage).not.toHaveBeenCalled();
    const [queued, ...others] = useChatStore.getState().bySession[KEY_A].queue.map(({ text }) => text);
    expect(others).toEqual([]);
    expect(queued).toContain(PASSED);
    await act(async () => {
      const view = editor();
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: "changed" } });
      useChatStore.setState({ active: B });
    });
    const done: EngineEventPayload = {
      runId: "previous-reference-run", engine: A.engine, sessionId: A.sessionId,
      seq: 9, kind: "done", data: { usage: null },
    };
    await act(async () => {
      transport.deliver!([done]);
      transport.deliver!([done]);
    });
    expect(transport.sendMessage).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ sessionId: A.sessionId, workspacePath: A.workspacePath, prompt: queued }),
    );
    expect(useChatStore.getState().bySession[KEY_A].queue).toHaveLength(0);
    expect(extractText(box())).toBe("second draft");
  });

  async function loadHistory(text: string) {
    const message: Message = { seq: 1, role: "user", text, ts: null };
    transport.loadSessionPage.mockResolvedValue({ messages: [message], nextBefore: null, subagentHistory: [] });
    await act(async () => useChatStore.getState().reloadSession(A as SessionMeta));
    expect(transport.loadSessionPage).toHaveBeenCalled();
  }

  it.each(["closed", "open editor", "preview", "shortened"])("locates reloaded history in a %s file", async (scenario) => {
    await loadHistory(QUOTE);
    transport.readFile.mockResolvedValue(file(scenario === "shortened" ? "only remaining line" : "top\nnew two\nnew three\nlast"));
    if (scenario === "preview" || scenario === "open editor") {
      await act(async () => useFilesStore.getState().openFile(FILE));
      expect(container.querySelector(".cm-editor")).toBeNull();
      if (scenario === "open editor") {
        await act(async () => button(i18n.t("files.editMode"))!.click());
        expect(selectedText()).toBe("");
      }
    }
    if (scenario === "closed") {
      let finishRead!: (content: FileContent) => void;
      transport.readFile.mockReturnValueOnce(new Promise<FileContent>((resolve) => { finishRead = resolve; }));
      await act(async () => button(HEADER)!.click());
      expect(useFilesStore.getState().fileStates[FILE]?.loading).toBe(true);
      expect(container.querySelector(".cm-editor")).toBeNull();
      await act(async () => finishRead(file("top\nnew two\nnew three\nlast")));
    } else {
      await act(async () => button(HEADER)!.click());
    }
    expect(transport.readFile).toHaveBeenCalledOnce();
    expect(transport.readFile.mock.calls[0][0]).toBe(FILE);
    expect(transport.readFile.mock.calls[0][1]).toBeUndefined();
    expect(useFilesStore.getState().activeFilePath).toBe(FILE);
    expect(selectedText()).toBe(scenario === "shortened" ? "only remaining line" : "new two\nnew three");
    expect(container.textContent).toContain(">     unsaved");
  });

  it("shows the file-load error for a deleted file and retains the historical text", async () => {
    await loadHistory(QUOTE);
    transport.readFile.mockRejectedValue(new Error("ENOENT: deleted"));
    await act(async () => button(HEADER)!.click());
    expect(container.textContent).toContain("ENOENT: deleted");
    expect(container.textContent).toContain(">     unsaved");
    expect(container.querySelector(".cm-editor")).toBeNull();

    transport.readFile.mockResolvedValue(file("top\nrestored two\nrestored three"));
    await act(async () => button(HEADER)!.click());
    expect(selectedText()).toBe("restored two\nrestored three");
    expect(transport.readFile).toHaveBeenCalledTimes(2);
  });

  it("does not expose invalid or escaping historical locations as file actions", async () => {
    const invalid = ["./源 文件.md#L0", "./源 文件.md#L4-L2", "./src/../../secret#L1",
      "./.. /secret#L1", "./源 文件.md#L99999999999999999"];
    await loadHistory(invalid.map((line) => `${line}\n> code`).join("\n\n"));
    for (const line of invalid) {
      expect(container.textContent).toContain(line);
      expect(button(line)).toBeUndefined();
    }
    expect(transport.readFile).not.toHaveBeenCalled();
  });
});
