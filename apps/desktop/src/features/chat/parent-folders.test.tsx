// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { HashRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ pickDirectories: vi.fn(), pickFiles: vi.fn(), requestAccess: vi.fn(), web: false }));
vi.mock("@thock/ipc/transport", async (original) => ({ ...(await original<object>()), get isWeb() { return mocks.web; } }));
vi.mock("@thock/ipc/platform", async (original) => ({ ...(await original<object>()), pickDirectories: mocks.pickDirectories, pickFiles: mocks.pickFiles }));
vi.mock("@thock/ipc/grant", async (original) => ({ ...(await original<object>()), requestAccess: mocks.requestAccess }));

import { ipc, type DirEntry } from "@thock/ipc";
import i18n from "@thock/i18n";
import { Composer } from "@thock/chat/components/application/ai-chat/ai-chat-composer";
import { findMentionTrigger } from "@thock/chat/components/application/ai-chat/file-tags";
import { escapeName, filterEntries, parentQuery, resolveFrom } from "@thock/chat/components/application/ai-chat/parent-folders";
import { useComposerActions } from "@thock/chat/features/chat/components/use-composer-actions";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
Element.prototype.scrollIntoView ??= () => {};

const item = (name: string, isDir = false): DirEntry => ({ name, isDir, size: 0, mtimeMs: 0 });
const DISK: Record<string, DirEntry[]> = {
  "/home/me": [item("My docs", true), item("app", true), item("lib", true), item(".ssh", true), item("notes.md")],
  "/home/me/lib": [item("src", true), item("a.ts")],
  "/home/me/My docs": [item("plan.md")],
};

describe("the path being typed", () => {
  it("names a folder above the project and what to look for in it", () => {
    expect(parentQuery("/home/me/app", "..")).toEqual({ base: "../", dir: "/home/me", filter: "" });
    expect(parentQuery("/home/me/app", "../li")).toEqual({ base: "../", dir: "/home/me", filter: "li" });
    expect(parentQuery("/home/me/app", "../..")).toEqual({ base: "../../", dir: "/home", filter: "" });
    expect(parentQuery("/home/me/app", "../lib/a")).toEqual({ base: "../lib/", dir: "/home/me/lib", filter: "a" });
  });
  it("leaves every other query to the project's files", () => {
    for (const query of ["", "src", ".env", "..x", "src/../a"]) expect(parentQuery("/p", query)).toBeNull();
  });
  it("stops at the disk's root and keeps a Windows drive", () => {
    expect(resolveFrom("/p", "../../..")).toBe("/");
    expect(resolveFrom("C:\\Users\\me\\app", "../lib/")).toBe("C:/Users/me/lib");
  });
  it("holds blanks and @ after a backslash, only when it walks up", () => {
    const query = `../${escapeName("My @docs")}/`;
    expect(findMentionTrigger(`see @${query}`, 5 + query.length)).toEqual({ start: 4, query });
    expect(parentQuery("/home/me/app", query)?.dir).toBe("/home/me/My @docs");
    expect(findMentionTrigger("@a\\ b", 5)).toBeNull();
    expect(findMentionTrigger("@../a b", 7)).toBeNull();
  });
  it("shows hidden names only when asked, and those that start with the filter first", () => {
    const names = (filter: string) => filterEntries([item("old-lib", true), item("lib", true), item(".lib", true)], filter).map((e) => e.name);
    expect(names("")).toEqual(["old-lib", "lib"]);
    expect(names("LIB")).toEqual(["lib", "old-lib"]);
    expect(names(".")).toEqual([".lib"]);
  });
});

describe("from the message box", () => {
  let root: Root;
  let value = "";
  let allowed = true;
  beforeEach(async () => {
    await i18n.changeLanguage("en");
    value = "";
    allowed = true;
    mocks.requestAccess.mockReset();
    vi.spyOn(ipc, "listAllowedDir").mockImplementation(async (path) => {
      if (!allowed) throw `path is outside the registered workspaces: ${path}`;
      return DISK[path];
    });
    root = createRoot(document.body.appendChild(document.createElement("div")));
  });
  afterEach(() => {
    act(() => root.unmount());
    document.body.replaceChildren();
    vi.restoreAllMocks();
  });
  const field = () => document.querySelector<HTMLElement>(".composer-editable")!;
  const type = async (text: string) => {
    await act(async () =>
      root.render(<HashRouter><Composer value="" onValueChange={(v) => { value = v; }} workspacePath="/home/me/app" /></HashRouter>));
    await act(async () => {
      field().focus();
      field().textContent = text;
      window.getSelection()!.collapse(field().firstChild, text.length);
      field().dispatchEvent(new InputEvent("input", { bubbles: true }));
    });
  };
  const rows = () => [...document.querySelectorAll<HTMLElement>("[role=option]")];
  const names = () => rows().map((row) => row.lastElementChild!.textContent === "/" ? `${row.children[1].textContent}/` : row.children[1].textContent);
  const press = (key: string) => act(async () => void field().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));

  it("lists the folder above, goes into one and cites a file", async () => {
    await type("see @../");
    expect(names()).toEqual(["Use this folder: me", "My docs/", "app/", "lib/", "notes.md"]);
    await act(async () => rows()[3].click());
    expect(value).toBe("see @../lib/");
    expect(names()).toEqual(["Use this folder: lib", "src/", "a.ts"]);
    await act(async () => rows()[2].click());
    expect(value).toBe("see @/home/me/lib/a.ts ");
    expect(rows()).toEqual([]);
  });
  it("Enter goes into the folder found, Enter again cites it", async () => {
    await type("@../li");
    await press("Enter");
    expect(value).toBe("@../lib/");
    await press("Enter");
    expect(value).toBe("@/home/me/lib ");
  });
  it("goes into a folder with a blank in its name", async () => {
    await type("@../my");
    await press("Tab");
    expect(names()).toEqual(["Use this folder: My docs", "plan.md"]);
    await act(async () => rows()[1].click());
    expect(value).toBe('@"/home/me/My docs/plan.md" ');
  });
  it("asks for a folder nobody allowed only when its row is chosen, then lists it", async () => {
    allowed = false;
    mocks.requestAccess.mockImplementation(async () => (allowed = true));
    await type("@../");
    expect(names()).toEqual(["Allow access to me…"]);
    expect(mocks.requestAccess).not.toHaveBeenCalled();
    await press("Enter");
    await act(async () => void (await new Promise((done) => setTimeout(done, 5))));
    expect(mocks.requestAccess).toHaveBeenCalledWith("/home/me");
    expect(names()).toContain("lib/");
  });
  it("tells a remote browser that it cannot be allowed from there", async () => {
    allowed = false;
    mocks.web = true;
    try {
      await type("@../");
      expect(rows()).toEqual([]);
      expect(document.body.textContent).toContain("only be allowed from the desktop app");
    } finally {
      mocks.web = false;
    }
  });
});

describe("the Folders row of the plus button", () => {
  it("attaches what was picked by path, even a folder named like an image", async () => {
    mocks.pickDirectories.mockResolvedValue(["/home/me/lib", "/home/me/icons.png"]);
    const addFiles = vi.fn();
    const importImageFiles = vi.fn();
    let actions!: ReturnType<typeof useComposerActions>;
    const inputRef = { current: null };
    function Fixture() {
      actions = useComposerActions({
        active: null, sessionKey: "k", streaming: false, images: [], texts: [], clearImages: () => {},
        importImageFiles, addFiles, supportsImages: true, composerInputRef: inputRef,
      });
      return null;
    }
    const root = createRoot(document.createElement("div"));
    await act(async () => root.render(<Fixture />));
    await act(async () => actions.handleAddFolders());
    expect(mocks.pickFiles).not.toHaveBeenCalled();
    expect(addFiles).toHaveBeenCalledWith(["/home/me/lib", "/home/me/icons.png"]);
    expect(importImageFiles).not.toHaveBeenCalled();
    act(() => root.unmount());
  });
});
