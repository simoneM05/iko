import Plus from "lucide-react/dist/esm/icons/plus";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ReactNode } from "react";
import { needsWindowControls, useTitlebarStyle } from "@thock/workbench/features/settings/titlebar";
import { IS_MAC } from "@thock/ipc/platform";
import { WindowControls } from "@thock/workbench/components/application/window-controls";
import { cx } from "@thock/ui/utils/cx";
import { useOptionalSplitDrag } from "../split/drag";
import { SessionTab, type SessionTabItem } from "./SessionTab";
import { useTabDragReorder } from "./use-tab-drag-reorder";
import { useTabStripChrome } from "./use-tab-strip-chrome";
import { TabStripContextMenu } from "./TabStripContextMenu";

export type { SessionTabItem };

/** Trailing "+" tab button: click = new session. */
function NewTabButton({ onNew }: { onNew: () => void }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      aria-label={t("chat.newChat")}
      title={t("chat.newChat")}
      onClick={onNew}
      className="ml-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-foreground-icon-tertiary opacity-0 transition-opacity hover:bg-background-secondary-hover hover:text-foreground-icon-primary focus-visible:opacity-100 group-hover:opacity-100"
    >
      <Plus className="size-4" aria-hidden />
    </button>
  );
}

interface SessionTabStripProps {
  tabs: SessionTabItem[];
  activeKey: string | null;
  onSelect: (key: string) => void;
  onClose: (key: string) => void;
  /** Tab right-click menu entry: close every tab. Omit to hide the menu. */
  onCloseAll?: () => void;
  /** Tab right-click menu entry: close every tab but the target. */
  onCloseInactive?: (targetKey?: string) => void;
  /** Tab right-click menu entry: close all tabs to the left of the target tab. */
  onCloseLeft?: (targetKey: string) => void;
  /** Tab right-click menu entry: close all tabs to the right of the target tab. */
  onCloseRight?: (targetKey: string) => void;
  closeLabel: string;
  /** Drag-reorder: dragged tab key dropped before/after a target tab key. */
  onReorder?: (draggedKey: string, targetKey: string, before: boolean) => void;
  /** Invoked by the trailing "+" button; omit to hide it. */
  onNew?: () => void;
  /** Buttons pinned to the strip's right edge, outside the scrolling tabs. */
  actions?: ReactNode;
  /** Node pinned left of the tabs (e.g. a sidebar expand button). */
  leading?: ReactNode;
  /** Reserve the macOS traffic-light inset; turn off while the full-height
   *  sidebar owns the titlebar's left edge. Default true. */
  trafficLightInset?: boolean;
}

/**
 * Conversation tab strip doubling as the window drag region (overlay
 * titlebar). data-tauri-drag-region="deep" lets Tauri drag the window —
 * and toggle maximize on double-click — from any non-interactive spot in
 * the strip (its own padding, the scroll container's blank tail); tabs and
 * buttons stay clickable. Tabs scroll horizontally without a scrollbar and
 * vertical wheel deltas translate to horizontal scroll, like VSCode.
 */
export function SessionTabStrip({
  tabs,
  activeKey,
  onSelect,
  onClose,
  onCloseAll,
  onCloseInactive,
  onCloseLeft,
  onCloseRight,
  closeLabel,
  onReorder,
  actions,
  onNew,
  leading,
  trafficLightInset = true,
}: SessionTabStripProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  // Dragging a tab down out of the strip = dragging it into the chat area to
  // split (horizontal drags still reorder). Without a split provider
  // (standalone render/tests) the old behavior stays.
  const splitDrag = useOptionalSplitDrag();
  const handleDragOut = useCallback(
    (tab: SessionTabItem, event: PointerEvent) => {
      if (!splitDrag || !tab.session) return false;
      // The handoff happens on pointermove, where `button` is -1 ("no button
      // change"); rebuild an explicit left-button event at the drag origin so
      // the drag layer accepts it.
      splitDrag.startDrag(
        { kind: "session", session: tab.session, label: tab.label },
        {
          button: 0,
          clientX: event.clientX,
          clientY: event.clientY,
          pointerType: event.pointerType,
        },
      );
      return true;
    },
    [splitDrag],
  );
  const { dropTarget, suppressClickRef, handleTabPointerDown } = useTabDragReorder(
    onReorder,
    splitDrag ? handleDragOut : undefined,
  );
  const titlebarStyle = useTitlebarStyle();
  // Left traffic-light area: native macOS traffic lights, or self-drawn
  // mac-style buttons on Windows.
  const customControls = needsWindowControls(titlebarStyle);
  const [menu, setMenu] = useState<{ x: number; y: number; tab: SessionTabItem } | null>(null);
  const handleShowTabMenu = useCallback((tab: SessionTabItem, position: { x: number; y: number }) => {
    setMenu({ ...position, tab });
  }, []);
  // The menu holds a snapshot of the right-clicked tab. If that tab leaves
  // the strip while the menu is open (⌘W, an external close, a new chat
  // re-keyed to its native id), drop the menu instead of letting Close
  // Others / Split act on a tab that no longer exists.
  const menuTargetOpen = menu !== null && tabs.some((tab) => tab.key === menu.tab.key);
  useEffect(() => {
    if (menu && !menuTargetOpen) setMenu(null);
  }, [menu, menuTargetOpen]);
  const { handleTabListKeyDown } = useTabStripChrome({
    scrollRef,
    activeKey,
    tabCount: tabs.length,
  });

  return (
    <div
      data-tauri-drag-region="deep"
      data-tab-strip=""
      className={cx(
        "flex h-10 shrink-0 items-center border-b border-separator-border bg-background-primary-default select-none",
        (IS_MAC || customControls) && trafficLightInset && "pl-[80px]",
      )}
    >
      {customControls && trafficLightInset && (
        <div className="flex h-full shrink-0 items-center pl-3 pr-4">
          <WindowControls />
        </div>
      )}
      {leading && <div className="flex h-full shrink-0 items-center pl-2">{leading}</div>}
      <div
        ref={scrollRef}
        onKeyDown={handleTabListKeyDown}
        className="group scrollbar-none flex min-w-0 flex-1 items-center overflow-x-auto px-2"
      >
      <div role="tablist" aria-label="tabs" className="flex min-w-0 items-center gap-1">
      {tabs.map((tab) => (
        <SessionTab
          key={tab.key}
          tab={tab}
          isActive={tab.key === activeKey}
          dragged={dropTarget?.draggedKey === tab.key}
          dropBefore={dropTarget?.key === tab.key ? dropTarget.before : null}
          closeLabel={closeLabel}
          onShowMenu={handleShowTabMenu}
          onSelect={onSelect}
          onClose={onClose}
          onPointerDown={onReorder ? handleTabPointerDown(tab) : undefined}
          suppressClickRef={suppressClickRef}
        />
      ))}
      </div>
      {onNew && <NewTabButton onNew={onNew} />}
      </div>
      {actions && (
        <div className="flex h-full shrink-0 items-center">
          {actions}
        </div>
      )}
      <TabStripContextMenu
        menu={menuTargetOpen ? menu : null}
        tabs={tabs}
        onCloseAll={onCloseAll}
        onCloseInactive={onCloseInactive}
        onCloseLeft={onCloseLeft}
        onCloseRight={onCloseRight}
        onDismiss={() => setMenu(null)}
      />
    </div>
  );
}
