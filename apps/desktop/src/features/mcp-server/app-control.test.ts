import { beforeEach, describe, expect, it, vi } from "vitest";

const platform = vi.hoisted(() => ({ linux: true }));
const openFile = vi.hoisted(() => vi.fn());
const openArtifact = vi.hoisted(() => vi.fn());
const session = vi.hoisted(() => ({
  active: { engine: "claude", sessionId: "s1", workspacePath: "/w" } as Record<string, unknown> | null,
  openTabs: [] as Record<string, unknown>[],
  streamingByKey: {} as Record<string, boolean>,
}));

vi.mock("@thock/ipc/platform", async (original) => ({
  ...(await original<object>()),
  isWeb: false,
  get IS_LINUX() {
    return platform.linux;
  },
}));
vi.mock("@thock/workbench/session", async (original) => ({
  ...(await original<object>()),
  workbenchSession: () => session,
  sessionKey: (engine: string, id: string) => `${engine}:${id}`,
}));
vi.mock("@thock/files/features/files/store", () => ({
  useFilesStore: { getState: () => ({ openFile, activeFilePath: "/w/a.ts" }) },
}));
vi.mock("@thock/chat/features/chat/artifact-panel/store", () => ({
  isArtifactPage: (path: string) => path.endsWith(".html"),
  useArtifacts: { getState: () => ({ open: openArtifact }) },
}));

import { tabsOf, useSites } from "@thock/workbench/features/site/store";
import { usePanelsStore } from "../../shell/pane/use-panels";
import { controlApp } from "./app-control";

const ask = (tool: string, args: object = {}, workspace = "/w") => controlApp({ tool, workspace, ...args });
const pages = (chat = "claude:s1") => tabsOf(useSites.getState(), chat).list.map((tab) => tab.url);

beforeEach(() => {
  platform.linux = true;
  session.active = { engine: "claude", sessionId: "s1", workspacePath: "/w" };
  session.openTabs = [session.active, { engine: "claude", sessionId: "s2", workspacePath: "/w" }, { engine: "claude", sessionId: "o", workspacePath: "/other" }];
  session.streamingByKey = { "claude:s1": true };
  useSites.setState({ byChat: {}, requests: 0 });
  usePanelsStore.setState({ open: [] });
  openFile.mockReset();
  openArtifact.mockReset();
  localStorage.clear();
});

describe("open_page", () => {
  it("opens a page of the web or a site of this computer and asks for the panel", () => {
    ask("open_page", { url: "https://example.com/a" });
    ask("open_page", { url: "http://localhost:5173/cart" });
    expect(pages()).toEqual(["https://example.com/a", "http://localhost:5173/cart"]);
    expect(useSites.getState().requests).toBe(2);
  });

  it.each(["file:///etc/passwd", "javascript:alert(1)", "http://example.com", "tauri://localhost", window.location.origin, ""])("refuses %s", (url) => {
    expect(() => ask("open_page", { url })).toThrow("only https pages");
    expect(pages()).toEqual([]);
  });

  it("says that pages of the web do not open where the panel cannot draw them", () => {
    platform.linux = false;
    expect(() => ask("open_page", { url: "https://example.com" })).toThrow("give the user the link");
  });

  it("goes in the browser of the chat that asks, also when another of the project is on screen", () => {
    session.streamingByKey = { "claude:s2": true };
    expect(ask("open_page", { url: "https://example.com/" })).toContain("another conversation");
    expect(pages("claude:s2")).toEqual(["https://example.com/"]);
    expect(useSites.getState().byChat["claude:s2"].open).toBe(true);
    expect(pages()).toEqual([]);
    expect(ask("show_panel", { panel: "browser" })).toContain("another conversation");
    expect(usePanelsStore.getState().open).toEqual([]);
  });

  it("does not move the user from another project: the tab waits in its own", () => {
    expect(ask("open_page", { url: "https://example.com/" }, "/other")).toContain("another conversation");
    expect(pages("claude:o")).toEqual(["https://example.com/"]);
    expect(pages()).toEqual([]);
    expect(useSites.getState().requests).toBe(0);
    expect(() => ask("open_page", { url: "file:///x" }, "/other")).toThrow("only https pages");
    expect(() => ask("open_page", { url: "https://example.com/" }, "/closed")).toThrow("No conversation");
  });
});

describe("open_file", () => {
  it("opens it in the editor, at the line", () => {
    ask("open_file", { path: "/w/b.ts", line: 12 });
    expect(openFile).toHaveBeenCalledWith("/w/b.ts", { from: 12, to: 12 });
    ask("open_file", { path: "/w/b.ts", line: null });
    expect(openFile).toHaveBeenLastCalledWith("/w/b.ts", undefined);
  });

  it("shows a page in the conversation that is at work, never in another one", () => {
    ask("open_file", { path: "/w/p.html" });
    expect(openArtifact).toHaveBeenCalledWith("claude:s1", "/w/p.html", "/w");
    session.streamingByKey = {};
    ask("open_file", { path: "/w/p.html" });
    expect(openArtifact).toHaveBeenCalledTimes(1);
    expect(openFile).toHaveBeenCalledWith("/w/p.html", undefined);
  });
});

it("opens the panels by name, but never the terminal", () => {
  ask("show_panel", { panel: "browser" });
  ask("show_panel", { panel: "changes" });
  expect(usePanelsStore.getState().open).toEqual(["site", "changes"]);
  for (const panel of ["terminal", "constructor"]) expect(() => ask("show_panel", { panel })).toThrow("must be one of");
});

it("reloads the page on screen", () => {
  expect(() => ask("reload_page")).toThrow("No page is open");
  ask("open_page", { url: "http://localhost:5173/" });
  const loads = () => tabsOf(useSites.getState(), "claude:s1").list[0].loads;
  const before = loads();
  ask("reload_page");
  expect(loads()).toBe(before + 1);
});

it.each(["open_file", "show_panel", "reload_page"])("%s leaves another project alone", (tool) => {
  expect(() => ask(tool, { path: "/other/a.ts", panel: "files" }, "/other")).toThrow("another project");
  expect(openFile).not.toHaveBeenCalled();
  expect(usePanelsStore.getState().open).toEqual([]);
});

it("tells what is open without what follows an address", () => {
  ask("open_page", { url: "https://example.com/a?key=secret#t" });
  ask("show_panel", { panel: "files" });
  const text = ask("status");
  expect(JSON.parse(text)).toEqual({
    projectOnScreen: true,
    pages: [{ address: "https://example.com/a", front: true }],
    fileOnScreen: "/w/a.ts",
    openPanels: ["files"],
  });
  expect(JSON.parse(ask("status", {}, "/other"))).toEqual({ projectOnScreen: false, pages: [] });
});

it("does nothing in the classic interface", () => {
  localStorage.setItem("thock.ui", "classic");
  expect(() => ask("status")).toThrow("classic");
});
