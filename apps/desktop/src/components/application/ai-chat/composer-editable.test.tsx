import { act, createRef, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@thock/i18n";
import { ipc } from "@thock/ipc";
import { ComposerEditable } from "@thock/chat/components/application/ai-chat/composer-editable";

vi.mock("@thock/ipc/transport", () => ({ isWeb: false }));
vi.mock("@thock/ipc", () => ({ ipc: { clipboardFileSnapshot: vi.fn(async () => ({ paths: [] })), clipboardPastePaths: vi.fn(async () => []) } }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Fresh field props per test; `Date.now` and callbacks are per-test spies. */
function makeProps(): ComponentProps<typeof ComposerEditable> {
  return {
    editableRef: createRef<HTMLDivElement>(),
    sendShortcut: "enter",
    mentionOpen: false,
    slashOpen: false,
    botOpen: false,
    promptOpen: false,
    completionSuffix: "",
    acceptCompletion: vi.fn(),
    setEditableText: vi.fn(),
    handleHistoryKeyDown: vi.fn(() => false),
    resetHistoryNavigation: vi.fn(),
    mentionMenuRef: { current: null },
    slashMenuRef: { current: null },
    botMenuRef: { current: null },
    promptMenuRef: { current: null },
    isComposingRef: { current: false },
    setIsComposing: vi.fn(),
    emitChange: vi.fn(),
    syncTags: vi.fn(),
    updateTriggers: vi.fn(),
    disabled: false,
    onSubmit: vi.fn(),
    onPasteImages: vi.fn(),
    onPastePaths: vi.fn(),
    manualHeightPx: null,
  };
}

describe("ComposerEditable IME Enter", () => {
  let container: HTMLDivElement;
  let root: Root;
  let editable: HTMLDivElement;
  let props: ComponentProps<typeof ComposerEditable>;

  beforeEach(async () => {
    vi.spyOn(Date, "now").mockReturnValue(1000);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    props = makeProps();
    await render();
    editable.textContent = "中文😀";
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  async function render() {
    await act(async () => root.render(<ComposerEditable {...props} />));
    editable = props.editableRef.current!;
  }

  async function compose(type: "compositionstart" | "compositionend") {
    await act(async () => {
      editable.dispatchEvent(new CompositionEvent(type, { bubbles: true, data: "中文😀" }));
    });
  }

  async function enter(options: KeyboardEventInit = {}) {
    const event = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "Enter",
      keyCode: 13,
      ...options,
    });
    await act(async () => {
      editable.dispatchEvent(event);
    });
    return event;
  }

  it.each([0, 20, 99, 100])("a standalone Enter %dms after composition ends sends immediately", async (delay) => {
    await compose("compositionstart");
    await compose("compositionend");
    vi.mocked(Date.now).mockReturnValue(1000 + delay);
    expect((await enter()).defaultPrevented).toBe(true);
    expect(props.onSubmit).toHaveBeenCalledExactlyOnceWith("中文😀");
  });

  it("a WebKit candidate-confirm Enter keeps the IME default and does not send; the next standalone Enter sends", async () => {
    await compose("compositionstart");
    await compose("compositionend");
    expect((await enter({ keyCode: 229 })).defaultPrevented).toBe(false);
    expect(props.onSubmit).not.toHaveBeenCalled();
    expect((await enter()).defaultPrevented).toBe(true);
    expect(props.onSubmit).toHaveBeenCalledExactlyOnceWith("中文😀");
  });

  it("the confirm key during composition is handled by the IME", async () => {
    await compose("compositionstart");
    expect((await enter({ isComposing: true, keyCode: 229 })).defaultPrevented).toBe(false);
    expect((await enter()).defaultPrevented).toBe(false);
    expect(props.onSubmit).not.toHaveBeenCalled();
    expect(props.handleHistoryKeyDown).not.toHaveBeenCalled();
  });

  it("the native isComposing flag also blocks sending and history recall", async () => {
    expect((await enter({ isComposing: true })).defaultPrevented).toBe(false);
    expect(props.onSubmit).not.toHaveBeenCalled();
    expect(props.handleHistoryKeyDown).not.toHaveBeenCalled();
  });

  it.each([
    ["mentionOpen", "mentionMenuRef"],
    ["slashOpen", "slashMenuRef"],
    ["botOpen", "botMenuRef"],
    ["promptOpen", "promptMenuRef"],
  ] as const)("%s menu does not take over candidate confirmation; a standalone Enter is still handled by the menu", async (openKey, refKey) => {
    const handleKey = vi.fn(() => true);
    props[openKey] = true;
    props[refKey].current = { handleKey };
    await render();
    await compose("compositionstart");
    await compose("compositionend");
    expect((await enter({ keyCode: 229 })).defaultPrevented).toBe(false);
    expect(handleKey).not.toHaveBeenCalled();
    expect((await enter()).defaultPrevented).toBe(true);
    expect(handleKey).toHaveBeenCalledExactlyOnceWith("Enter");
    expect(props.onSubmit).not.toHaveBeenCalled();
  });

  it("a plain English Enter still sends", async () => {
    editable.textContent = "hello";
    expect((await enter()).defaultPrevented).toBe(true);
    expect(props.onSubmit).toHaveBeenCalledExactlyOnceWith("hello");
  });

  it("Shift+Enter after composition still inserts a newline", async () => {
    await compose("compositionend");
    expect((await enter({ shiftKey: true })).defaultPrevented).toBe(false);
    expect(props.onSubmit).not.toHaveBeenCalled();
  });

  it.each(["metaKey", "ctrlKey"])("in cmdEnter mode, %s+Enter after composition sends immediately", async (modifier) => {
    props.sendShortcut = "cmdEnter";
    await render();
    await compose("compositionend");
    expect((await enter()).defaultPrevented).toBe(false);
    expect(props.onSubmit).not.toHaveBeenCalled();
    expect((await enter({ [modifier]: true })).defaultPrevented).toBe(true);
    expect(props.onSubmit).toHaveBeenCalledExactlyOnceWith("中文😀");
  });

  it("when disabled, does not send nor insert a stray newline", async () => {
    props.disabled = true;
    await render();
    await compose("compositionend");
    expect((await enter()).defaultPrevented).toBe(true);
    expect(props.onSubmit).not.toHaveBeenCalled();
  });
});

describe("ComposerEditable pasting files", () => {
  let container: HTMLDivElement;
  let root: Root;
  let editable: HTMLDivElement;
  let props: ComponentProps<typeof ComposerEditable>;
  const clipboardFileSnapshot = vi.mocked(ipc.clipboardFileSnapshot);

  beforeEach(async () => {
    clipboardFileSnapshot.mockReset();
    clipboardFileSnapshot.mockResolvedValue({ paths: [], changeCount: null });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    props = makeProps();
    await act(async () => root.render(<ComposerEditable {...props} />));
    editable = props.editableRef.current!;
    editable.textContent = "draft😀";
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  /** ClipboardEvent.clipboardData has no jsdom constructor support. */
  async function paste(data: {
    items?: { kind: string; type: string; file?: File }[];
    text?: string;
    uriList?: string;
  }) {
    const event = new Event("paste", { bubbles: true, cancelable: true });
    const items = (data.items ?? []).map((item) => ({
      kind: item.kind,
      type: item.type,
      getAsFile: () => item.file ?? null,
    }));
    Object.defineProperty(event, "clipboardData", {
      value: {
        items,
        getData: (type: string) =>
          type === "text/plain"
            ? (data.text ?? "")
            : type === "text/uri-list"
              ? (data.uriList ?? "")
              : "",
      },
    });
    await act(async () => {
      editable.dispatchEvent(event);
    });
    // Flush the clipboard probe's promise chain.
    await act(async () => {});
  }

  it("files copied in Finder: paths go to the host, no file names inserted into the text", async () => {
    clipboardFileSnapshot.mockResolvedValue({ paths: ["/tmp/notes.md", "/tmp/pic.png"], changeCount: 7 });
    await paste({});
    expect(clipboardFileSnapshot).toHaveBeenCalledTimes(1);
    expect(props.onPastePaths).toHaveBeenCalledWith(["/tmp/notes.md", "/tmp/pic.png"]);
    expect(props.onPasteImages).not.toHaveBeenCalled();
    expect(editable.textContent).toBe("draft😀");
  });

  it("falls back to uri-list when the clipboard exposes it", async () => {
    await paste({ uriList: "file:///tmp/a%20b.md\nhttps://example.com/x" });
    expect(props.onPastePaths).toHaveBeenCalledWith(["/tmp/a b.md"]);
  });

  it("does not reference stale uri-list paths when the native clipboard read fails", async () => {
    clipboardFileSnapshot.mockRejectedValue(new Error("clipboard is occupied"));
    const stale = new File(["old"], "old.md", { type: "text/plain" });

    await paste({
      items: [{ kind: "file", type: "text/plain", file: stale }],
      uriList: "file:///tmp/old.md",
    });

    expect(props.onPastePaths).not.toHaveBeenCalled();
    expect(editable.textContent).toBe("draft😀");
  });

  it("keeps the screenshot when the native read fails but the event carries a screenshot and other files", async () => {
    clipboardFileSnapshot.mockRejectedValue(new Error("clipboard is occupied"));
    const png = new File(["x"], "shot.png", { type: "image/png" });
    const file = new File(["x"], "old.md", { type: "text/plain" });

    await paste({
      items: [
        { kind: "file", type: "image/png", file: png },
        { kind: "file", type: "text/plain", file },
      ],
      uriList: "file:///tmp/old.md",
    });

    expect(props.onPasteImages).toHaveBeenCalledWith([png]);
    expect(props.onPastePaths).not.toHaveBeenCalled();
  });
  it("a non-image file pasted into the input goes through the clipboard probe instead of inserting its name", async () => {
    const md = new File(["x"], "notes.md");
    clipboardFileSnapshot.mockResolvedValue({ paths: ["/tmp/notes.md"], changeCount: 7 });
    await paste({ items: [{ kind: "file", type: "", file: md }], text: "notes.md" });
    expect(props.onPastePaths).toHaveBeenCalledWith(["/tmp/notes.md"]);
    expect(editable.textContent).toBe("draft😀");
  });

  it("asks the host for an image the event does not show (WebKitGTK)", async () => {
    vi.mocked(ipc.clipboardPastePaths).mockResolvedValueOnce(["/home/ada/.kitsubi/pasted-images/paste-1.png"]);
    await paste({});
    expect(props.onPastePaths).toHaveBeenCalledExactlyOnceWith(["/home/ada/.kitsubi/pasted-images/paste-1.png"]);
    expect(editable.textContent).toBe("draft😀");
  });

  it("screenshot bytes still go through the image attachment pipeline without reading the system clipboard", async () => {
    const png = new File(["x"], "shot.png", { type: "image/png" });
    await paste({ items: [{ kind: "file", type: "image/png", file: png }] });
    expect(props.onPasteImages).toHaveBeenCalledWith([png]);
    expect(props.onPastePaths).not.toHaveBeenCalled();
    expect(clipboardFileSnapshot).not.toHaveBeenCalled();
  });

  it("plain text is still inserted as plain text", async () => {
    await paste({ text: "hello" });
    expect(editable.textContent).toBe("draft😀hello");
    expect(clipboardFileSnapshot).not.toHaveBeenCalled();
    expect(props.onPastePaths).not.toHaveBeenCalled();
  });
});

describe("ComposerEditable Esc stops the running turn", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  async function pressEsc(props: ComponentProps<typeof ComposerEditable>) {
    await act(async () => root.render(<ComposerEditable {...props} />));
    const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Escape" });
    await act(async () => {
      props.editableRef.current!.dispatchEvent(event);
    });
    return event;
  }

  it("calls onStop while a turn streams", async () => {
    const onStop = vi.fn();
    const event = await pressEsc({ ...makeProps(), onStop });
    expect(onStop).toHaveBeenCalledOnce();
    expect(event.defaultPrevented).toBe(true);
  });

  it("leaves Esc alone when nothing is running", async () => {
    const event = await pressEsc(makeProps());
    expect(event.defaultPrevented).toBe(false);
  });

  it("an open picker takes Esc first and the turn keeps running", async () => {
    const onStop = vi.fn();
    const handleKey = vi.fn(() => true);
    const props = {
      ...makeProps(),
      onStop,
      slashOpen: true,
      slashMenuRef: { current: { handleKey } as never },
    };
    await pressEsc(props);
    expect(handleKey).toHaveBeenCalledWith("Escape");
    expect(onStop).not.toHaveBeenCalled();
  });
});
