import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useChatStore } from "@thock/chat/features/chat/store";
import { useSplitStore } from "@thock/chat/features/chat/split/store";
import { recentKeys, locate } from "@thock/chat/features/chat/split/panes";
import { FILE_KEY_PREFIX } from "@thock/chat/features/chat/split/tree";
import { sessionTitle } from "@thock/ipc/session-title";
import { fileName, useFilesStore } from "@thock/files/features/files/store";
import { terminalTitle } from "@thock/terminal/features/terminal/blocks/title";
import { registerShortcutHandler } from "@thock/workbench/features/shortcuts/runtime";
import { kx } from "@thock/ui/kit/primitives";

/**
 * Ctrl+Tab / Ctrl+Shift+Tab (#84): the active pane's tabs by last use. The
 * first press opens a small list on the next (or previous) tab; each further
 * press moves along it while the modifier is held; letting go of the
 * modifier shows that tab. Esc closes the list without switching; so does a
 * lost window focus.
 */
export function TabSwitcher() {
  const { t } = useTranslation();
  const [list, setList] = useState<{ keys: string[]; at: number } | null>(null);
  const listRef = useRef(list);
  listRef.current = list;

  const step = useCallback((direction: 1 | -1) => {
    const current = listRef.current;
    if (current) {
      const n = current.keys.length;
      setList({ keys: current.keys, at: (((current.at + direction) % n) + n) % n });
      return;
    }
    const keys = recentKeys(useSplitStore.getState());
    if (keys.length < 2) return;
    setList({ keys, at: direction === 1 ? 1 : keys.length - 1 });
  }, []);

  useEffect(() => {
    const offs = [
      registerShortcutHandler("nextConversation", () => step(1)),
      registerShortcutHandler("previousConversation", () => step(-1)),
    ];
    return () => offs.forEach((off) => off());
  }, [step]);

  useEffect(() => {
    if (!list) return;
    const commit = () => {
      const current = listRef.current;
      setList(null);
      const key = current?.keys[current.at];
      if (key) useSplitStore.getState().activateTab(key);
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (!event.ctrlKey && !event.metaKey && !event.altKey) commit();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setList(null);
    };
    const onBlur = () => setList(null);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", onBlur);
    };
  }, [list !== null]);

  if (!list) return null;
  return (
    <div className="pointer-events-none fixed inset-0 z-[130] flex items-start justify-center pt-[18vh]">
      <div
        role="listbox"
        aria-label={t("chat.panes.recentTabs")}
        className="pointer-events-auto w-[min(420px,90vw)] rounded-[var(--k-radius-sheet)] border border-line-card bg-popover p-1.5 shadow-popover"
      >
        <div className="px-2 pt-1 pb-1.5 text-caption text-fg-3">{t("chat.panes.recentTabs")}</div>
        {list.keys.map((key, i) => (
          <SwitcherRow key={key} itemKey_={key} selected={i === list.at} />
        ))}
      </div>
    </div>
  );
}

function SwitcherRow({ itemKey_, selected }: { itemKey_: string; selected: boolean }) {
  const { t } = useTranslation();
  const path = itemKey_.startsWith(FILE_KEY_PREFIX) ? itemKey_.slice(FILE_KEY_PREFIX.length) : null;
  const file = useFilesStore((s) => (path === null ? null : (s.fileStates[path]?.name ?? fileName(path))));
  const label = useChatStore((s) => {
    if (file !== null) return file;
    const found = locate(useSplitStore.getState(), itemKey_);
    if (found?.item.kind === "terminal") return terminalTitle(found.item.id, found.item.workspacePath);
    if (found?.item.kind !== "chat") return "";
    const { session } = found.item;
    const meta = session.sessionId
      ? s.sessions.find((x) => x.engine === session.engine && x.sessionId === session.sessionId)
      : undefined;
    return meta ? sessionTitle(meta, t("chat.untitledSession")) : t("chat.panes.newConversation");
  });
  return (
    <div
      role="option"
      aria-selected={selected}
      className={kx("flex h-8 items-center rounded-md px-2 text-ui", selected ? "bg-selected text-fg-1" : "text-fg-2")}
    >
      <span className="min-w-0 truncate">{label}</span>
    </div>
  );
}
