import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent, type WheelEvent } from "react";
import { useTranslation } from "react-i18next";
import Columns2 from "lucide-react/dist/esm/icons/columns-2";
import FileText from "lucide-react/dist/esm/icons/file-text";
import { ConfirmDialog } from "@thock/ui/components/dialogs";
import { ContextMenu, type ContextMenuEntry } from "@thock/ui/components/context-menu";
import { EngineIcon } from "@thock/ui/components/foundations/icons/engine-icon";
import { Icon, IconButton, kx } from "@thock/ui/kit/primitives";
import { buttonVariants } from "@thock/ui/shadcn/button";
import { cn } from "@thock/ui/shadcn/utils";
import { Tooltip, TooltipContent, TooltipTrigger } from "@thock/ui/shadcn/tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@thock/ui/shadcn/dropdown-menu";
import { sessionTitle } from "@thock/ipc/session-title";
import { fileName, useFilesStore } from "@thock/files/features/files/store";
import { useChatStore } from "../store";
import { pendingInteractions } from "../pending-interactions";
import { ownerWorkspacePath } from "../session-owner";
import { useDragSource } from "./drag";
import { canSplitPane, itemKey, type PaneNode, type TabItem } from "./tree";
import { useSplitStore } from "./store";

/**
 * A pane's row of tabs (#84 "Fila di schede", #93 variant B «Pillole»). It is
 * the pane's header: no separate title bar, no line under it.
 *
 * - pill tabs with no borders: the shown tab has the theme's selected
 *   background, the others dimmed text with a light hover background; the X
 *   shows on the shown tab and on hover;
 * - a pane that is not active dims only this row (~55%), never its content;
 * - status: a spinning ring in place of the engine icon while it answers, a
 *   dot after the title when it waits for the user or has an unread reply;
 * - pinned: whole title, pin in place of the X; unsaved file: a dot in place
 *   of the X, which turns into the X on hover;
 * - too many tabs: pills shrink to a minimum width, then the row scrolls (the
 *   wheel scrolls it too) with a fade on the cut side; "…" lists them all;
 * - right side: all tabs, split, close pane; always visible in the active
 *   pane, on hover in the others.
 */

/** Smallest pill before the row starts to scroll (#93: tune in the real app; the prototype used 90px). */
export const TAB_MIN_WIDTH = 90;

type TabStatus = "working" | "waiting" | "unseen" | null;

function useTabStatus(item: TabItem): TabStatus {
  const key = itemKey(item);
  return useChatStore((s) => {
    if (item.kind !== "chat") return null;
    if (s.streamingByKey[key]) return "working";
    const messages = s.bySession[key]?.messages;
    if (messages && pendingInteractions(messages).question) return "waiting";
    return s.unseen[key] ? "unseen" : null;
  });
}

function useTabLabel(item: TabItem): { label: string; project: string | null } {
  const { t } = useTranslation();
  const sessions = useChatStore((s) => s.sessions);
  const workspaces = useChatStore((s) => s.workspaces);
  const fileName_ = useFilesStore((s) => (item.kind === "file" ? s.fileStates[item.path]?.name : undefined));
  return useMemo(() => {
    if (item.kind === "file") return { label: fileName_ ?? fileName(item.path), project: null };
    const { session } = item;
    const meta = session.sessionId
      ? sessions.find((x) => x.engine === session.engine && x.sessionId === session.sessionId)
      : undefined;
    const label = meta ? sessionTitle(meta, t("chat.untitledSession")) : t("chat.panes.newConversation");
    const owner = ownerWorkspacePath(session.workspacePath, workspaces.map((w) => w.path));
    const workspace = workspaces.find((w) => w.path === owner);
    const project = workspace?.name ?? session.workspacePath.split(/[\\/]/).filter(Boolean).pop() ?? null;
    return { label, project };
  }, [item, sessions, workspaces, fileName_, t]);
}

export function PaneTabRow({ pane, active }: { pane: PaneNode; active: boolean }) {
  const { t } = useTranslation();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [fade, setFade] = useState({ left: false, right: false });
  const [menu, setMenu] = useState<{ x: number; y: number; item: TabItem } | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const splitPane = useSplitStore((s) => s.splitPane);
  const closePane = useSplitStore((s) => s.closePane);
  const canSplit = useSplitStore((s) => canSplitPane(s.root, pane.id, "row", s.viewport));
  const canSplitDown = useSplitStore((s) => canSplitPane(s.root, pane.id, "col", s.viewport));

  const updateFade = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const left = el.scrollLeft > 1;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setFade((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
  }, []);

  useLayoutEffect(updateFade, [pane.tabs, updateFade]);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(updateFade);
    ro.observe(el);
    return () => ro.disconnect();
  }, [updateFade]);

  // The shown tab always stays in view.
  useEffect(() => {
    // Matched by dataset, not a selector: keys carry paths with quotes and backslashes.
    const tabs = scrollRef.current?.querySelectorAll<HTMLElement>("[data-tab-key]") ?? [];
    const el = [...tabs].find((tab) => tab.dataset.tabKey === pane.activeKey);
    el?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [pane.activeKey]);

  const onWheel = useCallback((event: WheelEvent<HTMLDivElement>) => {
    const el = scrollRef.current;
    if (!el || el.scrollWidth <= el.clientWidth) return;
    // A vertical wheel scrolls the row sideways.
    if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) el.scrollLeft += event.deltaY;
  }, []);

  const mask =
    fade.left && fade.right
      ? "linear-gradient(to right, transparent, #000 32px, #000 calc(100% - 32px), transparent)"
      : fade.right
        ? "linear-gradient(to right, #000 calc(100% - 32px), transparent)"
        : fade.left
          ? "linear-gradient(to left, #000 calc(100% - 32px), transparent)"
          : undefined;

  const pinnedCount = pane.pinned.length;
  const requestClosePane = () => {
    if (pinnedCount > 0) setConfirmClose(true);
    else closePane(pane.id);
  };

  return (
    <div
      data-tab-row={pane.id}
      className={kx(
        "group/row flex h-[38px] shrink-0 items-center gap-1 pt-[5px] pr-1 pb-[3px] pl-2 select-none transition-opacity duration-(--k-dur-base)",
        active ? "opacity-100" : "opacity-55 hover:opacity-85",
      )}
    >
      <div
        ref={scrollRef}
        role="tablist"
        aria-label={t("chat.panes.tabs")}
        onScroll={updateFade}
        onWheel={onWheel}
        style={mask ? { maskImage: mask, WebkitMaskImage: mask } : undefined}
        className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {pane.tabs.map((item) => (
          <PaneTab
            key={itemKey(item)}
            item={item}
            paneId={pane.id}
            shown={itemKey(item) === pane.activeKey}
            paneActive={active}
            pinned={pane.pinned.includes(itemKey(item))}
            onMenu={(event) => {
              event.preventDefault();
              setMenu({ x: event.clientX, y: event.clientY, item });
            }}
          />
        ))}
      </div>
      <div
        data-pane-action=""
        className={kx(
          "flex shrink-0 items-center gap-0.5 transition-opacity duration-(--k-dur-fast)",
          active ? "opacity-100" : "opacity-0 group-hover/row:opacity-100 focus-within:opacity-100",
        )}
      >
        <AllTabsMenu pane={pane} />
        <SplitButton
          label={canSplit ? t("chat.panes.splitRightHint") : t("chat.panes.cannotSplit")}
          disabled={!canSplit && !canSplitDown}
          onClick={(event) => splitPane(pane.id, (event.altKey && canSplitDown) || !canSplit ? "col" : "row")}
        />
        <IconButton icon="close" size="sm" label={t("chat.closePane")} onClick={requestClosePane} />
      </div>
      {menu && <TabMenu menu={menu} pane={pane} onClose={() => setMenu(null)} />}
      {confirmClose && (
        <ConfirmDialog
          message={t("chat.panes.closePaneConfirm", { count: pinnedCount })}
          confirmLabel={t("chat.closePane")}
          onConfirm={() => {
            setConfirmClose(false);
            closePane(pane.id);
          }}
          onCancel={() => setConfirmClose(false)}
        />
      )}
    </div>
  );
}

const PaneTab = memo(function PaneTab({
  item,
  paneId,
  shown,
  paneActive,
  pinned,
  onMenu,
}: {
  item: TabItem;
  paneId: string;
  shown: boolean;
  paneActive: boolean;
  pinned: boolean;
  onMenu: (event: MouseEvent) => void;
}) {
  const { t } = useTranslation();
  const key = itemKey(item);
  const status = useTabStatus(item);
  const { label, project } = useTabLabel(item);
  const dirty = useFilesStore((s) => (item.kind === "file" ? Boolean(s.dirtyPaths[item.path]) : false));
  const activateTab = useSplitStore((s) => s.activateTab);
  const closeTab = useSplitStore((s) => s.closeTab);
  const payload = useMemo(() => ({ kind: "item" as const, item, label }), [item, label]);
  const startDrag = useDragSource(payload);

  const statusText =
    status === "working"
      ? t("shell.status.working")
      : status === "waiting"
        ? t("shell.status.waiting")
        : status === "unseen"
          ? t("shell.status.unseen")
          : null;
  const tooltip = [
    item.kind === "file" ? item.path : project,
    item.kind === "chat" ? label : null,
    statusText,
    dirty ? t("chat.panes.unsaved") : null,
    pinned ? t("chat.panes.pinned") : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest("[data-tab-close]")) return;
    startDrag(event);
  };
  const onAuxClick = (event: MouseEvent) => {
    // Middle click closes, like every tab row.
    if (event.button !== 1) return;
    event.preventDefault();
    closeTab(key);
  };

  return (
    <div
      role="tab"
      aria-selected={shown}
      tabIndex={shown ? 0 : -1}
      data-tab-key={key}
      data-pane-id={paneId}
      title={tooltip}
      onPointerDown={onPointerDown}
      onClick={() => activateTab(key)}
      onAuxClick={onAuxClick}
      onMouseDown={(event) => {
        // No autoscroll cursor on middle press.
        if (event.button === 1) event.preventDefault();
      }}
      onContextMenu={onMenu}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          activateTab(key);
        }
      }}
      style={{ minWidth: pinned ? undefined : TAB_MIN_WIDTH }}
      className={kx(
        "group/tab relative flex h-7 max-w-[200px] cursor-pointer items-center gap-1.5 rounded-md pr-1.5 pl-2.5 text-small whitespace-nowrap transition-colors duration-(--k-dur-instant)",
        pinned ? "shrink-0" : "shrink",
        shown
          ? kx("bg-selected", paneActive ? "text-fg-1" : "text-fg-2")
          : "text-fg-3 hover:bg-hover hover:text-fg-2",
      )}
    >
      <span className="flex size-3.5 shrink-0 items-center justify-center">
        {status === "working" ? (
          <span
            aria-hidden
            className="size-[11px] animate-spin rounded-full border-[1.5px] border-working/30 border-t-working motion-reduce:animate-none"
          />
        ) : item.kind === "chat" ? (
          <EngineIcon engine={item.session.engine} size={14} className="size-3.5" />
        ) : (
          <FileText className="size-3.5" aria-hidden />
        )}
      </span>
      <span className={kx("min-w-0", pinned ? "" : "truncate")}>{label}</span>
      {status === "waiting" && <span aria-hidden className="size-[7px] shrink-0 rounded-full bg-waiting-solid" />}
      {status === "unseen" && <span aria-hidden className="size-[7px] shrink-0 rounded-full bg-accent-solid" />}
      {pinned ? (
        <span className="flex size-4 shrink-0 items-center justify-center text-fg-3" aria-label={t("chat.panes.pinned")}>
          <Icon name="pin" size="inline" className="size-3" />
        </span>
      ) : (
        <button
          type="button"
          data-tab-close=""
          aria-label={`${t("chat.panes.closeTab")} ${label}`}
          tabIndex={-1}
          onClick={(event) => {
            event.stopPropagation();
            closeTab(key);
          }}
          className={kx(
            "group/x flex h-4 shrink-0 items-center justify-center overflow-hidden rounded-[4px] text-fg-3 transition-[width,opacity] duration-(--k-dur-fast) hover:bg-selected hover:text-fg-1",
            shown || dirty ? "w-4 opacity-100" : "w-0 opacity-0 group-hover/tab:w-4 group-hover/tab:opacity-100",
          )}
        >
          {dirty ? (
            <>
              <span aria-hidden className="size-[7px] rounded-full bg-fg-2 group-hover/x:hidden" />
              <Icon name="close" size="inline" className="hidden size-3 group-hover/x:block" />
            </>
          ) : (
            <Icon name="close" size="inline" className="size-3" />
          )}
        </button>
      )}
    </div>
  );
});

/** Split: Columns2 has no kit icon name, so this mirrors IconButton (ghost, icon-xs, tooltip). */
function SplitButton({ label, disabled, onClick }: { label: string; disabled: boolean; onClick: (event: MouseEvent) => void }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          disabled={disabled}
          onClick={onClick}
          className={cn(buttonVariants({ variant: "ghost", size: "icon-xs" }), "disabled:cursor-default")}
        >
          <Columns2 className="size-3.5" strokeWidth={1.75} aria-hidden />
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
}

/** "…": every tab of the pane, so a tab scrolled out of the row can still be reached. */
function AllTabsMenu({ pane }: { pane: PaneNode }) {
  const { t } = useTranslation();
  const activateTab = useSplitStore((s) => s.activateTab);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton icon="more" size="sm" label={t("chat.panes.allTabs")} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-[60vh] min-w-[220px] overflow-y-auto">
        {pane.tabs.map((item) => (
          <AllTabsEntry key={itemKey(item)} item={item} shown={itemKey(item) === pane.activeKey} onSelect={() => activateTab(itemKey(item))} />
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function AllTabsEntry({ item, shown, onSelect }: { item: TabItem; shown: boolean; onSelect: () => void }) {
  const { label } = useTabLabel(item);
  return (
    <DropdownMenuItem onSelect={onSelect} className={kx("gap-2", shown && "bg-selected")}>
      {item.kind === "chat" ? (
        <EngineIcon engine={item.session.engine} size={14} className="size-3.5 shrink-0" />
      ) : (
        <FileText className="size-3.5 shrink-0" aria-hidden />
      )}
      <span className="min-w-0 truncate">{label}</span>
    </DropdownMenuItem>
  );
}

/** Right click on a tab: Pin/Unpin, Close, Close others (pinned ones stay). */
function TabMenu({
  menu,
  pane,
  onClose,
}: {
  menu: { x: number; y: number; item: TabItem };
  pane: PaneNode;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const store = useSplitStore.getState();
  const key = itemKey(menu.item);
  const pinned = pane.pinned.includes(key);
  const others = pane.tabs.some((tab) => itemKey(tab) !== key && !pane.pinned.includes(itemKey(tab)));
  const entries: (ContextMenuEntry | "separator")[] = [
    {
      id: "pin",
      label: pinned ? t("chat.panes.unpin") : t("chat.panes.pin"),
      icon: <Icon name="pin" size="inline" />,
      onSelect: () => store.setPinned(key, !pinned),
    },
    "separator",
    {
      id: "close",
      label: t("chat.panes.closeTab"),
      icon: <Icon name="close" size="inline" />,
      onSelect: () => store.closeTab(key),
    },
    {
      id: "close-others",
      label: t("chat.panes.closeOthers"),
      icon: <Icon name="close" size="inline" />,
      disabled: !others,
      onSelect: () => store.closeOthers(pane.id, key),
    },
  ];
  if (menu.item.kind === "chat") {
    entries.push("separator", {
      id: "split-right",
      label: t("chat.splitRight"),
      icon: <Columns2 className="size-4" aria-hidden />,
      disabled: pane.tabs.length < 2,
      onSelect: () => store.dropItem(menu.item, pane.id, "right"),
    });
  }
  return <ContextMenu x={menu.x} y={menu.y} ariaLabel={t("chat.panes.tabs")} entries={entries} onClose={onClose} />;
}
