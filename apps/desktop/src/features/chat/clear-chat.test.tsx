import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@thock/i18n";
import { ipc } from "@thock/ipc";
import { TooltipProvider } from "@thock/ui/shadcn/tooltip";
import { ClearedNotice } from "@thock/chat/features/chat/components/ClearedNotice";
import { isSingleUse, resetSingleUse, setSingleUse } from "@thock/chat/features/chat/single-use";
import { ClearChatDialog } from "@thock/chat/features/chat/split/ClearChatDialog";
import { installSplitSync, resetSplitSyncForTests, useSplitStore } from "@thock/chat/features/chat/split/store";
import { listPanes } from "@thock/chat/features/chat/split/tree";
import { useChatStore } from "@thock/chat/features/chat/store";
import { sessionKey, type ActiveSession } from "@thock/chat/features/chat/store/persistence";
import { bindActionErrorReporter } from "@thock/workbench/session";
import { EMPTY_SESSION } from "@thock/chat/features/chat/store/stream";

vi.mock("@thock/ipc", async (original) => ({
  ...(await original<typeof import("@thock/ipc")>()),
  ipc: { closeIdleProcess: vi.fn(async () => {}), interruptSession: vi.fn(async () => true) },
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const WS = "/repo";
const chat = (sessionId: string | null, engine = "claude"): ActiveSession => ({ engine, sessionId, workspacePath: WS });
const DRAFT = sessionKey("claude", null, WS);
const said = (text: string) => ({ ...EMPTY_SESSION, messages: [{ seq: 1, role: "user", text, ts: null }] });
const queued = (id: string) => ({ id, text: "later", images: [], queuedAt: 1 });
const interrupt = vi.fn(async () => {});
const deleteSession = vi.fn(async () => {});

const panes = () =>
  listPanes(useSplitStore.getState().root).map((pane) => pane.tabs.map((tab) => (tab.kind === "chat" ? (tab.session.sessionId ?? "empty") : "?")));
const store = () => useChatStore.getState();
const clear = (session = chat("b")) => act(async () => useSplitStore.getState().clearChat(session));
const dialog = () => document.querySelector<HTMLElement>("[role=dialog], [role=alertdialog]");
const press = (name: string) =>
  act(async () => [...document.querySelectorAll("button")].find((b) => b.textContent === name)!.click());

bindActionErrorReporter((message) => useChatStore.setState({ actionError: message }));

let container: HTMLDivElement;
let root: Root;
function Notice() {
  return <ClearedNotice session={useChatStore((s) => s.active)} />;
}

beforeEach(async () => {
  await i18n.changeLanguage("en");
  localStorage.clear();
  resetSingleUse();
  resetSplitSyncForTests();
  vi.clearAllMocks();
  useSplitStore.setState({ root: null, activePaneId: null, viewport: null, closeAsk: null, discardAsk: [], clearAsk: null });
  const tabs = [chat("a"), chat("b"), chat("c")];
  useChatStore.setState({
    openTabs: tabs,
    active: tabs[0],
    activeEngine: "claude",
    bySession: { "claude/a": said("a"), "claude/b": { ...said("b"), requestedModel: "opus", activeEffort: "high" }, "claude/c": said("c") } as never,
    streamingByKey: {},
    archivedSessionKeys: {},
    actionError: null,
    models: { claude: "sonnet" },
    efforts: { claude: "low" },
    selectSession: (async (engine: string, id: string) =>
      useChatStore.setState((s) => ({ active: s.openTabs.find((t) => t.engine === engine && t.sessionId === id)! }))) as never,
    focusTab: ((engine: string, id: string | null) =>
      useChatStore.setState((s) => ({ active: s.openTabs.find((t) => t.engine === engine && t.sessionId === id)! }))) as never,
    interrupt: interrupt as never,
    deleteSession: deleteSession as never,
  });
  installSplitSync();
  useSplitStore.getState().activateTab("claude/b");
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root.render(<TooltipProvider><ClearChatDialog /><Notice /></TooltipProvider>));
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  resetSplitSyncForTests();
});

describe("/clear", () => {
  it("puts an empty chat in the same tab, with the same engine, model and effort", async () => {
    // The default engine moved elsewhere: /clear does not follow it.
    useChatStore.setState({ activeEngine: "codex" });
    await clear();
    expect(panes()).toEqual([["a", "empty", "c"]]);
    expect(store().openTabs.map((t) => t.sessionId)).toEqual(["a", null, "c"]);
    expect(store().active).toMatchObject({ engine: "claude", sessionId: null, workspacePath: WS, model: "opus", effort: "high" });
    expect(store().activeEngine).toBe("claude");
    expect(dialog()).toBeNull();
    expect(deleteSession).not.toHaveBeenCalled();
    expect(ipc.closeIdleProcess).toHaveBeenCalledWith("b");
  });

  it("offers the previous one back, in the same tab", async () => {
    await clear();
    expect(container.textContent).toContain(i18n.t("chat.clear.done"));
    await press(i18n.t("chat.clear.reopen"));
    expect(panes()).toEqual([["a", "b", "c"]]);
    expect(store().active?.sessionId).toBe("b");
    expect(container.textContent).toBe("");
  });

  it("stops offering it once a message left, also to the next new chat", async () => {
    await clear();
    await act(async () => useChatStore.setState((s) => ({ bySession: { ...s.bySession, [DRAFT]: said("hi") as never } })));
    expect(container.textContent).toBe("");
    await act(async () => useChatStore.setState(({ bySession: { [DRAFT]: _, ...bySession } }) => ({ bySession })));
    expect(container.textContent).toBe("");
  });

  it("a pinned tab stays pinned, there and back", async () => {
    await act(async () => useSplitStore.getState().setPinned("claude/b", true));
    await clear();
    expect(listPanes(useSplitStore.getState().root)[0].pinned).toEqual([DRAFT]);
    await press(i18n.t("chat.clear.reopen"));
    expect(listPanes(useSplitStore.getState().root)[0].pinned).toEqual(["claude/b"]);
  });

  it("does nothing to an empty chat", async () => {
    await clear();
    const before = useSplitStore.getState().root;
    await clear(chat(null));
    expect(useSplitStore.getState().root).toBe(before);
    expect(store().openTabs).toHaveLength(3);
  });

  it("an empty chat of the project open elsewhere moves into this tab", async () => {
    await act(async () => useSplitStore.getState().dropItem({ kind: "chat", session: chat(null) }, listPanes(useSplitStore.getState().root)[0].id, "right"));
    expect(panes()).toEqual([["a", "b", "c"], ["empty"]]);
    await clear();
    expect(panes()).toEqual([["a", "empty", "c"]]);
    expect(store().openTabs.filter((t) => t.sessionId === null)).toHaveLength(1);
  });

  it("a reply being written: asks, and stops it only on yes", async () => {
    useChatStore.setState({ streamingByKey: { "claude/b": true } });
    await clear();
    expect(dialog()!.textContent).toContain(i18n.t("chat.clear.stops"));
    expect(document.activeElement?.tagName).not.toBe("BUTTON");
    expect(panes()).toEqual([["a", "b", "c"]]);
    await press(i18n.t("common.cancel"));
    expect(interrupt).not.toHaveBeenCalled();
    expect(panes()).toEqual([["a", "b", "c"]]);
    await clear();
    await press(i18n.t("chat.clear.confirm"));
    expect(interrupt).toHaveBeenCalledWith(chat("b"));
    expect(panes()).toEqual([["a", "empty", "c"]]);
  });

  it("waiting messages are never dropped without a word", async () => {
    useChatStore.setState((s) => ({ bySession: { ...s.bySession, "claude/b": { ...s.bySession["claude/b"], queue: [queued("1"), queued("2")] } as never } }));
    await clear();
    expect(dialog()!.textContent).toContain(i18n.t("chat.clear.queued", { count: 2 }));
    await press(i18n.t("chat.clear.confirm"));
    expect(store().bySession["claude/b"].queue).toEqual([]);
    expect(panes()).toEqual([["a", "empty", "c"]]);
  });

  it("a single-use chat: deleted, or kept and offered back", async () => {
    setSingleUse("claude/b", true);
    await clear();
    expect(dialog()!.textContent).toContain(i18n.t("chat.singleUse.closing", { count: 1 }));
    await press(i18n.t("chat.clear.lose"));
    expect(deleteSession).toHaveBeenCalledWith("claude", "b");
    expect(container.textContent).toBe("");
    expect(isSingleUse(DRAFT)).toBe(false);
  });

  it("a single-use chat kept is an ordinary one from then on", async () => {
    setSingleUse("claude/b", true);
    await clear();
    await press(i18n.t("chat.clear.keep"));
    expect(deleteSession).not.toHaveBeenCalled();
    expect(isSingleUse("claude/b")).toBe(false);
    expect(container.textContent).toContain(i18n.t("chat.clear.done"));
  });

  it("another new chat of the project still starting: says so and changes nothing", async () => {
    await act(async () => useChatStore.setState((s) => ({ openTabs: [...s.openTabs, chat(null)], bySession: { ...s.bySession, [DRAFT]: said("go") as never }, streamingByKey: { [DRAFT]: true } })));
    await clear();
    expect(store().actionError).toBe(i18n.t("chat.clear.starting"));
    expect(store().active?.sessionId).toBe("b");
  });

  it("a first message that failed has nothing to go back to: the tab is just emptied", async () => {
    await clear();
    await act(async () => useChatStore.setState((s) => ({ bySession: { ...s.bySession, [DRAFT]: { ...said("go"), error: "no" } as never } })));
    await clear(chat(null));
    expect(store().bySession[DRAFT]).toBeUndefined();
    expect(panes()).toEqual([["a", "empty", "c"]]);
  });
});
