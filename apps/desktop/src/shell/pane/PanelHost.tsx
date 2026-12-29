import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { PanelFrameContext, type PanelFrame } from "@thock/ui/kit/glass-panel";
import { IconButton, kx } from "@thock/ui/kit/primitives";
import type { PaneId } from "../layout-state";
import { panesFor, type Pane } from "./blocks";
import { LOOKING_PANES, LookStrip } from "./look/LookStrip";
import { CHAT_MIN, dock, EDGE, fit, fitWidth, MIN_H, MIN_W, pull, SIDE_W, sideOnRight, sideRoom, spawn, WIDTHS, type Edge, type Rect, type Size } from "./panel-places";
import { usePanelsStore, viewport, type Panels } from "./use-panels";

/** The size of the window, followed only while a panel is open. */
function useViewport(on: boolean): Size {
  const [view, setView] = useState(viewport);
  useEffect(() => {
    if (!on) return;
    const read = () => setView((old) => (old.w === window.innerWidth && old.h === window.innerHeight ? old : viewport()));
    read();
    window.addEventListener("resize", read);
    return () => window.removeEventListener("resize", read);
  }, [on]);
  return view;
}

/**
 * The top-right panels (Tasks, Git, Terminal, Files): glass over the
 * conversation, each under its button at first, then where it is dragged. They
 * stay until closed; more than one can be open, the last pressed in front.
 * Kept beside the conversation, a panel is a sheet of its own and the
 * conversation makes room (`--k-dock`).
 *
 * A panel opened before stays mounted while hidden, and is never moved in the
 * page: a running terminal or a half-written commit message is still there.
 */
export function PanelHost({ panels, workspacePath, lookedPath = workspacePath, chat, browserProject, left = null, corner }: {
  panels: Panels;
  workspacePath: string | null;
  /** The folder Git, Files and Terminal show: the conversation's, or a
   *  worktree the user chose to look at. */
  lookedPath?: string | null;
  /** The conversation on screen, by session key. */
  chat?: string;
  /** The project of the Browser (`useBrowserOfProject`). */
  browserProject?: string;
  /** Where the conversation starts; null in a window too narrow to share. */
  left?: number | null;
  /** The buttons of the window, when a panel is in its corner. */
  corner?: ReactNode;
}) {
  const { open } = panels;
  const host = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState<readonly PaneId[]>([]);
  if (open.some((id) => !seen.includes(id))) setSeen([...new Set([...seen, ...open])]);

  const kept = usePanelsStore((s) => s.kept);
  const view = useViewport(open.length > 0);
  const panes = panesFor(workspacePath !== null);
  const shown = panes.filter((pane) => open.includes(pane.id)).map((pane) => pane.id);
  const wanted = shown.filter((id) => kept[id]?.docked);
  const beside = left === null ? { rects: {}, room: 0 } : dock(wanted, kept, left, view);
  const docked = shown.filter((id) => beside.rects[id]);

  useLayoutEffect(() => {
    const root = host.current?.closest<HTMLElement>(".k-root");
    root?.style.setProperty("--k-dock", `${beside.room}px`);
    usePanelsStore.setState({ beside: beside.room > 0 });
  }, [beside.room]);
  useEffect(() => () => usePanelsStore.setState({ beside: false }), []);

  const front = open.filter((id) => shown.includes(id) && !beside.rects[id]).at(-1);
  const { hide } = panels;
  useEffect(() => {
    if (open.length === 0) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const focused = document.activeElement;
      const inside = focused?.closest("[data-shell-panel]")?.getAttribute("data-shell-panel") as PaneId | null | undefined;
      // Not while writing elsewhere, or in a menu or dialog of its own.
      if (!inside && focused && focused !== document.body && !focused.closest("[data-pane-switch]")) return;
      const id = inside ?? front;
      if (!id) return;
      event.preventDefault();
      hide(id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, front, hide]);

  return (
    <div ref={host} className="contents">
      {panes.filter((pane) => seen.includes(pane.id)).map((pane) => {
        const rect = beside.rects[pane.id] ?? null;
        const others = docked.filter((id) => id !== pane.id);
        return (
          <FramedPanel
            key={pane.id}
            pane={pane}
            workspacePath={(LOOKING_PANES.includes(pane.id) ? lookedPath : workspacePath) ?? ""}
            project={workspacePath}
            chat={chat}
            browserProject={browserProject}
            visible={open.includes(pane.id)}
            layer={open.indexOf(pane.id)}
            view={view}
            docked={rect}
            maxDocked={left === null ? 0 : view.w - left - CHAT_MIN - 2 * EDGE - others.reduce((sum, id) => sum + beside.rects[id]!.w + EDGE, 0)}
            canDock={left !== null && dock([...wanted.filter((id) => id !== pane.id), pane.id], kept, left, view).rects[pane.id] !== undefined}
            corner={docked.at(-1) === pane.id ? corner : null}
          />
        );
      })}
    </div>
  );
}

const EDGES: { edge: Edge; at: string }[] = [
  { edge: "n", at: "inset-x-3 top-0 h-1.5 cursor-ns-resize" },
  { edge: "s", at: "inset-x-3 bottom-0 h-1.5 cursor-ns-resize" },
  { edge: "e", at: "inset-y-3 right-0 w-1.5 cursor-ew-resize" },
  { edge: "nw", at: "top-0 left-0 size-3.5 cursor-nwse-resize" },
  { edge: "ne", at: "top-0 right-0 size-3.5 cursor-nesw-resize" },
  { edge: "sw", at: "bottom-0 left-0 size-3.5 cursor-nesw-resize" },
  { edge: "se", at: "right-0 bottom-0 size-3.5 cursor-nwse-resize" },
];

/** Follows the pointer until it is let go. */
function follow(start: PointerEvent, onMove: (dx: number, dy: number) => void, onEnd: () => void) {
  const move = (event: globalThis.PointerEvent) => onMove(event.clientX - start.clientX, event.clientY - start.clientY);
  const end = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", end);
    window.removeEventListener("pointercancel", end);
    document.documentElement.removeAttribute("data-panel-moving");
    onEnd();
  };
  // A page in a frame would take the pointer away (glass.css).
  document.documentElement.setAttribute("data-panel-moving", "");
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", end);
  window.addEventListener("pointercancel", end);
}

function FramedPanel({ pane, workspacePath, project, chat, browserProject, visible, layer, view, docked, maxDocked, canDock, corner }: {
  pane: Pane;
  workspacePath: string;
  /** The folder of the conversation. */
  project: string | null;
  chat?: string;
  browserProject?: string;
  visible: boolean;
  layer: number;
  view: Size;
  docked: Rect | null;
  maxDocked: number;
  canDock: boolean;
  corner: ReactNode;
}) {
  const { t } = useTranslation();
  const { id, component: Panel } = pane;
  const kept = usePanelsStore((s) => s.kept[id]);
  const at = usePanelsStore((s) => s.at[id]);
  const { hide, raise, move, keep } = usePanelsStore.getState();
  const box = useRef<HTMLDivElement>(null);
  const name = t(pane.label);
  const rect = docked ? { ...docked, auto: false } : fit(at ?? { x: view.w, y: 52 }, kept ?? {}, id, view);

  // The handlers read the latest values: the content is not drawn again for
  // every step of a pull.
  const now = useRef({ rect, view, kept, docked, maxDocked });
  now.current = { rect, view, kept, docked, maxDocked };

  /** Where the glass is on screen: one as tall as its content is only known there. */
  const measured = useCallback((): Rect => {
    const { x, y, w, h } = now.current.rect;
    const real = box.current?.querySelector("[data-panel-frame]")?.getBoundingClientRect();
    return { x, y, w, h: real?.height || h };
  }, []);

  const setWidthBeside = useCallback((w: number, save: boolean) => {
    const { kept, maxDocked } = now.current;
    keep(id, { ...kept, w: Math.round(Math.max(MIN_W, Math.min(w, maxDocked))) }, save);
  }, [id, keep]);

  const resize = useCallback((from: Rect, edge: Edge, dx: number, dy: number, save: boolean) => {
    const { view, kept } = now.current;
    const next = pull(from, edge, dx, dy, view);
    move(id, { x: next.x, y: next.y });
    keep(id, { ...kept, w: Math.round(next.w), ...(/[ns]/.test(edge) && { h: Math.round(next.h) }) }, save);
  }, [id, keep, move]);

  const onEdge = useCallback((event: PointerEvent, edge: Edge) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    raise(id);
    const from = measured();
    const beside = now.current.docked !== null;
    let last = { dx: 0, dy: 0 };
    const step = (dx: number, dy: number, save = false) => {
      last = { dx, dy };
      if (beside) setWidthBeside(from.w - dx, save);
      else resize(from, edge, dx, dy, save);
    };
    follow(event, step, () => {
      if (last.dx !== 0 || last.dy !== 0) step(last.dx, last.dy, true);
    });
  }, [id, measured, raise, resize, setWidthBeside]);

  /** Two clicks on an edge: the size it had at first. */
  const reset = useCallback(() => {
    const { rect, view, kept, docked } = now.current;
    if (!docked) move(id, { x: rect.x + rect.w - fitWidth(WIDTHS[id], view), y: rect.y });
    keep(id, { ...(kept?.docked && { docked: true }), ...(kept?.side && { side: kept.side }) });
  }, [id, keep, move]);

  const onEdgeKey = useCallback((event: KeyboardEvent) => {
    const step = { ArrowLeft: [-24, 0], ArrowRight: [24, 0], ArrowUp: [0, -24], ArrowDown: [0, 24] }[event.key];
    if (!step) return;
    event.preventDefault();
    const from = measured();
    if (now.current.docked) setWidthBeside(from.w - step[0], true);
    else if (step[0] !== 0) resize(from, "w", step[0], 0, true);
    else resize(from, "s", 0, step[1], true);
  }, [measured, resize, setWidthBeside]);

  /** The glass beside it wider by `by`, from what is on screen: a small window
   *  shows less than what was asked. */
  const widenSide = useCallback((from: number, by: number, save: boolean) => {
    const { rect, view, kept } = now.current;
    const side = Math.round(Math.max(SIDE_W, Math.min(from + by, sideRoom(rect, view))));
    keep(id, { ...kept, side }, save);
  }, [id, keep]);
  const sideShown = useCallback(() => {
    const { rect, view, kept } = now.current;
    return Math.min(kept?.side ?? SIDE_W, sideRoom(rect, view));
  }, []);
  const onSideEdge = useCallback((event: PointerEvent) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    raise(id);
    const from = sideShown();
    const out = sideOnRight(now.current.rect, now.current.view) ? 1 : -1;
    let last = 0;
    follow(event, (dx) => {
      last = dx;
      widenSide(from, dx * out, false);
    }, () => {
      if (last !== 0) widenSide(from, last * out, true);
    });
  }, [id, raise, sideShown, widenSide]);
  const onSideKey = useCallback((event: KeyboardEvent) => {
    const step = { ArrowLeft: -24, ArrowRight: 24 }[event.key];
    if (!step) return;
    event.preventDefault();
    widenSide(sideShown(), sideOnRight(now.current.rect, now.current.view) ? step : -step, true);
  }, [sideShown, widenSide]);
  const resetSide = useCallback(() => {
    const { side: _, ...rest } = now.current.kept ?? {};
    keep(id, rest);
  }, [id, keep]);

  const onGrab = useCallback((event: PointerEvent<HTMLElement>) => {
    const target = event.target as Element;
    if (event.button !== 0 || now.current.docked) return;
    if (!target.closest("[data-panel-grab]") || target.closest("button,a,input,textarea,select,label,[role=tab],[contenteditable]")) return;
    const from = measured();
    let moving = false;
    follow(event, (dx, dy) => {
      // A press that trembles is not a move.
      if (!moving && Math.hypot(dx, dy) < 4) return;
      moving = true;
      const { view } = now.current;
      const maxY = view.h - EDGE - Math.max(MIN_H, Math.min(from.h, 360));
      move(id, {
        x: Math.max(EDGE, Math.min(from.x + dx, view.w - EDGE - from.w)),
        y: Math.max(EDGE, Math.min(from.y + dy, Math.max(EDGE, maxY))),
      });
    }, () => {});
  }, [id, measured, move]);

  const toggleDock = useCallback(() => {
    const { kept, view } = now.current;
    const next = !now.current.docked;
    if (!next) {
      const button = document.querySelector(`[data-pane-switch="${id}"]`)?.getBoundingClientRect() ?? null;
      move(id, spawn(button, fitWidth(kept?.w ?? WIDTHS[id], view), [], view));
    }
    keep(id, { ...kept, docked: next });
  }, [id, keep, move]);

  const isDocked = docked !== null;
  const height = rect.auto ? null : rect.h;
  // A second glass (a file, a diff) opens on the side that has more room.
  const toRight = sideOnRight(rect, view);
  const side = kept?.side ?? SIDE_W;
  const frame = useMemo((): PanelFrame => ({
    width: rect.w,
    height,
    docked: isDocked,
    onGrab,
    top: chat !== undefined && project !== null && LOOKING_PANES.includes(id) ? <LookStrip key={chat} pane={id} chat={chat} project={project} /> : null,
    tools: (
      <span className="flex h-9 shrink-0 items-center">
        {(isDocked || canDock) && (
          <IconButton icon={isDocked ? "float" : "paneOpen"} label={t(isDocked ? "shell.pane.float" : "shell.pane.dock")} onClick={toggleDock} />
        )}
        <IconButton icon="close" label={t("common.close")} onClick={() => hide(id)} />
        {corner && <span className="ml-1.5 flex items-center border-l border-(--k-glass-line)">{corner}</span>}
      </span>
    ),
    edges: (
      <>
        <div
          role="separator"
          tabIndex={0}
          aria-orientation="vertical"
          aria-label={t("shell.pane.resize", { name })}
          aria-valuenow={rect.w}
          data-panel-edge="w"
          className="absolute inset-y-3 left-0 z-20 w-1.5 cursor-ew-resize outline-none focus-visible:bg-ring/60"
          onPointerDown={(event) => onEdge(event, "w")}
          onDoubleClick={reset}
          onKeyDown={onEdgeKey}
        />
        {!isDocked && EDGES.map(({ edge, at }) => (
          <div key={edge} aria-hidden data-panel-edge={edge} className={kx("absolute z-20", at)} onPointerDown={(event) => onEdge(event, edge)} onDoubleClick={reset} />
        ))}
      </>
    ),
    side: {
      width: side,
      edge: (
        <div
          role="separator"
          tabIndex={0}
          aria-orientation="vertical"
          aria-label={t("shell.pane.resizeSide", { name })}
          aria-valuenow={side}
          data-panel-edge="side"
          className={kx("absolute inset-y-3 z-20 w-1.5 cursor-ew-resize outline-none focus-visible:bg-ring/60", toRight ? "right-0" : "left-0")}
          onPointerDown={onSideEdge}
          onDoubleClick={resetSide}
          onKeyDown={onSideKey}
        />
      ),
    },
  }), [side, toRight, onSideEdge, resetSide, onSideKey, rect.w, height, isDocked, canDock, corner, name, id, chat, project, t, hide, onGrab, onEdge, onEdgeKey, reset, toggleDock]);

  const onClose = useCallback(() => hide(id), [hide, id]);
  const content = useMemo(() => <Panel workspacePath={workspacePath} chat={chat} browserProject={browserProject} visible={visible} onClose={onClose} />, [Panel, workspacePath, chat, browserProject, visible, onClose]);

  return (
    <div
      ref={box}
      role="region"
      aria-label={name}
      hidden={!visible}
      data-shell-panel={id}
      onPointerDownCapture={() => raise(id)}
      style={visible ? {
        zIndex: isDocked ? 29 : 30 + layer,
        top: rect.y,
        bottom: EDGE,
        ...(toRight ? { left: rect.x, right: EDGE } : { left: EDGE, right: view.w - rect.x - rect.w }),
      } : undefined}
      className={visible ? kx("pointer-events-none fixed flex items-start gap-2", !toRight && "flex-row-reverse") : undefined}
    >
      <PanelFrameContext.Provider value={frame}>{content}</PanelFrameContext.Provider>
    </div>
  );
}
