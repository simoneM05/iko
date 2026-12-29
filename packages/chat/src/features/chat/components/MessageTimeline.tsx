import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject, type RefObject } from "react";
import { defaultRangeExtractor, useVirtualizer, type Range, type VirtualItem, type Virtualizer } from "@tanstack/react-virtual";
import { useTranslation } from "react-i18next";
import Copy from "@thock/ui/icons/copy";
import Check from "@thock/ui/icons/check";
import RefreshCw from "@thock/ui/icons/refresh-cw";
import GitFork from "@thock/ui/icons/git-fork";
import type { Message } from "@thock/ipc";

import type { SessionState } from "../store";
import { useChatStore } from "../store";
import { timelineColumnClass } from "../chat-column";
import { parseUsage } from "../usage";
import { addTurn, emptyParts, formatPart } from "../cost-counter";
import { clockTime } from "@thock/ui/kit/clock";
import { useUiPrefs } from "@thock/ui/kit/ui-prefs";
import { formatTokens } from "@thock/ui/utils/format-tokens";
import { cx } from "@thock/ui/utils/cx";
import { AgentThinking } from "@thock/ui/components/application/agent-thinking/agent-thinking";
import { useCopied } from "@thock/ipc/hooks/use-copied";
import { sha256Hex } from "@thock/ipc/sha256";
import { useScopedSession } from "../split/session-scope";
import { sessionKey } from "../store/persistence";
import { clearTimelineJump, findJumpMatch, useTimelineJump, type TimelineJump } from "../timeline-jump";
import { RunActivityTrigger } from "./run-activity-panel";
import { MessageAttachments } from "./MessageAttachments";
import { GrantCard } from "./GrantCard";
import { AuthRequiredCard, isAuthRequiredText } from "./AuthRequiredCard";
import { QuestionRecord } from "./QuestionCard";
import { PlanReviewCard } from "./PlanReviewCard";
import { MESSAGE_ANCHOR_RAIL_SPACE, MessageAnchorRail } from "./MessageAnchorRail";
import { ConversationToc } from "./ConversationToc";
import { MIN_CONVERSATION_TURNS } from "./conversation-toc";
import { createAnchorRowsBuilder } from "./timeline-anchors";
import { createTimelineRowsBuilder, collectToolKeys, rowKey, type TimelineRow } from "./timeline-rows";
import { forkUnavailableReason } from "../fork";
import { forkOrigin, type ForkOrigin } from "../fork-origin";
import { useAgentPanel } from "../agent-panel";
import { AgentPanel } from "./AgentPanel";
import { AnswerActions } from "./AnswerActions";
import { openCitedChat } from "../handoff/cited-chat";
import { ArrivalLine } from "./ArrivalLine";
import { arrivalOf, isArrival } from "../arrivals";
import { ChatMarkdown } from "./ChatMarkdown";
import { CompactionLine } from "./CompactionLine";
import { questionText } from "./conversation-text";
import { PinnedQuestion } from "./PinnedQuestion";
import { EarlierSteps, QUIET_LINE, ThreadHead } from "./ThreadHead";
import { THREAD_RAIL_SPACE, ThreadRail } from "./ThreadRail";
import { createThreadViewBuilder, lastTurnKey, withPages, type ThreadTurn } from "./thread-view";
import { PageBlock, PageCard } from "../artifact-panel/PageBlock";
import { useArtifacts } from "../artifact-panel/store";
import { useAnswerInChat } from "../artifact-panel/use-answer-in-chat";
import { usePages } from "../artifact-panel/use-pages";
import { toolLine } from "./tool-line";
import { formatDuration } from "./format-duration";
import { modelDisplayName } from "../model-display-name";
import { ProcessDisclosure, type ProcessSearchTarget } from "./ProcessDisclosure";
import { ResponseCheckBadge } from "./response-check-badge";
import { useScrollFollow, useTailPin } from "./use-scroll-follow";
import { ScrollControl } from "./ScrollControl";
import { useAnchorRailScroll } from "./use-anchor-rail-scroll";
import { useEvenSides, useSpaceBeside } from "./use-space-beside";
import { useLoadEarlier } from "./use-load-earlier";
import { readPrompt } from "../attachment-refs";
import { stripAgentBlock } from "@thock/agents/features/bots/agent-block";
import { BotAvatarView } from "@thock/agents/features/bots/bot-avatar";
import { avatarFromLegacyIcon } from "@thock/agents/features/bots/bot-avatar-model";
import { useBotStore } from "@thock/agents/features/bots/bot-store";
import { registerShortcutHandler } from "@thock/workbench/features/shortcuts/runtime";
import { TimelineVisibleContext, useTimelineVisible } from "./timeline-visibility";
import { FindOnlyPanel } from "@thock/ui/components/base/find-panel/find-only-panel";
import {
  clearSearchHighlights,
  findTimelineMatches,
  paintSearchHighlights,
  scrollMatchIntoView,
  searchHighlightSupported,
} from "./timeline-search";

/** A message's fork anchor: the raw text and seq of the turn's user message,
 *  plus the same-text occurrence index **counted from the tail**. */
export type ForkAnchorTarget = { text: string; seq: number; tail: number };

/**
 * Compute the anchor of **every message** in one pass (a user row anchors to
 * itself, later rows to the nearest preceding user row).
 *
 * A fork is located by the user's raw text in the transcript. The assistant
 * answer may be split into segments by tools or thinking, and the bubble may
 * hide the user's agent instructions, so the user row's message.text is used
 * directly. An image-only prompt keeps an empty-text anchor so the UI can grey
 * it out. If history starts mid-turn, messages before the first user row have
 * no anchor.
 *
 * ⚠️ **Anchor objects must be reused across renders**: `forkAnchor` is a prop
 * of the row component (`memo`, shallow compare by default). If each map pass
 * created fresh `{text, seq}` literals, the reference would change every time
 * and row-level `memo` would be useless (same outcome as passing
 * `session.messages` down directly). So one copy is cached per message
 * reference and the same object is returned while the content is unchanged.
 * The row cache in `timeline-rows.ts` relies on the same premise.
 *
 * **`tail` is the key to disambiguation**: when several identical texts are
 * sent in a row ("continue" x3), the backend cannot tell from seq alone which
 * one the user clicked. The frontend seq is accumulated locally (card rows
 * take numbers too) and does not share a source with the backend's renumbered
 * seq; a drift of one or two slots turns "the middle one" into the last one
 * (reproduced on a real machine). `tail` only counts "how many identical texts
 * follow this one", independent of numbering; and the frontend window is
 * **always the tail of the transcript** (history is paged in front), so both
 * sides count the same, provided the UI reflects the latest content on disk
 * (limits in the comment on the backend's `ForkAnchor::tail_occurrence`).
 *
 * Complexity: O(n) (one reverse pass counting tail + one forward pass
 * distributing).
 */

/** Anchor objects cached per message reference: same `text` / `seq` / `tail`
 *  reuses the same reference. */
const forkAnchorCache = new WeakMap<Message, ForkAnchorTarget>();

function anchorOfUserRow(row: Message, tail: number): ForkAnchorTarget {
  const cached = forkAnchorCache.get(row);
  if (cached && cached.text === row.text && cached.seq === row.seq && cached.tail === tail) {
    return cached;
  }
  const next: ForkAnchorTarget = { text: row.text, seq: row.seq, tail };
  forkAnchorCache.set(row, next);
  return next;
}

export function resolveForkAnchors(
  neighbors: readonly Message[],
): ReadonlyMap<Message, ForkAnchorTarget> {
  // First count backwards "how many identical texts follow this one": starting
  // from the tail, the per-text count only grows, never resets.
  const tailOf = new Map<Message, number>();
  const seen = new Map<string, number>();
  for (let i = neighbors.length - 1; i >= 0; i -= 1) {
    const row = neighbors[i];
    if (row.role !== "user") continue;
    const tail = seen.get(row.text) ?? 0;
    tailOf.set(row, tail);
    seen.set(row.text, tail + 1);
  }
  const anchors = new Map<Message, ForkAnchorTarget>();
  let current: ForkAnchorTarget | null = null;
  for (const row of neighbors) {
    // Card rows (grant / question / plan) are not conversation turns: keep
    // `current` instead of clearing it; they sit inside a turn and must not
    // cut off the existing anchor.
    if (row.role === "user") current = anchorOfUserRow(row, tailOf.get(row) ?? 0);
    if (current) anchors.set(row, current);
  }
  return anchors;
}

/** Anchor of one row; non-message rows (process group / compaction trace)
 *  have none. */
function forkAnchorFor(
  row: TimelineRow,
  anchors: ReadonlyMap<Message, ForkAnchorTarget>,
): ForkAnchorTarget | null {
  return row.kind === "msg" ? (anchors.get(row.message) ?? null) : null;
}

const TimelineRowView = memo(function TimelineRowView({
  row,
  workspacePath,
  turnLive,
  turnStartSeq,
  autoExpand,
  searched,
  answered,
  thinkingAutoCollapse,
  seenTools,
  searchTarget,
  forkAnchor,
  forkPending,
  closesTurn,
  compactingSince,
}: {
  row: TimelineRow;
  workspacePath: string;
  /** True while the current turn is still streaming; suppresses the footer. */
  turnLive: boolean;
  /** Seq of the user message that starts the current turn (`null` = no
   *  per-turn distinction). */
  turnStartSeq: number | null;
  /** True on the timeline's last process row: it opens on arrival and rides
   * the live tail; a thinking run may still fold once answer text follows it
   * or the turn ends. */
  autoExpand: boolean;
  /** The match the search is on is in this row. */
  searched: boolean;
  /** True when assistant text exists after this process run in the same turn:
   *  the point the run may fold instead of disappearing mid-process. */
  answered: boolean;
  /** False keeps a settled thinking row expanded (Settings → General → Behavior). */
  thinkingAutoCollapse: boolean;
  seenTools: Set<string>;
  searchTarget?: ProcessSearchTarget;
  /** This row's own fork anchor (precomputed by `resolveForkAnchors`). **Do
   *  not** go back to passing the whole message list: it is a new array on
   *  every streaming flush and would invalidate every row-level `memo`. */
  forkAnchor: ForkAnchorTarget | null;
  /** In-flight fork marker for this source session, passed down to the message rows. */
  forkPending: boolean;
  /** The text that ends its turn: Copy and Fork go under it. */
  closesTurn: boolean;
  /** On the row whose compaction is running now: when it began. */
  compactingSince?: number;
}) {
  // The compaction command renders in place, not as a bubble: one line that
  // stays after the compaction ends. A reloaded transcript's compaction summary
  // takes the same line.
  if (row.kind === "curtain") {
    return (
      <CompactionLine
        since={compactingSince}
        summary={row.summary}
        notCompacted={row.notCompacted}
        workspacePath={workspacePath}
      />
    );
  }
  // Every process run — thinking, tools, or both — folds into the same
  // collapsed summary line ("Thought N times, M tool calls >"); expanding shows
  // the per-step details.
  if (row.kind === "process") {
    return (
      <ProcessDisclosure
        items={row.items}
        autoExpand={autoExpand}
        turnLive={turnLive}
        answered={answered}
        thinkingAutoCollapse={thinkingAutoCollapse}
        processId={row.firstSeq}
        seenTools={seenTools}
        searchTarget={searchTarget}
        workspacePath={workspacePath}
      />
    );
  }
  if (isArrival(row.message)) {
    return <ArrivalRow message={row.message} searched={searched} workspacePath={workspacePath} />;
  }
  const from = row.message.role === "user" ? readPrompt(stripAgentBlock(row.message.text).text) : null;
  if (from?.from) {
    // It opens a turn like a question, but nobody typed it here.
    const { chat, name } = from.from;
    return (
      <ArrivalLine
        message={{ ...row.message, text: from.text, args: { kind: "chat", name } }}
        time={formatMessageTime(row.message.ts)}
        searched={searched}
        workspacePath={workspacePath}
        onOpenChat={() => openCitedChat(chat, name)}
      />
    );
  }
  return (
    <MessageRow
      message={row.message}
      workspacePath={workspacePath}
      turnFinal={row.turnFinal && !turnLive}
      turnLive={turnLive}
      turnStartSeq={turnStartSeq}
      forkPending={forkPending}
      closesTurn={closesTurn}
      // Every assistant segment of a turn resolves to the **same** anchor
      // (`resolveForkAnchors` distributes by user message), so spreading the
      // entry over each segment just repeats one action N times. Real-device
      // feedback: one answer split into several segments by tool calls got a
      // fork icon under each, and long conversations looked spammed. Only
      // `turnFinal` (the turn's last assistant segment) gets the entry. While
      // streaming `row.turnFinal` is still true (`!turnLive` only suppresses
      // the meta info), so the entry stays as a disabled placeholder.
      forkAnchor={row.turnFinal ? forkAnchor : null}
    />
  );
});

/** A message's time: RFC3339 (claude/pi) or epoch millis as a string (kimi/dsh). */
function messageTime(ts: string | null | undefined): number | null {
  if (!ts) return null;
  const ms = /^\d+$/.test(ts) ? Number(ts) : Date.parse(ts);
  return Number.isFinite(ms) ? ms : null;
}

/** Format a message timestamp: HH:mm today, MM-dd HH:mm this year, full date
 * beyond. */
function formatMessageTime(ts: string | null | undefined): string | null {
  const ms = messageTime(ts);
  if (ms === null) return null;
  const d = new Date(ms);
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const hm = clockTime(d);
  if (d.toDateString() === now.toDateString()) return hm;
  if (d.getFullYear() === now.getFullYear())
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${hm}`;
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${hm}`;
}

/** An arrival with what the chat knows of it: the name of a task that ended,
 *  when the end itself does not say it. */
function ArrivalRow({ message, searched, workspacePath }: { message: Message; searched: boolean; workspacePath: string }) {
  const scoped = useScopedSession();
  const { id, name } = arrivalOf(message);
  const taskName = useChatStore((s) => scoped && id && !name
    ? s.bySession[sessionKey(scoped.engine, scoped.sessionId, scoped.workspacePath)]?.tasks?.[id]?.label : undefined);
  return <ArrivalLine message={message} time={formatMessageTime(message.ts)} taskName={taskName} searched={searched} workspacePath={workspacePath} />;
}

/** Compact token usage for one message: "↑3.2k ↓412". Input is the whole
 *  prompt side — fresh tokens plus cache reads/writes — so a cache-heavy turn
 *  does not read as if it had sent almost nothing. */
function formatUsage(usage: unknown): string | null {
  const u = parseUsage(usage);
  if (!u) return null;
  const input = u.input + u.cacheRead + u.cacheWrite;
  if (!input && !u.output) return null;
  const parts: string[] = [];
  if (input) parts.push(`↑${formatTokens(input)}`);
  if (u.output) parts.push(`↓${formatTokens(u.output)}`);
  return parts.join(" ");
}

/** Passive per-message facts, revealed on message hover: time · duration · token usage · model · effort. */
function MessageMeta({ message }: { message: Message }) {
  const { t, i18n } = useTranslation();
  const effortText = useMemo(() => {
    if (!message.effort) return null;
    const key = `chat.effort${message.effort.charAt(0).toUpperCase() + message.effort.slice(1).toLowerCase()}`;
    const translated = t(key);
    const effortVal = translated && translated !== key ? translated : message.effort;
    return t("chat.metaEffort", { effort: effortVal });
  }, [message.effort, t]);

  const durationFormatted = useMemo(() => {
    const d = formatDuration(message.durationMs);
    return d ? t("chat.metaDuration", { duration: d }) : null;
  }, [message.durationMs, t]);

  const modelFormatted = useMemo(() => {
    return message.model
      ? t("chat.metaModel", { model: modelDisplayName(message.model) })
      : null;
  }, [message.model, t]);

  // What Settings › General wants in sight stays; the rest waits for the hover.
  const { messageTime, messageCost } = useUiPrefs();
  const time = formatMessageTime(message.ts);
  const turn = messageCost ? message.cost : null;
  const cost = turn ? formatPart(turn.billing, addTurn(emptyParts(), turn)[turn.billing], i18n.language, t) : null;
  const pinned = [messageTime ? time : null, cost].filter((p): p is string => Boolean(p));
  const parts = [
    messageTime ? null : time,
    durationFormatted,
    formatUsage(message.usage),
    modelFormatted,
    effortText,
  ].filter((p): p is string => Boolean(p));
  const check = message.responseCheck ?? null;
  if (parts.length === 0 && pinned.length === 0 && !check) return null;
  return (
    <>
    {pinned.length > 0 && (
      <span className="text-caption-1-regular tabular-nums text-text-tertiary">{pinned.join(" · ")}</span>
    )}
    <span className="text-caption-1-regular tabular-nums text-text-tertiary opacity-0 transition-opacity duration-150 group-hover:opacity-100">
      {parts.join(" · ")}
      {/* Recorded at settle: the response check outlives the tail indicator. */}
      {check && (
        <span className="ml-1.5 inline-flex items-center align-middle">
          <ResponseCheckBadge check={check} />
        </span>
      )}
    </span>
    </>
  );
}

const ICON_BTN =
  "message-action-btn flex size-6 cursor-pointer items-center justify-center rounded-md text-foreground-icon-secondary transition-colors hover:bg-background-tertiary-hover hover:text-foreground-icon-primary focus-visible:ring-2 focus-visible:ring-border-focus-ring focus-visible:outline-none";

function CopyButton({ text, className = "" }: { text: string; className?: string }) {
  const { t } = useTranslation();
  const { copied, copy } = useCopied();
  return (
    <PlainButton
      // ui-ux-spec §4.2: copy has no other success signal, so the accessible
      // name switches to "Copied" too.
      aria-label={copied ? t("chat.copied") : t("chat.copy")}
      title={copied ? t("chat.copied") : t("chat.copy")}
      onClick={() => copy(text)}
      className={`${ICON_BTN} message-copy-btn ${className}`}
    >
      {copied ? (
        <Check className="size-3.5 text-lime-500" aria-hidden />
      ) : (
        <Copy className="size-3.5" aria-hidden />
      )}
    </PlainButton>
  );
}

/** Copy entry of the user bubble: **appears on hover / focus**, not always.
 *
 *  User bubbles deliberately have **no** fork entry: in practice branches are
 *  almost always created from an assistant reply ("this turn went well,
 *  branch from here"), and a permanent icon set on user bubbles only makes
 *  long chats denser. The fork entry is under the text that closes a turn;
 *  see `AnswerActions`.
 *
 *  Copy stays: it is the only useful action on the bubble, keeping the
 *  previous hover pattern
 *  (`opacity-0 group-hover:opacity-100 focus-visible:opacity-100`), with
 *  `focus-visible` lighting it up so keyboard users see it when tabbing. */
function UserCopyActions({ text }: { text: string }) {
  if (!text.trim()) return null;
  return (
    <div className="mt-0.5 flex items-center gap-0.5">
      <CopyButton
        text={text}
        className="opacity-0 transition-opacity duration-150 group-hover:opacity-100 focus-visible:opacity-100"
      />
    </div>
  );
}

/** The badge above a user bubble: which bot authored the prompt.
 *
 *  The committed message only carries the name, icon and bot id, so the avatar
 *  resolves against the live bot list first (an edited bot shows its new look
 *  on old turns too). When the bot is gone or built-in, the recorded icon is
 *  the fallback — an emoji as-is, an id-shaped stand-in otherwise — so the
 *  slot is never empty. Rendering goes through the same `BotAvatarView` every
 *  other surface uses, so the badge avatar moves like the settings list. */
function AgentBadge({
  name,
  icon,
  botId,
}: {
  name: string;
  icon?: string;
  botId?: string;
}) {
  const { t } = useTranslation();
  const visible = useTimelineVisible();
  const bot = useBotStore((s) =>
    botId ? s.bots.find((entry) => entry.id === botId) : undefined,
  );
  const avatar = bot?.avatar ?? avatarFromLegacyIcon(icon, botId || icon || name);
  return (
    <span
      aria-label={t("chat.agentBadge", { name })}
      className="mb-1 flex items-center gap-1 text-caption-1-regular text-text-tertiary"
    >
      <span aria-hidden className="flex">
        <BotAvatarView avatar={avatar} seed={botId || name} size={14} paused={!visible} />
      </span>
      {name}
    </span>
  );
}

/** User bubble. The agent block sendPrompt appended stays in history (the
 *  CLI transcript owns it), but the bubble strips it and carries the agent
 *  identity as a small badge above, mirroring the meta row's caption type. */
function UserMessageRow({ message, workspacePath }: { message: Message; workspacePath: string }) {
  // The agent block sits after the attachments: take it off first.
  const { agent: stripped, sent } = useMemo(() => {
    const agent = stripAgentBlock(message.text);
    return { agent, sent: readPrompt(agent.text) };
  }, [message.text]);
  return (
    <div className="group ml-auto flex w-full min-w-0 flex-col items-end">
      {stripped.agentName && (
        <AgentBadge
          name={stripped.agentName}
          icon={stripped.agentIcon}
          botId={stripped.botId}
        />
      )}
      <div className="flex w-fit min-w-0 max-w-[80%] flex-col rounded-2xl bg-bubble-user px-4 py-2 text-left text-(length:--chat-text) leading-[1.6] whitespace-pre-wrap [overflow-wrap:anywhere] text-bubble-user-foreground max-md:max-w-[85%]">
        <MessageAttachments sent={sent} images={message.images} workspacePath={workspacePath} />
      </div>
      {/* Copy uses the **displayed text** after stripping (`sent.text`), as
          the old UserMessageCopy did; the fork anchor uses the raw
          `message.text`, because the backend hashes it (sha256) to match the
          transcript, which contains the agent block appended by sendPrompt.
          The two are **deliberately different sources, do not "unify" them**:
          copying the raw text would copy the agent block too, and anchoring on
          the stripped text would leave the backend unable to find the turn.
          User bubbles only have copy (on hover), no fork entry. */}
      <UserCopyActions text={questionText(message)} />
    </div>
  );
}

export const MessageRow = memo(function MessageRow({
  message,
  workspacePath,
  turnFinal,
  forkAnchor,
  turnLive = false,
  turnStartSeq = null,
  forkPending = false,
  closesTurn = true,
}: {
  message: Message;
  workspacePath: string;
  turnFinal: boolean;
  /** This message's fork anchor (precomputed by `resolveForkAnchors`). `null`
   *  means the message cannot be traced back to "the turn's user message": then
   *  no fork entry is shown, rather than guessing a position. */
  forkAnchor?: ForkAnchorTarget | null;
  /** The turn is still streaming: the fork entry keeps its placeholder but is
   *  disabled. */
  turnLive?: boolean;
  /** Seq of the user message that starts the current turn; `null` = no
   *  per-turn distinction (only `message.live` counts). */
  turnStartSeq?: number | null;
  /** Read once by the timeline and passed down, so each row does not subscribe
   *  to the session catalog and rescan it on every streaming flush. */
  /** A fork of this source session is in flight (re-entry guard); also read once by the timeline. */
  forkPending?: boolean;
  /** Copy and Fork go under this text. A step of the work has neither. */
  closesTurn?: boolean;
}) {
  // Hooks must run before any early return below, or the hook count changes
  // between a card row and a chat row.
  const scoped = useScopedSession();
  const forkSession = useChatStore((s) => s.forkSession);
  const requestFork = useCallback(
    (anchorText: string, seqHint: number, tailOccurrence: number) => {
      if (!scoped?.sessionId) return;
      void forkSession(scoped.engine, scoped.sessionId, scoped.workspacePath, {
        userTextSha256: sha256Hex(anchorText),
        seqHint,
        // Same-text index counted from the tail: the backend locates the turn
        // exactly with it, immune to seq drift.
        tailOccurrence,
      });
    },
    [forkSession, scoped?.engine, scoped?.sessionId, scoped?.workspacePath],
  );
  if (message.role === "grant") {
    // Permission-denial card: actionable directory grant, not a chat bubble.
    return <GrantCard message={message} />;
  }
  if (message.role === "question") {
    // The interaction lives in the dock above the composer; the timeline
    // keeps only the placeholder / settled history row.
    return <QuestionRecord message={message} />;
  }
  if (message.role === "plan_review") {
    // Plan preview & approval card: one row per planId+revision; the
    // decision actions live in the dock, settled rows stay as history.
    return <PlanReviewCard message={message} workspacePath={workspacePath} />;
  }
  // The fork entry only appears below **assistant** messages, and only on the
  // turn's last segment: all segments of a turn resolve to the same anchor,
  // and `TimelineRowView` passes the entry only to the `turnFinal` row (null
  // to the rest). User bubbles have no entry (see `UserCopyActions`).
  const forkTarget = forkAnchor ?? null;
  // Visibility only asks "can this turn be located", **not** whether it has
  // text: an image-only turn can be located but has no usable text digest,
  // which makes it "unavailable" (greyed out + explanation), not "invisible".
  const showFork = forkTarget !== null;
  // The **single** criterion for "this turn is still streaming": copy and
  // fork share it, so two separate copies cannot drift apart (the spec wants
  // both buttons disabled together while streaming).
  // "Still streaming" only holds for **the turn being output**: `turnLive` is
  // a session-wide flag (true the whole time), and using it directly would
  // disable copy/fork on **every past turn**. Real-device feedback: mid-reply,
  // branch and copy on older messages stopped working. So also check whether
  // this row comes after the last user message (i.e. the current turn).
  // `message.live` is set by the store on the row actually growing, the most
  // precise signal.
  const inCurrentTurn = turnStartSeq != null && message.seq >= turnStartSeq;
  const messageLive = message.live === true || (turnLive && inCurrentTurn);
  // Visible ≠ usable: while streaming, on remote / unsupported engines, on
  // image-only turns, and while this fork is in flight, the button is only
  // greyed out (placeholder kept, see the ForkButton comment).
  // `scoped?.engine ?? ""` is not in the allowlist, so "no owning session" is
  // also disabled, rather than a live button that does nothing on click.
  const forkUnavailable = showFork
    ? forkUnavailableReason({
        engine: scoped?.engine ?? "",
        imageOnly: !forkTarget.text.trim(),
        live: messageLive,
        pending: forkPending,
      })
    : null;
  const onFork = () =>
    forkTarget && forkTarget.text.trim() && requestFork(forkTarget.text, forkTarget.seq, forkTarget.tail);
  if (message.role === "user") {
    return <UserMessageRow message={message} workspacePath={workspacePath} />;
  }
  if (message.role === "assistant" && !messageLive && scoped?.engine && isAuthRequiredText(message.text)) {
    // The CLI answered "not signed in" instead of replying: show what to do.
    return <AuthRequiredCard engine={scoped.engine} text={message.text} />;
  }
  return (
    <div className="group flex flex-col text-left">
      <ChatMarkdown text={message.text} workspacePath={workspacePath} streaming={message.live} />
      {closesTurn && (
        <div className="mt-2 flex items-center gap-2">
          <AnswerActions
            message={message}
            live={messageLive}
            showFork={showFork}
            forkUnavailable={forkUnavailable}
            onFork={onFork}
          />
          {turnFinal && <MessageMeta message={message} />}
        </div>
      )}
    </div>
  );
});

/** In-conversation search (⌘F / Ctrl+F): matching runs on the data layer (all
 * rows, unmounted ones included), highlighting on the DOM (Custom Highlight
 * API, mounted rows only); neither changes the render pipeline. */
function useTimelineSearch({
  rows,
  scrollRef,
  virtualizer,
  atBottomRef,
  userPausedRef,
  clearTurnSelection,
  sessionKey,
  visible,
  loading,
  nextBefore,
  onLoadEarlier,
  placeOf,
  isHidden,
  reveal,
}: {
  rows: TimelineRow[];
  /** Place on screen of a row, whether a folded thread holds it, and the way
   *  to open that thread. */
  placeOf: (rowIndex: number) => number;
  isHidden: (rowIndex: number) => boolean;
  reveal: (rowIndex: number) => void;
  sessionKey: string | null;
  visible: boolean;
  loading: boolean;
  nextBefore: number | null;
  onLoadEarlier: () => void;
  scrollRef: RefObject<HTMLDivElement | null>;
  virtualizer: Virtualizer<HTMLDivElement, Element>;
  atBottomRef: MutableRefObject<boolean>;
  userPausedRef: MutableRefObject<boolean>;
  clearTurnSelection: () => void;
}) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchCursor, setSearchCursor] = useState(0);
  const [searchRevision, setSearchRevision] = useState(0);
  const [searchCaseSensitive, setSearchCaseSensitive] = useState(false);
  const [searchWholeWord, setSearchWholeWord] = useState(false);
  const [searchUseRegex, setSearchUseRegex] = useState(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  // The shortcut toggles: pressing it again closes (instead of the browser's
  // refocus). Ref written
  // in an effect so render stays pure; the shortcut only fires post-commit.
  const searchOpenRef = useRef(false);
  useEffect(() => {
    searchOpenRef.current = searchOpen;
  }, [searchOpen]);
  useEffect(
    () =>
      registerShortcutHandler("chatSearch", () => {
        // The chat pane may only be kept alive (a file or other center pane is
        // in view). When hidden, step aside, or ⌘F would toggle search in an
        // invisible chat (with the Markdown preview's search lighting up too).
        const el = scrollRef.current;
        if (!el || getComputedStyle(el).visibility === "hidden") return;
        // Searching by hand takes over from a jump still loading its page.
        dropJumpRef.current();
        if (searchOpenRef.current) {
          setSearchOpen(false);
          return;
        }
        setSearchOpen(true);
        requestAnimationFrame(() => {
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        });
      }),
    [scrollRef],
  );
  // A message picked in the search palette (Ctrl K): once this conversation is
  // on screen, open the find bar on it. A message older than the loaded pages
  // is looked for page by page; the bar opens only at the end, so the view
  // moves once.
  const jump = useTimelineJump((s) => (s.jump?.sessionKey === sessionKey ? s.jump : null));
  const dropJumpRef = useRef(() => {});
  dropJumpRef.current = () => {
    if (jump) clearTimelineJump(jump);
  };
  const jumpPageRef = useRef<{ jump: TimelineJump; before: number } | null>(null);
  useEffect(() => {
    if (!jump) return;
    if (!visible) {
      // Left while its pages were loading: coming back must not jump.
      if (jumpPageRef.current?.jump === jump) clearTimelineJump(jump);
      return;
    }
    if (loading || rows.length === 0) return;
    const found = findJumpMatch(rows, jump);
    const tried = jumpPageRef.current;
    // The same page asked twice means that loading it failed: stop there.
    if (found < 0 && nextBefore && !(tried?.jump === jump && tried.before === nextBefore)) {
      jumpPageRef.current = { jump, before: nextBefore };
      onLoadEarlier();
      return;
    }
    clearTimelineJump(jump);
    setSearchCaseSensitive(false);
    setSearchWholeWord(false);
    setSearchUseRegex(false);
    setSearchQuery(jump.query);
    setSearchCursor(Math.max(0, found));
    setSearchRevision((value) => value + 1);
    setSearchOpen(true);
  }, [jump, visible, loading, rows, nextBefore, onLoadEarlier]);
  const searchMatches = useMemo(
    () =>
      searchOpen
        ? findTimelineMatches(rows, searchQuery, {
            caseSensitive: searchCaseSensitive,
            wholeWord: searchWholeWord,
            regexp: searchUseRegex,
          })
        : [],
    [searchOpen, rows, searchQuery, searchCaseSensitive, searchWholeWord, searchUseRegex],
  );
  // Streaming appends may change the match count; the cursor is only clamped,
  // never reset, keeping the user's browsing position.
  const safeCursor =
    searchMatches.length > 0
      ? Math.min(searchCursor, searchMatches.length - 1)
      : 0;
  const currentSearchRow =
    searchMatches.length > 0 ? searchMatches[safeCursor].rowIndex : null;
  // Which occurrence within its row the current match is: with several
  // matches in one row the row index stays the same, so this is what finds
  // the Range to scroll to. The row's total checks that the matches painted
  // in the DOM correspond one to one (see paintSearchHighlights).
  const { occurrence: currentRowOccurrence, total: currentRowTotal } = useMemo(() => {
    if (currentSearchRow === null) return { occurrence: 0, total: 0 };
    const first = searchMatches.findIndex((match) => match.rowIndex === currentSearchRow);
    if (first < 0) return { occurrence: 0, total: 0 };
    let end = first;
    while (end < searchMatches.length && searchMatches[end].rowIndex === currentSearchRow) end++;
    return { occurrence: safeCursor - first, total: end - first };
  }, [currentSearchRow, searchMatches, safeCursor]);
  const currentSearchItem = useMemo(() => {
    if (currentSearchRow === null) return undefined;
    const row = rows[currentSearchRow];
    if (row.kind !== "process") return undefined;
    const match = searchMatches[safeCursor];
    if (!match) return undefined;
    let itemEnd = 0;
    for (let index = 0; index < row.items.length; index++) {
      itemEnd += row.items[index].text.length + 1;
      if (match.start < itemEnd) return index;
    }
    return undefined;
  }, [currentSearchRow, rows, safeCursor, searchMatches]);
  const processSearchTarget = useMemo<ProcessSearchTarget | undefined>(
    () => currentSearchItem === undefined ? undefined : {
      itemIndex: currentSearchItem,
      requestKey: JSON.stringify([currentSearchRow, currentSearchItem, searchQuery, safeCursor, searchRevision]),
    },
    [currentSearchRow, currentSearchItem, searchQuery, safeCursor, searchRevision],
  );
  const resetSearchCursor = () => {
    setSearchCursor(0);
    setSearchRevision((value) => value + 1);
  };
  const handleSearchQuery = (value: string) => {
    setSearchQuery(value);
    resetSearchCursor();
  };
  const handleSearchCaseSensitive = (value: boolean) => {
    setSearchCaseSensitive(value);
    resetSearchCursor();
  };
  const handleSearchWholeWord = (value: boolean) => {
    setSearchWholeWord(value);
    resetSearchCursor();
  };
  const handleSearchRegex = (value: boolean) => {
    setSearchUseRegex(value);
    resetSearchCursor();
  };
  const gotoNextMatch = () => {
    setSearchRevision((value) => value + 1);
    if (searchMatches.length > 0)
      setSearchCursor((safeCursor + 1) % searchMatches.length);
  };
  const gotoPrevMatch = () => {
    setSearchRevision((value) => value + 1);
    if (searchMatches.length > 0)
      setSearchCursor(
        (safeCursor - 1 + searchMatches.length) % searchMatches.length,
      );
  };
  // A search jump signals reading intent: pause tail following so streaming
  // appends no longer drag the viewport back to the bottom (the back-to-bottom
  // button or scrolling down to the end resumes following).
  const matchHidden = currentSearchRow !== null && isHidden(currentSearchRow);
  useEffect(() => {
    if (currentSearchRow == null) return;
    // The match is inside a folded thread: open it, then come back here.
    if (matchHidden) {
      reveal(currentSearchRow);
      return;
    }
    clearTurnSelection();
    userPausedRef.current = true;
    atBottomRef.current = false;
    virtualizer.scrollToIndex(placeOf(currentSearchRow), { align: "auto" });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a place that moves is not a new jump
  }, [currentSearchRow, matchHidden, processSearchTarget, virtualizer, userPausedRef, atBottomRef, clearTurnSelection]);
  // Match highlights: virtual list mount/unmount and streaming edits all
  // trigger a repaint, batched per frame with rAF. Scroll only once, when
  // "jumping to another match": streaming repaints must not keep dragging the
  // viewport back to the match.
  const lastScrolledSearchKeyRef = useRef<string | null>(null);
  useEffect(() => {
    const el = scrollRef.current;
    if (!searchOpen || !el || !searchHighlightSupported()) {
      lastScrolledSearchKeyRef.current = null;
      return;
    }
    // searchRevision bumps on every query change and next/prev, so returning
    // to an earlier match (or stepping a single match) scrolls again.
    const searchKey = [
      searchRevision,
      searchQuery,
      safeCursor,
      searchCaseSensitive,
      searchWholeWord,
      searchUseRegex,
    ].join("\u0000");
    let raf = 0;
    const paint = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const active = paintSearchHighlights(
          el,
          searchQuery,
          currentSearchRow,
          {
            caseSensitive: searchCaseSensitive,
            wholeWord: searchWholeWord,
            regexp: searchUseRegex,
          },
          currentRowOccurrence,
          currentRowTotal,
        );
        // Right after the virtualizer mounts a row the Range does not exist
        // yet; the MutationObserver paints again.
        if (lastScrolledSearchKeyRef.current !== searchKey) {
          if (active) {
            lastScrolledSearchKeyRef.current = searchKey;
            scrollMatchIntoView(el, active);
          } else if (
            currentSearchRow !== null &&
            el.querySelector(`[data-index="${currentSearchRow}"]`)
          ) {
            // Row mounted but the exact word cannot be located (DOM and data
            // counts disagree): this jump only positions by row and is still
            // marked handled, so a later streaming repaint that fixes the
            // counts does not belatedly steal the viewport.
            lastScrolledSearchKeyRef.current = searchKey;
          }
        }
      });
    };
    paint();
    const observer = new MutationObserver(paint);
    observer.observe(el, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      clearSearchHighlights();
    };
  }, [
    searchOpen,
    searchQuery,
    currentSearchRow,
    currentRowOccurrence,
    currentRowTotal,
    safeCursor,
    searchRevision,
    searchCaseSensitive,
    searchWholeWord,
    searchUseRegex,
    scrollRef,
  ]);
  // Closing on Esc cannot rely on focus: after clicking the timeline or a
  // button, focus may already have left the find box. Listen only while the
  // chat pane is visible, and let popovers that already handled Esc
  // (defaultPrevented) win.
  useEffect(() => {
    if (!searchOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      const el = scrollRef.current;
      if (!el || getComputedStyle(el).visibility === "hidden") return;
      setSearchOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [searchOpen, scrollRef]);
  return {
    searchOpen,
    setSearchOpen,
    searchQuery,
    handleSearchQuery,
    searchCaseSensitive,
    handleSearchCaseSensitive,
    searchWholeWord,
    handleSearchWholeWord,
    searchUseRegex,
    handleSearchRegex,
    safeCursor,
    matchCount: searchMatches.length,
    currentSearchRow,
    processSearchTarget,
    gotoNextMatch,
    gotoPrevMatch,
    searchInputRef,
  };
}

/** Pages that stay drawn when they scroll away: drawn again, they would lose
 *  what the user did in them. */
const KEPT_PAGES = 3;

const isTurnFinal = (row: TimelineRow) => row.kind === "msg" && row.turnFinal;

/** How long a finished turn took: as measured when it ended here, else from
 *  the times the transcript has. */
function turnDuration(rows: TimelineRow[], turn: ThreadTurn): number | null {
  const last = rows[turn.lastRow];
  if (last?.kind !== "msg") return null;
  if (last.message.durationMs) return last.message.durationMs;
  const end = messageTime(last.message.ts);
  for (let i = turn.lastRow - 1; end !== null && i >= 0; i--) {
    const row = rows[i];
    if (row.kind !== "msg" || row.message.seq !== turn.key) continue;
    const start = messageTime(row.message.ts);
    return start !== null && end > start ? end - start : null;
  }
  return null;
}

/** Where a fork leaves the chat it was made from. */
function ForkLine({ origin }: { origin: ForkOrigin }) {
  const { t } = useTranslation();
  return (
    <div className="mt-4 flex items-center gap-2 border-t border-separator-border pt-3.5 text-[13.5px] text-text-secondary">
      <GitFork aria-hidden className="size-[15px] shrink-0" />
      <span>{t("chat.thread.forkedHere")}</span>
      <PlainButton
        onClick={() => void useChatStore.getState().selectSession(origin.engine, origin.sessionId, origin.workspacePath)}
        className={cx(QUIET_LINE, "ml-auto shrink-0 cursor-pointer px-2 py-1.5")}
      >
        {t("chat.thread.forkBack")}
      </PlainButton>
    </div>
  );
}

export const MessageTimeline = memo(function MessageTimeline({
  session,
  streaming,
  onLoadEarlier,
  workspacePath,
  visible = true,
}: {
  session: SessionState;
  streaming: boolean;
  onLoadEarlier: () => void;
  workspacePath: string;
  /** Whether this timeline is the active visible tab inside a keep-alive stack. */
  visible?: boolean;
}) {
  const { t } = useTranslation();
  const thinkingAutoCollapse = useChatStore((s) => s.thinkingAutoCollapse);
  const wideLayout = useChatStore((s) => s.wideLayout);
  // Fork entry availability is read once here and passed down (instead of
  // one subscription per row): the session catalog is a long list, and
  // per-row subscriptions would rescan it on every streaming flush.
  const scoped = useScopedSession();
  const activeSessionKey = scoped
    ? sessionKey(scoped.engine, scoped.sessionId, scoped.workspacePath)
    : null;
  const forkPending = useChatStore(
    (s) => activeSessionKey !== null && s.forkingByKey[activeSessionKey] === true,
  );
  const rootRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const columnRef = useRef<HTMLDivElement | null>(null);
  const railFits = useSpaceBeside(scrollRef, columnRef, MESSAGE_ANCHOR_RAIL_SPACE);
  const iconsFit = useSpaceBeside(scrollRef, columnRef, THREAD_RAIL_SPACE);
  useEvenSides(scrollRef, 16);
  const {
    atBottomRef,
    userPausedRef,
    isFollowing,
    scrollToBottom,
    restoreScrollTop,
    resumeFollow,
    scrollToEdge,
  } = useScrollFollow({ scrollRef });
  const buildTimeline = useMemo(createTimelineRowsBuilder, []);
  const { layout, rows: currentRows } = useMemo(
    () => buildTimeline(session.messages), [buildTimeline, session.messages],
  );
  // Messages and rows from the structural snapshot are used as a pair (fork
  // anchors are looked up by message object). Body and thinking deltas do not
  // affect user anchors, row keys or grouping. Rendering, search and follow
  // scrolling always read the latest content.
  const { messages: items, rows } = layout;
  const forkAnchors = useMemo(() => resolveForkAnchors(items), [items]);
  // Threads the reader opened or closed by hand, and those whose older steps
  // they asked for.
  const [folds, setFolds] = useState<ReadonlyMap<number, boolean>>(() => new Map());
  const [opened, setOpened] = useState<ReadonlySet<number>>(() => new Set());
  const setFold = useCallback((turnKey: number, folded: boolean) => {
    setFolds((old) => new Map(old).set(turnKey, folded));
  }, []);
  const toggleEarlier = useCallback((turnKey: number) => {
    setOpened((old) => {
      const next = new Set(old);
      if (!next.delete(turnKey)) next.add(turnKey);
      return next;
    });
  }, []);
  // The work ended while the reader was going through it: it stays open, or
  // the lines under their eyes would leave.
  const [wasStreaming, setWasStreaming] = useState(streaming);
  if (wasStreaming !== streaming) {
    setWasStreaming(streaming);
    const last = streaming || isFollowing() ? null : lastTurnKey(rows);
    if (last !== null && !folds.has(last)) setFold(last, false);
  }
  const buildView = useMemo(createThreadViewBuilder, []);
  const thread = useMemo(
    () => buildView(currentRows, {
      streaming, autoFold: thinkingAutoCollapse, folds, opened, following: isFollowing(),
    }),
    [buildView, currentRows, streaming, thinkingAutoCollapse, folds, opened, isFollowing],
  );
  const pages = usePages(activeSessionKey, items, workspacePath);
  const view = useMemo(() => withPages(thread, rows, pages.placed), [thread, rows, pages.placed]);
  useAnswerInChat(activeSessionKey, session.messages, streaming);
  // Anchor rail: one dash per user message (reference: messageAnchors).
  const buildAnchorRows = useMemo(createAnchorRowsBuilder, []);
  const anchorRows = useMemo(() => buildAnchorRows(rows), [buildAnchorRows, rows]);
  const anchors = useMemo(
    () => anchorRows.map((anchor) => ({ ...anchor, rowIndex: view.places[anchor.rowIndex] })),
    [anchorRows, view],
  );
  // Per-timeline, not a module singleton: ChatConversation remounts this
  // with key={sessionKey}, so a tab switch gets a fresh set. Prime from
  // the first snapshot that already has rows so history / tab-open does
  // not replay height 0→auto. Do not lock an empty set — loading failure
  // and load-earlier both flip `session.loading`, and an empty new chat
  // must still animate the first live tools.
  const [seenTools] = useState(() => new Set<string>(collectToolKeys(rows)));
  const [primed, setPrimed] = useState(() => rows.length > 0);
  if (!primed && rows.length > 0) {
    for (const key of collectToolKeys(rows)) seenTools.add(key);
    setPrimed(true);
  }
  // Key of the last process row — the one that stays expanded by default.
  const lastProcessKey = useMemo(() => {
    for (let i = rows.length - 1; i >= 0; i--) {
      if (rows[i].kind === "process") return rowKey(rows[i]);
    }
    return null;
  }, [rows]);
  // Whether assistant text follows a process run in the same turn. That is
  // when the run may fold (setting on): folding on a thinking-settled edge
  // hides a process whose tools are still running. O(n) reverse scan, reset
  // at every user/curtain turn boundary.
  const processAnswered = useMemo(() => {
    const answered = new Array<boolean>(rows.length).fill(false);
    let textAfter = false;
    for (let i = rows.length - 1; i >= 0; i--) {
      const row = rows[i];
      if (row.kind === "curtain") {
        textAfter = false;
      } else if (row.kind === "process") {
        answered[i] = textAfter;
      } else if (row.message.role === "user") {
        textAfter = false;
      } else if (row.message.role === "assistant") {
        textAfter = true;
      }
    }
    return answered;
  }, [rows]);
  // The /compact row whose compaction is running now: the last thing sent, and
  // only for a compaction the host asked for (the engine's own has no row).
  const compactingRow = session.compaction && !session.compaction.automatic
    ? rows.findLastIndex((row) => row.kind === "curtain" || (row.kind === "msg" && row.message.role === "user"))
    : -1;
  // Live stream rows are ordinary rows that grow in place; the only extra
  // tail item is the turn-status indicator below them.
  // The tail indicator stays mounted AND visible for the whole turn — a
  // constant status anchor below the growing rows. Hiding it while content
  // grew made every idle ↔ growing transition read as disconnect/reconnect:
  // the status line kept popping in and out at each tool call and pause.
  // The reply footer (copy + time + usage) only makes sense once the turn
  // settles: while streaming, mid-turn segments (kimi multi-message replies)
  // are not the final word.
  const turnLive = streaming;
  // Start of "the current turn": the seq of the last user message. While
  // streaming only rows **after** it belong to the turn being output, so only
  // they get copy/fork disabled; past turns must stay usable (real-device
  // feedback: mid-reply, branch and copy on older messages stopped working).
  // `null` = no user message to go by, fall back to `message.live` only.
  const turnStartSeq = useMemo(() => {
    if (!streaming) return null;
    for (let i = items.length - 1; i >= 0; i -= 1) {
      if (items[i].role === "user") return items[i].seq;
    }
    return null;
  }, [items, streaming]);
  // The tail item is the turn-status indicator (or the compaction line).
  // A compaction keeps it mounted even between sends, so the line does not
  // blink out in the gap between the compact turn and the resume turn.
  const count = view.rows.length + (streaming || session.compaction ? 1 : 0);

  // TanStack invalidates measurements when this callback changes identity.
  const getItemKey = useCallback(
    (index: number) => {
      const entry = view.rows[index];
      if (!entry) return "streaming-tail";
      if (entry.kind === "row") return rowKey(rows[entry.index]);
      if (entry.kind === "page") return entry.page.live ? `page-${entry.page.path}` : `page-${entry.page.path}-${entry.page.turn}`;
      return entry.kind === "head" ? `head-${entry.turn.key}` : `earlier-${entry.turnKey}`;
    },
    [view, rows],
  );
  const bigPage = useArtifacts((s) => (activeSessionKey === null ? undefined : s.openByKey[activeSessionKey]));
  const rangeExtractor = useMemo(() => {
    const live = view.rows.flatMap((entry, place) => (entry.kind === "page" && entry.page.live ? [{ place, path: entry.page.path }] : []));
    const kept = live.filter(({ path }, i) => i >= live.length - KEPT_PAGES || path === bigPage).map(({ place }) => place);
    if (kept.length === 0) return undefined;
    return (range: Range) => [...new Set([...defaultRangeExtractor(range), ...kept])].sort((a, b) => a - b);
  }, [view, bigPage]);
  const virtualizer = useVirtualizer({
    count,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 160,
    overscan: 4,
    // Keep the visible row by key when an earlier history page arrives.
    anchorTo: "end",
    // End anchoring also pins row resizes within this distance. A negative
    // threshold disables that pin; useTailPin alone owns follow/pause intent.
    scrollEndThreshold: -1,
    // Start near the estimated tail on cold mounts so the first commit avoids
    // parsing the oldest rows only for useTailPin to discard them.
    initialOffset: () => (count > 0 ? Math.max(0, count * 160 - 800) : 0),
    getItemKey,
    rangeExtractor,
    // `data-index` is the row, which search looks for; heads have none.
    indexAttribute: "data-place",
  });

  const { activeAnchorId, handleScrollToAnchor, clearTurnSelection } = useAnchorRailScroll({
    scrollRef,
    anchors,
    virtualizer,
    rowCount: view.rows.length,
    visible,
    atBottomRef,
    userPausedRef,
  });
  const {
    searchOpen,
    setSearchOpen,
    searchQuery,
    handleSearchQuery,
    searchCaseSensitive,
    handleSearchCaseSensitive,
    searchWholeWord,
    handleSearchWholeWord,
    searchUseRegex,
    handleSearchRegex,
    safeCursor,
    matchCount,
    currentSearchRow,
    processSearchTarget,
    gotoNextMatch,
    gotoPrevMatch,
    searchInputRef,
  } = useTimelineSearch({ rows: currentRows, scrollRef, virtualizer, atBottomRef, userPausedRef, clearTurnSelection,
    sessionKey: activeSessionKey,
    visible,
    loading: session.loading,
    nextBefore: session.nextBefore,
    onLoadEarlier,
    placeOf: (index) => view.places[index],
    isHidden: (index) => view.rows[view.places[index]]?.kind !== "row",
    reveal: (index) => {
      const place = view.rows[view.places[index]];
      if (place?.kind === "head") setFold(place.turn.key, false);
      else if (place?.kind === "earlier") toggleEarlier(place.turnKey);
    },
  });
  // Asked from the strip above the composer, or by a page that went back.
  const reveal = useArtifacts((s) => s.reveal);
  const placeOfPage = useRef<(path: string) => number>(() => -1);
  placeOfPage.current = (path) => view.rows.findLastIndex((entry) => entry.kind === "page" && entry.page.live && entry.page.path === path);
  useEffect(() => {
    if (!visible || !reveal || reveal.key !== activeSessionKey) return;
    useArtifacts.setState({ reveal: null });
    clearTurnSelection();
    if (reveal.path === null) {
      resumeFollow();
      return;
    }
    const place = placeOfPage.current(reveal.path);
    if (place < 0) return;
    userPausedRef.current = true;
    atBottomRef.current = false;
    virtualizer.scrollToIndex(place, { align: "center" });
  }, [reveal, visible, activeSessionKey, clearTurnSelection, resumeFollow, virtualizer, userPausedRef, atBottomRef]);
  const releaseFollow = useCallback(() => {
    atBottomRef.current = false;
  }, [atBottomRef]);
  useTailPin({
    scrollRef,
    count,
    items: session.messages,
    streaming,
    isFollowing,
    release: releaseFollow,
    scrollToBottom,
  });

  // Preserve exact scrollTop across keep-alive hide/reveal (the DOM and
  // virtualizer measurements stay mounted). Tabs evicted past the LRU cap
  // remount fresh at the tail rather than restoring a stale pixel offset.
  const hiddenScrollTopRef = useRef<number | null>(null);
  const prevVisibleRef = useRef(visible);

  useLayoutEffect(() => {
    const prev = prevVisibleRef.current;
    prevVisibleRef.current = visible;
    const el = scrollRef.current;
    if (!el || prev === visible) return;
    if (!visible) {
      hiddenScrollTopRef.current = el.scrollTop;
      return;
    }
    if (isFollowing()) {
      scrollToBottom();
    } else if (
      hiddenScrollTopRef.current !== null &&
      el.scrollTop !== hiddenScrollTopRef.current
    ) {
      restoreScrollTop(hiddenScrollTopRef.current);
    }
  }, [visible, isFollowing, scrollToBottom, restoreScrollTop]);
  useLoadEarlier({
    scrollRef,
    visible,
    nextBefore: session.nextBefore,
    onLoadEarlier,
  });

  const activeModel = useMemo(() => {
    if (session.activeModel) return session.activeModel;
    for (let i = items.length - 1; i >= 0; i--) {
      if (items[i].model) return items[i].model;
    }
    return null;
  }, [session.activeModel, items]);

  const activeEffort = useMemo(() => {
    if (session.activeEffort) return session.activeEffort;
    for (let i = items.length - 1; i >= 0; i--) {
      if (items[i].effort) return items[i].effort;
    }
    return null;
  }, [session.activeEffort, items]);

  const activeModelFormatted = useMemo(() => {
    return activeModel
      ? t("chat.metaModel", { model: modelDisplayName(activeModel) })
      : null;
  }, [activeModel, t]);

  const activeEffortFormatted = useMemo(() => {
    if (!activeEffort) return null;
    const key = `chat.effort${activeEffort.charAt(0).toUpperCase() + activeEffort.slice(1).toLowerCase()}`;
    const translated = t(key);
    const effortVal = translated && translated !== key ? translated : activeEffort;
    return t("chat.metaEffort", { effort: effortVal });
  }, [activeEffort, t]);

  // Tokens the reply in flight has spent, in the same "↑in ↓out" shape the
  // settled rows use. `turnUsage` is the run's reports summed (omp per
  // message, codex token_count); engines that report only at the end have
  // nothing until they do. Nothing is estimated from streamed text, so the
  // number is always real.
  const liveUsage = useMemo(
    () => formatUsage(session.turnUsage ?? session.usage),
    [session.turnUsage, session.usage],
  );
  const columnClass = timelineColumnClass(wideLayout);
  const messageAt = useCallback(
    (anchorId: string) => items.find((message) => message.role === "user" && `u-${message.seq}` === anchorId),
    [items],
  );
  const origin = useMemo(() => forkOrigin(scoped), [scoped]);
  /** Last row the fork took from the original chat. */
  const forkRow = useMemo(() => {
    if (!origin || session.loading) return -1;
    return rows.findLastIndex((row) => row.kind === "msg" && row.message.seq <= origin.lastSeq);
  }, [origin, rows, session.loading]);
  const openAgent = useAgentPanel((s) =>
    s.panel?.sessionKey === activeSessionKey ? s.panel.callId : null);
  // The panel is over this chat: it goes away with it.
  useEffect(() => {
    if (!visible) useAgentPanel.getState().close();
  }, [visible]);
  /** The agents of the turn that started the open one. */
  const agentItems = useMemo(() => {
    if (openAgent === null) return [];
    const agentsOf = (row: TimelineRow) => row.kind === "process"
      ? row.items.filter((item) => item.type === "tool" && toolLine(item).kind === "agent") : [];
    const at = currentRows.findIndex((row) => agentsOf(row).some((item) => item.callId === openAgent));
    if (at < 0) return [];
    const isStart = (row: TimelineRow) => row.kind === "msg" && row.message.role === "user";
    const start = currentRows.findLastIndex((row, i) => i < at && isStart(row));
    const end = currentRows.findIndex((row, i) => i > at && isStart(row));
    return currentRows.slice(start + 1, end < 0 ? undefined : end).flatMap(agentsOf);
  }, [openAgent, currentRows]);
  const pageItems = virtualizer.getVirtualItems()
    .flatMap((item: VirtualItem) => {
      const entry = view.rows[item.index];
      return entry?.kind === "page" ? [{ item, page: entry.page, key: String(item.key) }] : [];
    })
    .sort((a, b) => (a.key < b.key ? -1 : 1));
  const pageFills = useArtifacts((s) => bigPage !== undefined && s.items[bigPage] !== undefined);
  const getAnchorTitle = useCallback(
    (index: number) => t("chat.anchorUserTitle", { index: index + 1 }), [t],
  );

  return (
    <TimelineVisibleContext.Provider value={visible}>
    {/* Behind a page that fills the conversation there is nothing to see or to
        reach: only the page stays visible (page-size.ts). */}
    <div ref={rootRef} className={cx("relative flex min-h-0 flex-1", pageFills && "invisible")}>
      {railFits && (
        <MessageAnchorRail
          activeAnchorId={activeAnchorId}
          anchors={anchors}
          navigationLabel={t("chat.anchorNavigation")}
          getFallbackTitle={getAnchorTitle}
          onScrollToAnchor={handleScrollToAnchor}
        />
      )}
      <ConversationToc turns={anchors} activeTurnId={activeAnchorId} onJumpToTurn={handleScrollToAnchor} />
      <ScrollControl scrollRef={scrollRef} onJump={(edge) => {
        clearTurnSelection();
        scrollToEdge(edge);
      }} />
      {/* The index has its own line above the messages. */}
      <div className={cx("relative flex min-h-0 min-w-0 flex-1 flex-col", anchors.length >= MIN_CONVERSATION_TURNS && "pt-12")}>
        {session.historyReloadId !== undefined && (
          <div role="status" className="flex shrink-0 items-center justify-center gap-2 py-2 text-caption-1-regular text-text-tertiary">
            <RefreshCw className="size-3.5 animate-refresh-spin motion-reduce:animate-none" aria-hidden />
            {t("chat.sessionRefreshing")}
          </div>
        )}
        {searchOpen && (
          <FindOnlyPanel
            inputRef={searchInputRef}
            placeholder={t("chat.searchPlaceholder")}
            query={searchQuery}
            onQueryChange={handleSearchQuery}
            caseSensitive={searchCaseSensitive}
            onCaseSensitiveChange={handleSearchCaseSensitive}
            wholeWord={searchWholeWord}
            onWholeWordChange={handleSearchWholeWord}
            useRegex={searchUseRegex}
            onUseRegexChange={handleSearchRegex}
            current={matchCount > 0 ? safeCursor + 1 : 0}
            total={matchCount}
            onPrev={gotoPrevMatch}
            onNext={gotoNextMatch}
            onClose={() => setSearchOpen(false)}
          />
        )}
        {/* Messages fade out under the edge instead of being cut by it. The
            space before the first one is the fade's height. */}
        <div className="relative z-1 h-0 shrink-0" aria-hidden>
          <div className="pointer-events-none absolute inset-x-0 top-0 h-6 bg-linear-to-b from-background-primary-default to-transparent" />
        </div>
        <div className="relative z-2 h-0 shrink-0">
          <PinnedQuestion
            scrollRef={scrollRef}
            virtualizer={virtualizer}
            anchors={anchors}
            messageAt={messageAt}
            columnClass={columnClass}
            onJump={handleScrollToAnchor}
          />
        </div>
        {/* Full width with even sides, so the column sits on the composer's
            axis and the scrollbar on the edge: the rail and the index float
            over the sides. The padding makes the composer's 16px with
            whatever the scrollbar takes (useEvenSides). */}
        <div
          ref={scrollRef}
          className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-4 [scrollbar-gutter:stable_both-edges]"
        >
          <div data-sentinel className="h-4" />
          {session.nextBefore && (
            <PlainButton
              onClick={onLoadEarlier}
              className="mx-auto my-2 block rounded-full bg-background-tertiary-default px-3 py-1 text-caption-1-medium text-text-secondary hover:bg-background-secondary-hover"
            >
              {t("chat.loadEarlier")}
            </PlainButton>
          )}
          <div
            ref={columnRef}
            data-virtual-inner
            style={{ height: virtualizer.getTotalSize(), position: "relative" }}
            className={columnClass}
          >
            {virtualizer.getVirtualItems().map((item) => {
              const entry = view.rows[item.index];
              if (entry?.kind === "page") return null;
              const step = entry?.kind === "row" ? entry.step : null;
              return (
                <div
                  key={item.key}
                  data-place={item.index}
                  data-index={entry?.kind === "row" ? entry.index : undefined}
                  data-step={step ? (step.current ? "current" : "done") : undefined}
                  ref={virtualizer.measureElement}
                  style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    width: "100%",
                    transform: `translateY(${item.start}px)`,
                  }}
                  className={cx(step?.joined ? "pt-1" : "pt-2", step?.joins ? "pb-0" : "pb-2")}
                >
                  {step && iconsFit && <ThreadRail step={step} />}
                  {!entry ? (
                    // A host-sent compaction already shows in place (its /compact
                    // row became the line), so the tail only carries the
                    // engine's own mid-turn compaction — a flag with no row.
                    // That line stays inside the same trigger as the status
                    // line, so an open run-activity panel survives the switch
                    // and shows the compaction phase.
                    session.compaction && !session.compaction.automatic ? null : (
                      <RunActivityTrigger
                        sessionKey={activeSessionKey}
                        className={session.compaction ? "mx-0 w-full max-w-full px-0 hover:bg-transparent" : undefined}
                      >
                        {session.compaction ? (
                          <CompactionLine since={session.compaction.startedAt} />
                        ) : (
                          <AgentThinking
                            variant="wave"
                            label={t("chat.thinking")}
                            className="py-2"
                            paused={!visible}
                            // The head of the thread has the clock.
                            showTimer={!view.working}
                            startedAt={session.turnStartedAt ?? undefined}
                            durationFormatter={(d) => t("chat.metaDuration", { duration: d })}
                            model={activeModelFormatted}
                            effort={activeEffortFormatted}
                            usage={liveUsage}
                            metaExtra={<ResponseCheckBadge check={session.responseCheck} />}
                            retry={
                              session.retry
                                ? session.retry.max > 0
                                  ? t("chat.retrying", {
                                      attempt: session.retry.attempt,
                                      max: session.retry.max,
                                    })
                                  : t("chat.retryingNoMax", { attempt: session.retry.attempt })
                                : null
                            }
                            retryDetail={session.retry?.message || null}
                          />
                        )}
                      </RunActivityTrigger>
                    )
                  ) : entry.kind === "head" ? (
                    <ThreadHead
                      turnKey={entry.turn.key}
                      steps={entry.turn.steps}
                      tools={entry.turn.tools}
                      agents={entry.turn.agents}
                      live={entry.turn.live}
                      since={entry.turn.live ? session.turnStartedAt : null}
                      duration={entry.turn.live ? null : turnDuration(rows, entry.turn)}
                      folded={entry.folded}
                      onFold={setFold}
                    />
                  ) : entry.kind === "earlier" ? (
                    <EarlierSteps turnKey={entry.turnKey} count={entry.hidden} open={entry.open} onToggle={toggleEarlier} />
                  ) : (
                    <>
                      <TimelineRowView
                        row={currentRows[entry.index]}
                        workspacePath={workspacePath}
                        turnLive={turnLive}
                        turnStartSeq={turnStartSeq}
                        autoExpand={
                          rowKey(rows[entry.index]) === lastProcessKey ||
                          entry.index === currentSearchRow
                        }
                        searched={entry.index === currentSearchRow}
                        answered={processAnswered[entry.index]}
                        thinkingAutoCollapse={thinkingAutoCollapse}
                        seenTools={seenTools}
                        searchTarget={entry.index === currentSearchRow ? processSearchTarget : undefined}
                        forkAnchor={forkAnchorFor(rows[entry.index], forkAnchors)}
                        forkPending={forkPending}
                        closesTurn={
                          view.turnOf[entry.index] === null && isTurnFinal(rows[entry.index]) &&
                          !(view.working && entry.index >= (view.answer ?? rows.length))
                        }
                        compactingSince={entry.index === compactingRow ? session.compaction?.startedAt : undefined}
                      />
                      {origin && entry.index === forkRow && <ForkLine origin={origin} />}
                    </>
                  )}
                </div>
              );
            })}
            {/* Always in the same order, and placed without a transform: a
                frame moved in the document loads again, and a page that fills
                the conversation counts from the window. */}
            {pageItems.map(({ item, page, key }) => (
              <div
                key={key}
                data-place={item.index}
                ref={virtualizer.measureElement}
                style={{ position: "absolute", top: item.start, left: 0, width: "100%" }}
                className="pt-1 pb-3"
              >
                {page.live ? (
                  <PageBlock
                    sessionKey={activeSessionKey ?? ""}
                    path={page.path}
                    workspace={workspacePath}
                    versions={pages.versions[page.path]}
                    working={streaming}
                    visible={visible}
                    room={rootRef}
                  />
                ) : (
                  <PageCard
                    sessionKey={activeSessionKey ?? ""}
                    path={page.path}
                    version={page.version ?? 1}
                    request={pages.versions[page.path]?.find(({ n }) => n === page.version)?.request}
                    working={streaming}
                  />
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
      {openAgent !== null && visible && (
        <AgentPanel
          items={agentItems}
          callId={openAgent}
          live={streaming}
          sessionKey={activeSessionKey ?? ""}
          workspacePath={workspacePath}
        />
      )}
    </div>
    </TimelineVisibleContext.Provider>
  );
});
