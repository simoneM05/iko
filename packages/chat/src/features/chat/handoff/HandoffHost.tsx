import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { EngineIcon } from "@thock/ui/components/foundations/icons/engine-icon";
import { Icon } from "@thock/ui/kit/primitives";
import { cn } from "@thock/ui/shadcn/utils";
import { closeHandoff, useHandoff, type HandoffItem, type HandoffRequest } from "@thock/workbench/handoff";
import { focusWorkbenchComposer } from "@thock/workbench/session";
import { useChatStore } from "../store";
import { sessionKey } from "../store/persistence";
import { useCitedChat } from "./cited-chat";
import { deliver } from "./deliver";
import { handoffGroups, type HandoffTarget } from "./targets";

const WIDTH = 320;
/** How long the confirmation stays. */
const TOLD_MS = 5000;

interface Told {
  name: string;
  target: HandoffTarget;
}

/** Mounted once by the window: the list of conversations when something is
 *  passed to an agent, and the word that it arrived. */
export function HandoffHost({ onOpenConversation, onShowConversation }: {
  onOpenConversation: (threadId: string) => void;
  /** Leaves whatever page covers the conversation. */
  onShowConversation: () => void;
}) {
  const request = useHandoff((s) => s.request);
  const [told, setTold] = useState<Told | null>(null);
  useEffect(() => {
    if (!told) return;
    const timer = setTimeout(() => setTold(null), TOLD_MS);
    return () => clearTimeout(timer);
  }, [told]);
  const gone = useCitedChat((s) => s.gone);
  useEffect(() => {
    if (!gone) return;
    const timer = setTimeout(() => useCitedChat.setState({ gone: null }), TOLD_MS);
    return () => clearTimeout(timer);
  }, [gone]);
  useEffect(() => closeHandoff, []);

  const give = (item: HandoffItem, target: HandoffTarget) => {
    closeHandoff();
    deliver(target.key, item);
    if (target.state === "current") {
      onShowConversation();
      focusWorkbenchComposer();
    }
    setTold({ name: item.kind === "file" ? item.path.split(/[/\\]/).pop()! : item.name, target });
  };
  const giveToNew = (item: HandoffItem, workspacePath: string) => {
    closeHandoff();
    // Runs just before the new conversation becomes the active one.
    useChatStore.getState().startNewChat(workspacePath, undefined, () => {
      onShowConversation();
      queueMicrotask(() => {
        const { active } = useChatStore.getState();
        if (!active) return;
        deliver(sessionKey(active.engine, active.sessionId, active.workspacePath), item);
        focusWorkbenchComposer();
      });
    });
  };

  return createPortal(
    <>
      {request && <Picker key={`${request.at.x},${request.at.y}`} request={request} onPick={give} onNew={giveToNew} />}
      {gone && <GoneBar {...gone} />}
      {!gone && told && <ToldBar told={told} onOpen={() => {
        setTold(null);
        const { target } = told;
        if (target.sessionId) onOpenConversation(`${target.engine}/${target.sessionId}`);
        else useChatStore.getState().startNewChat(target.workspacePath, target.engine, onShowConversation);
      }} />}
    </>,
    document.body,
  );
}

const BAR = "k-glass fixed bottom-6 left-1/2 z-[80] flex h-10 max-w-[calc(100vw-32px)] -translate-x-1/2 items-center gap-2 rounded-2xl pr-2 pl-3.5 text-[13px]";

/** A cited chat that cannot be opened. */
function GoneBar({ name, archived }: { name: string; archived?: boolean }) {
  const { t } = useTranslation();
  return (
    <div role="status" className={BAR}>
      <span className="min-w-0 truncate pr-1.5">{t(archived ? "handoff.archived" : "handoff.gone", { name })}</span>
    </div>
  );
}

function ToldBar({ told, onOpen }: { told: Told; onOpen: () => void }) {
  const { t } = useTranslation();
  return (
    <div role="status" className={BAR}>
      <Icon name="done" size="inline" className="text-done" />
      <span className="min-w-0 truncate">{t("handoff.told", { name: told.name, title: told.target.title })}</span>
      {told.target.state !== "current" ? (
        <button type="button" onClick={onOpen} className="h-7 shrink-0 cursor-pointer rounded-[9px] px-2.5 font-medium outline-none hover:bg-(--k-glass-hover) focus-visible:ring-2 focus-visible:ring-ring/60">
          {t("common.open")}
        </button>
      ) : <span className="w-1.5" />}
    </div>
  );
}

function Picker({ request, onPick, onNew }: {
  request: HandoffRequest;
  onPick: (item: HandoffItem, target: HandoffTarget) => void;
  onNew: (item: HandoffItem, workspacePath: string) => void;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const active = useChatStore((s) => s.active);
  const openTabs = useChatStore((s) => s.openTabs);
  const sessions = useChatStore((s) => s.sessions);
  const workspaces = useChatStore((s) => s.workspaces);
  const archived = useChatStore((s) => s.archivedWorkspaces);
  const streaming = useChatStore((s) => s.streamingByKey);
  const groups = useMemo(
    () => handoffGroups({ active, openTabs, sessions, workspaces, archived, streaming }, query, {
      untitled: t("chat.untitledSession"),
      newChat: t("shell.newConversation"),
    }),
    [active, openTabs, sessions, workspaces, archived, streaming, query, t],
  );
  const targets = useMemo(() => groups.flatMap((group) => group.targets), [groups]);
  const newPath = active?.workspacePath ?? workspaces[0]?.path;
  const last = targets.length - (newPath ? 0 : 1);
  const index = Math.max(0, Math.min(at, last));
  const box = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState({ left: request.at.x, top: request.at.y });

  // Inside the window, whatever was clicked.
  useLayoutEffect(() => {
    const height = box.current?.offsetHeight ?? 0;
    setPlace({
      left: Math.max(8, Math.min(request.at.x, window.innerWidth - WIDTH - 8)),
      top: Math.max(8, Math.min(request.at.y, window.innerHeight - height - 8)),
    });
  }, [request, groups]);
  useEffect(() => {
    const away = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) closeHandoff();
    };
    window.addEventListener("pointerdown", away, true);
    return () => window.removeEventListener("pointerdown", away, true);
  }, []);
  useEffect(() => {
    box.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [index]);

  const choose = (i: number) => {
    const target = targets[i];
    if (target) onPick(request.item, target);
    else if (newPath) onNew(request.item, newPath);
  };
  const row = (i: number) => cn(
    "flex min-h-[36px] w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-1.5 text-left",
    i === index && "bg-(--k-glass-hover)",
  );
  let n = -1;
  return (
    <div
      ref={box}
      role="dialog"
      aria-label={t("handoff.title")}
      style={{ ...place, width: WIDTH }}
      className="k-glass fixed z-[80] flex max-h-[min(440px,calc(100vh-16px))] flex-col p-1.5 text-[13.5px] leading-5"
    >
      <input
        autoFocus
        value={query}
        role="combobox"
        aria-expanded
        aria-controls="handoff-list"
        aria-activedescendant={`handoff-${index}`}
        aria-label={t("handoff.title")}
        placeholder={t("handoff.title")}
        onChange={(event) => {
          setQuery(event.target.value);
          setAt(0);
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "ArrowDown") setAt(Math.min(index + 1, last));
          else if (event.key === "ArrowUp") setAt(Math.max(index - 1, 0));
          else if (event.key === "Enter") choose(index);
          else if (event.key === "Escape") {
            // Only this list: the panel under it stays.
            event.nativeEvent.stopImmediatePropagation();
            closeHandoff();
          } else return;
          event.preventDefault();
        }}
        className="h-9 shrink-0 bg-transparent px-3 outline-none placeholder:text-muted-foreground"
      />
      <div id="handoff-list" role="listbox" aria-label={t("handoff.title")} className="k-thin-scroll min-h-0 overflow-y-auto">
        {groups.map((group) => (
          <div key={group.path} role="group" aria-label={group.name}>
            {group.targets.length > 0 && <p className="truncate px-3 pt-2 pb-1 text-[12px] text-muted-foreground">{group.name}</p>}
            {group.targets.map((target) => {
              n += 1;
              const i = n;
              return (
                <button key={target.key} id={`handoff-${i}`} type="button" role="option" tabIndex={-1} aria-selected={i === index} onPointerMove={() => setAt(i)} onClick={() => choose(i)} className={row(i)}>
                  <EngineIcon engine={target.engine} className="size-4 shrink-0" />
                  <span className="min-w-0 flex-1 truncate">{target.title}</span>
                  {target.state && <span className="shrink-0 text-[12px] text-muted-foreground">{t(`handoff.${target.state}`)}</span>}
                </button>
              );
            })}
          </div>
        ))}
        {newPath && (
          <button id={`handoff-${targets.length}`} type="button" role="option" tabIndex={-1} aria-selected={index === targets.length} onPointerMove={() => setAt(targets.length)} onClick={() => choose(targets.length)} className={cn(row(targets.length), "mt-1")}>
            <Icon name="newConversation" />
            {t("shell.newConversation")}
          </button>
        )}
      </div>
    </div>
  );
}
