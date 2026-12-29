import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { pointerDrag, type DragPoint } from "@thock/ui/kit/pointer-drag";
import { Icon } from "@thock/ui/kit/primitives";
import { EngineIcon } from "@thock/ui/components/foundations/icons/engine-icon";
import type { ActiveSession } from "../store/persistence";
import { useSplitStore } from "./store";
import { dropHintRect, dropTargetAt, sameTarget, type SplitDropTarget } from "./drag-model";
import { chatItem, itemKey, type TabItem } from "./tree";
import * as P from "./panes";

/**
 * Pane drag layer (#84 "Trascinare", #93 rule 9): tabs and sidebar
 * conversations are dragged with the shared pointer drag
 * (`@thock/ui/kit/pointer-drag`: pointer events because WebKit webviews do
 * not deliver HTML5 drops; Esc or a lost window focus cancel; the click after
 * a drag is swallowed; WebKitGTK gets the prefixed user-select).
 *
 * A copy of the pill follows the pointer. Over a tab row a thin vertical bar
 * shows where the tab lands (reorder or move); over a pane a soft filled zone
 * shows the result: half the pane = split that side, the whole pane = add as
 * a tab. An item already open moves, it is never duplicated.
 */

export type SplitDragPayload =
  | { kind: "item"; item: TabItem; label: string }
  /** Older callers (classic tab strip, classic sidebar rows). */
  | { kind: "session"; session: ActiveSession; label: string };

/** Starting a drag only needs these fields: native and React pointer events both satisfy it. */
export interface SplitDragStartEvent {
  button: number;
  clientX: number;
  clientY: number;
  pointerType?: string;
}

/** The list a row comes from, where the same drag puts it in order. `onMove`
 *  and `onDrop` say whether the pointer is there: then no pane gets it. */
export interface DragAside {
  onStart: () => void;
  onMove: (at: DragPoint) => boolean;
  onDrop: (at: DragPoint) => boolean;
  onEnd: () => void;
}

interface SplitDragContextValue {
  startDrag: (payload: SplitDragPayload, event: SplitDragStartEvent, aside?: DragAside) => void;
  /** A divider is being dragged: layout transitions must be off, otherwise tracking lags. */
  setResizing: (resizing: boolean) => void;
  resizing: boolean;
}

const SplitDragContext = createContext<SplitDragContextValue | null>(null);

function itemOf(payload: SplitDragPayload): TabItem {
  return payload.kind === "item" ? payload.item : chatItem(payload.session);
}

/** Carry out a drop: into a row at an index, or on a pane zone. */
function dropOn(target: SplitDropTarget, item: TabItem): void {
  const store = useSplitStore.getState();
  const key = itemKey(item);
  if (target.kind === "row") {
    if (!P.locate(store, key)) store.dropItem(item, target.paneId, "center");
    useSplitStore.getState().moveTab(key, target.paneId, target.index);
    return;
  }
  store.dropItem(item, target.paneId, target.zone);
}

export function SplitDragProvider({ children }: { children: ReactNode }) {
  const [drag, setDrag] = useState<{ payload: SplitDragPayload; x: number; y: number } | null>(null);
  const [target, setTarget] = useState<SplitDropTarget | null>(null);
  const [resizing, setResizing] = useState(false);
  const cancelRef = useRef<(() => void) | null>(null);

  useEffect(() => () => cancelRef.current?.(), []);

  const startDrag = useCallback((payload: SplitDragPayload, event: SplitDragStartEvent, aside?: DragAside) => {
    // Mouse/pen only: a finger scrolls the sidebar and the row; touch uses the context menu.
    if (event.button !== 0 || event.pointerType === "touch") return;
    cancelRef.current?.();
    const item = itemOf(payload);
    const key = itemKey(item);
    cancelRef.current = pointerDrag(event, {
      cursor: "grabbing",
      onStart: () => {
        setDrag({ payload, x: event.clientX, y: event.clientY });
        aside?.onStart();
      },
      onMove: (at) => {
        setDrag((current) => (current ? { ...current, x: at.x, y: at.y } : current));
        const next = aside?.onMove(at) ? null : dropTargetAt(at.x, at.y, key);
        setTarget((prev) => (sameTarget(prev, next) ? prev : next));
      },
      onDrop: (at) => {
        if (aside?.onDrop(at)) return;
        const drop = dropTargetAt(at.x, at.y, key);
        if (drop) dropOn(drop, item);
      },
      onEnd: () => {
        aside?.onEnd();
        cancelRef.current = null;
        setDrag(null);
        setTarget(null);
      },
    });
  }, []);

  // Drop target and payload are only for the hint layer. Putting them in context would re-render every drag source when crossing zones.
  const value = useMemo<SplitDragContextValue>(
    () => ({ startDrag, setResizing, resizing }),
    [startDrag, resizing],
  );

  return (
    <SplitDragContext.Provider value={value}>
      {children}
      {drag && (
        <div className="pointer-events-none fixed inset-0 z-50" data-split-drop-hint="">
          {target && <DropHint target={target} />}
          <DragGhost payload={drag.payload} x={drag.x} y={drag.y} />
        </div>
      )}
    </SplitDragContext.Provider>
  );
}

/** The copy of the pill under the pointer: icon and title. */
function DragGhost({ payload, x, y }: { payload: SplitDragPayload; x: number; y: number }) {
  const item = itemOf(payload);
  return (
    <div
      className="absolute flex h-7 max-w-[220px] items-center gap-1.5 rounded-md bg-selected px-2.5 text-small text-fg-1 opacity-95 shadow-popover"
      style={{ left: x + 10, top: y + 8 }}
    >
      {item.kind === "chat" ? (
        <EngineIcon engine={item.session.engine} size={14} className="size-3.5 shrink-0" />
      ) : (
        <Icon name={item.kind === "terminal" ? "terminal" : "toolRead"} size="inline" />
      )}
      <span className="min-w-0 truncate">{payload.label}</span>
    </div>
  );
}

function DropHint({ target }: { target: SplitDropTarget }) {
  if (target.kind === "row") {
    return (
      <div
        className="absolute w-0.5 rounded-full bg-accent-solid"
        style={{ left: target.barX, top: target.rect.top + 6, height: Math.max(0, target.rect.height - 12) }}
      />
    );
  }
  const hint = dropHintRect(target);
  return (
    <div
      className="absolute rounded-md bg-accent-solid/12 transition-[left,top,width,height] duration-(--k-dur-instant)"
      style={{ left: hint.left, top: hint.top, width: hint.width, height: hint.height }}
    />
  );
}

/** Optional reader: returns null outside the provider (standalone rendering/unit tests). */
export function useOptionalSplitDrag(): SplitDragContextValue | null {
  return useContext(SplitDragContext);
}

/** Drag source: binds a payload to any row or tab. The payload can be a thunk, so sidebar
 *  rows look up the session only on press (no need to subscribe every row to the whole session list).
 *  `aside` is asked on press too: the list the row can also be moved in. */
export function useDragSource(payload: SplitDragPayload | null | (() => SplitDragPayload | null), aside?: () => DragAside | undefined) {
  const drag = useOptionalSplitDrag();
  return useCallback(
    (event: ReactPointerEvent) => {
      const resolved = typeof payload === "function" ? payload() : payload;
      if (!resolved) return;
      drag?.startDrag(resolved, event, aside?.());
    },
    [drag, payload, aside],
  );
}
