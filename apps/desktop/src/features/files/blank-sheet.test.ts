import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as Platform from "@thock/ipc/platform";
import i18n from "@thock/i18n";

const mocks = vi.hoisted(() => ({
  readFile: vi.fn(),
  writeFile: vi.fn(),
  createFile: vi.fn(),
  saveTextAs: vi.fn(),
  listDir: vi.fn(async () => []),
  gitTreeStatus: vi.fn(async () => ({ repositories: [], fileColors: {} })),
}));
const platform = vi.hoisted(() => ({ isWeb: false }));
vi.mock("@thock/ipc", () => ({ ipc: mocks }));
vi.mock("@thock/ipc/platform", async (importOriginal) => ({
  ...await importOriginal<typeof Platform>(),
  get isWeb() { return platform.isWeb; },
}));

import { isSheet, sheetFileName, SHEETS_LIMIT, sheetTitle } from "@thock/files/features/files/blank-sheet";
import { useFilesStore } from "@thock/files/features/files/store";

const store = () => useFilesStore.getState();
const empty = { root: "/repo", openFiles: [], fileStates: {}, activeFilePath: null, drafts: {}, dirtyPaths: {}, glassFile: null };
const kept = (n: number) => localStorage.getItem(`thock.sheet:${n}`);

beforeEach(async () => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  platform.isWeb = false;
  localStorage.clear();
  await i18n.changeLanguage("en");
  useFilesStore.setState(empty);
});
afterEach(() => {
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the name of a sheet", () => {
  it("is its first line that says something, short and on one direction", () => {
    expect(sheetTitle("untitled:3", "")).toBe("Untitled 3");
    expect(sheetTitle("untitled:3", "\n---\n  Prices \t 2026 \nx")).toBe("Prices 2026");
    expect(sheetTitle("untitled:3", "\u202Egnp.exe")).toBe("gnp.exe");
    expect(sheetTitle("untitled:3", "à".repeat(60))).toBe(`${"à".repeat(40)}…`);
  });

  it("proposes .json only for text that is JSON", () => {
    expect(sheetFileName("untitled:2", '{"a":1}')).toBe("untitled-2.json");
    expect(sheetFileName("untitled:2", "{a")).toBe("untitled-2.txt");
    expect(sheetFileName("untitled:2", "12")).toBe("untitled-2.txt");
  });
});

describe("a blank sheet", () => {
  it("opens empty and active without touching the disk, under the first free number", () => {
    localStorage.setItem("thock.sheet:1", "kept, not open");
    store().newSheet();
    store().newSheet();
    expect(store().openFiles).toEqual(["untitled:2", "untitled:3"]);
    expect(store().activeFilePath).toBe("untitled:3");
    expect(store().fileStates["untitled:3"]).toMatchObject({ name: "Untitled 3", loading: false, content: { kind: "text", text: "" } });
    expect(mocks.readFile).not.toHaveBeenCalled();
  });

  it("is named after what is written in it", () => {
    store().newSheet();
    store().setDraft("untitled:1", "Prices\n1;2");
    expect(store().fileStates["untitled:1"].name).toBe("Prices");
    store().setDraft("untitled:1", "");
    expect(store().fileStates["untitled:1"].name).toBe("Untitled 1");
    expect(store().dirtyPaths).toEqual({});
  });

  it("keeps its text for the next start, and closing it drops it", () => {
    store().newSheet();
    store().setDraft("untitled:1", "1;2");
    vi.advanceTimersByTime(300);
    expect(kept(1)).toBe("1;2");
    store().setDraft("untitled:1", "1;2;3");
    window.dispatchEvent(new Event("pagehide"));
    expect(kept(1)).toBe("1;2;3");

    useFilesStore.setState(empty);
    store().restoreSheets();
    expect(store()).toMatchObject({ openFiles: ["untitled:1"], activeFilePath: null, drafts: { "untitled:1": "1;2;3" }, dirtyPaths: { "untitled:1": true } });
    store().setDraft("untitled:1", "late");
    store().closeFile("untitled:1");
    vi.advanceTimersByTime(300);
    expect(kept(1)).toBeNull();
  });

  it("says when its text does not fit any more, and when it does again", () => {
    store().newSheet();
    store().setDraft("untitled:1", "short");
    vi.advanceTimersByTime(300);
    store().setDraft("untitled:1", "x".repeat(SHEETS_LIMIT + 1));
    vi.advanceTimersByTime(300);
    expect(store().fileStates["untitled:1"].notKept).toBe(true);
    expect(kept(1)).toBe("short");
    store().setDraft("untitled:1", "ok");
    vi.advanceTimersByTime(300);
    expect(store().fileStates["untitled:1"].notKept).toBe(false);
    expect(kept(1)).toBe("ok");
  });

  it("is kept as soon as closing another one makes room", () => {
    store().newSheet();
    store().setDraft("untitled:1", "x".repeat(SHEETS_LIMIT - 1));
    vi.advanceTimersByTime(300);
    store().newSheet();
    store().setDraft("untitled:2", "1;2");
    vi.advanceTimersByTime(300);
    expect(store().fileStates["untitled:2"].notKept).toBe(true);
    store().closeFile("untitled:1");
    vi.advanceTimersByTime(300);
    expect(store().fileStates["untitled:2"].notKept).toBe(false);
    expect(kept(2)).toBe("1;2");
  });

  it("in a browser stays in its own tab, where no other tab can change it", () => {
    platform.isWeb = true;
    sessionStorage.clear();
    localStorage.setItem("thock.sheet:1", "not of this tab");
    store().restoreSheets();
    expect(store().openFiles).toEqual([]);
    store().newSheet();
    store().setDraft("untitled:1", "1;2");
    vi.advanceTimersByTime(300);
    expect(sessionStorage.getItem("thock.sheet:1")).toBe("1;2");
    expect(kept(1)).toBe("not of this tab");
    store().closeFile("untitled:1");
    expect(sessionStorage.getItem("thock.sheet:1")).toBeNull();
  });

  it("is never read again from a disk it is not on", async () => {
    store().newSheet();
    store().setDraft("untitled:1", "text");
    await store().reloadFile("untitled:1");
    expect(mocks.readFile).not.toHaveBeenCalled();
    expect(store().drafts["untitled:1"]).toBe("text");
  });
});

describe("saving a sheet", () => {
  it("turns it into the file; text typed meanwhile stays unsaved", async () => {
    store().newSheet();
    store().setDraft("untitled:1", "one");
    vi.advanceTimersByTime(300);
    const dialog = Promise.withResolvers<{ path: string; version: string }>();
    mocks.saveTextAs.mockReturnValue(dialog.promise);
    const saving = store().saveFile("untitled:1", "one");
    await store().saveFile("untitled:1", "one");
    expect(mocks.saveTextAs).toHaveBeenCalledTimes(1);
    expect(mocks.saveTextAs).toHaveBeenCalledWith("one", "Save the sheet as", "untitled-1.txt", "/repo");
    store().setDraft("untitled:1", "one two");
    dialog.resolve({ path: "/repo/a.txt", version: "v1" });
    await saving;
    expect(store().openFiles).toEqual(["/repo/a.txt"]);
    expect(store().activeFilePath).toBe("/repo/a.txt");
    expect(store().fileStates["/repo/a.txt"]).toMatchObject({ path: "/repo/a.txt", content: { text: "one", version: "v1" } });
    expect(store().fileStates["/repo/a.txt"].name).toBeUndefined();
    expect(store().drafts).toEqual({ "/repo/a.txt": "one two" });
    vi.advanceTimersByTime(300);
    expect(kept(1)).toBeNull();
    expect(Object.keys(store().fileStates).some(isSheet)).toBe(false);
  });

  it("closed while the dialog is open: another sheet with its number is left alone", async () => {
    store().newSheet();
    store().setDraft("untitled:1", "A");
    const dialog = Promise.withResolvers<{ path: string; version: string }>();
    mocks.saveTextAs.mockReturnValueOnce(dialog.promise);
    const saving = store().saveFile("untitled:1", "A");
    store().closeFile("untitled:1");
    store().newSheet();
    store().setDraft("untitled:1", "B");
    vi.advanceTimersByTime(300);
    const second = Promise.withResolvers<null>();
    mocks.saveTextAs.mockReturnValueOnce(second.promise);
    const savingB = store().saveFile("untitled:1", "B");
    dialog.resolve({ path: "/repo/a.txt", version: "v1" });
    await saving;
    expect(store()).toMatchObject({ openFiles: ["untitled:1"], drafts: { "untitled:1": "B" } });
    expect(store().fileStates["untitled:1"].saving).toBe(true);
    expect(kept(1)).toBe("B");
    second.resolve(null);
    await savingB;
  });

  it("over a file the tree calls by another form of its Windows path: one tab", async () => {
    useFilesStore.setState({ root: "C:\\repo" });
    mocks.readFile.mockResolvedValue({ kind: "text", text: "old", dataUrl: null, truncated: false });
    await store().openFile("C:\\repo/src/a.txt");
    store().newSheet();
    mocks.saveTextAs.mockResolvedValueOnce({ path: "C:\\repo\\src\\a.txt", version: "v1" });
    await store().saveFile("untitled:1", "");
    expect(store().openFiles).toEqual(["C:\\repo/src/a.txt"]);
    store().newSheet();
    mocks.saveTextAs.mockResolvedValueOnce({ path: "C:\\repo\\src\\b.txt", version: "v1" });
    await store().saveFile("untitled:1", "");
    expect(store().openFiles).toEqual(["C:\\repo/src/a.txt", "C:\\repo/src/b.txt"]);
  });

  it("puts the caret where it is when the file is chosen, not when the dialog opened", async () => {
    store().newSheet();
    let caret = 1;
    const dialog = Promise.withResolvers<{ path: string; version: string }>();
    mocks.saveTextAs.mockReturnValueOnce(dialog.promise);
    const saving = store().saveFile("untitled:1", "", false, () => caret);
    caret = 7;
    dialog.resolve({ path: "/repo/a.txt", version: "v1" });
    await saving;
    expect(store().fileStates["/repo/a.txt"].caret).toBe(7);
  });

  it("stays a sheet when nothing is chosen or the disk refuses", async () => {
    store().newSheet();
    store().setDraft("untitled:1", "one");
    mocks.saveTextAs.mockResolvedValueOnce(null);
    await store().saveFile("untitled:1", "one");
    mocks.saveTextAs.mockRejectedValueOnce(new Error("disk full"));
    await expect(store().saveFile("untitled:1", "one")).rejects.toThrow("disk full");
    expect(store().openFiles).toEqual(["untitled:1"]);
    expect(store().drafts["untitled:1"]).toBe("one");
    expect(store().fileStates["untitled:1"].saving).toBe(false);
  });

  it("over a file that is open: that tab stays, with its own unsaved text", async () => {
    mocks.readFile.mockResolvedValue({ kind: "text", text: "old", dataUrl: null, truncated: false });
    await store().openFile("/repo/a.txt");
    store().newSheet();
    store().setDraft("untitled:1", "new");
    mocks.readFile.mockResolvedValue({ kind: "text", text: "new", dataUrl: null, truncated: false });
    mocks.saveTextAs.mockResolvedValue({ path: "/repo/a.txt", version: "v2" });
    await store().saveFile("untitled:1", "new");
    await vi.waitFor(() => expect(store().fileStates["/repo/a.txt"].content?.text).toBe("new"));
    expect(store()).toMatchObject({ openFiles: ["/repo/a.txt"], activeFilePath: "/repo/a.txt" });

    store().setDraft("/repo/a.txt", "mine");
    store().newSheet();
    store().setDraft("untitled:1", "again");
    await store().saveFile("untitled:1", "again");
    expect(store().drafts).toEqual({ "/repo/a.txt": "mine" });
  });

  it("asks for the path in a browser and never replaces a file there", async () => {
    platform.isWeb = true;
    const prompt = vi.fn(() => "data/a.txt");
    vi.stubGlobal("prompt", prompt);
    mocks.writeFile.mockResolvedValue("v1");
    store().newSheet();
    store().setDraft("untitled:1", "one");
    mocks.createFile.mockRejectedValueOnce(new Error("exists"));
    await expect(store().saveFile("untitled:1", "one")).rejects.toThrow("exists");
    expect(mocks.writeFile).not.toHaveBeenCalled();
    await store().saveFile("untitled:1", "one");
    expect(prompt).toHaveBeenCalledWith(expect.any(String), "/repo/untitled-1.txt");
    expect(mocks.writeFile).toHaveBeenCalledWith("/repo/data/a.txt", "one");
    expect(store().openFiles).toEqual(["/repo/data/a.txt"]);
    expect(mocks.saveTextAs).not.toHaveBeenCalled();
  });
});
