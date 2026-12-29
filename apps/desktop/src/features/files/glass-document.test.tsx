import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import i18n from "@thock/i18n";

const backend = vi.hoisted(() => ({ ipc: {} as Record<string, unknown> }));
vi.mock("@thock/ipc", () => ({ ipc: backend.ipc }));
import { EditorPane } from "@thock/files/features/files/EditorPane";
import { FilesGlass } from "@thock/files/features/files/panel/FilesGlass";
import { useFilesStore } from "@thock/files/features/files/store";
import { editorIn, fakeBackend, giveElementsASize, resetFiles, rewrite, until } from "./files-glass-fixture";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * The file of the Files panel and the tabs of the window are the same document:
 * whatever happens to the panel, text that was not saved stays somewhere the
 * user can see it, and no two editors hold different texts.
 */
const FILE = "/repo/order.ts";
const OTHER = "/repo/other.ts";
const files = () => useFilesStore.getState();
let ipc: ReturnType<typeof fakeBackend>;
let host: HTMLDivElement;
let root: Root;
let show: (visible: boolean) => void;

/** The window: the tabs, all mounted, and the panel. */
function Shell() {
  const [visible, setVisible] = useState(true);
  show = setVisible;
  const tabs = useFilesStore((s) => s.openFiles);
  return (
    <>
      <main>{tabs.map((path) => <div key={path} data-tab={path}><EditorPane path={path} /></div>)}</main>
      <aside><FilesGlass workspacePath="/repo" visible={visible} onClose={() => setVisible(false)} /></aside>
    </>
  );
}
const panel = () => host.querySelector("aside")!;
const tab = (path: string) => host.querySelector(`[data-tab="${path}"]`);
const textOf = (where: Element | null) => (where && editorIn(where)?.state.doc.toString()) ?? null;
const glassButton = (label: string) =>
  [...panel().querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === label || b.textContent === label);
const click = (label: string) => act(async () => glassButton(label)!.click());
/** Opens a file in the glass and waits for its editor. */
async function openInGlass(path: string) {
  await act(async () => files().openInGlass(path));
  return until(() => {
    expect(textOf(panel())).toBe(ipc.disk.get(path));
    return editorIn(panel())!;
  });
}

beforeEach(async () => {
  await i18n.changeLanguage("en");
  ipc = fakeBackend();
  Object.assign(backend.ipc, ipc);
  ipc.disk.set(FILE, "saved").set(OTHER, "other");
  resetFiles();
  giveElementsASize();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root.render(<Shell />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

it.each([
  ["the panel is put away", async () => act(async () => show(false))],
  ["its × is pressed", async () => click(i18n.t("common.close"))],
  ["another file is opened", async () => void await openInGlass(OTHER)],
  ["the project changes", async () => act(async () => root.render(<FilesGlass workspacePath="/b" visible onClose={() => {}} />))],
])("unsaved text becomes a tab when %s", async (_label, leave) => {
  const view = await openInGlass(FILE);
  await rewrite(view, "not saved");
  await leave();
  expect(files().openFiles).toEqual([FILE]);
  expect(files().drafts).toEqual({ [FILE]: "not saved" });
  expect(files().glassFile).not.toBe(FILE);
  // It waits among the tabs, without taking the place of the conversation.
  expect(files().activeFilePath).toBeNull();
  expect(ipc.writeFile).not.toHaveBeenCalled();
  if (tab(FILE)) expect(textOf(tab(FILE))).toBe("not saved");
});

it("a file without edits closes with the panel and leaves no tab", async () => {
  await openInGlass(FILE);
  await act(async () => show(false));
  expect([files().openFiles, files().fileStates, files().glassFile]).toEqual([[], {}, null]);
});

it("Open in a tab moves the unsaved text to the window and puts the panel away", async () => {
  await rewrite(await openInGlass(FILE), "not saved");
  await click(i18n.t("filesPanel.openInTab"));
  expect([files().activeFilePath, files().openFiles]).toEqual([FILE, [FILE]]);
  expect(panel().childElementCount).toBe(0);
  expect(textOf(tab(FILE))).toBe("not saved");
  // Still the same unsaved document: it can be saved from there.
  await act(async () => files().saveFile(FILE, files().drafts[FILE]));
  expect([ipc.disk.get(FILE), files().dirtyPaths]).toEqual(["not saved", {}]);
});

it("a file open in the glass and in a tab is one document", async () => {
  await act(async () => files().openFile(FILE));
  await until(() => expect(textOf(tab(FILE))).toBe("saved"));
  await rewrite(editorIn(tab(FILE)!)!, "from the tab");
  await act(async () => files().openInGlass(FILE));
  // Opening it again does not read over the unsaved text.
  const glass = await until(() => {
    expect(textOf(panel())).toBe("from the tab");
    return editorIn(panel())!;
  });
  await rewrite(glass, "from the glass");
  // An editor in which the user just typed takes other text a moment later.
  await until(() => expect(textOf(tab(FILE))).toBe("from the glass"));
  await click(i18n.t("filesPanel.save"));
  expect(ipc.writeFile.mock.calls.map(([, text]) => text)).toEqual(["from the glass"]);
  expect(files().dirtyPaths).toEqual({});
  await act(async () => show(false));
  expect([files().openFiles, textOf(tab(FILE))]).toEqual([[FILE], "from the glass"]);
});

it("text typed while a save is on its way stays unsaved, and the next save waits its turn", async () => {
  const first = Promise.withResolvers<void>();
  ipc.writeFile.mockImplementationOnce(async (path, text) => {
    await first.promise;
    ipc.disk.set(path, text);
    return null;
  });
  const view = await openInGlass(FILE);
  await rewrite(view, "one");
  await click(i18n.t("filesPanel.save"));
  await rewrite(view, "two");
  let second!: Promise<string>;
  await act(async () => { second = files().saveFile(FILE, "two"); });
  expect(ipc.writeFile).toHaveBeenCalledTimes(1);
  await act(async () => {
    first.resolve();
    await second;
  });
  expect(ipc.disk.get(FILE)).toBe("two");
  expect([files().drafts, files().fileStates[FILE].content?.text]).toEqual([{}, "two"]);
  await rewrite(view, "three");
  expect(glassButton(i18n.t("filesPanel.save"))).toBeDefined();
});

it("a save that fails says so and keeps the text, also after the panel is gone", async () => {
  ipc.writeFile.mockRejectedValue(new Error("disk full"));
  await rewrite(await openInGlass(FILE), "not saved");
  await click(i18n.t("filesPanel.save"));
  expect(panel().textContent).toContain("disk full");
  await act(async () => show(false));
  expect([files().openFiles, files().drafts]).toEqual([[FILE], { [FILE]: "not saved" }]);
});

it("the panel put away during a save that then fails still leaves the text in a tab", async () => {
  const write = Promise.withResolvers<null>();
  ipc.writeFile.mockReturnValue(write.promise);
  await rewrite(await openInGlass(FILE), "not saved");
  await click(i18n.t("filesPanel.save"));
  await act(async () => show(false));
  await act(async () => write.reject(new Error("disk full")));
  expect([files().openFiles, textOf(tab(FILE))]).toEqual([[FILE], "not saved"]);
});

it("the unsaved text follows a rename and goes only when the file is deleted", async () => {
  await rewrite(await openInGlass(FILE), "not saved");
  await act(async () => files().remapTreePath(FILE, "/repo/renamed.ts"));
  expect(files().glassFile).toBe("/repo/renamed.ts");
  await until(() => expect(textOf(panel())).toBe("not saved"));
  await act(async () => files().removeTreePath("/repo/renamed.ts"));
  expect([files().glassFile, files().drafts, files().openFiles]).toEqual([null, {}, []]);
});

it("of two reads of a file only the last one asked for is shown", async () => {
  await openInGlass(FILE);
  const old = Promise.withResolvers<Awaited<ReturnType<typeof ipc.readFile>>>();
  ipc.readFile.mockReturnValueOnce(old.promise);
  await act(async () => void files().reloadFile(FILE));
  ipc.disk.set(FILE, "newer");
  await act(async () => files().reloadFile(FILE));
  await act(async () => old.resolve({ kind: "text", text: "older", dataUrl: null, truncated: false }));
  expect(files().fileStates[FILE].content?.text).toBe("newer");
});
