import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@thock/i18n";
import { ipc } from "@thock/ipc";

import { useComposerImages, type ComposerImages } from "@thock/chat/features/chat/components/use-composer-images";
import type { ComposerInputHandle } from "@thock/chat/components/application/ai-chat/ai-chat-composer";
import { useChatStore } from "@thock/chat/features/chat/store";
import { NO_ATTACHMENT_MOVES, moveComposerState } from "@thock/chat/features/chat/store/attachments";

vi.mock("@thock/ipc", () => ({
  ipc: {
    importAttachments: vi.fn(async (paths: string[]) =>
      paths.map((p) => `/sandbox/${p.split("/").pop()}`),
    ),
    readFile: vi.fn(async () => ({ kind: "other" })),
    savePastedImage: vi.fn(async () => "/sandbox/pasted.png"),
    deleteSession: vi.fn(async () => {}),
    removeWorkspace: vi.fn(async () => {}),
    listWorkspaces: vi.fn(async () => []),
  },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

const KEY = "claude/s-1";

let latest: ComposerImages;

const insertReferences = vi.fn((_tokens: string[]) => true);
const field = { current: { insertReferences } as unknown as ComposerInputHandle | null };

function Harness({ sessionKey = KEY, withField = false }: { sessionKey?: string; withField?: boolean }) {
  latest = useComposerImages(sessionKey, withField ? field : undefined);
  return null;
}

function reset() {
  useChatStore.setState({
    composerAttachments: {},
    composerAttachmentMoves: NO_ATTACHMENT_MOVES,
    workspaces: [],
    openTabs: [],
    active: null,
    drafts: {},
  });
}

describe("useComposerImages.importImageFiles", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(async () => {
    vi.clearAllMocks();
    reset();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(<Harness />);
    });
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    reset();
  });

  it("attaches sandboxed copies of picked images, deduped", async () => {
    await act(async () => {
      latest.importImageFiles(["/tmp/a.png", "/tmp/b.jpg"], true);
    });
    expect(vi.mocked(ipc.importAttachments)).toHaveBeenCalledWith([
      "/tmp/a.png",
      "/tmp/b.jpg",
    ]);
    expect(latest.images).toEqual(["/sandbox/a.png", "/sandbox/b.jpg"]);

    // Picking the same file again must not duplicate the chip.
    await act(async () => {
      latest.importImageFiles(["/tmp/a.png"], true);
    });
    expect(latest.images).toEqual(["/sandbox/a.png", "/sandbox/b.jpg"]);
  });

  it("refuses images for engines without image input, without touching the backend", async () => {
    await act(async () => {
      latest.importImageFiles(["/tmp/a.png"], false);
    });
    expect(latest.images).toEqual([]);
    expect(latest.imageError).toBeTruthy();
    expect(vi.mocked(ipc.importAttachments)).not.toHaveBeenCalled();
  });

  it("deduplicates repeated paths within one import, including thumbnail reads", async () => {
    await act(async () => {
      latest.importImageFiles(["/tmp/a.png", "/tmp/a.png", "/tmp/b.png"], true);
    });
    // The native importer assigns a new UUID to each copy.
    expect(ipc.importAttachments).toHaveBeenCalledWith(["/tmp/a.png", "/tmp/b.png"]);
    expect(latest.images).toEqual(["/sandbox/a.png", "/sandbox/b.png"]);
    expect(vi.mocked(ipc.readFile).mock.calls.map(([path]) => path)).toEqual(latest.images);
  });

  it("surfaces an import failure instead of attaching", async () => {
    vi.mocked(ipc.importAttachments).mockRejectedValueOnce(new Error("boom"));
    await act(async () => {
      latest.importImageFiles(["/tmp/a.png"], true);
    });
    expect(latest.images).toEqual([]);
    expect(latest.imageError).toContain("boom");
  });

  it("keeps attachments under the session key they were added for", async () => {
    await act(async () => {
      latest.importImageFiles(["/tmp/a.png"], true);
    });
    // The state lives in the store, not in the hook's instance: another
    // session reads its own (empty) slice, and this one keeps its chip.
    expect(useChatStore.getState().composerAttachments[KEY]?.images).toEqual([
      "/sandbox/a.png",
    ]);
    await act(async () => {
      root.render(<Harness sessionKey="claude/s-2" />);
    });
    expect(latest.images).toEqual([]);
    await act(async () => {
      root.render(<Harness />);
    });
    expect(latest.images).toEqual(["/sandbox/a.png"]);
  });

  it("does not resurrect a removed attachment when its preview resolves late", async () => {
    let release: (() => void) | null = null;
    vi.mocked(ipc.readFile).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () =>
            resolve({ kind: "image", dataUrl: "data:image/png;base64,AA==" } as never);
        }),
    );
    await act(async () => {
      latest.importImageFiles(["/tmp/a.png"], true);
    });
    const path = "/sandbox/a.png";
    await act(async () => {
      latest.removeImage(path);
    });
    expect(latest.images).toEqual([]);
    await act(async () => {
      release?.();
      await Promise.resolve();
    });
    // An empty slice is stored as absent, so nothing (least of all a preview
    // for the removed path) survives the late resolve.
    expect(useChatStore.getState().composerAttachments[KEY]).toBeUndefined();
  });
});

describe("useComposerImages references", () => {
  let container: HTMLDivElement;
  let root: Root;
  const render = (props: { sessionKey?: string; withField?: boolean }) =>
    act(async () => root.render(<Harness {...props} />));
  const draft = (key = KEY) => useChatStore.getState().drafts[key];

  beforeEach(() => {
    vi.clearAllMocks();
    reset();
    container = document.createElement("div");
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    reset();
  });

  it("cites what is attached at the caret of the field on screen", async () => {
    await render({ withField: true });
    await act(async () => latest.importImageFiles(["/tmp/a.png", "/tmp/b.png"], true));
    const tokens = latest.refs.map((ref) => ref.token);
    expect(new Set(tokens).size).toBe(2);
    expect(insertReferences.mock.calls).toEqual([[tokens]]);
    await act(async () => latest.addFiles(["/ws/src/a b.ts", "/ws/src/a b.ts", "/ws/bad\nname"]));
    expect(insertReferences).toHaveBeenLastCalledWith(['@"/ws/src/a b.ts"']);
    expect(latest.files).toEqual(["/ws/src/a b.ts"]);
  });

  it("joins the draft of a conversation no longer on screen", async () => {
    const upload = Promise.withResolvers<string[]>();
    vi.mocked(ipc.importAttachments).mockReturnValueOnce(upload.promise);
    useChatStore.setState({ drafts: { [KEY]: "look at" } });
    await render({ withField: true });
    act(() => latest.importImageFiles(["/tmp/a.png"], true));
    await render({ withField: true, sessionKey: "claude/s-2" });
    await act(async () => upload.resolve(["/sandbox/a.png"]));
    expect(insertReferences).not.toHaveBeenCalled();
    expect(draft("claude/s-2")).toBeUndefined();
    await render({ withField: true });
    expect(draft()).toBe(`look at ${latest.refs[0].token} `);
  });

  it("removes the references with the attachment, not the other way round", async () => {
    await render({});
    await act(async () => {
      expect(latest.pasteText("x\n".repeat(50))).toBe(true);
    });
    await act(async () => latest.addFiles(["/ws/a.ts"]));
    const [text, file] = latest.refs;
    act(() => useChatStore.getState().setDraft(KEY, `with ${text.token} and ${file.token} twice ${text.token}.`));
    expect(latest.refs).toHaveLength(2);
    await act(async () => latest.removeAttachment(text));
    expect(draft()).toBe(`with and ${file.token} twice.`);
    act(() => useChatStore.getState().setDraft(KEY, "no chips"));
    expect(latest.refs.map((ref) => ref.name)).toEqual(["a.ts"]);
    await act(async () => latest.removeAttachment(file));
    expect(latest.refs).toEqual([]);
  });

  it("follows the text the user edits: gone with its last citation, back with an undo", async () => {
    await render({});
    await act(async () => latest.importImageFiles(["/tmp/a.png", "/tmp/b.png"], true));
    await act(async () => {
      latest.pasteText("x\n".repeat(50));
      latest.addFiles(["/ws/a.ts"]);
    });
    const all = latest.refs;
    expect(all).toHaveLength(4);
    for (const ref of all) {
      const twice = `${ref.token} and ${ref.token} `;
      await act(async () => latest.followText(twice, `${ref.token} and `));
      expect(latest.refs).toHaveLength(4);
      await act(async () => latest.followText(`${ref.token} and `, "and "));
      expect(latest.refs.map((other) => other.token)).not.toContain(ref.token);
      expect(latest.refs).toHaveLength(3);
      await act(async () => latest.followText("and ", `${ref.token} and `));
      expect(latest.refs).toContainEqual(ref);
      expect(latest.refs).toHaveLength(4);
    }
    expect(latest.texts[0].text).toBe("x\n".repeat(50));
  });

  it("what was sent does not come back with its name", async () => {
    await render({});
    await act(async () => latest.importImageFiles(["/tmp/a.png"], true));
    const [{ token }] = latest.refs;
    await act(async () => latest.followText(`${token} `, ""));
    act(() => latest.clearImages());
    await act(async () => latest.followText("", `${token} `));
    expect(latest.refs).toEqual([]);
  });

  it("keeps the names of the others when one goes", async () => {
    await render({});
    await act(async () => latest.importImageFiles(["/tmp/a.png", "/tmp/b.png"], true));
    const second = latest.refs[1];
    await act(async () => latest.removeAttachment(latest.refs[0]));
    expect(latest.refs).toEqual([second]);
    await act(async () => latest.importImageFiles(["/tmp/c.png"], true));
    expect(latest.refs[0]).toEqual(second);
    expect(latest.refs[1].name).not.toBe(second.name);
  });
});

describe("useComposerImages.pasteImages", () => {
  const PENDING = "new:claude:/tmp/ws";
  const NATIVE = "claude/s-1";
  let container: HTMLDivElement;
  let root: Root;

  async function show(sessionKey: string) {
    await act(async () => {
      root.render(<Harness sessionKey={sessionKey} />);
    });
  }

  /** Paste one PNG and wait until FileReader has handed it to the backend. */
  async function startPaste() {
    const file = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "shot.png", {
      type: "image/png",
    });
    await act(async () => {
      latest.pasteImages([file]);
      for (
        let i = 0;
        i < 50 && vi.mocked(ipc.savePastedImage).mock.calls.length === 0;
        i++
      ) {
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
    });
    expect(vi.mocked(ipc.savePastedImage)).toHaveBeenCalledTimes(1);
  }

  async function settle() {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    reset();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    reset();
  });

  it("lands a paste still being saved on the key its tab moved to", async () => {
    let finish: (path: string) => void = () => {};
    vi.mocked(ipc.savePastedImage).mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          finish = resolve;
        }),
    );
    await show(PENDING);
    await startPaste();

    // The CLI reports the native id while the file is still being written.
    await act(async () => {
      useChatStore.setState((s) => moveComposerState(s, PENDING, NATIVE));
    });
    await show(NATIVE);
    await act(async () => {
      finish("/sandbox/late.png");
    });
    await settle();

    expect(latest.images).toEqual(["/sandbox/late.png"]);
    // Nothing is left under the pending key for the next new chat to inherit.
    expect(useChatStore.getState().composerAttachments[PENDING]).toBeUndefined();
  });

  it("follows the move with a callback captured before it (file picker)", async () => {
    // "Add → Files" awaits the native dialog with the click-time callbacks;
    // the tab may adopt its native id while the dialog is open.
    await show(PENDING);
    const importFromPicker = latest.importImageFiles;
    await act(async () => {
      useChatStore.setState((s) => moveComposerState(s, PENDING, NATIVE));
    });
    await show(NATIVE);

    await act(async () => {
      importFromPicker(["/tmp/pic.png"], true);
    });
    await settle();

    expect(latest.images).toEqual(["/sandbox/pic.png"]);
    expect(useChatStore.getState().composerAttachments[PENDING]).toBeUndefined();
  });

  it("keeps a paste made after the move in the chat that reuses the key", async () => {
    useChatStore.setState((s) => moveComposerState(s, PENDING, NATIVE));
    await show(PENDING);
    await startPaste();
    await settle();

    expect(latest.images).toEqual(["/sandbox/pasted.png"]);
    expect(useChatStore.getState().composerAttachments[NATIVE]).toBeUndefined();
  });

  it.each(["success", "failure"])("ignores a late paste %s after adoption and deletion", async (outcome) => {
    const upload = Promise.withResolvers<string>();
    vi.mocked(ipc.savePastedImage).mockReturnValueOnce(upload.promise);
    await show(PENDING);
    await startPaste();
    await act(async () => {
      useChatStore.setState((s) => moveComposerState(s, PENDING, NATIVE));
      await useChatStore.getState().deleteSession("claude", "s-1");
    });
    await show(PENDING);
    await act(async () => {
      if (outcome === "success") upload.resolve("/sandbox/late.png");
      else upload.reject(new Error("late"));
    });
    expect(useChatStore.getState().composerAttachments).toEqual({});
    expect(ipc.readFile).not.toHaveBeenCalled();
  });

  it("invalidates an open picker when its empty workspace is removed, even after key reuse", async () => {
    const ws = { id: "w", name: "ws", path: "/tmp/ws", lastOpenedAt: null, sortOrder: null, groupId: null };
    const tab = { engine: "claude", sessionId: null, workspacePath: ws.path };
    useChatStore.setState({ workspaces: [ws], openTabs: [tab], active: tab });
    await show(PENDING);
    const picker = latest.importImageFiles;
    await act(async () => {
      await useChatStore.getState().removeWorkspace(ws.id);
      useChatStore.setState({ workspaces: [ws], openTabs: [tab], active: tab });
    });
    await act(async () => {
      latest.importImageFiles(["/tmp/current.png"], true);
      picker(["/tmp/old.png"], true);
      picker(["/tmp/old.png"], false);
    });
    expect(ipc.importAttachments).toHaveBeenCalledTimes(1);
    expect(latest.images).toEqual(["/sandbox/current.png"]);
    expect(latest.imageError).toBeNull();
  });

  it("keeps a paste made with no tab open under the unbound key", async () => {
    await show("");
    await startPaste();
    await settle();

    expect(latest.images).toEqual(["/sandbox/pasted.png"]);
    expect(useChatStore.getState().composerAttachments[""]?.images).toEqual([
      "/sandbox/pasted.png",
    ]);
  });
});
