import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { GitStatus, TextSearch } from "@thock/ipc";
import i18n from "@thock/i18n";

const backend = vi.hoisted(() => ({ ipc: {} as Record<string, unknown> }));
vi.mock("@thock/ipc", () => ({ ipc: backend.ipc }));
import { FilesGlass } from "@thock/files/features/files/panel/FilesGlass";
import { useFilesStore } from "@thock/files/features/files/store";
import { closeHandoff, useHandoff } from "@thock/workbench/handoff";
import { editorIn, fakeBackend, giveElementsASize, resetFiles, until } from "./files-glass-fixture";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let ipc: ReturnType<typeof fakeBackend>;
let host: HTMLDivElement;
let root: Root;
const onClose = vi.fn();
const render = (visible = true) =>
  act(async () => root.render(<FilesGlass workspacePath="/repo" visible={visible} onClose={onClose} />));
const field = () => host.querySelector<HTMLInputElement>("input")!;
const options = () => [...host.querySelectorAll('[role="option"]')];
const row = (name: string) =>
  [...host.querySelectorAll<HTMLElement>("[data-index] .group")].find((el) => el.querySelector(".truncate")!.textContent === name)!;
const label = (text: string) => `[aria-label="${text}"]`;
const write = (text: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(), text);
  field().dispatchEvent(new Event("input", { bubbles: true }));
});
/** Whether the key was used by the panel. */
async function press(key: string) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  await act(async () => void field().dispatchEvent(event));
  return event.defaultPrevented;
}
const selection = () => {
  const { state } = editorIn(host)!;
  return state.sliceDoc(state.selection.main.from, state.selection.main.to);
};

beforeEach(async () => {
  await i18n.changeLanguage("en");
  ipc = fakeBackend();
  Object.assign(backend.ipc, ipc);
  ipc.disk
    .set("/repo/src/order.ts", "import x\nconst order = 1\nend")
    .set("/repo/db/schema.sql", "")
    .set("/repo/new.ts", "")
    .set("/repo/README.md", "");
  ipc.gitStatus.mockResolvedValue({
    branch: "main",
    staged: [{ path: "new.ts", status: "added" }],
    unstaged: [{ path: "src/order.ts", status: "modified" }, { path: "db/gone.sql", status: "deleted" }],
    untracked: [],
  } as unknown as GitStatus);
  resetFiles();
  giveElementsASize();
  onClose.mockClear();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  closeHandoff();
  host.remove();
});

it("reads nothing until it is on screen, and nothing once it is away", async () => {
  await render(false);
  expect([ipc.listDir, ipc.gitStatus].map((fn) => fn.mock.calls.length)).toEqual([0, 0]);
  await render();
  await write("order");
  await render(false);
  const calls = () => [ipc.listDir, ipc.gitStatus, ipc.searchText, ipc.searchNames].map((fn) => fn.mock.calls.length);
  const before = calls();
  await act(async () => useFilesStore.setState({ children: { "/repo": [] } }));
  await act(async () => void await new Promise((resolve) => setTimeout(resolve, 250)));
  expect(calls()).toEqual(before);
});

it("opens on the search, over the tree of the project with its Git letters", async () => {
  await render();
  expect(document.activeElement).toBe(field());
  await until(() => expect(row("new.ts").querySelector(label("Added"))?.textContent).toBe("A"));
  // The project itself has no row.
  expect(row("repo")).toBeUndefined();
  expect(row("README.md").querySelector('[role="img"]')).toBeNull();
  // A closed folder says there are changes inside, a deleted file included.
  const dot = label("Changes inside");
  expect([!!row("src").querySelector(dot), !!row("db").querySelector(dot)]).toEqual([true, true]);
  await act(async () => row("src").querySelector("button")!.click());
  await until(() => expect(row("order.ts").querySelector(label("Modified"))?.textContent).toBe("M"));
  expect(row("src").querySelector(dot)).toBeNull();
});

it("a row passes its file to an agent, and … offers what can be done with it", async () => {
  await render();
  await until(() => expect(row("new.ts")).toBeDefined());
  await act(async () => row("new.ts").querySelector<HTMLElement>(label("Pass to agent"))!.click());
  expect(useHandoff.getState().request?.item).toEqual({ kind: "file", path: "/repo/new.ts" });
  await act(async () => row("new.ts").querySelector<HTMLElement>(label("More actions"))!.click());
  expect([...document.querySelectorAll('[role="menuitem"]')].map((el) => el.textContent)).toEqual(
    ["newFile", "newFolder", "duplicateItem", "renameItem", "copyPath", "deleteItem"].map((key) => i18n.t(`files.${key}`)),
  );
});

it("a click opens the file beside the list; Save is there only with changes", async () => {
  await render();
  await until(() => expect(row("new.ts")).toBeDefined());
  await act(async () => row("new.ts").querySelector("button")!.click());
  const view = await until(() => editorIn(host)!.state && editorIn(host)!);
  const save = () => [...host.querySelectorAll("button")].find((b) => b.textContent === "Save");
  expect(host.querySelectorAll("[data-panel-glass]")).toHaveLength(2);
  expect(save()).toBeUndefined();
  await act(async () => view.dispatch({ changes: { from: 0, insert: "text" } }));
  await act(async () => save()!.click());
  expect(ipc.disk.get("/repo/new.ts")).toBe("text");
  expect(save()).toBeUndefined();
});

it("search lists files first, then lines, with the match marked; arrows and Enter open one at its line", async () => {
  ipc.searchNames.mockResolvedValue([{ rel: "src/order.ts", matches: [[4, 9]] }]);
  ipc.searchText.mockResolvedValue({ hits: [{ rel: "src/order.ts", line: 2, text: "const order = 1", matches: [[6, 11]] }], more: true });
  await render();
  await write("order");
  await until(() => expect(options()).toHaveLength(2));
  expect(options().map((el) => el.querySelector("mark")?.textContent)).toEqual(["order", "order"]);
  expect(options()[1].textContent).toBe("2const order = 1");
  expect(host.textContent).toContain(i18n.t("filesPanel.moreLines"));
  expect(options()[0].getAttribute("aria-selected")).toBe("true");
  await press("ArrowDown");
  expect(field().getAttribute("aria-activedescendant")).toBe(options()[1].id);
  await press("Enter");
  await until(() => expect(selection()).toBe("const order = 1"));
  expect(useFilesStore.getState().glassFile).toBe("/repo/src/order.ts");
});

it("Enter right after typing opens the best file as soon as it is known", async () => {
  ipc.searchNames.mockResolvedValue([{ rel: "README.md", matches: [] }]);
  await render();
  await write("read");
  await press("Enter");
  expect(useFilesStore.getState().glassFile).toBeNull();
  await until(() => expect(useFilesStore.getState().glassFile).toBe("/repo/README.md"));
});

it("typing asks once, and an answer to the text before is dropped", async () => {
  const late = Promise.withResolvers<TextSearch>();
  const hit = (text: string): TextSearch => ({ hits: [{ rel: "a.ts", line: 1, text, matches: [] }], more: false });
  ipc.searchText.mockImplementation(async (_root, query) => (query === "old" ? late.promise : query ? hit("new line") : { hits: [], more: false }));
  await render();
  await write("ol");
  await write("old");
  await until(() => expect(ipc.searchText).toHaveBeenCalledTimes(1));
  await write("new");
  await until(() => expect(options().map((el) => el.textContent)).toEqual(["1new line"]));
  await act(async () => late.resolve(hit("old line")));
  expect(options().map((el) => el.textContent)).toEqual(["1new line"]);
  // The search left behind was told to stop, and every turn is a later one.
  expect(ipc.searchText.mock.calls.map(([, query]) => query)).toEqual(["old", "", "new"]);
  const turns = ipc.searchText.mock.calls.map(([, , , turn]) => turn);
  expect(turns).toEqual([...turns].sort((a, b) => a - b));
  expect(new Set(turns).size).toBe(3);
});

it("says when nothing is found, and shows an error", async () => {
  await render();
  await write("zzz");
  await until(() => expect(host.textContent).toContain("Nothing found"));
  ipc.searchText.mockRejectedValue(new Error("cannot read the project"));
  await write("zzzz");
  await until(() => expect(host.querySelector('[role="alert"]')?.textContent).toBe("cannot read the project"));
});

it("the first Esc clears the search, the next one is left to the panel", async () => {
  await render();
  await write("order");
  expect(await press("Escape")).toBe(true);
  expect(field().value).toBe("");
  expect(document.activeElement).toBe(field());
  await until(() => expect(row("new.ts")).toBeDefined());
  expect(await press("Escape")).toBe(false);
});
