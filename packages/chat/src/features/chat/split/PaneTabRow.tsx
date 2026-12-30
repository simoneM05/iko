import { useSingleUse } from "../single-use";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent, type ReactNode, type WheelEvent } from "react";
import { useTranslation } from "react-i18next";
import Columns2 from "@thock/ui/icons/columns-2";
import Rows2 from "@thock/ui/icons/rows-2";
import FileText from "@thock/ui/icons/file-text";
import Pencil from "@thock/ui/icons/pencil";
import { ConfirmDialog } from "@thock/ui/components/dialogs";
import { ContextMenu, type ContextMenuEntry } from "@thock/ui/components/context-menu";
import { EngineIcon } from "@thock/ui/components/foundations/icons/engine-icon";
import { Icon, WorkingMark, kx } from "@thock/ui/kit/primitives";
import { canResetTitle, sessionTitle } from "@thock/ipc/session-title";
import { isSheet } from "@thock/files/features/files/blank-sheet";
import { fileName, useFilesStore } from "@thock/files/features/files/store";
import { folderName, useTerminalTitle } from "@thock/terminal/features/terminal/blocks/title";
import type { SessionMeta } from "@thock/ipc";
import { useChatStore } from "../store";
import { pendingInteractions } from "../pending-interactions";
import { ownerWorkspacePath } from "../session-owner";
import { focusChosenChat } from "../new-chat-cue";
import { composerBridgeRef } from "./composer-bridge";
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
 * - status, after the title and always still: the working grid while it answers, a
 *   dot when it waits for the user or has an unread reply;
 * - pinned: a pin in place of the X, never narrower than its title needs, up
 *   to the width of any tab: past that the title is cut and the tooltip has
 *   it whole; unsaved file: a dot in place of the X, which turns into the X on
 *   hover;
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
    // A turn parked on a question still counts as running: the question wins.
    const messages = s.bySession[key]?.messages;
    if (messages && pendingInteractions(messages).question) return "waiting";
    if (s.streamingByKey[key]) return "working";
    return s.unseen[key] ? "unseen" : null;
  });
}

function useTabLabel(item: TabItem): { label: string; project: string | null; busy?: boolean } {
  const { t } = useTranslation();
  const sessions = useChatStore((s) => s.sessions);
  const workspaces = useChatStore((s) => s.workspaces);
  const terminal = useTerminalTitle(item.kind === "terminal" ? item.id : null, item.kind === "terminal" ? item.workspacePath : "");
  const fileName_ = useFilesStore((s) => (item.kind === "file" ? s.fileStates[item.path]?.name : undefined));
  return useMemo(() => {
    if (item.kind === "file") return { label: fileName_ ?? fileName(item.path), project: null };
    if (item.kind === "terminal") return { label: terminal.title, project: folderName(item.workspacePath), busy: terminal.busy };
    const { session } = item;
    const meta = session.sessionId
      ? sessions.find((x) => x.engine === session.engine && x.sessionId === session.sessionId)
      : undefined;
    const label = meta ? sessionTitle(meta, t("chat.untitledSession")) : t("chat.panes.newConversation");
    const owner = ownerWorkspacePath(session.workspacePath, workspaces.map((w) => w.path));
    const workspace = workspaces.find((w) => w.path === owner);
    const project = workspace?.name ?? session.workspacePath.split(/[\\/]/).filter(Boolean).pop() ?? null;
    return { label, project };
  }, [item, sessions, workspaces, fileName_, terminal.title, terminal.busy, t]);
}

/** The stored conversation of a tab, the only kind of tab that has a name to
 *  change: not a file, a terminal or a chat without messages. */
function useStoredChat(item: TabItem) {
  return useChatStore((s) =>
    item.kind === "chat" && item.session.sessionId
      ? s.sessions.find((x) => x.engine === item.session.engine && x.sessionId === item.session.sessionId)
      : undefined,
  );
}

/** The name of a tab while it is written: Enter or leaving it saves, Esc does
 *  not. Its keys and clicks are its own: Space must not activate the tab, nor
 *  a selection with the mouse drag it. */
function TabNameField({ session, onDone }: { session: SessionMeta; onDone: () => void }) {
  const { t } = useTranslation();
  // As it was at the start: a title that arrives meanwhile is not a change.
  const [before] = useState(() => sessionTitle(session, ""));
  const [name, setName] = useState(before);
  const field = useRef<HTMLInputElement>(null);
  // Enter also leaves the field: only the first of the two counts.
  const done = useRef(false);
  useEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);
  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    onDone();
    const next = name.trim();
    if (!save || next === before || (!next && !canResetTitle(session.engine))) return;
    void useChatStore.getState().renameSession(session.engine, session.sessionId, next);
  };
  const own = (event: { stopPropagation: () => void }) => event.stopPropagation();
  return (
    <input
      ref={field}
      value={name}
      aria-label={t("chat.renameSession")}
      spellCheck={false}
      autoComplete="off"
      onChange={(event) => setName(event.target.value)}
      onBlur={() => finish(true)}
      onPointerDown={own}
      onClick={own}
      onDoubleClick={own}
      onContextMenu={own}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Enter") finish(true);
        else if (event.key === "Escape") finish(false);
      }}
      className="h-5 w-[130px] min-w-0 cursor-text rounded-sm bg-sheet px-1 text-small text-fg-1 outline-none select-text ring-1 ring-ring/60"
    />
  );
}

/** The pane's one header: its tabs, then `trailing` (controls owned by the
 *  caller, always visible). The pane's own commands (split, every tab, close
 *  the pane) are on a right click on the row's empty space, not buttons. */
export function PaneTabRow({ pane, active, trailing }: { pane: PaneNode; active: boolean; trailing?: ReactNode }) {
  const { t } = useTranslation();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [fade, setFade] = useState({ left: false, right: false });
  const [menu, setMenu] = useState<{ x: number; y: number; item: TabItem } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [paneMenu, setPaneMenu] = useState<{ x: number; y: number } | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const closePane = useSplitStore((s) => s.closePane);
  const canSplit = useSplitStore((s) => canSplitPane(s.root, pane.id, "row", s.viewport));
  const canSplitDown = useSplitStore((s) => canSplitPane(s.root, pane.id, "col", s.viewport));
  // One pane alone has no X of its own: next to the window's close button it
  // read as a second "close", and closing the only pane closes nothing new.
  const isSplit = useSplitStore((s) => s.root !== null && s.root.kind !== "pane");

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
      onContextMenu={(event) => {
        if (event.defaultPrevented) return;
        event.preventDefault();
        setPaneMenu({ x: event.clientX, y: event.clientY });
      }}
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
            renaming={renaming === itemKey(item)}
            onRename={(on) => setRenaming(on ? itemKey(item) : null)}
            onMenu={(event) => {
              event.preventDefault();
              setMenu({ x: event.clientX, y: event.clientY, item });
            }}
          />
        ))}
      </div>
      {/* The shown conversation's own tools (its index) portal in here. */}
      <div data-pane-tools="" data-pane-action="" className="flex shrink-0 items-center empty:hidden" />
      {trailing && (
        <div data-pane-action="" className="flex shrink-0 items-center gap-0.5 pl-1">
          {trailing}
        </div>
      )}
      {menu && <TabMenu menu={menu} pane={pane} onRename={() => setRenaming(itemKey(menu.item))} onClose={() => setMenu(null)} />}
      {paneMenu && (
        <PaneMenu
          at={paneMenu}
          pane={pane}
          canSplit={canSplit}
          canSplitDown={canSplitDown}
          isSplit={isSplit}
          onClosePane={requestClosePane}
          onClose={() => setPaneMenu(null)}
        />
      )}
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
  renaming,
  onRename,
  onMenu,
}: {
  item: TabItem;
  paneId: string;
  shown: boolean;
  paneActive: boolean;
  pinned: boolean;
  renaming: boolean;
  onRename: (on: boolean) => void;
  onMenu: (event: MouseEvent) => void;
}) {
  const { t } = useTranslation();
  const key = itemKey(item);
  const status = useTabStatus(item);
  const { label, project, busy } = useTabLabel(item);
  const stored = useStoredChat(item);
  const singleUse = useSingleUse(key);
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
    item.kind === "file" ? (isSheet(item.path) ? label : item.path) : project,
    item.kind === "file" ? null : label,
    busy ? t("termPanel.status.running") : statusText,
    dirty ? t("chat.panes.unsaved") : null,
    pinned ? t("chat.panes.pinned") : null,
    singleUse ? t("chat.singleUse.label") : null,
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
      onClick={(event) => {
        activateTab(key);
        if (item.kind === "chat" && !(event.target as HTMLElement).closest("[data-tab-close]")) focusChosenChat(composerBridgeRef);
      }}
      onDoubleClick={(event) => {
        if (stored && !(event.target as HTMLElement).closest("[data-tab-close]")) onRename(true);
      }}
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
        {item.kind === "chat" ? (
          <EngineIcon engine={item.session.engine} size={14} className="size-3.5" />
        ) : item.kind === "terminal" ? (
          <Icon name="terminal" size="inline" />
        ) : (
          <FileText className="size-3.5" aria-hidden />
        )}
      </span>
      {renaming && stored ? (
        <TabNameField session={stored} onDone={() => onRename(false)} />
      ) : (
        <span className="min-w-0 truncate">{label}</span>
      )}
      {singleUse && <Icon name="singleUse" size="inline" className="k-single-use-mark size-3 shrink-0" />}
      {busy && <span aria-hidden className="size-[7px] shrink-0 rounded-full bg-diff-add-mark" />}
      {status === "working" && <WorkingMark />}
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
/** Right click on the row's empty space: split, every tab of the pane (so a
 *  tab scrolled out of the row can still be reached), close the pane. */
function PaneMenu({
  at,
  pane,
  canSplit,
  canSplitDown,
  isSplit,
  onClosePane,
  onClose,
}: {
  at: { x: number; y: number };
  pane: PaneNode;
  canSplit: boolean;
  canSplitDown: boolean;
  isSplit: boolean;
  onClosePane: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const store = useSplitStore.getState();
  const entries: (ContextMenuEntry | "separator")[] = [
    {
      id: "split-right",
      label: t("chat.splitRight"),
      icon: <Columns2 className="size-4" aria-hidden />,
      disabled: !canSplit,
      title: canSplit ? undefined : t("chat.panes.cannotSplit"),
      onSelect: () => store.splitPane(pane.id, "row"),
    },
    {
      id: "split-down",
      label: t("chat.splitDown"),
      icon: <Rows2 className="size-4" aria-hidden />,
      disabled: !canSplitDown,
      title: canSplitDown ? undefined : t("chat.panes.cannotSplit"),
      onSelect: () => store.splitPane(pane.id, "col"),
    },
  ];
  if (pane.tabs.length > 1) {
    entries.push("separator");
    for (const item of pane.tabs) {
      const key = itemKey(item);
      entries.push({
        id: `tab:${key}`,
        label: <TabMenuLabel item={item} shown={key === pane.activeKey} />,
        icon:
          item.kind === "chat" ? (
            <EngineIcon engine={item.session.engine} size={14} className="size-3.5 shrink-0" />
          ) : item.kind === "terminal" ? (
            <Icon name="terminal" size="inline" />
          ) : (
            <FileText className="size-3.5 shrink-0" aria-hidden />
          ),
        onSelect: () => store.activateTab(key),
      });
    }
  }
  if (isSplit) {
    entries.push("separator", {
      id: "close-pane",
      label: t("chat.closePane"),
      icon: <Icon name="close" size="inline" />,
      onSelect: onClosePane,
    });
  }
  return <ContextMenu x={at.x} y={at.y} ariaLabel={t("chat.panes.allTabs")} entries={entries} onClose={onClose} />;
}

function TabMenuLabel({ item, shown }: { item: TabItem; shown: boolean }) {
  const { label } = useTabLabel(item);
  return <span className={kx("min-w-0 truncate", shown && "font-medium text-fg-1")}>{label}</span>;
}

/** Right click on a tab: Rename (a stored conversation), Pin/Unpin, Close, Close others (pinned ones stay). */
function TabMenu({
  menu,
  pane,
  onRename,
  onClose,
}: {
  menu: { x: number; y: number; item: TabItem };
  pane: PaneNode;
  onRename: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const store = useSplitStore.getState();
  const key = itemKey(menu.item);
  const pinned = pane.pinned.includes(key);
  const stored = useStoredChat(menu.item);
  const others = pane.tabs.some((tab) => itemKey(tab) !== key && !pane.pinned.includes(itemKey(tab)));
  const entries: (ContextMenuEntry | "separator")[] = [
    ...(stored
      ? [{ id: "rename", label: t("chat.renameSession"), icon: <Pencil className="size-4" aria-hidden />, onSelect: onRename }]
      : []),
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
