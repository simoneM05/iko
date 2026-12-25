import { useEffect, useRef, useState, type ComponentType, type KeyboardEvent, type PointerEvent } from "react";
import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { kx } from "@thock/ui/kit/primitives";

/** One page of a menu entry that gathers several. */
export interface SettingsNavTab {
  /** Page key, i.e. its `?page=` value and what the search index points at. */
  key: string;
  label: string;
  icon?: ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" | "false" }>;
  /** Grayed (an engine not installed or turned off); still opens. */
  disabled?: boolean;
  /** Says why it is grayed, on hover. */
  hint?: string;
  /** Settings-search anchor: a row behind this tab names it as its activator. */
  anchor?: string;
}

/** From here on the tabs no longer fit as equal columns: they take their own
 *  width and wrap (the engines). */
const MAX_EQUAL_TABS = 5;
/** Pointer travel that turns a press on a tab into a drag. */
const DRAG_THRESHOLD = 6;

/** `keys` with `key` moved to the place of `over`. */
export function moveTab(keys: string[], key: string, over: string): string[] {
  const from = keys.indexOf(key);
  const to = keys.indexOf(over);
  if (from < 0 || to < 0 || from === to) return keys;
  const next = keys.filter((entry) => entry !== key);
  next.splice(to, 0, key);
  return next;
}

/**
 * The tab bar at the top of a settings page. Arrow keys move the choice, Tab
 * enters on the selected one. With `onReorder` a tab can be dragged to
 * another place (or moved with Alt + arrow): the pointer decides, not the
 * browser's own drag and drop, which the desktop window keeps for files.
 */
export function SettingsTabs({
  label,
  tabs,
  selected,
  onSelect,
  onReorder,
}: {
  label: string;
  tabs: SettingsNavTab[];
  selected: string;
  onSelect: (key: string) => void;
  onReorder?: (keys: string[]) => void;
}) {
  const wraps = tabs.length > MAX_EQUAL_TABS;
  const barRef = useRef<HTMLDivElement | null>(null);
  /** Order shown while a tab is dragged; null = the one of `tabs`. */
  const [draft, setDraft] = useState<string[] | null>(null);
  /** Ends the drag in progress, when the page goes away under it. */
  const stopDrag = useRef<(() => void) | null>(null);
  /** The click that ends a drag must not open the tab. */
  const dragged = useRef(false);

  const keys = tabs.map((tab) => tab.key);
  const shown = draft
    ? draft.flatMap((key) => tabs.find((tab) => tab.key === key) ?? [])
    : tabs;

  const onKeyDown = (event: KeyboardEvent, key: string) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (step === 0) return;
    const target = keys[(keys.indexOf(key) + step + keys.length) % keys.length];
    if (!target) return;
    event.preventDefault();
    if (event.altKey) {
      onReorder?.(moveTab(keys, key, target));
      return;
    }
    onSelect(target);
    barRef.current?.querySelector<HTMLElement>(`[data-tab-key="${target}"]`)?.focus();
  };

  // The drag listens on the window: moving a tab in the list would drop a
  // pointer capture held by it.
  const onPointerDown = (event: PointerEvent, key: string) => {
    if (!onReorder || event.button !== 0) return;
    const start = { x: event.clientX, y: event.clientY };
    let order: string[] | null = null;
    const onMove = (move: globalThis.PointerEvent) => {
      if (!order) {
        if (Math.hypot(move.clientX - start.x, move.clientY - start.y) < DRAG_THRESHOLD) return;
        order = keys;
        dragged.current = true;
      }
      const target = document
        .elementFromPoint(move.clientX, move.clientY)
        ?.closest<HTMLElement>("[data-tab-key]");
      const over = target && barRef.current?.contains(target) ? target.dataset.tabKey : undefined;
      if (!over || over === key) return;
      order = moveTab(order, key, over);
      setDraft(order);
    };
    const stop = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", stop);
      stopDrag.current = null;
      setDraft(null);
      // The click of this release comes right after; a later one is a real one.
      window.setTimeout(() => {
        dragged.current = false;
      }, 0);
    };
    const onUp = () => {
      const next = order;
      stop();
      if (next && next.join() !== keys.join()) onReorder(next);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", stop);
    stopDrag.current = stop;
  };
  useEffect(() => () => stopDrag.current?.(), []);

  return (
    <div
      ref={barRef}
      role="tablist"
      aria-label={label}
      className={kx(
        "flex w-full gap-1 rounded-xl border border-line bg-frame p-1",
        wraps && "flex-wrap",
      )}
    >
      {shown.map((tab) => {
        const active = tab.key === selected;
        const TabIcon = tab.icon;
        return (
          <PlainButton
            key={tab.key}
            role="tab"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            data-tab-key={tab.key}
            data-setting-anchor={tab.anchor}
            title={tab.hint}
            onClick={() => {
              if (!dragged.current) onSelect(tab.key);
            }}
            onKeyDown={(event) => onKeyDown(event, tab.key)}
            onPointerDown={(event) => onPointerDown(event, tab.key)}
            className={kx(
              "flex h-8 min-w-0 cursor-pointer items-center justify-center gap-2 rounded-lg text-ui",
              "transition-colors duration-(--k-dur-instant)",
              wraps ? "px-3" : "flex-1 px-2",
              onReorder && "touch-none",
              active ? "bg-selected font-medium text-fg-1" : "text-fg-2 hover:bg-hover hover:text-fg-1",
              tab.disabled && "opacity-50",
            )}
          >
            {TabIcon && <TabIcon className="size-4 shrink-0" aria-hidden />}
            <span className="truncate">{tab.label}</span>
          </PlainButton>
        );
      })}
    </div>
  );
}
