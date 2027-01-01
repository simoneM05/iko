import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const platform = vi.hoisted(() => ({ linux: true }));
const openFile = vi.hoisted(() => vi.fn());
const openArtifact = vi.hoisted(() => vi.fn());
const session = vi.hoisted(() => ({
  active: { engine: "claude", sessionId: "s1", workspacePath: "/w" } as Record<string, unknown> | null,
  openTabs: [] as Record<string, unknown>[],
  sessions: [] as Record<string, unknown>[],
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
const goTo = vi.hoisted(() => vi.fn(async () => {}));
const wake = vi.hoisted(() => vi.fn());
const notify = vi.hoisted(() => vi.fn());
vi.mock("./agent-chats", () => ({ goToProject: goTo, wakeChat: wake, notifyRequest: notify }));
vi.mock("@thock/files/features/files/store", () => ({
  useFilesStore: { getState: () => ({ openFile, activeFilePath: "/w/a.ts" }) },
}));
vi.mock("@thock/chat/features/chat/artifact-panel/store", () => ({
  isArtifactPage: (path: string) => path.endsWith(".html"),
  useArtifacts: { getState: () => ({ open: openArtifact }) },
}));

import { setViewOfTab, useReaders } from "@thock/workbench/features/site/readers";
import { hasUnseen, tabsOf, useSites } from "@thock/workbench/features/site/store";
import { usePanelsStore } from "../../shell/pane/use-panels";
import { ipc } from "@thock/ipc";
import { answerRequest, dropOffers, forgetRefusals, resetAgentRequests, switchesAre, useAgentRequests } from "@thock/workbench/features/agent-requests";
import { ANSWER_WAIT_MS, answerAgent, controlApp } from "./app-control";

const ask = (tool: string, args: object = {}, workspace = "/w") => controlApp({ tool, workspace, ...args });
const pages = (project = "/w") => tabsOf(useSites.getState(), project).list.map((tab) => tab.url);
const tabs = (project = "/w") => tabsOf(useSites.getState(), project);

beforeEach(() => {
  platform.linux = true;
  session.active = { engine: "claude", sessionId: "s1", workspacePath: "/w" };
  session.openTabs = [session.active, { engine: "claude", sessionId: "s2", workspacePath: "/w" }, { engine: "claude", sessionId: "o", workspacePath: "/other" }];
  session.sessions = [];
  session.streamingByKey = { "claude:s1": true };
  useSites.setState({ byProject: {}, project: null, requests: 0, shown: null });
  useReaders.setState({ byProject: {}, uses: {}, always: {}, acting: {}, stopped: {} });
  usePanelsStore.setState({ open: [] });
  openFile.mockReset();
  openArtifact.mockReset();
  localStorage.clear();
  resetAgentRequests();
  goTo.mockClear();
  wake.mockClear();
  notify.mockClear();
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

  it("goes in the project's browser as a new tab, without moving who reads another conversation", () => {
    ask("open_page", { url: "https://example.com/mine" });
    const { active } = tabs();
    session.streamingByKey = { "claude:s2": true };
    expect(ask("open_page", { url: "https://example.com/theirs" })).toContain("nothing on screen changed");
    expect(pages()).toEqual(["https://example.com/mine", "https://example.com/theirs"]);
    expect(tabs().active).toBe(active);
    expect(tabs().list.map((tab) => tab.unseen === true)).toEqual([false, true]);
    expect(useSites.getState().requests).toBe(1);
    expect(usePanelsStore.getState().open).toEqual([]);
  });

  it("two conversations at work share it: neither takes the other's page away", () => {
    session.streamingByKey = { "claude:s1": true, "claude:s2": true };
    ask("open_page", { url: "https://example.com/one" });
    ask("open_page", { url: "https://example.com/two" });
    ask("open_page", { url: "https://example.com/two" });
    expect(pages()).toEqual(["https://example.com/one", "https://example.com/two"]);
    expect(tabs().active).toBe(tabs().list[0].id);
    expect(useSites.getState().requests).toBe(0);
  });

  it.each([
    ["in the list", "claude:gone", [{ engine: "claude", sessionId: "gone", workspacePath: "/w" }]],
    ["still a draft", "new:codex:/w", []],
    ["that nobody knows", "claude:unknown", []],
  ])("a conversation at work without a tab, %s, counts as coming from behind", (_, key, sessions) => {
    session.sessions = sessions;
    session.streamingByKey = { [key]: true };
    expect(ask("open_page", { url: "https://example.com/" })).toContain("nothing on screen changed");
    expect(useSites.getState().requests).toBe(0);
  });

  it("one at work in another project does not", () => {
    session.sessions = [{ engine: "claude", sessionId: "gone", workspacePath: "/elsewhere" }];
    session.streamingByKey = { "claude:s1": true, "claude:gone": true, "new:codex:/elsewhere": true };
    expect(ask("open_page", { url: "https://example.com/" })).toContain("The user sees it");
  });

  it("takes the page of a conversation at work whose tab is gone, in a project not on screen", () => {
    session.sessions = [{ engine: "claude", sessionId: "gone", workspacePath: "/closed" }];
    session.streamingByKey = { "claude:gone": true };
    ask("open_page", { url: "https://example.com/" }, "/closed");
    expect(pages("/closed")).toEqual(["https://example.com/"]);
  });

  it("asked again from behind, the page is marked unless the user has it on screen", () => {
    ask("open_page", { url: "https://example.com/" });
    session.streamingByKey = { "claude:s2": true };
    useSites.setState({ shown: "/w" });
    expect(ask("open_page", { url: "https://example.com/" })).toContain("already on screen");
    expect(hasUnseen(useSites.getState(), "/w")).toBe(false);
    useSites.setState({ shown: null });
    expect(ask("open_page", { url: "https://example.com/" })).toContain("marked as new");
    expect(hasUnseen(useSites.getState(), "/w")).toBe(true);
    expect(tabs().list).toHaveLength(1);
  });

  it("a tab that went elsewhere since is left where it is: the page gets one of its own", () => {
    ask("open_page", { url: "https://example.com/" });
    const [{ id }] = tabs().list;
    useSites.getState().moved(id, { url: "https://example.com/form", title: "" }, "/w");
    session.streamingByKey = { "claude:s2": true };
    ask("open_page", { url: "https://example.com/" });
    expect(pages()).toEqual(["https://example.com/form", "https://example.com/"]);
    expect(tabs().active).toBe(id);
  });

  it("another conversation does not turn the open Browser to its project", () => {
    useSites.getState().open("https://example.com/theirs", "/other");
    usePanelsStore.setState({ open: ["site"] });
    session.streamingByKey = { "claude:s2": true };
    expect(() => ask("show_panel", { panel: "browser" })).toThrow("was not opened");
    expect(useSites.getState().project).toBe("/other");
    session.streamingByKey = { "claude:s1": true };
    ask("show_panel", { panel: "browser" });
    expect(useSites.getState().project).toBe("/w");
  });

  it("another conversation neither opens the closed panel nor reloads the page being looked at", () => {
    ask("open_page", { url: "https://example.com/" });
    session.streamingByKey = { "claude:s2": true };
    expect(() => ask("show_panel", { panel: "browser" })).toThrow("was not opened");
    expect(usePanelsStore.getState().open).toEqual([]);
    const { loads } = tabs().list[0];
    useSites.setState({ shown: "/w" });
    expect(() => ask("reload_page")).toThrow("was not reloaded");
    expect(tabs().list[0].loads).toBe(loads);
    useSites.setState({ shown: null });
    ask("reload_page");
    expect(tabs().list[0].loads).toBe(loads + 1);
    expect(usePanelsStore.getState().open).toEqual([]);
  });

  it("does not move the user from another project: the tab waits in its own", () => {
    expect(ask("open_page", { url: "https://example.com/" }, "/other")).toContain("nothing on screen changed");
    expect(pages("/other")).toEqual(["https://example.com/"]);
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
  const loads = () => tabs().list[0].loads;
  const before = loads();
  ask("reload_page");
  expect(loads()).toBe(before + 1);
});

const questions = () => useAgentRequests.getState().open;
const answer = (allowed: boolean | "always") => answerRequest(questions()[0].id, allowed);

describe("something of a project that is not on screen", () => {
  it.each([
    ["open_file", { path: "/other/a.ts" }, { what: "file", name: "/other/a.ts" }],
    ["show_panel", { panel: "files" }, { what: "panel", name: "files" }],
    ["open_page", { url: "https://example.com/a?key=1" }, { what: "page", name: "https://example.com/a" }],
  ])("%s changes nothing and offers it", async (tool, args, shown) => {
    expect(ask(tool, args, "/other")).toMatch(/nothing on screen changed/i);
    expect(openFile).not.toHaveBeenCalled();
    expect(usePanelsStore.getState().open).toEqual([]);
    expect(questions()).toMatchObject([{ project: "/other", wanted: { kind: "show", ...shown } }]);
    await answer(true);
    expect(goTo).toHaveBeenCalledWith("/other", null);
    expect(tool === "open_file" ? openFile.mock.calls.length : usePanelsStore.getState().open.length).toBe(1);
    expect(questions()).toEqual([]);
  });

  it("is not offered twice after a no", async () => {
    ask("open_file", { path: "/other/a.ts" }, "/other");
    await answer(false);
    expect(goTo).not.toHaveBeenCalled();
    expect(() => ask("open_file", { path: "/other/a.ts" }, "/other")).toThrow("Do not offer it again");
    expect(questions()).toEqual([]);
  });

  it("its page is loaded again out of sight, unless it is being looked at", () => {
    expect(() => ask("reload_page", {}, "/other")).toThrow("No page is open");
    useSites.getState().open("https://example.com/", "/other");
    const { loads } = tabs("/other").list[0];
    ask("reload_page", {}, "/other");
    expect(tabs("/other").list[0].loads).toBe(loads + 1);
    useSites.setState({ shown: "/other" });
    expect(() => ask("reload_page", {}, "/other")).toThrow("was not reloaded");
  });
});

describe("a call that needs the user", () => {
  const site = "https://example.com";
  const call = (tool: string, args: object = {}) => {
    const done = answerAgent({ tool, workspace: "/w", ...args });
    done.catch(() => {});
    return done;
  };
  beforeEach(() => {
    vi.useFakeTimers();
    useSites.getState().open(`${site}/a`, "/w");
    setViewOfTab(tabs().active!, 41);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("goes on by itself when the user allows it, here or in the Browser panel", async () => {
    const first = call("read_page");
    expect(questions()).toMatchObject([{ wanted: { kind: "site", site, uses: false } }]);
    await answer(true);
    await expect(first).resolves.toEqual({ view: 41, origin: site });
    useSites.setState({ shown: "/w" });
    const second = call("use_page", { action: "click" });
    useReaders.getState().answerUse("/w", site, true);
    await expect(second).resolves.toEqual({ view: 41, origin: site });
    expect(questions()).toEqual([]);
    expect(wake).not.toHaveBeenCalled();
  });

  it("allowed for good, it is asked in no project any more", async () => {
    const saved = vi.spyOn(ipc, "setAppSite").mockRejectedValueOnce(new Error("disk full")).mockResolvedValue();
    const first = call("read_page");
    useSites.getState().open(`${site}/a`, "/other");
    const other = answerAgent({ tool: "read_page", workspace: "/other" });
    other.catch(() => {});
    expect(questions()).toHaveLength(2);
    await expect(answer("always")).rejects.toThrow("disk full");
    expect(questions()).toHaveLength(2);
    await answer("always");
    expect(saved).toHaveBeenLastCalledWith(site, "read");
    await expect(first).resolves.toEqual({ view: 41, origin: site });
    expect(questions()).toEqual([]);
    // Reading for good is not using.
    expect(useReaders.getState().askUse("/other", site)).toBe("asked");
    await useReaders.getState().keep("/other", site, "use");
    expect(useReaders.getState().askUse("/w", site)).toBe("allowed");
    saved.mockRestore();
  });

  it("knows from the start what was allowed for good, and a no of a project comes first", async () => {
    const readers = () => useReaders.getState();
    readers().answer("/other", site, false);
    const first = call("read_page");
    readers().known({ [site]: "use" });
    await expect(first).resolves.toEqual({ view: 41, origin: site });
    expect([readers().askUse("/w", site), readers().ask("/other", site), readers().askUse("/other", site)]).toEqual(["allowed", "denied", "denied"]);
    readers().forgetUses();
    expect([readers().always, readers().askUse("/w", site)]).toEqual([{ [site]: "read" }, "asked"]);
    readers().forget();
    expect(readers().ask("/w", site)).toBe("asked");
  });

  it("ends with a no, and is not asked again", async () => {
    const first = call("read_page");
    await answer(false);
    await expect(first).rejects.toThrow("Do not ask again");
    await expect(call("read_page")).rejects.toThrow("Do not ask again");
    expect(questions()).toEqual([]);
  });

  it("stops waiting in time, and a yes that comes later wakes the chat that asked", async () => {
    const first = call("read_page");
    await vi.advanceTimersByTimeAsync(ANSWER_WAIT_MS);
    await expect(first).rejects.toThrow("Kitsubi starts you again");
    expect(ANSWER_WAIT_MS).toBeLessThan(40_000);
    await answer(true);
    expect(wake).toHaveBeenCalledTimes(1);
    expect(wake.mock.calls[0][0]).toBe("claude:s1");
    expect(wake.mock.calls[0][1]).toContain(`read ${site}`);
  });

  it("a late no wakes nobody", async () => {
    const first = call("read_page");
    await vi.advanceTimersByTimeAsync(ANSWER_WAIT_MS);
    await expect(first).rejects.toThrow();
    await answer(false);
    expect(wake).not.toHaveBeenCalled();
  });

  it("with two chats at work it is not known which one asked: neither is woken", async () => {
    session.streamingByKey = { "claude:s1": true, "claude:s2": true };
    const first = call("read_page");
    await vi.advanceTimersByTimeAsync(ANSWER_WAIT_MS);
    await expect(first).rejects.toThrow("write to you");
    await answer(true);
    expect(wake).not.toHaveBeenCalled();
  });

  it("reading turned off is a question, and the site one of its own", async () => {
    const on = vi.spyOn(ipc, "setAppReadPages").mockResolvedValue();
    const first = call("read_page", { off: "read" });
    expect(questions()).toMatchObject([{ wanted: { kind: "switch", off: "read" } }]);
    expect(on).not.toHaveBeenCalled();
    await answer(true);
    expect(on).toHaveBeenCalledWith(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(questions()).toMatchObject([{ wanted: { kind: "site", site } }]);
    await answer(true);
    await expect(first).resolves.toEqual({ view: 41, origin: site });
  });

  it("turns on only what is off, and one switch refused is not asked with the other", async () => {
    const read = vi.spyOn(ipc, "setAppReadPages").mockResolvedValue();
    const use = vi.spyOn(ipc, "setAppUsePages").mockResolvedValue();
    void call("use_page", { action: "click", off: "use" });
    await answer(true);
    expect([read.mock.calls.length, use.mock.calls.length]).toEqual([0, 1]);
    resetAgentRequests();
    const first = call("read_page", { off: "read" });
    const both = call("use_page", { action: "click", off: "both" });
    expect(questions()).toHaveLength(2);
    await answer(false);
    await expect(first).rejects.toThrow("Do not ask again");
    await expect(both).rejects.toThrow("Do not ask again");
    await expect(call("use_page", { action: "click", off: "both" })).rejects.toThrow("Do not ask again");
    expect(questions()).toEqual([]);
  });

  it("what is changed in the settings answers the question, or takes it away", async () => {
    const first = call("read_page", { off: "read" });
    switchesAre({ app: true, read: true, use: false });
    await vi.advanceTimersByTimeAsync(0);
    expect(questions()).toMatchObject([{ wanted: { kind: "site" } }]);
    switchesAre({ app: false, read: true, use: true });
    await expect(first).rejects.toThrow("the question is gone");
    expect(questions()).toEqual([]);
  });

  it("a question taken away promises nothing", async () => {
    const first = call("read_page");
    useReaders.getState().forget();
    await expect(first).rejects.toThrow("the question is gone");
    expect(wake).not.toHaveBeenCalled();
  });

  it("a no lasts until the user writes in that project", async () => {
    const first = call("ask_file", { path: "/tmp/p.html" });
    await answer(false);
    await expect(first).rejects.toThrow("Do not ask again");
    forgetRefusals("/other");
    await expect(call("ask_file", { path: "/tmp/p.html" })).rejects.toThrow("Do not ask again");
    forgetRefusals("/w");
    void call("ask_file", { path: "/tmp/p.html" });
    expect(questions()).toHaveLength(1);
  });

  it("two projects that want the same file get one question, and the chat that stopped waiting is woken", async () => {
    vi.spyOn(ipc, "allowAgentFile").mockResolvedValue();
    session.streamingByKey = { "claude:s1": true, "claude:o": true };
    const first = call("ask_file", { path: "/tmp/p.html" });
    await vi.advanceTimersByTimeAsync(ANSWER_WAIT_MS);
    await expect(first).rejects.toThrow("Kitsubi starts you again");
    const second = answerAgent({ tool: "ask_file", workspace: "/other", path: "/tmp/p.html" });
    expect(questions()).toHaveLength(1);
    await answer(true);
    await expect(second).resolves.toBe("allowed");
    expect(wake.mock.calls.map(([key]) => key)).toEqual(["claude:s1"]);
  });

  it("tells the user of a question, once, and not of what it only wants to show", async () => {
    void call("read_page");
    void call("read_page");
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0]).toMatchObject(["claude:s1", { wanted: { kind: "site" } }]);
    ask("open_file", { path: "/other/a.ts" }, "/other");
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it("offers one thing of a project, the last, until the user goes there", () => {
    ask("open_file", { path: "/other/a.ts" }, "/other");
    ask("open_file", { path: "/other/b.ts" }, "/other");
    expect(questions()).toMatchObject([{ wanted: { kind: "show", name: "/other/b.ts" } }]);
    dropOffers("/w");
    expect(questions()).toHaveLength(1);
    dropOffers("/other");
    expect(questions()).toEqual([]);
  });

  it("the classic interface says what to do with a file outside", async () => {
    localStorage.setItem("thock.ui", "classic");
    await expect(call("ask_file", { path: "/tmp/p.html" })).rejects.toThrow("Put a copy in the project");
  });

  it("a switch that cannot be saved leaves the question open", async () => {
    vi.spyOn(ipc, "setAppReadPages").mockRejectedValue(new Error("disk full"));
    void call("read_page", { off: "read" });
    await expect(answer(true)).rejects.toThrow("disk full");
    expect(questions()).toHaveLength(1);
  });

  it("a file outside the projects is allowed alone, for what was asked", async () => {
    const allow = vi.spyOn(ipc, "allowAgentFile").mockResolvedValue();
    const first = call("ask_file", { path: "/tmp/p.html", publish: true });
    expect(questions()).toMatchObject([{ wanted: { kind: "file", path: "/tmp/p.html", publish: true } }]);
    await answer(true);
    expect(allow).toHaveBeenCalledWith("/tmp/p.html", true);
    await expect(first).resolves.toBe("allowed");
    const other = call("ask_file", { path: "/tmp/p.html", publish: false });
    expect(questions()).toHaveLength(1);
    await answer(false);
    await expect(other).rejects.toThrow("Do not ask again");
  });
});

it("tells what is open without what follows an address", () => {
  ask("open_page", { url: "https://example.com/a?key=secret#t" });
  ask("show_panel", { panel: "files" });
  const text = ask("status") as string;
  expect(JSON.parse(text)).toEqual({
    projectOnScreen: true,
    pages: [{ address: "https://example.com/a", front: true }],
    fileOnScreen: "/w/a.ts",
    openPanels: ["files"],
  });
  expect(JSON.parse(ask("status", {}, "/other") as string)).toEqual({ projectOnScreen: false, pages: [] });
});

describe.each(["read_page", "page_image"])("%s", (tool) => {
  const site = "https://example.com";
  const allow = (yes: boolean, project = "/w") => useReaders.getState().answer(project, site, yes);
  const front = (project = "/w") => tabs(project).active!;

  it("reads nothing before the user allowed the site, and shows them the question", () => {
    useSites.getState().open(`${site}/a?key=secret`, "/w");
    expect(() => ask(tool)).toThrow(`has to allow ${site} first`);
    expect(useReaders.getState().byProject).toEqual({ "/w": { [site]: "asked" } });
    expect(usePanelsStore.getState().open).toEqual(["site"]);
    expect(() => ask(tool)).toThrow("Nothing was read");
  });

  it("gives the view of the page in front once allowed", () => {
    useSites.getState().open(`${site}/a`, "/w");
    allow(true);
    expect(() => ask(tool)).toThrow("not loaded yet");
    setViewOfTab(front(), 41);
    expect(ask(tool)).toEqual({ view: 41, origin: site });
    setViewOfTab(front(), null);
  });

  it("takes a no for good, and asks again for another site", () => {
    useSites.getState().open(`${site}/a`, "/w");
    allow(false);
    expect(() => ask(tool)).toThrow("Do not ask again");
    useSites.getState().open("https://example.org/", "/w");
    expect(() => ask(tool)).toThrow("has to allow https://example.org first");
  });

  it("a yes given in a project says nothing for another", () => {
    useSites.getState().open(`${site}/a`, "/other");
    allow(true);
    expect(() => ask(tool, {}, "/other")).toThrow("has to allow");
  });

  it("from behind it marks the tab and opens no panel", () => {
    useSites.getState().open(`${site}/a`, "/other");
    expect(() => ask(tool, {}, "/other")).toThrow("has to allow");
    expect(usePanelsStore.getState().open).toEqual([]);
    expect(pages("/other")).toEqual([`${site}/a`]);
    expect(hasUnseen(useSites.getState(), "/other")).toBe(true);
  });

  it("has nothing to give without a page, nor where a site of this computer is in a frame", () => {
    expect(() => ask(tool)).toThrow("No page is open");
    platform.linux = false;
    useSites.getState().open("http://localhost:5173/", "/w");
    expect(() => ask(tool)).toThrow("read it with your own tools.");
    expect(useReaders.getState().byProject).toEqual({});
  });

  it.each(["http://localhost:5173", "http://127.0.0.1:5173", "http://shop.localhost:5173"])("reads a site of this computer: %s", (origin) => {
    useSites.getState().open(`${origin}/cart`, "/w");
    expect(() => ask(tool)).toThrow(`has to allow ${origin} first`);
  });
});

describe("use_page", () => {
  const site = "https://example.com";
  const readers = () => useReaders.getState();
  const use = (action = "click", workspace = "/w") => ask("use_page", { action }, workspace);
  const ready = () => {
    useSites.getState().open(`${site}/a`, "/w");
    useSites.setState({ shown: "/w" });
    setViewOfTab(tabs().active!, 41);
  };

  it("asks the user for it, also where reading is already allowed", () => {
    ready();
    readers().answer("/w", site, true);
    expect(() => use()).toThrow(`has to let agents use ${site} first`);
    expect(readers().uses).toEqual({ "/w": { [site]: "asked" } });
    expect(readers().acting).toEqual({});
    expect(ask("read_page")).toEqual({ view: 41, origin: site });
  });

  it("a yes to using is one to reading, and a no leaves reading alone", () => {
    ready();
    readers().answerUse("/w", site, true);
    expect(use()).toEqual({ view: 41, origin: site });
    expect(ask("read_page")).toEqual({ view: 41, origin: site });
    readers().answerUse("/w", site, false);
    expect(() => use()).toThrow("Do not ask again");
    expect(ask("read_page")).toEqual({ view: 41, origin: site });
  });

  it("takes an address only as text", () => {
    expect(() => ask("open_page", { url: ["https://example.com/a"] })).toThrow();
    expect(pages()).not.toContain("https://example.com/a");
  });

  it("does not use a site it may not read", () => {
    ready();
    readers().answer("/w", site, false);
    expect(() => use()).toThrow("Do not ask again");
    expect(readers().uses).toEqual({});
    readers().answerUse("/w", site, true);
    readers().answer("/w", site, false);
    readers().answer("/w", site, true);
    expect(() => use()).toThrow("Do not ask again");
  });

  it("says what is being done, to be shown over the page", () => {
    ready();
    readers().answerUse("/w", site, true);
    use("type");
    expect(readers().acting["/w"]).toMatchObject({ action: "type", site });
  });

  it("does nothing more once stopped, until the user lets it go on", () => {
    ready();
    readers().answerUse("/w", site, true);
    readers().stop("/w");
    expect(() => use()).toThrow("The user stopped you");
    expect(readers().acting).toEqual({});
    readers().goOn("/w");
    expect(use()).toEqual({ view: 41, origin: site });
  });

  it("only in a page on screen: it is brought there, but not over what the user looks at", () => {
    ready();
    readers().answerUse("/w", site, true);
    useSites.setState({ shown: null });
    expect(() => use()).toThrow("It is now: try again");
    expect(usePanelsStore.getState().open).toEqual(["site"]);
    usePanelsStore.setState({ open: [] });
    session.streamingByKey = { "claude:s1": true, "claude:s2": true };
    expect(() => use()).toThrow("not on screen");
    expect(usePanelsStore.getState().open).toEqual([]);
    expect(readers().acting).toEqual({});
  });

  it("turning it off forgets what was said of using, not of reading", () => {
    readers().answerUse("/w", site, true);
    readers().forgetUses();
    expect([readers().uses, readers().byProject]).toEqual([{}, { "/w": { [site]: "allowed" } }]);
    readers().answerUse("/w", site, true);
    readers().forget();
    expect([readers().uses, readers().byProject]).toEqual([{}, {}]);
  });
});

it("does nothing in the classic interface", () => {
  localStorage.setItem("thock.ui", "classic");
  expect(() => ask("status")).toThrow("classic");
});
