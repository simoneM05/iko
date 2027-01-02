import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { AiChatRepo } from "@thock/chat/components/application/ai-chat/sidebar-types";
import { openMenu } from "@thock/ui/components/menu-host";
import { Item, ItemIcon, ItemTitle } from "@thock/ui/kit/item";
import { kSlow } from "@thock/ui/kit/motion";
import { Icon, Kbd, kx } from "@thock/ui/kit/primitives";
import { useShortcutKeys } from "@thock/workbench/features/shortcuts/keys";
import { PickList, type PickRow } from "./PickList";

/** With more projects than these, typing finds one. */
const MANY = 7;

/**
 * "New thread". When it has to know the project it becomes the question, and
 * the projects open under it: one menu, which moves the chats down and covers
 * none. The project of the chat on screen is already chosen: Enter is enough.
 */
export function NewThread({ projects, here, asking, onNew, onPick, onAdd, onClose }: {
  projects: readonly AiChatRepo[];
  /** The project of the chat on screen. */
  here?: string;
  asking: boolean;
  /** Starts a chat, or asks where. */
  onNew: () => void;
  onPick: (workspaceId: string) => void;
  /** Opens the window that adds a project. */
  onAdd: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const keys = useShortcutKeys("newSession");
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const none = projects.length === 0;
  const open = asking;
  // A press anywhere else is not an answer.
  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (event.target instanceof Element && !box.current?.contains(event.target)) onClose();
    };
    window.addEventListener("pointerdown", onDown);
    return () => window.removeEventListener("pointerdown", onDown);
  }, [open, onClose]);
  const title = none ? "shell.addProject" : open ? "shell.newThreadIn" : "shell.newThread";
  return (
    <div
      ref={box}
      onKeyDown={(event) => {
        if (!open || event.key !== "Escape" || event.nativeEvent.isComposing) return;
        // Not the panel's: this closes only the question.
        event.preventDefault();
        event.stopPropagation();
        onClose();
        button.current?.focus({ preventScroll: true });
      }}
      className={kx("shrink-0 rounded-[14px] transition-[background-color] duration-(--k-dur-slow) ease-(--k-ease)", open && "bg-fg-1/[0.055]")}
    >
      <Item
        ref={button}
        data-new-thread
        aria-expanded={projects.length > 1 || open ? open : undefined}
        aria-keyshortcuts="Control+N"
        tone={open ? "own" : "plain"}
        onContextMenu={(event: MouseEvent) => openMenu(event, t("shell.newThread"), [
          ...(none ? [] : [{ id: "new", label: t("shell.newThread"), icon: <Icon name="newConversation" size="inline" />, onSelect: onNew }]),
          { id: "add", label: t("shell.addProject"), icon: <Icon name="addProject" size="inline" />, onSelect: onAdd },
        ])}
        onClick={open ? onClose : none ? onAdd : onNew}
      >
        <ItemIcon name={none ? "addProject" : "newConversation"} />
        <ItemTitle className={open ? "text-fg-3" : undefined}>{t(title)}</ItemTitle>
        {open && <Icon name="close" size="inline" className="shrink-0 text-panel-dim group-hover:text-fg-1" />}
        {/* Keycaps follow the shortcut-hint preference (ui-prefs.ts). */}
        {keys && !none && !open && <Kbd className="k-hint">{keys}</Kbd>}
      </Item>
      <AnimatePresence initial={false}>
        {open && (
          <Grow key="menu">
            <Projects projects={projects} here={here} onPick={onPick} onAdd={onAdd} />
          </Grow>
        )}
      </AnimatePresence>
    </div>
  );
}

/** As high as what is in it, also when that changes. */
function Grow({ children }: { children: ReactNode }) {
  const inner = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const box = inner.current;
    if (!box) return;
    const seen = new ResizeObserver(() => setHeight(box.offsetHeight));
    seen.observe(box);
    return () => seen.disconnect();
  }, []);
  return (
    <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height, opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={kSlow} className="overflow-hidden">
      <div ref={inner}>{children}</div>
    </motion.div>
  );
}

function Projects({ projects, here, onPick, onAdd }: {
  projects: readonly AiChatRepo[];
  here?: string;
  onPick: (workspaceId: string) => void;
  onAdd: () => void;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const found = projects.filter(({ label }) => label.toLowerCase().includes(q));
  const rows: PickRow[] = [
    ...found.map(({ id, path, label, originalLabel }) => ({ id: id ?? path ?? label, label, title: originalLabel ?? path, act: () => id && onPick(id) })),
    { id: "add", label: t("shell.addProject"), icon: "add", apart: true, act: onAdd },
  ];
  return (
    <PickList
      name="new-thread"
      label={t("shell.askProject")}
      mark="project"
      rows={rows}
      start={Math.max(0, projects.findIndex(({ id }) => id === here))}
      field={projects.length > MANY ? { label: t("shell.findProject"), value: query, onChange: setQuery } : undefined}
      empty={found.length === 0 ? t("shell.noProjectFound") : undefined}
    />
  );
}
