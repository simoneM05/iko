import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { ComposerInputHandle } from "../../../components/application/ai-chat/ai-chat-composer";
import type { EngineInfo } from "@thock/ipc";
import { cx } from "@thock/ui/utils/cx";
import { ChatConversation } from "../components/ChatConversation";
import type { ActiveSession } from "../store/persistence";
import { CloseTerminalDialog } from "@thock/terminal/features/terminal/blocks/TerminalGlass";
import { TerminalBlocks } from "@thock/terminal/features/terminal/blocks/TerminalBlocks";
import { McpCommandPanel } from "@thock/mcp/features/mcp/McpCommandPanel";
import { registerPaneComposerRef } from "./composer-bridge";
import { useOptionalSplitDrag } from "./drag";
import { PaneTabRow } from "./PaneTabRow";
import { locate } from "./panes";
import { installSplitSync, setNarrowView, useSplitStore } from "./store";
import {
  itemKey,
  lastSessionOf,
  layoutGeometry,
  MAX_RATIO,
  MIN_PANE_HEIGHT,
  MIN_PANE_WIDTH,
  MIN_RATIO,
  SOLO_PANE_ID,
  type DividerRect,
  type PaneNode,
  type Rect,
} from "./tree";

/**
 * Panes of the chat area (#84), each with its row of tabs:
 * - with nothing open, the welcome conversation fills the area (no tab row);
 * - every pane renders absolutely positioned; adding/removing panes only changes
 *   coordinates, not the component tree - mounted conversations are never
 *   unmounted, so scroll position and input state survive;
 * - narrow area (below two readable panes side by side): only the active pane
 *   shows, full size; the layout itself is untouched and comes back as it was
 *   when the area widens again.
 *
 * `fileTabs` (the new window): files open as tabs and render through
 * `renderFile`; the classic page keeps its own tab strip, so a single pane has
 * no tab row there.
 */

/** Below this width only the active pane is shown. */
export const NARROW_AREA_PX = MIN_PANE_WIDTH * 2;
const KEYBOARD_RATIO_STEP = 0.02;

function rectStyle(rect: Rect) {
  return {
    left: `${rect.x * 100}%`,
    top: `${rect.y * 100}%`,
    width: `${rect.w * 100}%`,
    height: `${rect.h * 100}%`,
  };
}

function ratioBounds(sizePx: number, minPanePx: number): [number, number] {
  if (!(sizePx > 0)) return [MIN_RATIO, MAX_RATIO];
  const min = minPanePx / sizePx;
  // The branch itself is smaller than two minimum panes: fall back to the global ratio floor, stop squeezing each other.
  if (min * 2 >= 1) return [MIN_RATIO, MAX_RATIO];
  return [Math.max(MIN_RATIO, min), Math.min(MAX_RATIO, 1 - min)];
}

function clampTo(ratio: number, [lo, hi]: [number, number]): number {
  if (!Number.isFinite(ratio)) return (lo + hi) / 2;
  return Math.min(hi, Math.max(lo, ratio));
}

const FULL: Rect = { x: 0, y: 0, w: 1, h: 1 };

/** The pane touching the area's top edge and right edge: the sheet's corner. */
export function topRightPaneId(panes: readonly { pane: { id: string }; rect: Rect }[]): string | null {
  const EPS = 1e-6;
  return panes.find(({ rect }) => rect.y <= EPS && rect.x + rect.w >= 1 - EPS)?.pane.id ?? null;
}

export function SplitLayout({
  active,
  engines,
  fileTabs = false,
  renderFile,
  rowEnd,
}: {
  active: ActiveSession | null;
  engines: EngineInfo[];
  fileTabs?: boolean;
  renderFile?: (path: string) => ReactNode;
  /** Shown at the end of one tab row only: the pane in the top-right corner (or the one on screen when collapsed). */
  rowEnd?: ReactNode;
}) {
  // Sync between the layout and the chat/files stores (idempotent, not removed on unmount: the layout lives in the store).
  useEffect(() => installSplitSync({ files: fileTabs }), [fileTabs]);
  const root = useSplitStore((s) => s.root);
  const activePaneId = useSplitStore((s) => s.activePaneId);
  const setViewport = useSplitStore((s) => s.setViewport);
  const resizing = useOptionalSplitDrag()?.resizing ?? false;
  const soloComposerRef = useRef<ComposerInputHandle | null>(null);
  useEffect(() => registerPaneComposerRef(SOLO_PANE_ID, soloComposerRef), []);
  const areaRef = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);

  useEffect(() => {
    const el = areaRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const box = el.getBoundingClientRect();
      if (box.width <= 0 || box.height <= 0) return;
      setViewport({ w: Math.round(box.width), h: Math.round(box.height) });
      setNarrow(box.width < NARROW_AREA_PX);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [setViewport, root === null]);

  useEffect(() => setNarrowView(narrow), [narrow]);

  const geometry = useMemo(() => (root ? layoutGeometry(root) : null), [root]);
  const paneCount = geometry?.panes.length ?? 0;
  const showRows = fileTabs || paneCount > 1;
  const collapse = narrow && paneCount > 1;
  const cornerPaneId = geometry ? (collapse ? activePaneId : topRightPaneId(geometry.panes)) : null;

  const body =
    !root || !geometry ? (
      <div
        data-split-pane={SOLO_PANE_ID}
        className="@container relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background-primary-default"
      >
        {rowEnd && <div className="flex h-[38px] shrink-0 items-center justify-end gap-0.5 pt-[5px] pr-1 pb-[3px]">{rowEnd}</div>}
        <ChatConversation
          active={active}
          engines={engines}
          composerInputRef={soloComposerRef}
        />
      </div>
    ) : (
      <div ref={areaRef} className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
        {geometry.panes.map(({ pane, rect }) => {
          const isActive = pane.id === activePaneId;
          return (
            <SplitPaneView
              key={pane.id}
              pane={pane}
              rect={collapse ? FULL : rect}
              hidden={collapse && !isActive}
              active={isActive}
              showRow={showRows}
              rowEnd={pane.id === cornerPaneId ? rowEnd : undefined}
              animate={!resizing}
              engines={engines}
              renderFile={fileTabs ? renderFile : undefined}
            />
          );
        })}
        {!collapse && geometry.dividers.map((divider) => <SplitDivider key={divider.branchId} divider={divider} />)}
      </div>
    );

  return (
    <>
      {body}
      {/* The `/mcp` panel is a global singleton (it reads the globally active engine): render it once here,
          otherwise every pane's chat would mount its own copy and they would stack when opened. */}
      <McpCommandPanel />
      <TerminalCloseQuestion />
    </>
  );
}

/** A terminal tab was closed while a command runs in it. */
function TerminalCloseQuestion() {
  const key = useSplitStore((s) => s.closeAsk);
  const answer = useSplitStore((s) => s.answerClose);
  const item = key ? locate(useSplitStore.getState(), key)?.item : undefined;
  if (item?.kind !== "terminal") return null;
  return (
    <CloseTerminalDialog
      id={item.id}
      workspacePath={item.workspacePath}
      onConfirm={() => answer(true)}
      onCancel={() => answer(false)}
    />
  );
}

const SplitPaneView = memo(function SplitPaneView({
  pane,
  rect,
  hidden,
  active,
  showRow,
  rowEnd,
  animate,
  engines,
  renderFile,
}: {
  pane: PaneNode;
  rect: Rect;
  hidden: boolean;
  active: boolean;
  showRow: boolean;
  rowEnd?: ReactNode;
  animate: boolean;
  engines: EngineInfo[];
  renderFile?: (path: string) => ReactNode;
}) {
  const focusPane = useSplitStore((s) => s.focusPane);
  const composerRef = useRef<ComposerInputHandle | null>(null);
  useEffect(() => registerPaneComposerRef(pane.id, composerRef), [pane.id]);
  const shownKey = pane.activeKey;
  const shown = pane.tabs.find((tab) => itemKey(tab) === shownKey) ?? pane.tabs[0];
  // The conversation stays mounted behind a file tab, so its scroll and draft survive switching.
  const session = lastSessionOf(pane);
  const files = renderFile ? pane.tabs.filter((tab) => tab.kind === "file") : [];

  // Clicking anywhere in a pane makes it the active pane (except its row buttons, which have their own actions).
  const handlePointerDownCapture = useCallback(
    (event: React.PointerEvent) => {
      if ((event.target as HTMLElement).closest("[data-pane-action]")) return;
      focusPane(pane.id);
    },
    [focusPane, pane.id],
  );

  return (
    <div
      data-split-pane={pane.id}
      data-active-pane={active ? "" : undefined}
      aria-hidden={hidden || undefined}
      onPointerDownCapture={handlePointerDownCapture}
      style={rectStyle(rect)}
      className={cx(
        "absolute flex min-h-0 min-w-0 flex-col overflow-hidden bg-background-primary-default",
        hidden && "invisible pointer-events-none",
        animate && "transition-[left,top,width,height] duration-150 ease-out motion-reduce:transition-none",
      )}
    >
      {showRow ? (
        <PaneTabRow pane={pane} active={active} trailing={rowEnd} />
      ) : (
        rowEnd && <div className="flex h-[38px] shrink-0 items-center justify-end gap-0.5 pt-[5px] pr-1 pb-[3px]">{rowEnd}</div>
      )}
      <div className="@container relative flex min-h-0 min-w-0 flex-1 flex-col">
        {session && (
          <div className={cx("min-h-0 flex-col", shown.kind === "chat" ? "flex flex-1" : "invisible absolute inset-0")}>
            <ChatConversation
              active={session}
              engines={engines}
              composerInputRef={composerRef}
            />
          </div>
        )}
        {files.map((tab) =>
          tab.kind === "file" ? (
            <div
              key={tab.path}
              className={cx("min-h-0 flex-col", itemKey(tab) === shownKey ? "flex flex-1" : "invisible absolute inset-0")}
            >
              {renderFile?.(tab.path)}
            </div>
          ) : null,
        )}
        {/* Only while on screen: its commands live in its session (blocks/session.ts). */}
        {shown.kind === "terminal" && !hidden && (
          <TerminalBlocks key={shown.id} id={shown.id} workspacePath={shown.workspacePath} place="tab" autoFocus={active} />
        )}
      </div>
    </div>
  );
});

function SplitDivider({ divider }: { divider: DividerRect }) {
  const { t } = useTranslation();
  const setRatio = useSplitStore((s) => s.setRatio);
  const drag = useOptionalSplitDrag();
  const isRow = divider.direction === "row";

  const containerBox = (element: HTMLElement) => element.parentElement?.getBoundingClientRect() ?? null;

  const handlePointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      const box = containerBox(event.currentTarget);
      if (!box) return;
      event.preventDefault();
      event.stopPropagation();
      drag?.setResizing(true);
      for (const name of ["user-select", "-webkit-user-select"]) document.body.style.setProperty(name, "none");
      document.documentElement.setAttribute("data-drag", isRow ? "col" : "row");
      const branch = divider.branchRect;
      const onMove = (moveEvent: PointerEvent) => {
        if (divider.direction === "row") {
          const left = box.left + branch.x * box.width;
          const size = branch.w * box.width;
          setRatio(divider.branchId, clampTo((moveEvent.clientX - left) / size, ratioBounds(size, MIN_PANE_WIDTH)));
          return;
        }
        const top = box.top + branch.y * box.height;
        const size = branch.h * box.height;
        setRatio(divider.branchId, clampTo((moveEvent.clientY - top) / size, ratioBounds(size, MIN_PANE_HEIGHT)));
      };
      const onUp = () => {
        drag?.setResizing(false);
        for (const name of ["user-select", "-webkit-user-select"]) document.body.style.removeProperty(name);
        document.documentElement.removeAttribute("data-drag");
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        window.removeEventListener("blur", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
      window.addEventListener("blur", onUp);
    },
    [divider, drag, isRow, setRatio],
  );

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      const forward = isRow ? "ArrowRight" : "ArrowDown";
      const backward = isRow ? "ArrowLeft" : "ArrowUp";
      if (event.key !== forward && event.key !== backward) return;
      event.preventDefault();
      const box = containerBox(event.currentTarget);
      if (!box) return;
      const size = isRow ? divider.branchRect.w * box.width : divider.branchRect.h * box.height;
      const bounds = ratioBounds(size, isRow ? MIN_PANE_WIDTH : MIN_PANE_HEIGHT);
      const delta = event.key === forward ? KEYBOARD_RATIO_STEP : -KEYBOARD_RATIO_STEP;
      setRatio(divider.branchId, clampTo(divider.ratio + delta, bounds));
    },
    [divider, isRow, setRatio],
  );

  return (
    <div
      role="separator"
      data-split-divider=""
      aria-orientation={isRow ? "vertical" : "horizontal"}
      aria-label={t("chat.resizePane")}
      aria-valuenow={Math.round(divider.ratio * 100)}
      tabIndex={0}
      onPointerDown={handlePointerDown}
      onKeyDown={handleKeyDown}
      className={cx(
        "group/divider absolute z-10 touch-none outline-none",
        isRow ? "cursor-col-resize -translate-x-1/2" : "cursor-row-resize -translate-y-1/2",
      )}
      style={
        isRow
          ? { left: `${divider.rect.x * 100}%`, top: `${divider.rect.y * 100}%`, height: `${divider.rect.h * 100}%`, width: 9 }
          : { left: `${divider.rect.x * 100}%`, top: `${divider.rect.y * 100}%`, width: `${divider.rect.w * 100}%`, height: 9 }
      }
    >
      {/* 1px divider line that lights up on hover (#93 rule 6). */}
      <span
        className={cx(
          "absolute bg-line transition-colors duration-(--k-dur-base) group-hover/divider:bg-accent-solid group-focus-visible/divider:bg-accent-solid",
          isRow ? "top-0 bottom-0 left-1/2 w-px -translate-x-1/2" : "left-0 right-0 top-1/2 h-px -translate-y-1/2",
        )}
      />
    </div>
  );
}
