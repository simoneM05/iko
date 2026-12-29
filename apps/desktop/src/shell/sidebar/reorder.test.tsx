import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@thock/i18n";
import { TooltipProvider } from "@thock/ui/shadcn/tooltip";
import { SplitDragProvider } from "@thock/chat/features/chat/split/drag";
import { CHAT_ORDER_STORAGE_KEY, chatOrder, forgetChatInOrders, setChatOrder } from "@thock/chat/features/chat/chat-order";
import { useChatStore } from "@thock/chat/features/chat/store";
import type { SessionMeta } from "@thock/ipc";
import { useChatSelection } from "@thock/workbench/features/select/selection";
import { ProjectSidebar } from "./ProjectSidebar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
const onReorderProjects = vi.fn();
const onThreadSelect = vi.fn();
const chat = (id: string, extra = {}) => ({ id: `claude/${id}`, label: id, time: "", ...extra });
const sections = [
  {
    id: null, name: "",
    repos: [
      { id: "w0", label: "kept", pinned: true, threads: [] },
      { id: "w1", label: "shop", threads: [chat("p", { pinned: true }), chat("a"), chat("b"), chat("c")] },
      { id: "w2", label: "site", threads: [] },
    ],
  },
] as unknown as ComponentProps<typeof ProjectSidebar>["sections"];

const chatRow = (id: string) => container.querySelector<HTMLElement>(`[data-thread-id="claude/${id}"]`)!;
const project = (label: string) => [...container.querySelectorAll<HTMLElement>("[data-nav-row=project]")].find((el) => el.textContent!.includes(label))!;
const pointer = (target: EventTarget, type: string, x: number, y: number) =>
  act(async () => void target.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y })));
const key = (target: HTMLElement, name: string, init: KeyboardEventInit = { altKey: true }) =>
  act(async () => void target.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...init })));
const bar = () => document.querySelector<HTMLElement>("[data-order-bar]");
const order = () => chatOrder("w1")?.ids.map((id) => id.slice(7));

beforeEach(async () => {
  await i18n.changeLanguage("en");
  localStorage.clear();
  window.dispatchEvent(new StorageEvent("storage", { key: null }));
  vi.clearAllMocks();
  // Rows 30px high, one under the other in the page's order.
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const list = this.dataset.orderList;
    if (!list) return new DOMRect(0, 0, 264, 600);
    const at = [...container.querySelectorAll<HTMLElement>("[data-order-list]")].filter((el) => el.dataset.orderList === list).indexOf(this);
    return new DOMRect(0, 100 + at * 30, 264, 30);
  });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  useChatStore.setState({ sessions: ["p", "a", "b", "c"].map((sessionId) => ({ engine: "claude", sessionId, workspacePath: "/w" }) as SessionMeta) });
  const noop = () => {};
  await act(async () =>
    root.render(
      <TooltipProvider>
        <SplitDragProvider>
          <ProjectSidebar
            sections={sections} activeThreadId={null} waitingIds={new Set()} onReorderProjects={onReorderProjects}
            onThreadSelect={onThreadSelect} onThreadAction={noop} onCopyThreadId={noop} onNewConversation={noop} onNewInProject={noop}
            onAddProject={noop} onOpenSettingsPage={noop} onOpenSettings={noop} onSetProjectAlias={noop}
            onSetProjectArchived={noop} onSetProjectPinned={noop} onNewWorktree={noop} onDeleteWorktree={noop}
          />
        </SplitDragProvider>
      </TooltipProvider>,
    ),
  );
});
afterEach(async () => {
  await act(async () => useChatSelection.getState().leave());
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

describe("the user's order in the sidebar", () => {
  it("a chat dragged in its list lands where the line is", async () => {
    await pointer(chatRow("c"), "pointerdown", 50, 170);
    expect(bar()).toBeNull();
    await pointer(window, "pointermove", 50, 105);
    expect(bar()!.style.top).toBe("99px");
    await pointer(window, "pointerup", 50, 105);
    expect(order()).toEqual(["p", "c", "a", "b"]);
    expect(bar()).toBeNull();
  });

  it("Esc, or a release where it was, changes nothing", async () => {
    await pointer(chatRow("c"), "pointerdown", 50, 170);
    await pointer(window, "pointermove", 50, 105);
    expect(bar()).not.toBeNull();
    await key(document.body, "Escape", {});
    expect(bar()).toBeNull();
    await pointer(window, "pointerup", 50, 105);
    expect(order()).toBeUndefined();
    await pointer(chatRow("c"), "pointerdown", 50, 170);
    await pointer(window, "pointermove", 50, 180);
    await pointer(window, "pointerup", 50, 180);
    expect(order()).toBeUndefined();
  });

  it("Alt+arrows move a chat among its own: the pinned ones stay apart", async () => {
    await key(chatRow("b"), "ArrowUp");
    expect(order()).toEqual(["p", "b", "a", "c"]);
    expect(container.querySelector("[aria-live]")!.textContent).toBe(i18n.t("shell.moved", { name: "b", place: 1, count: 3 }));
    await act(async () => setChatOrder("w1", null));
    await key(chatRow("a"), "ArrowUp");
    await key(chatRow("p"), "ArrowDown");
    expect(order()).toBeUndefined();
  });

  it("a project moves among those not pinned, and the whole order is given", async () => {
    await pointer(project("site"), "pointerdown", 50, 140);
    await pointer(window, "pointermove", 50, 102);
    await pointer(window, "pointerup", 50, 102);
    expect(onReorderProjects).toHaveBeenCalledWith(["w0", "w2", "w1"]);
    onReorderProjects.mockClear();
    await key(project("shop"), "ArrowDown");
    expect(onReorderProjects).toHaveBeenCalledWith(["w0", "w2", "w1"]);
    onReorderProjects.mockClear();
    await key(project("kept"), "ArrowDown");
    expect(onReorderProjects).not.toHaveBeenCalled();
  });

  it("nothing moves while chats are being chosen", async () => {
    await act(async () => useChatSelection.getState().start());
    await key(chatRow("b"), "ArrowUp");
    expect(order()).toBeUndefined();
  });

  it("a deleted chat leaves the order, and a damaged record is not trusted", async () => {
    await act(async () => root.render(null));
    setChatOrder("w1", { ids: ["claude/a", "claude/b"], at: 1 });
    forgetChatInOrders("claude/a");
    expect(order()).toEqual(["b"]);
    localStorage.setItem(CHAT_ORDER_STORAGE_KEY, '{"w1":{"ids":[1],"at":1},"w2":{"ids":["x"],"at":2}}');
    window.dispatchEvent(new StorageEvent("storage", { key: null }));
    expect([chatOrder("w1"), chatOrder("w2")]).toEqual([null, { ids: ["x"], at: 2 }]);
  });
});
