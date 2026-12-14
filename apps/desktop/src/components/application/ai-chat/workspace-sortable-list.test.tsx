import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { WorkspaceSortableList } from "@thock/ui/components/application/ai-chat/workspace-sortable-list";

// Manually drive the real list's preview and Motion's late-arriving end callbacks.
const motion = vi.hoisted(() => ({
  reorder: null as null | ((ids: string[]) => void),
  ends: new Map<string, () => void>(),
}));
vi.mock("motion/react", () => ({
  useDragControls: () => ({ start() {} }),
  Reorder: {
    Group: ({ onReorder, children }: { onReorder: (ids: string[]) => void; children: ReactNode }) => {
      motion.reorder = onReorder;
      return <div>{children}</div>;
    },
    Item: ({ value, onDragEnd, onClickCapture, children }: {
      value: string; onDragEnd: () => void;
      onClickCapture: (event: React.MouseEvent<HTMLDivElement>) => void; children: ReactNode;
    }) => {
      motion.ends.set(value, onDragEnd);
      return <div onClickCapture={onClickCapture}>{children}</div>;
    },
  },
}));

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  motion.ends.clear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => { root.unmount(); vi.runOnlyPendingTimers(); });
  container.remove();
  vi.useRealTimers();
});

it("cancelling after a move produced a preview: a late end callback must not commit or trigger a row click", () => {
  const commit = vi.fn();
  const open = vi.fn();
  act(() => root.render(
    <WorkspaceSortableList
      items={[{ id: "a" }, { id: "b" }]} onReorder={commit}
      renderItem={(item, drag) => <div>
        <button data-handle={item.id} {...drag?.dragHandleProps}>Drag</button>
        <button data-open={item.id} onClick={open}>{item.id}</button>
      </div>}
    />,
  ));
  const event = (type: string) => {
    const result = new MouseEvent(type, { bubbles: true, button: 0 });
    Object.defineProperty(result, "pointerId", { value: 1 });
    return result;
  };
  act(() => container.querySelector('[data-handle="a"]')!.dispatchEvent(event("pointerdown")));
  act(() => motion.reorder!(["b", "a"]));
  act(() => {
    window.dispatchEvent(event("pointercancel"));
    motion.ends.get("a")!();
    container.querySelector<HTMLButtonElement>('[data-open="a"]')!.click();
    vi.advanceTimersByTime(150);
  });
  expect(commit).not.toHaveBeenCalled();
  expect(open).not.toHaveBeenCalled();
  expect([...container.querySelectorAll('[data-handle]')].map((node) => node.getAttribute("data-handle"))).toEqual(["a", "b"]);
});


it("list unmounted after a drag preview: a stale end callback must not commit an outdated order", () => {
  const commit = vi.fn();
  act(() => root.render(
    <WorkspaceSortableList items={[{ id: "a" }, { id: "b" }]} onReorder={commit}
      renderItem={(item, drag) => <button {...drag?.dragHandleProps}>{item.id}</button>} />,
  ));
  act(() => container.querySelector("button")!.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 })));
  act(() => motion.reorder!(["b", "a"]));
  const lateEnd = motion.ends.get("a")!;
  act(() => root.render(null));
  act(() => { lateEnd(); vi.runOnlyPendingTimers(); });
  expect(commit).not.toHaveBeenCalled();
});

it("a normal release followed by the end callback commits the new order exactly once", () => {
  const commit = vi.fn();
  act(() => root.render(
    <WorkspaceSortableList items={[{ id: "a" }, { id: "b" }]} onReorder={commit}
      renderItem={(item, drag) => <button {...drag?.dragHandleProps}>{item.id}</button>} />,
  ));
  act(() => container.querySelector("button")!.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 })));
  act(() => motion.reorder!(["b", "a"]));
  act(() => {
    window.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
    motion.ends.get("a")!();
    motion.ends.get("a")!();
    vi.advanceTimersByTime(150);
  });
  expect(commit).toHaveBeenCalledExactlyOnceWith(["b", "a"]);
});


it("removing the dragged row releases the drag state and adopts the current item set", () => {
  const commit = vi.fn();
  const active = vi.fn();
  const render = (ids: string[]) => act(() => root.render(
    <WorkspaceSortableList items={ids.map((id) => ({ id }))} onReorder={commit} onDragActiveChange={active}
      renderItem={(item, drag) => <button data-id={item.id} {...drag?.dragHandleProps}>{item.id}</button>} />,
  ));
  render(["a", "b"]);
  act(() => container.querySelector("button")!.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 })));
  act(() => motion.reorder!(["b", "a"]));
  const lateEnd = motion.ends.get("a")!;
  render(["b", "new"]);
  act(() => { lateEnd(); vi.runOnlyPendingTimers(); });
  expect(commit).not.toHaveBeenCalled();
  expect(active.mock.calls).toEqual([[true], [false]]);
  expect([...container.querySelectorAll("button")].map((node) => node.textContent)).toEqual(["b", "new"]);
});


it("with two drags in a row, the previous release's deferred check must not cancel the new gesture", () => {
  const commit = vi.fn();
  act(() => root.render(
    <WorkspaceSortableList items={[{ id: "a" }, { id: "b" }]} onReorder={commit}
      renderItem={(item, drag) => <button data-id={item.id} {...drag?.dragHandleProps}>{item.id}</button>} />,
  ));
  const down = () => container.querySelector('[data-id="a"]')!.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
  act(() => {
    down();
    window.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
    motion.ends.get("a")!();
    vi.advanceTimersByTime(1);
  });
  act(() => down());
  act(() => motion.reorder!(["b", "a"]));
  act(() => {
    vi.advanceTimersByTime(119);
    motion.ends.get("a")!();
  });
  expect(commit).toHaveBeenCalledExactlyOnceWith(["b", "a"]);
});


it.each(["move to another section", "cancel a cross-section move", "reorder within the same section"])("existing workspace flow: %s", (scenario) => {
  const commit = vi.fn();
  const move = vi.fn();
  const target = document.createElement("div");
  target.setAttribute("data-workspace-drop-target", scenario === "reorder within the same section" ? "source" : "target");
  document.body.append(target);
  const original = Object.getOwnPropertyDescriptor(document, "elementFromPoint");
  Object.defineProperty(document, "elementFromPoint", { configurable: true, value: () => target });
  try {
    act(() => root.render(
      <WorkspaceSortableList items={[{ id: "a" }, { id: "b" }]} sectionId="source" onReorder={commit} onDropToSection={move}
        renderItem={(item, drag) => <button data-id={item.id} {...drag?.dragHandleProps}>{item.id}</button>} />,
    ));
    const event = (type: string) => {
      const result = new MouseEvent(type, { bubbles: true, button: 0, clientX: 10, clientY: 10 });
      Object.defineProperty(result, "pointerId", { value: 9 });
      return result;
    };
    act(() => container.querySelector("button")!.dispatchEvent(event("pointerdown")));
    act(() => motion.reorder!(["b", "a"]));
    act(() => window.dispatchEvent(event("pointermove")));
    if (scenario !== "reorder within the same section") expect(target.getAttribute("data-drop-hover")).toBe("true");
    act(() => {
      window.dispatchEvent(event(scenario === "cancel a cross-section move" ? "pointercancel" : "pointerup"));
      motion.ends.get("a")!();
      vi.advanceTimersByTime(150);
    });
    expect(target.hasAttribute("data-drop-hover")).toBe(false);
    if (scenario === "move to another section") {
      expect(move).toHaveBeenCalledExactlyOnceWith("a", "target");
      expect(commit).not.toHaveBeenCalled();
    } else if (scenario === "cancel a cross-section move") {
      expect(move).not.toHaveBeenCalled();
      expect(commit).not.toHaveBeenCalled();
    } else {
      expect(move).not.toHaveBeenCalled();
      expect(commit).toHaveBeenCalledExactlyOnceWith(["b", "a"]);
    }
  } finally {
    if (original) Object.defineProperty(document, "elementFromPoint", original);
    else Reflect.deleteProperty(document, "elementFromPoint");
    target.remove();
  }
});
