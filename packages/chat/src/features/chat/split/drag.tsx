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
import type { ActiveSession } from "../store/persistence";
import { useSplitStore } from "./store";
import { dropHintRect, dropTargetAt } from "./drag-model";
import type { DropZone } from "./tree";

/**
 * Split drag layer: sidebar session rows and pane title bars both start pointer drags here,
 * and the drop target is decided by the center pane rectangles (Trellis style: edge = split, center = drop in/swap).
 *
 * Uses pointer events instead of HTML5 DnD: WKWebView doesn't dispatch dragover/drop,
 * same approach as tab drag reordering (use-tab-drag-reorder.ts).
 */

export type SplitDragPayload =
  | { kind: "session"; session: ActiveSession; label: string }
  | { kind: "pane"; paneId: string; label: string };

/** Starting a drag only needs these fields: the tab strip's pointer drag is a native PointerEvent,
 *  rows/title bars pass React synthetic events, and both satisfy it. */
export interface SplitDragStartEvent {
  button: number;
  clientX: number;
  clientY: number;
  pointerType?: string;
}

export interface SplitDropTarget {
  paneId: string;
  zone: DropZone;
  /** Viewport rectangle of the target pane: the hint layer draws the highlight with it. */
  rect: { left: number; top: number; width: number; height: number };
}

interface SplitDragContextValue {
  startDrag: (payload: SplitDragPayload, event: SplitDragStartEvent) => void;
  /** A divider is being dragged: layout transitions must be off, otherwise tracking lags. */
  setResizing: (resizing: boolean) => void;
  resizing: boolean;
}

const SplitDragContext = createContext<SplitDragContextValue | null>(null);

const DRAG_THRESHOLD = 4;

export function SplitDragProvider({ children }: { children: ReactNode }) {
  const [target, setTarget] = useState<SplitDropTarget | null>(null);
  const [payload, setPayload] = useState<SplitDragPayload | null>(null);
  const [resizing, setResizing] = useState(false);
  const pendingRef = useRef<{
    payload: SplitDragPayload;
    startX: number;
    startY: number;
    dragging: boolean;
  } | null>(null);

  const startDrag = useCallback((dragPayload: SplitDragPayload, event: SplitDragStartEvent) => {
    // Mouse/trackpad only: finger drags stay for sidebar scrolling, touch screens use the context menu.
    if (event.button !== 0 || event.pointerType === "touch") return;
    pendingRef.current = {
      payload: dragPayload,
      startX: event.clientX,
      startY: event.clientY,
      dragging: false,
    };
  }, []);

  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      const pending = pendingRef.current;
      if (!pending) return;
      if (!pending.dragging) {
        const moved =
          Math.abs(event.clientX - pending.startX) + Math.abs(event.clientY - pending.startY);
        if (moved < DRAG_THRESHOLD) return;
        pending.dragging = true;
        setPayload(pending.payload);
        // No text selection while dragging, and no native selection/caret drag either.
        document.body.style.userSelect = "none";
        document.body.style.cursor = "grabbing";
      }
      const next = dropTargetAt(event.clientX, event.clientY);
      setTarget((prev) =>
        prev?.paneId === next?.paneId &&
        prev?.zone === next?.zone &&
        prev?.rect.left === next?.rect.left &&
        prev?.rect.top === next?.rect.top &&
        prev?.rect.width === next?.rect.width &&
        prev?.rect.height === next?.rect.height
          ? prev
          : next,
      );
    };
    const finish = (event: PointerEvent, dropped: boolean) => {
      const pending = pendingRef.current;
      pendingRef.current = null;
      setPayload(null);
      setTarget(null);
      if (pending?.dragging) {
        document.body.style.userSelect = "";
        document.body.style.cursor = "";
        // The click after release lands on the start element (the sidebar row): a finished drag must not also switch session.
        const suppress = (clickEvent: MouseEvent) => {
          clickEvent.preventDefault();
          clickEvent.stopPropagation();
        };
        window.addEventListener("click", suppress, { capture: true, once: true });
        setTimeout(() => window.removeEventListener("click", suppress, true), 0);
      }
      if (!dropped || !pending?.dragging) return;
      const drop = dropTargetAt(event.clientX, event.clientY);
      if (!drop) return;
      const store = useSplitStore.getState();
      if (pending.payload.kind === "session") {
        store.dropSession(drop.paneId, drop.zone, pending.payload.session);
      } else {
        store.dropPane(pending.payload.paneId, drop.paneId, drop.zone);
      }
    };
    const onUp = (event: PointerEvent) => finish(event, true);
    const onCancel = (event: PointerEvent) => finish(event, false);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
    };
  }, []);

  // Drop target and payload are only for the hint layer. Putting them in context would re-render every drag source when crossing zones.
  const value = useMemo<SplitDragContextValue>(
    () => ({ startDrag, setResizing, resizing }),
    [startDrag, resizing],
  );

  return (
    <SplitDragContext.Provider value={value}>
      {children}
      {payload && target && <DropHintLayer target={target} label={payload.label} />}
    </SplitDragContext.Provider>
  );
}

/** Target pane highlight + drop rectangle: fixed position, follows the pointer live. */
function DropHintLayer({ target, label }: { target: SplitDropTarget; label: string }) {
  const hint = dropHintRect(target);
  const centerLabel = target.zone === "center" && label;
  return (
    <div className="pointer-events-none fixed inset-0 z-50" data-split-drop-hint="">
      <div
        className="absolute rounded-lg border border-border-focus-ring"
        style={{
          left: target.rect.left,
          top: target.rect.top,
          width: target.rect.width,
          height: target.rect.height,
        }}
      />
      <div
        className="absolute rounded-lg bg-accent-500/15 ring-1 ring-border-focus-ring"
        style={{ left: hint.left, top: hint.top, width: hint.width, height: hint.height }}
      >
        {centerLabel ? (
          <span className="absolute bottom-3 left-1/2 max-w-[80%] -translate-x-1/2 truncate rounded-md bg-background-primary-default px-2 py-0.5 text-caption-1-medium text-text-secondary shadow-sm">
            {label}
          </span>
        ) : null}
      </div>
    </div>
  );
}

/** Optional reader: returns null outside the provider (standalone rendering/unit tests). */
export function useOptionalSplitDrag(): SplitDragContextValue | null {
  return useContext(SplitDragContext);
}

/** Drag source: binds payload and pointerdown to any row/title bar. The payload can be a thunk,
 *  so sidebar rows look up the session in the store only on press (no need to subscribe every row to the whole session list). */
export function useDragSource(
  payload: SplitDragPayload | null | (() => SplitDragPayload | null),
) {
  const drag = useOptionalSplitDrag();
  return useCallback(
    (event: ReactPointerEvent) => {
      const resolved = typeof payload === "function" ? payload() : payload;
      if (!resolved) return;
      drag?.startDrag(resolved, event);
    },
    [drag, payload],
  );
}
