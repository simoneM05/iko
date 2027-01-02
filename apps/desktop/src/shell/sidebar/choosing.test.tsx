import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@thock/i18n";
import { ipc, type SessionMeta } from "@thock/ipc";
import { useChatStore } from "@thock/chat/features/chat/store";
import { sessionKey } from "@thock/chat/features/chat/store/persistence";
import { TooltipProvider } from "@thock/ui/shadcn/tooltip";
import { setUiPref } from "@thock/ui/kit/ui-prefs";
import { useChatSelection } from "@thock/workbench/features/select/selection";
import { ProjectSidebar } from "./ProjectSidebar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const initial = useChatStore.getState();
const meta = (id: string, more: Partial<SessionMeta> = {}): SessionMeta => ({
  engine: "codex", sessionId: id, workspacePath: "/p/shop", filePath: "", fileSize: 0, fileMtimeMs: 0, title: `Chat ${id}`, preview: "",
  createdAt: null, updatedAt: null, messageCount: 2, pinned: false, customTitle: null, ...more,
});
const thread = (id: string, extra: object = {}) => ({ id: `codex/${id}`, label: `Chat ${id}`, time: "", engine: "codex", ...extra });
type Sections = ComponentProps<typeof ProjectSidebar>["sections"];

describe("choosing many conversations in the list", () => {
  let container: HTMLDivElement;
  let root: Root;
  const onSelect = vi.fn();
  const apply = vi.spyOn(ipc, "applyToSessions");
  const row = (id: string) => container.querySelector<HTMLElement>(`[data-thread-id="codex/${id}"]`)!;
  const picked = () => [...useChatSelection.getState().picked].map((id) => id.slice(6)).sort();
  const click = (el: HTMLElement, init: MouseEventInit = {}) => act(async () => void el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...init })));
  const button = (text: string, within: ParentNode = document) =>
    [...within.querySelectorAll<HTMLElement>("button")].find((el) => (el.getAttribute("aria-label") ?? el.textContent) === text)!;
  const allOf = (project: string, count: number) => button(i18n.t("chat.select.allOf", { count, project }));
  const goInto = (scope: string) => act(async () => setUiPref("sidebarScope", scope));
  const sent = () => apply.mock.calls.map(([action, sessions, last]) => [action, sessions.map((s) => s.sessionId).join(), last]);
  const confirm = async (count: number) => {
    await click(button(i18n.t("chat.select.delete")));
    await click([...document.querySelectorAll<HTMLElement>("button")].filter((el) => el.textContent === i18n.t("chat.select.askYes", { count })).at(-1)!);
  };
  const render = (threads = ["a", "b", "c", "d", "e", "f"]) => {
    const noop = () => {};
    const sections = [{
      id: null, name: "",
      repos: [
        { id: "w1", label: "shop", threadLimit: 3, threads: [{ id: "new:codex:/p/shop", label: "Draft", time: "", isDraft: true }, ...threads.map((id) => thread(id))] },
        { id: "w2", label: "site", threads: [thread("x"), thread("y")] },
      ],
    }] as unknown as Sections;
    return act(async () =>
      root.render(
        <TooltipProvider>
          <ProjectSidebar
            sections={sections} activeThreadId="codex/a" waitingIds={new Set()} onThreadSelect={onSelect} onThreadAction={noop} onCopyThreadId={noop}
            onNewInProject={noop} onAddProject={noop} asking={false} onStopAsking={noop} onNew={noop} onClone={noop} onSetProjectAlias={noop}
            onSetProjectArchived={noop} onSetProjectPinned={noop} onNewWorktree={noop} onDeleteWorktree={noop}
          />
        </TooltipProvider>,
      ),
    );
  };

  beforeEach(async () => {
    await i18n.changeLanguage("en");
    onSelect.mockClear();
    setUiPref("sidebarScope", "");
    apply.mockReset().mockImplementation(async (_, sessions) => sessions.map(({ engine, sessionId }) => ({ engine, sessionId })));
    useChatSelection.setState({ on: false, picked: new Set(), anchor: null, run: null, result: null });
    useChatStore.setState({
      ...initial,
      sessions: [...["a", "b", "c", "d", "e", "f"].map((id) => meta(id)), ...["x", "y"].map((id) => meta(id, { workspacePath: "/p/site" }))],
      active: { engine: "codex", sessionId: "a", workspacePath: "/p/shop" } as never,
    }, true);
    container = document.body.appendChild(document.createElement("div"));
    root = createRoot(container);
    await render();
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    useChatStore.setState(initial, true);
  });
  const start = (id?: string) => act(async () => useChatSelection.getState().start(id && `codex/${id}`));

  it("starts from the menu of a conversation, that one chosen", async () => {
    await act(async () => void row("b").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
    const item = [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find((el) => el.textContent === i18n.t("chat.select.start"))!;
    await click(item);
    expect(picked()).toEqual(["b"]);
    expect(row("b").getAttribute("aria-checked")).toBe("true");
  });

  it("a click picks and does not open; Shift takes those between, in the order on screen", async () => {
    await start();
    await click(row("a"));
    await click(row("a"));
    expect(picked()).toEqual([]);
    await click(row("b"));
    await click(row("x"), { shiftKey: true });
    // Those under "show more" are not on screen: a range does not take them.
    expect(row("d")).toBeNull();
    expect(picked()).toEqual(["b", "c", "x"]);
    expect(onSelect).not.toHaveBeenCalled();
    // One not sent yet cannot be chosen.
    await click(container.querySelector<HTMLElement>('[data-thread-id^="new:"]')!);
    expect(picked()).not.toContain("odex:/p/shop");
  });

  it("one taken out stays out when Shift goes on from it", async () => {
    await start();
    await goInto("w1");
    await click(allOf("shop", 6));
    await click(row("a"));
    await click(row("b"), { shiftKey: true });
    expect(picked()).toEqual(["c", "d", "e", "f"]);
  });

  it("a lost connection keeps the group chosen, with the reason", async () => {
    apply.mockRejectedValue(new Error("offline"));
    const onDone = vi.fn();
    await act(async () => useChatSelection.getState().carryOut({ action: "delete", sessions: [meta("a"), meta("b")], name: (s) => s.title, onDone }));
    expect(onDone).not.toHaveBeenCalled();
    expect(picked()).toEqual(["a", "b"]);
    expect(useChatSelection.getState().result?.notDone.map((n) => n.reason)).toEqual(["offline", "offline"]);
  });

  it("the row on top takes all of what is listed, unseen ones too, and says how many", async () => {
    await start("x");
    const all = () => allOf(i18n.t("shell.allProjects"), 8);
    expect(all().getAttribute("aria-checked")).toBe("mixed");
    expect(row("f")).toBeNull();
    await goInto("w1");
    expect(allOf("shop", 6).getAttribute("aria-checked")).toBe("false");
    await click(allOf("shop", 6));
    expect(picked()).toEqual(["a", "b", "c", "d", "e", "f", "x"]);
    expect(allOf("shop", 6).getAttribute("aria-checked")).toBe("true");
    await click(allOf("shop", 6));
    expect(picked()).toEqual(["x"]);
    await goInto("");
    await click(all());
    expect(picked()).toHaveLength(8);
  });

  it("deletes exactly what was chosen, across projects, after a yes; the open one last", async () => {
    await start();
    await click(allOf(i18n.t("shell.allProjects"), 8));
    // It arrives after "all": nobody chose it.
    await act(async () => useChatStore.setState((s) => ({ sessions: [...s.sessions, meta("late")] })));
    await render(["a", "b", "c", "d", "e", "f", "late"]);
    await click(button(i18n.t("chat.select.delete")));
    expect(document.body.textContent).toContain(i18n.t("chat.select.ask", { count: 8 }));
    expect(apply).not.toHaveBeenCalled();
    expect(document.activeElement?.tagName).not.toBe("BUTTON");
    await click(button(i18n.t("common.cancel"), document.querySelector('[role="alertdialog"], [role="dialog"]')!));
    expect([apply.mock.calls.length, picked().length]).toEqual([0, 8]);
    await confirm(8);
    expect(sent()).toEqual([["delete", "b,c,d,e,f,x,y,a", false], ["delete", "", true]]);
    expect(useChatStore.getState().sessions.map((s) => s.sessionId)).toEqual(["late"]);
    expect(useChatSelection.getState()).toMatchObject({ on: false, result: { done: 8, notDone: [], stopped: false } });
  });

  it("leaves one that works, goes on after an error, and keeps both chosen with the reason", async () => {
    useChatStore.setState({ streamingByKey: { [sessionKey("codex", "b", "/p/shop")]: true } });
    apply.mockImplementation(async (_, sessions) => sessions.map(({ engine, sessionId }) => ({ engine, sessionId, ...(sessionId === "c" && { error: "disk full" }) })));
    await start();
    for (const id of ["b", "x", "y"]) await click(row(id));
    await act(async () => useChatSelection.getState().set(["codex/c"], true));
    await confirm(4);
    expect(sent()[0]).toEqual(["delete", "c,x,y", false]);
    expect(picked()).toEqual(["b", "c"]);
    const bar = container.querySelector(`[aria-label="${i18n.t("chat.select.bar")}"]`)!.textContent!;
    expect(bar).toContain(`Chat b: ${i18n.t("chat.select.working")}`);
    expect(bar).toContain("Chat c: disk full");
  });

  it("closes the tabs of what it deleted", async () => {
    const tab = (id: string) => ({ engine: "codex", sessionId: id, workspacePath: "/p/shop" }) as never;
    useChatStore.setState({ openTabs: [tab("a"), tab("b"), tab("c")] });
    await start("b");
    await confirm(1);
    expect(useChatStore.getState().openTabs.map((t) => t.sessionId)).toEqual(["a", "c"]);
  });

  it("Esc leaves without touching anything, but not from a field elsewhere", async () => {
    await start("a");
    const field = document.body.appendChild(document.createElement("input"));
    const esc = (el: HTMLElement) => act(async () => void el.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    await esc(field);
    expect(picked()).toEqual(["a"]);
    await esc(row("b"));
    field.remove();
    expect(useChatSelection.getState()).toMatchObject({ on: false });
    expect(row("a").getAttribute("role")).toBeNull();
    expect(apply).not.toHaveBeenCalled();
  });

  it("two hundred go in small groups with one refresh, and stop where asked", async () => {
    const many = Array.from({ length: 200 }, (_, i) => meta(`n${i}`));
    const job = { action: "archive" as const, sessions: many, name: (s: SessionMeta) => s.sessionId, onDone: vi.fn() };
    await act(async () => useChatSelection.getState().carryOut(job));
    expect(apply.mock.calls.filter(([, , last]) => last)).toHaveLength(1);
    expect(apply.mock.calls.flatMap(([, sessions]) => sessions)).toHaveLength(200);
    apply.mockClear();
    apply.mockImplementation(async (_, sessions) => {
      useChatSelection.getState().stop();
      return sessions.map(({ engine, sessionId }) => ({ engine, sessionId }));
    });
    await act(async () => useChatSelection.getState().carryOut(job));
    expect(useChatSelection.getState()).toMatchObject({ on: true, result: { done: 8, stopped: true } });
    expect(picked()).toHaveLength(192);
  });
});
