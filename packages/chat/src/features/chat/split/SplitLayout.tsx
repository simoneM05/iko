import { memo, useCallback, useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import Columns2 from "lucide-react/dist/esm/icons/columns-2";
import Rows2 from "lucide-react/dist/esm/icons/rows-2";
import X from "lucide-react/dist/esm/icons/x";
import type { ComposerInputHandle } from "../../../components/application/ai-chat/ai-chat-composer";
import { EmptyState } from "@thock/ui/components/base/empty-state";
import { EngineIcon } from "@thock/ui/components/foundations/icons/engine-icon";
import type { EngineInfo, Workspace } from "@thock/ipc";
import { sessionTitle } from "@thock/ipc/session-title";
import { cx } from "@thock/ui/utils/cx";
import { ChatConversation } from "../components/ChatConversation";
import { focusComposerWhenVisible } from "../focus-composer";
import { useChatStore } from "../store";
import { sessionKey, type ActiveSession } from "../store/persistence";
import { PANEL_TOGGLE_CLASSES } from "../panel-toggle-classes";
import { McpCommandPanel } from "@thock/mcp/features/mcp/McpCommandPanel";
import { composerBridgeRef, registerPaneComposerRef } from "./composer-bridge";
import { useDragSource, useOptionalSplitDrag } from "./drag";
import { installSplitSync, useSplitStore } from "./store";
import {
  layoutGeometry,
  MAX_RATIO,
  MIN_RATIO,
  SOLO_PANE_ID,
  type DividerRect,
  type PaneNode,
  type Rect,
} from "./tree";

/**
 * Split layout of the center area (Trellis style):
 * - `root === null` is the original single-pane chat (no pane title bar, looks unchanged);
 * - once split, every pane renders absolutely positioned; adding/removing panes only changes coordinates, not the component tree -
 *   mounted chats are never unmounted, so scroll position and input state survive;
 * - pane title bars can be dragged to reorder (drop on another pane's edge = move the whole pane, drop in the center = swap the two).
 */

/** Minimum pixels each side keeps while dragging a divider (below it the ratio is clamped back). */
const MIN_PANE_PX = 220;
const MIN_PANE_PX_COLUMN = 140;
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

export function SplitLayout({
  active,
  engines,
  workspaces,
  startNewChat,
}: {
  active: ActiveSession | null;
  engines: EngineInfo[];
  workspaces: Workspace[];
  startNewChat: (workspacePath: string) => void;
}) {
  // Sync subscription between the split layout and the chat store (idempotent, not removed on unmount: the layout lives in the store).
  useEffect(() => installSplitSync(), []);
  const root = useSplitStore((s) => s.root);
  const focusedPaneId = useSplitStore((s) => s.focusedPaneId);
  const resizing = useOptionalSplitDrag()?.resizing ?? false;
  // Composer handle in single-pane mode: registered under SOLO_PANE_ID so the global ref bridge can resolve it.
  const soloComposerRef = useRef<ComposerInputHandle | null>(null);
  useEffect(() => registerPaneComposerRef(SOLO_PANE_ID, soloComposerRef), []);
  const geometry = useMemo(() => (root ? layoutGeometry(root) : null), [root]);
  const fallbackWorkspacePath = active?.workspacePath ?? workspaces[0]?.path ?? "";

  const body =
    !root || !geometry ? (
      <div
        data-split-pane={SOLO_PANE_ID}
        className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background-primary-default"
      >
        <ChatConversation
          active={active}
          engines={engines}
          workspaces={workspaces}
          startNewChat={startNewChat}
          composerInputRef={soloComposerRef}
        />
      </div>
    ) : (
      <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
        {geometry.panes.map(({ pane, rect }) => (
          <SplitPaneView
            key={pane.id}
            pane={pane}
            rect={rect}
            focused={pane.id === focusedPaneId}
            animate={!resizing}
            engines={engines}
            workspaces={workspaces}
            startNewChat={startNewChat}
            fallbackWorkspacePath={fallbackWorkspacePath}
          />
        ))}
        {geometry.dividers.map((divider) => (
          <SplitDivider key={divider.branchId} divider={divider} />
        ))}
      </div>
    );

  return (
    <>
      {body}
      {/* The `/mcp` panel is a global singleton (it reads the globally active engine): render it once at the split layer,
          otherwise every pane's chat would mount its own copy and they would stack when opened. */}
      <McpCommandPanel />
    </>
  );
}

const SplitPaneView = memo(function SplitPaneView({
  pane,
  rect,
  focused,
  animate,
  engines,
  workspaces,
  startNewChat,
  fallbackWorkspacePath,
}: {
  pane: PaneNode;
  rect: Rect;
  focused: boolean;
  animate: boolean;
  engines: EngineInfo[];
  workspaces: Workspace[];
  startNewChat: (workspacePath: string) => void;
  fallbackWorkspacePath: string;
}) {
  const { t } = useTranslation();
  const session = pane.session;
  const key = session
    ? sessionKey(session.engine, session.sessionId, session.workspacePath)
    : "";
  const sessions = useChatStore((s) => s.sessions);
  const streaming = useChatStore((s) => (key ? s.streamingByKey[key] === true : false));
  const splitPane = useSplitStore((s) => s.splitPane);
  const closePane = useSplitStore((s) => s.closePane);
  const focusPane = useSplitStore((s) => s.focusPane);
  const composerRef = useRef<ComposerInputHandle | null>(null);
  useEffect(() => registerPaneComposerRef(pane.id, composerRef), [pane.id]);
  const title = useMemo(() => {
    if (!session) return "";
    if (!session.sessionId) return t("chat.newChat");
    const meta = sessions.find(
      (item) => item.engine === session.engine && item.sessionId === session.sessionId,
    );
    return meta ? sessionTitle(meta, t("chat.untitledSession")) : t("chat.newChat");
  }, [session, sessions, t]);
  const dragPayload = useMemo(
    () => ({ kind: "pane" as const, paneId: pane.id, label: title }),
    [pane.id, title],
  );
  const startDrag = useDragSource(dragPayload);
  // Clicking anywhere in a pane = focus that pane (except title bar buttons, which have their own actions).
  const handlePointerDownCapture = useCallback(
    (event: React.PointerEvent) => {
      if ((event.target as HTMLElement).closest("[data-pane-action]")) return;
      focusPane(pane.id);
    },
    [focusPane, pane.id],
  );
  const handleHeaderPointerDown = useCallback(
    (event: React.PointerEvent) => {
      // Title bar buttons only react to clicks: don't turn close/split gestures into drags.
      if ((event.target as HTMLElement).closest("button")) return;
      startDrag(event);
    },
    [startDrag],
  );

  return (
    <div
      data-split-pane={pane.id}
      onPointerDownCapture={handlePointerDownCapture}
      style={rectStyle(rect)}
      className={cx(
        "absolute flex min-h-0 min-w-0 flex-col overflow-hidden bg-background-primary-default",
        animate && "transition-[left,top,width,height] duration-150 ease-out motion-reduce:transition-none",
      )}
    >
      <div
        onPointerDown={handleHeaderPointerDown}
        className={cx(
          "group/pane flex h-8 shrink-0 cursor-grab items-center gap-1.5 border-b pr-1 pl-2 select-none",
          focused ? "border-border-focus-ring" : "border-separator-border",
        )}
      >
        {session ? (
          <EngineIcon
            engine={session.engine}
            size={12}
            className="size-3 shrink-0 text-foreground-icon-secondary"
          />
        ) : null}
        <span
          className="min-w-0 flex-1 truncate text-caption-1-medium text-text-secondary"
          title={title || undefined}
        >
          {title || t("chat.emptyPaneNewChat")}
        </span>
        {streaming ? (
          <span
            className="size-1.5 shrink-0 animate-pulse rounded-full bg-accent-500"
            aria-hidden
          />
        ) : null}
        <span
          data-pane-action=""
          className={cx(
            "flex shrink-0 items-center gap-0.5 transition-opacity",
            focused ? "opacity-100" : "opacity-0 group-hover/pane:opacity-100",
          )}
        >
          <button
            type="button"
            title={t("chat.splitRight")}
            aria-label={t("chat.splitRight")}
            onClick={() => splitPane(pane.id, "row")}
            className={PANEL_TOGGLE_CLASSES}
          >
            <Columns2 className="size-3.5" aria-hidden />
          </button>
          <button
            type="button"
            title={t("chat.splitDown")}
            aria-label={t("chat.splitDown")}
            onClick={() => splitPane(pane.id, "col")}
            className={PANEL_TOGGLE_CLASSES}
          >
            <Rows2 className="size-3.5" aria-hidden />
          </button>
          <button
            type="button"
            title={t("chat.closePane")}
            aria-label={t("chat.closePane")}
            onClick={() => closePane(pane.id)}
            className={PANEL_TOGGLE_CLASSES}
          >
            <X className="size-3.5" aria-hidden />
          </button>
        </span>
      </div>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {session ? (
          <ChatConversation
            active={session}
            engines={engines}
            workspaces={workspaces}
            startNewChat={startNewChat}
            composerInputRef={composerRef}
          />
        ) : (
          <EmptyPane
            paneId={pane.id}
            workspacePath={fallbackWorkspacePath}
            startNewChat={startNewChat}
          />
        )}
      </div>
    </div>
  );
});

/** Empty pane: waits for a session to be dropped in, or opens a new session in place (the new session lands in this pane). */
function EmptyPane({
  paneId,
  workspacePath,
  startNewChat,
}: {
  paneId: string;
  workspacePath: string;
  startNewChat: (workspacePath: string) => void;
}) {
  const { t } = useTranslation();
  const focusPane = useSplitStore((s) => s.focusPane);
  return (
    <EmptyState className="flex-col gap-2 px-6 text-center text-body-medium">
      <span>{t("chat.emptyPaneHint")}</span>
      <button
        type="button"
        disabled={!workspacePath}
        onClick={() => {
          // Focus this pane first: the new session (a pending tab) lands in the focused pane; once the composer
          // mounts, hand it focus (focus() is ignored in a hidden surface, so the retry helper takes over).
          focusPane(paneId);
          startNewChat(workspacePath);
          focusComposerWhenVisible(composerBridgeRef);
        }}
        className="cursor-pointer rounded-md border border-border-secondary bg-background-secondary-default px-2.5 py-1 text-caption-1-medium text-text-secondary transition-colors hover:bg-background-tertiary-hover disabled:cursor-not-allowed disabled:opacity-60"
      >
        {t("chat.emptyPaneNewChat")}
      </button>
    </EmptyState>
  );
}

function SplitDivider({ divider }: { divider: DividerRect }) {
  const { t } = useTranslation();
  const setRatio = useSplitStore((s) => s.setRatio);
  const drag = useOptionalSplitDrag();
  const isRow = divider.direction === "row";

  const containerBox = (element: HTMLElement) =>
    element.parentElement?.getBoundingClientRect() ?? null;

  const handlePointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      const box = containerBox(event.currentTarget);
      if (!box) return;
      event.preventDefault();
      event.stopPropagation();
      drag?.setResizing(true);
      document.body.style.userSelect = "none";
      document.body.style.cursor = isRow ? "col-resize" : "row-resize";
      const branch = divider.branchRect;
      const onMove = (moveEvent: PointerEvent) => {
        if (divider.direction === "row") {
          const left = box.left + branch.x * box.width;
          const size = branch.w * box.width;
          const bounds = ratioBounds(size, MIN_PANE_PX);
          setRatio(divider.branchId, clampTo((moveEvent.clientX - left) / size, bounds));
          return;
        }
        const top = box.top + branch.y * box.height;
        const size = branch.h * box.height;
        const bounds = ratioBounds(size, MIN_PANE_PX_COLUMN);
        setRatio(divider.branchId, clampTo((moveEvent.clientY - top) / size, bounds));
      };
      const onUp = () => {
        drag?.setResizing(false);
        document.body.style.userSelect = "";
        document.body.style.cursor = "";
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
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
      const size = isRow
        ? divider.branchRect.w * box.width
        : divider.branchRect.h * box.height;
      const bounds = ratioBounds(size, isRow ? MIN_PANE_PX : MIN_PANE_PX_COLUMN);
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
          ? {
              left: `${divider.rect.x * 100}%`,
              top: `${divider.rect.y * 100}%`,
              height: `${divider.rect.h * 100}%`,
              width: 9,
            }
          : {
              left: `${divider.rect.x * 100}%`,
              top: `${divider.rect.y * 100}%`,
              width: `${divider.rect.w * 100}%`,
              height: 9,
            }
      }
    >
      <span
        className={cx(
          "absolute bg-separator-border transition-colors duration-150 group-hover/divider:bg-border-focus-ring group-focus-visible/divider:bg-border-focus-ring",
          isRow ? "top-0 bottom-0 left-1/2 w-px -translate-x-1/2" : "left-0 right-0 top-1/2 h-px -translate-y-1/2",
        )}
      />
    </div>
  );
}
