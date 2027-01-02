import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import type { AiChatRepoSection } from "@thock/chat/components/application/ai-chat/sidebar-types";
import { useChatColor } from "@thock/chat/features/chat/chat-color";
import { CHAT_PARTS, chatPart, chatState, newestFirst, shownChats, type ChatState, type ListedChat } from "@thock/chat/features/chat/sidebar-order";
import { useDragSource } from "@thock/chat/features/chat/split/drag";
import { openModeFromEvent, sessionFromThreadId, type OpenMode } from "@thock/chat/features/chat/split/store";
import { relativeTime } from "@thock/i18n/relative-time";
import { EngineIcon } from "@thock/ui/components/foundations/icons/engine-icon";
import { Item, ItemFact, ItemFacts, ItemHead, ItemLabel, ItemTitle } from "@thock/ui/kit/item";
import { Icon, kx } from "@thock/ui/kit/primitives";
import { useUiPrefs } from "@thock/ui/kit/ui-prefs";
import { PickBox } from "@thock/workbench/features/select/PickBox";
import { pickRow, usePicked } from "./choosing";
import { folderKey, useLooking, type Look } from "@thock/workbench/looking";
import type { ProjectPlace } from "@thock/workbench/project-places";
import { Stats } from "@thock/git/features/git/panel/Stats";
import { useGitStore } from "@thock/git/features/git/store";
import { useGlide } from "./glide";
import { chatsInScope, scopedRepo } from "./scope";
import { useWorkSums } from "@thock/git/features/git/panel/use-work-sums";
import { WorktreeStats, type WorktreeActions } from "./WorktreeStats";

/** What one "show more" adds, and how many show at once inside a project. */
const STEP = 50;

/** The time now, once a minute: a list left alone past midnight must not keep
 *  yesterday's chats under "Today". */
function useMinuteClock(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const clock = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(clock);
  }, []);
  return now;
}

/** Two rows that move start together, whenever each one began: both cycles
 *  (2.4s and 3.6s, tokens.css) are at their start every 7.2 seconds. */
const phase = () => `${-Math.round(performance.now() % 7200)}ms`;

interface RowActions {
  /** What its worktree offers; without it the row only names it. */
  worktreeActions?: WorktreeActions;
  onSelect: (id: string, mode?: OpenMode) => void;
  onMenu: (event: MouseEvent, threadId: string) => void;
}

/**
 * The chats of every project, or of the one the sidebar is inside, by the day
 * of their last message. A chat that asks, works or has a new reply says it
 * where it is: its state never moves it.
 */
export function ChatList({
  sections,
  activeThreadId,
  waitingIds,
  branches,
  places,
  ...actions
}: RowActions & {
  sections: AiChatRepoSection[];
  activeThreadId: string | null;
  waitingIds: ReadonlySet<string>;
  /** The branch each project's folder is on, by path. */
  branches: Readonly<Record<string, string>>;
  places: readonly ProjectPlace[];
}) {
  const worktrees = useMemo(() => new Map(places.filter((place) => place.worktree).map((place) => [folderKey(place.path), place])), [places]);
  const { t } = useTranslation();
  const { sidebarScope, sidebarChatDays } = useUiPrefs();
  const now = useMinuteClock();
  const inside = scopedRepo(sections, sidebarScope);
  const scene = inside?.repo.id ?? "";
  const agents = useLooking((s) => s.agents);
  const [more, setMore] = useState({ scene, extra: 0 });
  const extra = more.scene === scene ? more.extra : 0;
  const chats = useMemo(() => newestFirst(chatsInScope(sections, scene, agents)), [sections, scene, agents]);
  const rows = shownChats(chats, {
    perProject: ({ threadLimit = 5 }) => (inside ? Math.max(threadLimit, STEP) : threadLimit),
    days: sidebarChatDays,
    now,
    keep: (thread) => (thread.id != null && thread.id === activeThreadId) || chatState(thread, waitingIds) !== "idle",
    extra,
  });
  const hidden = chats.length - rows.length;
  const parts = CHAT_PARTS.map((part) => ({ part, chats: rows.filter(({ thread }) => chatPart(thread, now) === part) })).filter((part) => part.chats.length > 0);

  const list = useRef<HTMLUListElement>(null);
  useGlide(list, parts.map(({ part, chats: of }) => `${part}:${of.map(keyOf).join()}`).join("|"), scene);

  if (chats.length === 0) {
    return sections.some((section) => section.repos.length > 0) ? <p className="px-2 py-2 text-ui text-panel-dim">{t("shell.noConversations")}</p> : null;
  }
  return (
    <ul ref={list} role="list" className="relative flex min-w-0 flex-col gap-[3px]">
      {parts.flatMap(({ part, chats: of }) => [
        // A chat not sent yet says it itself.
        ...(part === "draft"
          ? []
          : [
              <ItemLabel key={`#${part}`} data-glide={`#${part}`} data-part={part}>
                {t(`shell.days.${part}`)}
              </ItemLabel>,
            ]),
        ...of.map((chat) => (
          <ChatRow
            key={keyOf(chat)}
            chat={chat}
            state={chatState(chat.thread, waitingIds)}
            alone={inside !== null}
            // One not sent yet may still get a branch of its own.
            branch={part === "draft" && !chat.repo.worktree ? undefined : ((chat.repo.path && branches[chat.repo.path]) || (chat.repo.worktree && (chat.repo.worktree.branch ?? chat.repo.label)))}
            agent={chat.thread.id != null ? agents[chat.thread.id] : undefined}
            place={worktrees.get(folderKey((chat.thread.id != null && agents[chat.thread.id]?.path) || chat.repo.path || ""))}
            open={chat.thread.id != null && chat.thread.id === activeThreadId}
            {...actions}
          />
        )),
      ])}
      {(hidden > 0 || extra > 0) && (
        <li key="#more" data-glide="#more">
          <Item tone="quiet" data-nav-row="more" onClick={() => setMore({ scene, extra: hidden > 0 ? extra + STEP : 0 })}>
            {hidden > 0 ? t("shell.showMore", { count: Math.min(STEP, hidden) }) : t("shell.showLess")}
          </Item>
        </li>
      )}
    </ul>
  );
}

const keyOf = ({ thread }: ListedChat) => thread.id ?? thread.label;

function ChatRow({
  chat: { thread, repo, parent },
  state,
  alone,
  branch: own,
  agent,
  place: copy,
  open,
  worktreeActions,
  onSelect,
  onMenu,
}: RowActions & {
  chat: ListedChat;
  state: ChatState;
  /** Inside one project: its name would be the same on every row. */
  alone: boolean;
  branch?: string;
  /** The worktree its agent went to: that is where the work is. */
  agent?: Look;
  /** The worktree it works in, when it is known. */
  place?: ProjectPlace;
  open: boolean;
}) {
  const { t } = useTranslation();
  const id = thread.id;
  const color = useChatColor(id);
  const picked = usePicked(thread);
  const choosing = picked !== null;
  const project = parent ?? repo;
  // Its agent may have renamed it since.
  const now = useGitStore((s) => (agent ? s.statusByWorkspace[agent.path]?.branch : undefined));
  const branch = agent ? (now ?? agent.branch ?? agent.path.split(/[\\/]/).pop()) : own;
  const folder = thread.folder?.split("/").pop();
  const place = [!alone && project.label, folder].filter(Boolean).join("/");
  const usable = copy && !copy.missing && worktreeActions ? { place: copy, actions: worktreeActions } : undefined;
  const sums = useWorkSums(usable?.place.path);
  // What changed there: when the row appears, and when its agent starts or ends.
  const read = useRef(() => {});
  const seen = useRef(state);
  read.current = () => {
    usable?.actions.onRead(usable.place, seen.current !== state);
    seen.current = state;
  };
  const copyPath = usable?.place.path;
  useEffect(() => {
    if (copyPath !== undefined) read.current();
  }, [copyPath, state]);
  const marked = choosing ? picked === true : open;
  const pull = numberOf(thread.pullUrl) ?? repo.worktree?.prNumber;
  const issue = numberOf(thread.issueUrl);
  const bright = open || state === "waiting" || state === "unread";
  // A reply that has just arrived shows once; one already there when the list
  // opens does not.
  const last = useRef(state);
  const arrived = useRef(false);
  if (last.current !== state) {
    arrived.current = state === "unread";
    last.current = state;
  }
  const moving = useMemo(() => ({ "--k-phase": phase() }) as CSSProperties, [state]);
  // Onto the conversation area it goes into a tab row, or onto a pane's edge
  // to split (#84).
  const startDrag = useDragSource(
    useCallback(() => {
      const session = sessionFromThreadId(id ?? undefined);
      return session ? { kind: "session" as const, session, label: thread.label } : null;
    }, [id, thread.label]),
  );
  return (
    <li data-glide={keyOf({ thread, repo, parent })} className="group/chat relative">
      <Item
        size="tall"
        tone={color ? "own" : marked ? "selected" : "plain"}
        aria-current={open ? "true" : undefined}
        {...(choosing && { role: "checkbox", "aria-checked": picked === true, "aria-disabled": picked === "no" || undefined })}
        data-nav-row="conversation"
        data-thread-id={id}
        data-state={state}
        data-chat-color={color ?? undefined}
        style={moving}
        onClick={(e) => {
          if (!id) return;
          if (!choosing) onSelect(id, openModeFromEvent(e));
          else if (picked !== "no") pickRow(e.currentTarget, id, e.shiftKey);
        }}
        onAuxClick={(e) => {
          // Middle click: a new tab, like Ctrl+click.
          if (!id || e.button !== 1) return;
          e.preventDefault();
          if (!choosing) onSelect(id, "tab");
        }}
        onMouseDown={(e) => {
          if (e.button === 1 || (choosing && e.shiftKey)) e.preventDefault();
        }}
        onPointerDown={choosing ? undefined : startDrag}
        onContextMenu={id ? (e) => (choosing ? e.preventDefault() : onMenu(e, id)) : undefined}
        // The full title only when the row cuts it, then where the chat is in
        // full and how long ago it was used: the row has no room for them.
        onMouseEnter={(e) => {
          const label = e.currentTarget.querySelector<HTMLElement>("[data-row-label]");
          const cut = label ? label.scrollWidth > label.clientWidth : false;
          const facts = [project.label, branch, thread.folder, pull && t("shell.pull", { number: pull }), issue && t("shell.issue", { number: issue })].filter(Boolean).join(" · ");
          e.currentTarget.title = [cut && thread.label, facts, thread.updatedAt && relativeTime(thread.updatedAt)].filter(Boolean).join("\n");
        }}
        className={kx(
          color && "k-chat-tint",
          // Also with the pointer on the numbers that lie over the row.
          !color && !open && !choosing && "group-hover/chat:bg-hover",
          arrived.current && "k-row-flash",
          picked === "no" && "cursor-default opacity-50",
        )}
      >
        {state === "waiting" && <span aria-hidden className="k-edge-breath" />}
        <ItemHead>
          {choosing ? (
            <span className="grid size-[13px] shrink-0 place-items-center">{picked !== "no" && <PickBox picked={picked} />}</span>
          ) : (
            thread.engine && <EngineIcon engine={thread.engine} size={13} className={kx("shrink-0", !bright && "opacity-60 group-hover:opacity-100")} />
          )}
          <ItemTitle
            className={kx(
              state === "working" ? "k-title-light" : bright ? "text-fg-1" : "text-fg-2 group-hover:text-fg-1",
              (state === "waiting" || state === "unread") && "font-semibold",
            )}
          >
            {thread.label}
          </ItemTitle>
          {thread.pinned && (
            <span role="img" aria-label={t("chat.panes.pinned")} className="flex shrink-0 text-panel-dim">
              <Icon name="pin" size="inline" />
            </span>
          )}
          {thread.singleUse && (
            <span role="img" aria-label={t("chat.singleUse.label")} title={t("chat.singleUse.note")} className="k-single-use-mark flex shrink-0">
              <Icon name="singleUse" size="inline" />
            </span>
          )}
          {state !== "idle" && <span className="sr-only">{t(`shell.status.${state === "unread" ? "unseen" : state}`)}</span>}
        </ItemHead>
        {(place || branch || pull || issue) && (
          <ItemFacts>
            {place && <ItemFact icon="project" text={place} first />}
            {branch && <ItemFact icon="branch" text={branch} />}
            {pull && <ItemFact icon="pullRequest" text={`#${pull}`} says={t("shell.pull", { number: pull })} />}
            {/* With the numbers there is no room for both: the pull request says more. */}
            {issue && !(sums && pull) && <ItemFact icon="issue" text={`#${issue}`} says={t("shell.issue", { number: issue })} />}
            {/* The room of the numbers, which lie over it. */}
            {sums && <span aria-hidden className="invisible ml-auto flex"><Stats {...sums} /></span>}
          </ItemFacts>
        )}
      </Item>
      {usable && sums && !choosing && <WorktreeStats place={usable.place} sums={sums} onOpen={usable.actions.onChanges} />}
    </li>
  );
}

/** The number an issue's or a pull request's address ends with. */
const numberOf = (url?: string) => (url ? Number(url.split("/").pop()) || undefined : undefined);
