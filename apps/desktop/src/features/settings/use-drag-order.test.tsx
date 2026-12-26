import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { moveKey, placeGroup, useDragOrder } from "@thock/settings/components/application/settings/use-drag-order";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("orders", () => {
  it("moves one key and keeps the rest in line", () => {
    expect(moveKey(["a", "b", "c"], "a", "c")).toEqual(["b", "c", "a"]);
    expect(moveKey(["a", "b", "c"], "c", "a")).toEqual(["c", "a", "b"]);
    expect(moveKey(["a", "b"], "a", "x" as "a")).toEqual(["a", "b"]);
  });

  it("reorders a group on its own places: nobody lost, doubled or moved", () => {
    expect(placeGroup(["a", "b", "c", "d", "e"], ["e", "c", "a"])).toEqual(["e", "b", "c", "d", "a"]);
    expect(placeGroup(["a", "b"], ["b", "gone" as "a", "a"])).toEqual(["b", "a"]);
  });
});

describe("useDragOrder", () => {
  let container: HTMLDivElement;
  let root: Root;
  const onReorder = vi.fn();
  const onOpen = vi.fn();

  function Tiles() {
    const drag = useDragOrder(["a", "b", "c"], onReorder);
    return <>{drag.order.map((key) => <button key={key} data-held={drag.held === key} onClick={drag.unlessDragged(() => onOpen(key))} {...drag.bind(key)}>{key}</button>)}</>;
  }
  const tile = (key: string) => container.querySelector<HTMLButtonElement>(`[data-order-key=${key}]`)!;
  const labels = () => [...container.querySelectorAll("button")].map((el) => el.textContent).join("");
  const pointer = (target: EventTarget, type: string, x: number, pointerType = "mouse") =>
    act(async () => {
      const event = new MouseEvent(type, { bubbles: true, button: 0, clientX: x });
      Object.defineProperty(event, "pointerType", { value: pointerType });
      target.dispatchEvent(event);
    });

  beforeEach(async () => {
    onReorder.mockReset();
    onOpen.mockReset();
    container = document.body.appendChild(document.createElement("div"));
    root = createRoot(container);
    await act(async () => root.render(<Tiles />));
    document.elementFromPoint = () => tile("c");
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    Reflect.deleteProperty(document, "elementFromPoint");
  });

  it("stores the order on release, and the click that ends a drag opens nothing", async () => {
    await pointer(tile("a"), "pointerdown", 0);
    await pointer(window, "pointermove", 20);
    expect(labels()).toBe("bca");
    expect(onReorder).not.toHaveBeenCalled();
    // The browser sends the click right behind the release.
    await act(async () => {
      window.dispatchEvent(new MouseEvent("pointerup"));
      tile("a").click();
    });
    expect(onReorder).toHaveBeenCalledExactlyOnceWith(["b", "c", "a"]);
    expect(onOpen).not.toHaveBeenCalled();
    // The next one is a real press.
    await act(async () => { await new Promise((done) => setTimeout(done, 5)); });
    tile("a").click();
    expect(onOpen).toHaveBeenCalledWith("a");
  });

  it("is a press, not a drag, when the pointer hardly moves", async () => {
    await pointer(tile("a"), "pointerdown", 0);
    await pointer(window, "pointermove", 4);
    await pointer(window, "pointerup", 4);
    tile("a").click();
    expect(onReorder).not.toHaveBeenCalled();
    expect(onOpen).toHaveBeenCalledWith("a");
  });

  it("goes back when the drag is cancelled, and leaves touch to scrolling", async () => {
    await pointer(tile("a"), "pointerdown", 0);
    await pointer(window, "pointermove", 20);
    await pointer(window, "pointercancel", 20);
    expect(labels()).toBe("abc");
    await pointer(tile("a"), "pointerdown", 0, "touch");
    await pointer(window, "pointermove", 20);
    expect(labels()).toBe("abc");
    expect(onReorder).not.toHaveBeenCalled();
  });

  it("moves with Alt and the arrows, not past the ends", async () => {
    const press = (key: string, name: string) => act(async () => { tile(key).dispatchEvent(new KeyboardEvent("keydown", { key: name, altKey: true, bubbles: true })); });
    await press("a", "ArrowLeft");
    expect(onReorder).not.toHaveBeenCalled();
    await press("b", "ArrowLeft");
    expect(onReorder).toHaveBeenCalledExactlyOnceWith(["b", "a", "c"]);
  });
});
