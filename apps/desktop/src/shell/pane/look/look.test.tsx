// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import i18n from "@thock/i18n";
import type { GitStatus, Workspace, WorktreeInfo } from "@thock/ipc";

const ipc = vi.hoisted(() => ({ gitWorktreeList: vi.fn(), gitLookAtWorktree: vi.fn(), gitStatus: vi.fn(), addWorktreeWorkspace: vi.fn() }));
vi.mock("@thock/ipc", async (original) => {
  const real = await original<{ ipc: object }>();
  return { ...real, ipc: { ...real.ipc, ...ipc } };
});
vi.mock("@thock/ipc/platform", async (original) => ({ ...(await original<object>()), isWeb: false }));
const report = vi.hoisted(() => vi.fn());
vi.mock("@thock/workbench/session", async (original) => ({ ...(await original<object>()), reportActionError: report }));

import { useChatStore } from "@thock/chat/features/chat/store";
import { sessionKey } from "@thock/chat/features/chat/store/persistence";
import { carryLook, checkLook, dropLook, lookAt, LOOKING_KEY, useLookedFolder, useLooking } from "@thock/workbench/looking";
import { LookStrip } from "./LookStrip";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const tree = (path: string, branch: string | null, more: Partial<WorktreeInfo> = {}): WorktreeInfo => ({ path, branch, head: "abc1234def", isMain: false, locked: false, prunable: false, ...more });
const MAIN = tree("/app", "main", { isMain: true });
const FIX = tree("/wt/fix", "fix/one");
const status = (n: number) => ({ branch: "x", staged: [], untracked: [], unstaged: Array.from({ length: n }, (_, i) => ({ path: `f${i}`, status: "M" })) }) as unknown as GitStatus;
const T = (key: string, options?: Record<string, unknown>) => i18n.t(`worktree.look.${key}`, options);

let root: Root;
let host: HTMLDivElement;
const folders: Record<string, string | null> = {};
function Panel({ chat }: { chat: string }) {
  folders[chat] = useLookedFolder(chat, "/app");
  return <div data-chat={chat}><LookStrip pane="changes" chat={chat} project="/app" /></div>;
}
const render = (...chats: string[]) => act(async () => root.render(<>{chats.map((chat) => <Panel key={chat} chat={chat} />)}</>));
const strip = (chat = "a") => host.querySelector<HTMLElement>(`[data-chat="${chat}"] [data-look]`);
const press = (text: string) => act(async () => {
  const buttons = [...document.querySelectorAll<HTMLButtonElement>("button")];
  const button = buttons.find((b) => b.textContent === text || b.getAttribute("aria-label") === text) ?? buttons.find((b) => b.textContent?.includes(text));
  if (!button) throw new Error(`no button "${text}"`);
  button.click();
  await new Promise((done) => setTimeout(done));
});

beforeEach(() => {
  localStorage.clear();
  useLooking.setState({ looks: {}, opened: new Set(), lists: {}, failed: {}, gone: {}, dismissed: {}, asked: null });
  useChatStore.setState({ bySession: {}, workspaces: [{ id: "w", path: "/app", name: "app" } as Workspace] });
  ipc.gitWorktreeList.mockReset().mockResolvedValue([MAIN, FIX]);
  ipc.gitLookAtWorktree.mockReset().mockImplementation(async (_project: string, path: string) => ({ ...FIX, path }));
  ipc.gitStatus.mockReset().mockImplementation(async (path: string) => status(path === FIX.path ? 3 : 0));
  ipc.addWorktreeWorkspace.mockReset().mockResolvedValue({});
  report.mockReset();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

it("is not there with nothing to choose", async () => {
  ipc.gitWorktreeList.mockResolvedValue([MAIN]);
  await checkLook("a", "/app");
  await render("a");
  expect(strip()).toBeNull();
  ipc.gitWorktreeList.mockRejectedValue(new Error("NOT_A_REPO"));
  await act(() => checkLook("a", "/app"));
  expect(strip()).toBeNull();
  expect(useLooking.getState().failed).toEqual({});
});

it("chooses a worktree for one conversation only, and remembers it", async () => {
  await checkLook("a", "/app");
  await render("a", "b");
  await press(T("current", { name: "main" }));
  expect(document.body.textContent).toContain(i18n.t("git.fileCount", { count: 3 }));
  await press("fix/one");
  expect(folders).toMatchObject({ a: "/wt/fix", b: "/app" });
  expect(strip()!.textContent).toContain("fix/one");
  expect(strip("b")!.textContent).toContain("main");
  expect(JSON.parse(localStorage.getItem(LOOKING_KEY)!)).toEqual({ a: { path: "/wt/fix", branch: "fix/one" } });
  await press(T("back"));
  expect(folders.a).toBe("/app");
});

it("stays where it is when the worktree cannot be opened", async () => {
  await checkLook("a", "/app");
  await render("a");
  ipc.gitLookAtWorktree.mockRejectedValue(new Error("WORKTREE_NOT_LISTED"));
  await press(T("current", { name: "main" }));
  await press("fix/one");
  expect(folders.a).toBe("/app");
  expect(report).toHaveBeenCalledWith("WORKTREE_NOT_LISTED");
});

it("shows a remembered worktree only once it is opened again", async () => {
  useLooking.setState({ looks: { a: { path: "/wt/fix", branch: "fix/one" } } });
  await render("a");
  expect(folders.a).toBe("/app");
  await act(() => checkLook("a", "/app"));
  expect(folders.a).toBe("/wt/fix");
});

it("goes back and says so when the worktree is deleted", async () => {
  await lookAt("a", "/app", "/wt/fix");
  await render("a");
  ipc.gitWorktreeList.mockResolvedValue([MAIN]);
  ipc.gitLookAtWorktree.mockRejectedValue(new Error("WORKTREE_MISSING"));
  await act(() => checkLook("a", "/app"));
  expect(folders.a).toBe("/app");
  expect(strip()!.textContent).toContain(T("gone", { name: "fix/one" }));
  await press(i18n.t("common.close"));
  expect(strip()).toBeNull();
});

it("does not take a passing error for a deleted worktree", async () => {
  await lookAt("a", "/app", "/wt/fix");
  await render("a");
  ipc.gitLookAtWorktree.mockRejectedValue(new Error("timeout"));
  await act(() => checkLook("a", "/app"));
  expect(folders.a).toBe("/wt/fix");
});

it("says where the agent works and changes nothing by itself", async () => {
  useChatStore.setState({ bySession: { a: { messages: [{ role: "tool", text: "Edit", path: "/wt/fix/a.ts" }], streaming: false } } } as never);
  await checkLook("a", "/app");
  await render("a");
  expect(strip()!.textContent).toContain(T("agent", { name: "fix/one" }));
  expect(folders.a).toBe("/app");
  await press(T("go"));
  expect(folders.a).toBe("/wt/fix");
  expect(strip()!.textContent).not.toContain(T("agent", { name: "fix/one" }));
});

it("opens a conversation in the worktree, under its project", async () => {
  const startNewChat = vi.fn();
  useChatStore.setState({ startNewChat, refreshWorkspaces: vi.fn(async () => {}) });
  await checkLook("a", "/app");
  await lookAt("a", "/app", "/wt/fix");
  await render("a");
  await press(T("current", { name: "fix/one" }));
  await press(T("talk"));
  expect(ipc.addWorktreeWorkspace).toHaveBeenCalledWith("/wt/fix", "w", { worktree: { branch: "fix/one" } });
  expect(startNewChat).toHaveBeenCalledWith("/wt/fix", undefined, expect.any(Function));
});

it("says why a remembered worktree is not opened", async () => {
  useLooking.setState({ looks: { a: { path: "/wt/fix", branch: "fix/one" } } });
  ipc.gitLookAtWorktree.mockRejectedValue(new Error("timeout"));
  await render("a");
  await act(() => checkLook("a", "/app"));
  expect(strip()!.textContent).toContain(T("notOpened", { name: "fix/one", reason: "timeout" }));
  await press(i18n.t("common.close"));
  expect(useLooking.getState().looks).toEqual({});
});

it("takes note of a check even if another conversation chose meanwhile", async () => {
  useLooking.setState({ looks: { a: { path: "/wt/fix", branch: "fix/one" } } });
  let answer = (_: WorktreeInfo) => {};
  ipc.gitLookAtWorktree.mockImplementationOnce(() => new Promise<WorktreeInfo>((done) => { answer = done; }));
  const check = checkLook("a", "/app");
  await vi.waitFor(() => expect(ipc.gitLookAtWorktree).toHaveBeenCalled());
  localStorage.setItem(LOOKING_KEY, JSON.stringify(useLooking.getState().looks));
  await lookAt("b", "/app", "/wt/other");
  answer(FIX);
  await check;
  expect(useLooking.getState().opened.has("/wt/fix")).toBe(true);
});

it("a choice still being opened follows the conversation, or goes with it", async () => {
  for (const closed of [false, true]) {
    let answer = (_: WorktreeInfo) => {};
    ipc.gitLookAtWorktree.mockImplementationOnce(() => new Promise<WorktreeInfo>((done) => { answer = done; }));
    const choice = lookAt("new:claude:/app", "/app", "/wt/fix");
    if (closed) dropLook("new:claude:/app");
    else carryLook("new:claude:/app", "claude/1");
    answer(FIX);
    await choice;
    expect(Object.keys(useLooking.getState().looks)).toEqual(closed ? [] : ["claude/1"]);
    useLooking.setState({ looks: {} });
    localStorage.clear();
  }
});

it("a conversation never started leaves nothing to the next one", async () => {
  const pending = { engine: "claude", sessionId: null, workspacePath: "/app" };
  const key = sessionKey("claude", null, "/app");
  await lookAt(key, "/app", "/wt/fix");
  useChatStore.setState({ openTabs: [pending], active: pending } as never);
  useChatStore.getState().closeTab("claude", null, "/app");
  expect(useLooking.getState().looks).toEqual({});
});

it("follows a new conversation that gets its id", async () => {
  await lookAt("new:claude:/app", "/app", "/wt/fix");
  carryLook("new:claude:/app", "claude/1");
  expect(Object.keys(useLooking.getState().looks)).toEqual(["claude/1"]);
});
