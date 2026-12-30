import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@thock/i18n";
import type { SessionMeta } from "@thock/ipc";
import { TooltipProvider } from "@thock/ui/shadcn/tooltip";
import { SingleUseButton } from "@thock/chat/features/chat/components/SingleUseButton";
import { isSingleUse, migrateSingleUse, resetSingleUse, setSingleUse } from "@thock/chat/features/chat/single-use";
import { SingleUseCloseDialog } from "@thock/chat/features/chat/split/SingleUseCloseDialog";
import { installSplitSync, resetSplitSyncForTests, useSplitStore } from "@thock/chat/features/chat/split/store";
import { listPanes } from "@thock/chat/features/chat/split/tree";
import { useChatStore } from "@thock/chat/features/chat/store";
import { sessionKey, type ActiveSession } from "@thock/chat/features/chat/store/persistence";
import { EMPTY_SESSION } from "@thock/chat/features/chat/store/stream";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const chat = (sessionId: string | null): ActiveSession => ({ engine: "claude", sessionId, workspacePath: "/repo" });
const DRAFT = sessionKey("claude", null, "/repo");
const steps: string[] = [];
let refuse = false;

const open = () => listPanes(useSplitStore.getState().root).flatMap((pane) => pane.tabs.map((tab) => (tab.kind === "chat" ? (tab.session.sessionId ?? "draft") : "?")));

/** The chat store's tab actions, without history and processes. */
function start(tabs: ActiveSession[]) {
  const key = (tab: ActiveSession) => sessionKey(tab.engine, tab.sessionId, tab.workspacePath);
  const show = (tab: ActiveSession) =>
    useChatStore.setState((s) => ({ active: tab, openTabs: s.openTabs.some((t) => key(t) === key(tab)) ? s.openTabs : [...s.openTabs, tab] }));
  const drop = (id: string | null) =>
    useChatStore.setState((s) => {
      const openTabs = s.openTabs.filter((tab) => tab.sessionId !== id);
      return { openTabs, active: s.active?.sessionId === id ? (openTabs[0] ?? null) : s.active };
    });
  useChatStore.setState({
    openTabs: tabs,
    active: tabs[0],
    bySession: {},
    streamingByKey: {},
    sessions: tabs.filter((tab) => tab.sessionId).map((tab) => ({ ...tab, title: `Task ${tab.sessionId}` }) as unknown as SessionMeta),
    focusTab: ((_: string, id: string | null) => show(chat(id))) as never,
    closeTab: ((_: string, id: string | null) => { steps.push(`close ${id}`); drop(id); }) as never,
    interrupt: (async (tab: ActiveSession) => void steps.push(`stop ${tab.sessionId}`)) as never,
    deleteSession: (async (_: string, id: string) => {
      steps.push(`delete ${id}`);
      if (refuse) return;
      setSingleUse(`claude/${id}`, false);
      drop(id);
    }) as never,
  });
  installSplitSync();
}

let container: HTMLDivElement;
let root: Root;
const render = (ui: React.ReactNode) => act(async () => root.render(<TooltipProvider>{ui}</TooltipProvider>));
const dialog = () => document.querySelector<HTMLElement>("[role=dialog], [role=alertdialog]");
const press = (name: string) =>
  act(async () => [...document.querySelectorAll("button")].find((b) => b.textContent === name)!.click());
const close = (id: string) => act(async () => useSplitStore.getState().closeTab(`claude/${id}`));

beforeEach(async () => {
  await i18n.changeLanguage("en");
  localStorage.clear();
  resetSingleUse();
  resetSplitSyncForTests();
  steps.length = 0;
  refuse = false;
  useSplitStore.setState({ root: null, activePaneId: null, viewport: null, closeAsk: null, discardAsk: [] });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  resetSplitSyncForTests();
  vi.restoreAllMocks();
});

describe("closing a single-use chat", () => {
  const lose = () => i18n.t("chat.singleUse.lose", { count: 1 });
  const keep = () => i18n.t("chat.singleUse.keepAndClose", { count: 1 });

  beforeEach(async () => {
    start([chat("a"), chat("b")]);
    setSingleUse("claude/a", true);
    await render(<SingleUseCloseDialog />);
  });

  it("warns that it will be lost, and does nothing until answered", async () => {
    await close("a");
    expect(dialog()!.textContent).toContain(i18n.t("chat.singleUse.closing", { count: 1 }));
    expect(dialog()!.textContent).toContain("Task a");
    expect(document.activeElement?.tagName).not.toBe("BUTTON");
    expect(open()).toContain("a");
    await press(i18n.t("common.cancel"));
    expect(dialog()).toBeNull();
    expect(open()).toContain("a");
    expect(isSingleUse("claude/a")).toBe(true);
    expect(steps).toEqual([]);
  });

  it("closed and lost: it is deleted with its tab", async () => {
    await close("a");
    await press(lose());
    expect(steps).toEqual(["delete a"]);
    expect(open()).toEqual(["b"]);
  });

  it("at work, the agent is stopped before", async () => {
    useChatStore.setState({ streamingByKey: { "claude/a": true } });
    await close("a");
    await press(lose());
    expect(steps).toEqual(["stop a", "delete a"]);
  });

  it("kept: it closes like any other and is no longer single use", async () => {
    await close("a");
    await press(keep());
    expect(steps).toEqual(["close a"]);
    expect(open()).toEqual(["b"]);
    expect(isSingleUse("claude/a")).toBe(false);
  });

  it("when it cannot be deleted the tab stays, still single use", async () => {
    refuse = true;
    await close("a");
    await press(lose());
    expect(open()).toContain("a");
    expect(isSingleUse("claude/a")).toBe(true);
  });

  it("an ordinary chat closes without a question", async () => {
    await close("b");
    expect(dialog()).toBeNull();
    expect(steps).toEqual(["close b"]);
  });

  it("several closed together are one question; the ordinary ones just close", async () => {
    resetSplitSyncForTests();
    useSplitStore.setState({ root: null, activePaneId: null });
    await act(async () => start([chat("a"), chat("b"), chat("c"), chat("d")]));
    setSingleUse("claude/c", true);
    const pane = listPanes(useSplitStore.getState().root)[0]!;
    await act(async () => useSplitStore.getState().closeOthers(pane.id, "claude/b"));
    expect(open().sort()).toEqual(["a", "b", "c"]);
    expect(dialog()!.textContent).toContain(i18n.t("chat.singleUse.closing", { count: 2 }));
    await press(i18n.t("chat.singleUse.lose", { count: 2 }));
    expect(open()).toEqual(["b"]);
    expect(steps.filter((step) => step.startsWith("delete")).sort()).toEqual(["delete a", "delete c"]);
  });

  it("another chat opened in place goes in a new tab: nothing is lost by a click", async () => {
    await act(async () => useSplitStore.getState().activateTab("claude/a"));
    await act(async () => useChatStore.setState((s) => ({ active: chat("z"), openTabs: [...s.openTabs, chat("z")] })));
    expect(open().sort()).toEqual(["a", "b", "z"]);
    expect(steps).toEqual([]);
  });

  it("a new one never used closes without a question; used, it asks", async () => {
    const add = () => act(async () => useChatStore.setState((s) => ({ active: chat(null), openTabs: [...s.openTabs, chat(null)] })));
    await add();
    setSingleUse(DRAFT, true);
    await act(async () => useSplitStore.getState().closeTab(DRAFT));
    expect(open()).not.toContain("draft");
    expect(isSingleUse(DRAFT)).toBe(false);
    await add();
    setSingleUse(DRAFT, true);
    useChatStore.setState({ bySession: { [DRAFT]: { ...EMPTY_SESSION, messages: [{ seq: 1, role: "user", text: "go", ts: null }] } } });
    await act(async () => useSplitStore.getState().closeTab(DRAFT));
    expect(dialog()).not.toBeNull();
    expect(open()).toContain("draft");
  });
});

describe("the choice", () => {
  const button = () => container.querySelector("button");

  it("is offered on a new chat, follows it, and becomes a way to keep it", async () => {
    await render(<SingleUseButton sessionKey={DRAFT} started={false} />);
    expect(button()!.getAttribute("aria-pressed")).toBe("false");
    await act(async () => button()!.click());
    expect(isSingleUse(DRAFT)).toBe(true);
    await act(async () => migrateSingleUse(DRAFT, "claude/new"));
    expect([isSingleUse(DRAFT), isSingleUse("claude/new")]).toEqual([false, true]);
    await render(<SingleUseButton sessionKey="claude/new" started />);
    // What it is, and beside it the one thing to do about it.
    expect(container.textContent).toContain(i18n.t("chat.singleUse.label"));
    expect(container.querySelectorAll("button")).toHaveLength(1);
    expect(button()!.textContent).toBe(i18n.t("chat.singleUse.keepShort"));
    await act(async () => button()!.click());
    expect(isSingleUse("claude/new")).toBe(false);
    expect(button()).toBeNull();
  });

  it("survives a restart", () => {
    setSingleUse("claude/a", true);
    resetSingleUse();
    expect(isSingleUse("claude/a")).toBe(true);
  });
});
