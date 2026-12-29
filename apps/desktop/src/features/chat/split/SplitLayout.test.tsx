import { act, Profiler, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sessionKey, type ActiveSession } from "@thock/chat/features/chat/store/persistence";
import { useChatStore } from "@thock/chat/features/chat/store";
import { SplitDragProvider, useDragSource } from "@thock/chat/features/chat/split/drag";
import { resetSplitSyncForTests, useSplitStore } from "@thock/chat/features/chat/split/store";
import { registerPaneComposerRef } from "@thock/chat/features/chat/split/composer-bridge";
import { SplitLayout } from "@thock/chat/features/chat/split/SplitLayout";
import { itemKey, listPanes, makeBranch, makePane } from "@thock/chat/features/chat/split/tree";

// The real ChatConversation pulls in markdown / the engine catalog / IPC; this
// only checks the layout layer (panes, tab rows, dividers, drop targets). The
// conversation itself is verified in the browser fixture and the real app.
vi.mock("@thock/chat/features/chat/components/ChatConversation", () => ({
  ChatConversation: ({ active }: { active: ActiveSession | null }) => (
    <div data-testid="conversation">{active?.sessionId ?? "none"}</div>
  ),
}));

vi.mock("react-i18next", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-i18next")>();
  return {
    ...actual,
    useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en" } }),
  };
});

function session(id: string | null, workspacePath = "/repo"): ActiveSession {
  return { engine: "claude", sessionId: id, workspacePath };
}
const key = (s: ActiveSession) => sessionKey(s.engine, s.sessionId, s.workspacePath);

let node: HTMLDivElement;
let root: Root;
let closeTab: ReturnType<typeof vi.fn>;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  node = document.createElement("div");
  document.body.append(node);
  root = createRoot(node);
  localStorage.clear();
  resetSplitSyncForTests();
  useSplitStore.setState({ root: null, activePaneId: null, viewport: null });
  const activate = (tab: ActiveSession) => {
    const { openTabs } = useChatStore.getState();
    useChatStore.setState({ active: tab, openTabs: openTabs.some((t) => key(t) === key(tab)) ? openTabs : [...openTabs, tab] });
  };
  closeTab = vi.fn((engine: string, id: string | null, path: string) => {
    const k = sessionKey(engine, id, path);
    const { openTabs, active } = useChatStore.getState();
    const rest = openTabs.filter((t) => key(t) !== k);
    useChatStore.setState({ openTabs: rest, active: active && key(active) === k ? (rest[0] ?? null) : active });
  });
  useChatStore.setState({
    active: session("a"),
    openTabs: [session("a"), session("b")],
    sessions: [],
    workspaces: [],
    streamingByKey: {},
    unseen: {},
    bySession: {},
    focusTab: ((engine: string, id: string | null, path: string) => activate({ engine, sessionId: id, workspacePath: path })) as never,
    closeTab: closeTab as never,
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  node.remove();
  resetSplitSyncForTests();
});

async function render(extra?: ReactNode, fileTabs = true, rowEnd?: ReactNode) {
  await act(async () => {
    root.render(
      <SplitDragProvider>
        <div style={{ position: "relative", width: 800, height: 600 }}>
          <SplitLayout
            active={useChatStore.getState().active}
            engines={[]}
            fileTabs={fileTabs}
            rowEnd={rowEnd}
          />
        </div>
        {extra}
      </SplitDragProvider>,
    );
  });
}

function paneElements(): HTMLElement[] {
  return [...node.querySelectorAll<HTMLElement>("[data-split-pane]")];
}

function tabsIn(pane: HTMLElement): string[] {
  return [...pane.querySelectorAll<HTMLElement>("[data-tab-key]")].map((el) => el.dataset.tabKey ?? "");
}

function buttonWithLabel(label: string, within: ParentNode): HTMLButtonElement {
  const button = [...within.querySelectorAll("button")].find((el) => el.getAttribute("aria-label") === label);
  if (!button) throw new Error(`button ${label} not found`);
  return button as HTMLButtonElement;
}

async function openPaneMenu(pane: HTMLElement) {
  const row = pane.querySelector<HTMLElement>("[data-tab-row]")!;
  await act(async () => {
    row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }));
  });
}

function menuItems(): string[] {
  return [...document.body.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent ?? "");
}

function menuItem(label: string): HTMLElement {
  const item = [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((el) => el.textContent?.includes(label));
  if (!item) throw new Error(`menu item ${label} not found`);
  return item;
}

function setTwoPanes() {
  const left = makePane(session("a"));
  const right = makePane(session("b"));
  useSplitStore.setState({ root: makeBranch("row", left, right), activePaneId: left.id });
  return { left, right };
}

describe("SplitLayout", () => {
  it("shows the welcome conversation with no tab row when nothing is open", async () => {
    useChatStore.setState({ active: null, openTabs: [] });
    await render();
    expect(paneElements()).toHaveLength(1);
    expect(node.querySelector("[data-tab-row]")).toBeNull();
    expect(node.querySelector('[data-testid="conversation"]')?.textContent).toBe("none");
  });

  it("puts every open conversation in one tab row, the active one shown", async () => {
    await render();
    const [pane] = paneElements();
    expect(tabsIn(pane)).toEqual(["claude/a", "claude/b"]);
    expect(pane.querySelector('[aria-selected="true"]')?.getAttribute("data-tab-key")).toBe("claude/a");
    expect(node.querySelectorAll('[data-testid="conversation"]')).toHaveLength(1);
  });

  it("clicking a tab shows it; its X closes it without stopping it", async () => {
    await render();
    const [pane] = paneElements();
    await act(async () => pane.querySelector<HTMLElement>('[data-tab-key="claude/b"]')!.click());
    expect(useChatStore.getState().active?.sessionId).toBe("b");
    const close = buttonWithLabel("chat.panes.closeTab chat.panes.newConversation", pane.querySelector('[data-tab-key="claude/b"]')!);
    await act(async () => close.click());
    expect(closeTab).toHaveBeenCalledWith("claude", "b", "/repo");
    expect(tabsIn(paneElements()[0])).toEqual(["claude/a"]);
  });

  it("clicking a chat's tab puts the cursor in the composer of its pane, from another field too", async () => {
    const { left, right } = setTwoPanes();
    await render();
    const fields = [left.id, right.id].map((id) => {
      const field = document.createElement("textarea");
      node.append(field);
      registerPaneComposerRef(id, { current: { focus: () => field.focus() } as never });
      return field;
    });
    fields[0].focus();
    const tab = paneElements()[1].querySelector<HTMLElement>("[role=tab]")!;
    await act(async () => {
      tab.click();
      await new Promise((done) => requestAnimationFrame(() => done(null)));
    });
    expect(document.activeElement).toBe(fields[1]);
  });

  it("the classic page keeps a single pane without a tab row", async () => {
    await render(undefined, false);
    expect(node.querySelector("[data-tab-row]")).toBeNull();
  });

  it("renders one frame per pane, dims only the inactive row, one divider", async () => {
    setTwoPanes();
    await render();
    const panes = paneElements();
    expect(panes).toHaveLength(2);
    const rows = panes.map((pane) => pane.querySelector<HTMLElement>("[data-tab-row]")!);
    expect(rows[0].className).toContain("opacity-100");
    expect(rows[1].className).toContain("opacity-55");
    expect(node.querySelectorAll("[data-split-divider]")).toHaveLength(1);
  });

  it("a pinned tab cuts a long title instead of running over the next one (#160)", async () => {
    await render();
    await act(async () => useSplitStore.getState().setPinned("claude/a", true));
    const tab = paneElements()[0].querySelector<HTMLElement>('[data-tab-key="claude/a"]')!;
    const title = [...tab.querySelectorAll("span")].find((el) => el.textContent === "chat.panes.newConversation")!;
    expect(title.className).toContain("truncate");
    expect(tab.title).toContain("chat.panes.newConversation");
  });

  describe("renaming from the tab (#167)", () => {
    const rename = vi.fn(async () => {});
    const tabOf = (id: string) => node.querySelector<HTMLElement>(`[data-tab-key="claude/${id}"]`)!;
    const field = () => node.querySelector<HTMLInputElement>('input[aria-label="chat.renameSession"]');
    const doubleClick = (el: Element) => act(async () => void el.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
    const press = (name: string) =>
      act(async () => void field()!.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })));
    const write = (value: string) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field()!, value);
        field()!.dispatchEvent(new Event("input", { bubbles: true }));
      });

    beforeEach(async () => {
      rename.mockClear();
      useChatStore.setState({
        sessions: [{ engine: "claude", sessionId: "a", workspacePath: "/repo", title: "Old name" }] as never,
        renameSession: rename as never,
      });
      await render();
    });

    it("a double click writes the name in place; Enter saves it once", async () => {
      await doubleClick(tabOf("a"));
      expect(field()!.value).toBe("Old name");
      expect(document.activeElement).toBe(field());
      expect(field()!.selectionEnd).toBe("Old name".length);
      await write("  A new name ");
      await press(" ");
      expect(field()).not.toBeNull();
      await press("Enter");
      expect(field()).toBeNull();
      expect(rename.mock.calls).toEqual([["claude", "a", "A new name"]]);
    });

    it("leaving the field saves; Esc and an unchanged name do not", async () => {
      await doubleClick(tabOf("a"));
      await write("Dropped");
      await press("Escape");
      await doubleClick(tabOf("a"));
      await press("Enter");
      expect(rename).not.toHaveBeenCalled();
      await doubleClick(tabOf("a"));
      await write("Kept");
      await act(async () => field()!.blur());
      expect(rename.mock.calls).toEqual([["claude", "a", "Kept"]]);
    });

    it("only for a stored conversation, and not from its X", async () => {
      await doubleClick(tabOf("b"));
      expect(field()).toBeNull();
      await doubleClick(tabOf("a").querySelector("[data-tab-close]")!);
      expect(field()).toBeNull();
    });

    it("is in the tab's menu too", async () => {
      await act(async () => void tabOf("a").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
      const entry = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((el) => el.textContent === "chat.renameSession")!;
      await act(async () => entry.click());
      expect(field()).not.toBeNull();
      expect(document.activeElement).toBe(field());
    });
  });

  it("closing a pane with a pinned tab asks first", async () => {
    const { right } = setTwoPanes();
    useSplitStore.getState().setPinned("claude/b", true);
    await render();
    const pane = paneElements()[1];
    // No X on the row: closing the pane is on the right click of its row.
    expect(() => buttonWithLabel("chat.closePane", pane)).toThrow();
    await openPaneMenu(pane);
    await act(async () => menuItem("chat.closePane").click());
    expect(listPanes(useSplitStore.getState().root)).toHaveLength(2);
    expect(document.body.textContent).toContain("chat.panes.closePaneConfirm");
    const confirm = [...document.body.querySelectorAll("button")].filter((b) => b.textContent === "chat.closePane").pop()!;
    await act(async () => confirm.click());
    expect(listPanes(useSplitStore.getState().root).map((p) => p.id)).not.toContain(right.id);
    expect(closeTab).toHaveBeenCalledWith("claude", "b", "/repo");
  });

  it("a pane alone: no buttons on its row, and its menu splits but has no close", async () => {
    useSplitStore.setState({ root: makePane(session("a")), activePaneId: null });
    await render();
    const pane = paneElements()[0];
    const labels = [...pane.querySelectorAll("[data-tab-row] button")].map((b) => b.getAttribute("aria-label"));
    for (const gone of ["chat.closePane", "chat.panes.allTabs", "chat.panes.splitRightHint"]) expect(labels).not.toContain(gone);
    await openPaneMenu(pane);
    expect(menuItems()).toEqual(expect.arrayContaining(["chat.splitRight", "chat.splitDown"]));
    expect(menuItems()).not.toContain("chat.closePane");
  });

  it("puts the shell's controls at the end of the top-right pane's row only", async () => {
    setTwoPanes();
    await render(undefined, true, <button type="button" data-testid="row-end">x</button>);
    const [left, right] = paneElements();
    expect(left.querySelector('[data-testid="row-end"]')).toBeNull();
    expect(right.querySelector('[data-tab-row] [data-testid="row-end"]')).not.toBeNull();
  });

  it("a pane alone also gets the shell's controls in its row", async () => {
    useSplitStore.setState({ root: makePane(session("a")), activePaneId: null });
    await render(undefined, true, <button type="button" data-testid="row-end">x</button>);
    expect(paneElements()[0].querySelector('[data-tab-row] [data-testid="row-end"]')).not.toBeNull();
  });

  it("resizes a split from the divider keyboard controls", async () => {
    setTwoPanes();
    await render();
    const divider = node.querySelector<HTMLElement>("[data-split-divider]")!;
    divider.parentElement!.getBoundingClientRect = () => ({ left: 0, top: 0, width: 2000, height: 600, right: 2000, bottom: 600, x: 0, y: 0 }) as DOMRect;
    await act(async () => {
      divider.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    });
    const tree = useSplitStore.getState().root;
    expect(tree?.kind === "split" && tree.ratio).toBeCloseTo(0.52);
  });
});

describe("drag and drop", () => {
  /** Stand-in for a sidebar row: the real row uses the same useDragSource. */
  function DragSourceRow({ target }: { target: ActiveSession }) {
    const startDrag = useDragSource({ kind: "session", session: target, label: "Drag me" });
    return (
      <button type="button" data-testid="row" onPointerDown={startDrag}>
        row
      </button>
    );
  }

  function stubRect(element: HTMLElement, rect: { left: number; top: number; width: number; height: number }) {
    element.getBoundingClientRect = () =>
      ({ ...rect, right: rect.left + rect.width, bottom: rect.top + rect.height, x: rect.left, y: rect.top }) as DOMRect;
  }

  function pointer(type: string, x: number, y: number) {
    window.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 }));
  }

  it("dropping a conversation on a pane's edge splits that side; the source row never re-renders", async () => {
    useChatStore.setState({ openTabs: [session("a")] });
    const rowCommit = vi.fn();
    await render(
      <Profiler id="sidebar-row" onRender={rowCommit}>
        <DragSourceRow target={session("c")} />
      </Profiler>,
    );
    expect(rowCommit).toHaveBeenCalledTimes(1);
    const [pane] = paneElements();
    stubRect(pane, { left: 0, top: 0, width: 800, height: 600 });
    document.elementFromPoint = () => pane.querySelector('[data-testid="conversation"]');
    const row = node.querySelector<HTMLElement>('[data-testid="row"]')!;
    await act(async () => {
      row.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 0, clientY: 0, button: 0 }));
    });
    await act(async () => pointer("pointermove", 400, 300));
    expect(node.querySelector("[data-split-drop-hint]")?.textContent).toContain("Drag me");
    await act(async () => pointer("pointermove", 796, 300));
    await act(async () => pointer("pointerup", 796, 300));
    expect(node.querySelector("[data-split-drop-hint]")).toBeNull();
    expect(listPanes(useSplitStore.getState().root).map((p) => p.tabs.map(itemKey))).toEqual([["claude/a"], ["claude/c"]]);
    expect(useChatStore.getState().active?.sessionId).toBe("c");
    expect(rowCommit).toHaveBeenCalledTimes(1);
  });

  it("Esc cancels a drag without dropping", async () => {
    await render(<DragSourceRow target={session("c")} />);
    const [pane] = paneElements();
    stubRect(pane, { left: 0, top: 0, width: 800, height: 600 });
    document.elementFromPoint = () => pane.querySelector('[data-testid="conversation"]');
    const row = node.querySelector<HTMLElement>('[data-testid="row"]')!;
    await act(async () => {
      row.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 0, clientY: 0, button: 0 }));
    });
    await act(async () => pointer("pointermove", 796, 300));
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(node.querySelector("[data-split-drop-hint]")).toBeNull();
    await act(async () => pointer("pointerup", 796, 300));
    expect(listPanes(useSplitStore.getState().root)).toHaveLength(1);
  });

  it("dragging a tab within its row reorders it", async () => {
    useChatStore.setState({ openTabs: [session("a"), session("b"), session("c")] });
    await render();
    const [pane] = paneElements();
    const row = pane.querySelector<HTMLElement>("[data-tab-row]")!;
    const tabs = [...pane.querySelectorAll<HTMLElement>("[data-tab-key]")];
    stubRect(row, { left: 0, top: 0, width: 600, height: 38 });
    tabs.forEach((tab, i) => stubRect(tab, { left: i * 100, top: 5, width: 100, height: 28 }));
    document.elementFromPoint = () => row;
    await act(async () => {
      tabs[2].dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 250, clientY: 15, button: 0 }));
    });
    await act(async () => pointer("pointermove", 20, 15));
    await act(async () => pointer("pointerup", 20, 15));
    expect(listPanes(useSplitStore.getState().root)[0].tabs.map(itemKey)).toEqual(["claude/c", "claude/a", "claude/b"]);
  });
});
