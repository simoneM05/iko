import { Button } from "@thock/ui/components/base/buttons/button";
import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useReducedMotion } from "motion/react";
import ChevronRight from "@thock/ui/icons/chevron-right";
import { cx } from "@thock/ui/utils/cx";
import { useUiPrefs } from "@thock/ui/kit/ui-prefs";
import { StepRow } from "@thock/ui/components/application/task-list/task-list";
import { useChatFileOpener, type ChatFileOpener } from "../open-chat-file";
import { markToolKeys, toolEntranceKey, type ProcessItem } from "./timeline-rows";
import { AgentRows } from "./AgentRows";
import type { EditLineStat } from "./edit-line-stats";
import { QUIET_LINE } from "./ThreadHead";
import { toolLine, type ToolKind } from "./tool-line";
import { CommandRow, EditStat } from "./CommandRow";
import { useLiveReveal } from "./use-live-reveal";
import { useRevealedText } from "./reveal-text";

type ProcessSection =
  | { type: "thinking"; text: string; live?: boolean; firstIndex: number }
  | {
      type: "tools";
      calls: { item: ProcessItem; index: number }[];
      firstIndex: number;
    };

const PROCESS_PAGE_SIZE = 40;

export type ProcessSearchTarget = { itemIndex: number; requestKey: string };

function groupProcessSections(items: ProcessItem[], offset: number): ProcessSection[] {
  const sections: ProcessSection[] = [];
  items.forEach((item, localIndex) => {
    const index = offset + localIndex;
    // An agent has a row of its own, in sight even when the run is folded.
    if (item.type === "tool" && toolLine(item).kind === "agent") return;
    if (item.type === "thinking") {
      sections.push({ type: "thinking", text: item.text, live: item.live, firstIndex: index });
    } else {
      const last = sections[sections.length - 1];
      const call = { item, index };
      if (last?.type === "tools") last.calls.push(call);
      else sections.push({ type: "tools", calls: [call], firstIndex: index });
    }
  });
  return sections;
}

/** Freeze LogRow's `reduce` on first paint so a later parent render cannot
 * flip it mid-entrance (initial only runs on mount). */
const FrozenStepRow = memo(function FrozenStepRow({
  play,
  item,
  first,
  last,
  index,
  fileOpener,
  workspacePath,
}: {
  play: boolean;
  item: ProcessItem;
  first: boolean;
  last: boolean;
  index: number;
  /** Opens a tool call's target file; null leaves the name plain text. */
  fileOpener?: ChatFileOpener | null;
  workspacePath: string;
}) {
  const reduceRef = useRef(!play);
  const step = {
    label: item.text,
    body: <CommandRow item={item} opener={fileOpener} workspacePath={workspacePath} />,
  };
  return (
    <StepRow
      step={step}
      active={false}
      first={first}
      last={last}
      reduce={reduceRef.current}
    >
      <span data-process-item-index={index} />
    </StepRow>
  );
});

/** Thinking body, on the same left edge as every other text. Plain pre-wrapped text — never markdown-reparsed per
 * delta — but paced by the same reveal as assistant markdown: a provider
 * burst (at 200 tok/s OMP writes ~100 characters every ~144ms) is spread
 * across the frames of its own arrival cadence instead of landing whole. */
export function ThinkingSurface({
  text,
  title,
  live,
  itemIndex,
}: {
  text: string;
  title?: string;
  live?: boolean;
  itemIndex?: number;
}) {
  const controller = useLiveReveal(text, Boolean(live));
  const revealed = useRevealedText(controller, 0, text);
  const body = live ? revealed : text;
  return (
    <div className="flex flex-col gap-1" data-process-item-index={itemIndex}>
      {title && (
        <div className="text-[13.5px] leading-5 text-text-tertiary">{title}</div>
      )}
      <div
        className="whitespace-pre-wrap break-words text-[13.5px] leading-[1.6] text-text-tertiary select-text"
      >
        {body}
      </div>
    </div>
  );
}

type ExpansionProps = { auto: boolean; live: boolean; thinking: boolean; answered: boolean };


/** Pure transition table for the expanded-state machine: given the previous
 *  and current prop snapshot plus the user's override flag, decide the next
 *  expanded/overridden pair. Automation opens a run while it is the latest
 *  one and keeps it open through thinking pauses/resumes; it folds only once
 *  the run is actually over — assistant text appeared after it, or the turn
 *  settled. Thinking settles at every tool boundary, so folding there made a
 *  still-running process disappear mid-turn. A superseded or turn-settled
 *  row folds too, until the user's own click takes over. */
function expansionTransition(
  prev: ExpansionProps,
  next: ExpansionProps,
  expanded: boolean,
  overridden: boolean,
  thinkingAutoCollapse: boolean,
): { expanded: boolean; overridden: boolean } {
  if (next.auto && !prev.auto) {
    // Became the latest row: open it and hand control back to automation.
    return { expanded: true, overridden: false };
  }
  if (next.thinking && !prev.thinking && !overridden && !next.answered) {
    // Thinking resumed inside a still-running run (extended reasoning
    // between tool calls): show it again, unless answer text after this run
    // already marked the run as finished.
    return { expanded: true, overridden };
  }
  if (thinkingAutoCollapse && !overridden) {
    if (!next.auto && prev.auto) {
      // A newer process run took over: this one is no longer the live tail.
      return { expanded: false, overridden };
    }
    // Fold only when the run is actually over: the assistant started writing
    // text after it, or the turn settled. The thinking-settled edge alone is
    // not a boundary — it fires at every tool call.
    if (next.answered || (prev.live && !next.live)) {
      return { expanded: false, overridden };
    }
  }
  if (!next.auto && !next.live) {
    const superseded = prev.auto;
    const turnJustSettled = prev.live;
    if ((superseded || turnJustSettled) && !overridden) {
      return { expanded: false, overridden };
    }
  }
  return { expanded, overridden };
}


/** Expanded-state hook: holds the expanded flag and the user's override,
 *  delegating every prop-change decision to `expansionTransition`. */
function useProcessExpansion(
  autoExpand: boolean,
  turnLive: boolean,
  hasLiveThinking: boolean,
  answered: boolean,
  thinkingAutoCollapse: boolean,
  searchRequest?: string,
  /** The reader wants commands and files in sight: open until a click says
   *  otherwise, whatever the turn does. */
  alwaysOpen = false,
) {
  // Mount in the state the transitions below would have reached: a row that
  // remounts (virtualized scroll, keep-alive eviction, revealed after its turn
  // settled in the background) must not reopen a run that already folded.
  const [expanded, setExpanded] = useState(
    searchRequest !== undefined
      || (autoExpand && !(thinkingAutoCollapse && (answered || !turnLive))),
  );
  // Once the user clicks the header, their choice wins over the auto
  // expand/collapse driven by streaming state.
  const [overridden, setOverridden] = useState(searchRequest !== undefined);
  const [clicked, setClicked] = useState(false);
  // React-blessed adjust-during-render: previous prop values live in state,
  // so a prop change settles in the same commit that observed it — no
  // one-frame paint of the stale expanded value.
  const [prev, setPrev] = useState({ auto: autoExpand, live: turnLive, thinking: hasLiveThinking, answered, searchRequest });
  const next = { auto: autoExpand, live: turnLive, thinking: hasLiveThinking, answered, searchRequest };
  if (
    prev.auto !== next.auto
    || prev.live !== next.live
    || prev.thinking !== next.thinking
    || prev.answered !== next.answered
    || prev.searchRequest !== next.searchRequest
  ) {
    setPrev(next);
    const settled = searchRequest !== undefined && searchRequest !== prev.searchRequest
      ? { expanded: true, overridden: true }
      : expansionTransition(prev, next, expanded, overridden, thinkingAutoCollapse);
    // Setting state to its current value bails out without a re-render, so
    // the no-op transitions are free.
    setOverridden(settled.overridden);
    setExpanded(settled.expanded);
  }
  const shown = expanded || (alwaysOpen && !clicked);
  const toggleExpanded = () => {
    setOverridden(true);
    setClicked(true);
    setExpanded(!shown);
  };
  return { expanded: shown, toggleExpanded };
}

/** Count the first `limit` tool calls the entrance animation has not played for
 *  yet; a bounded scan keeps large processes cheap. */
function countUnseenTools(
  items: ProcessItem[],
  processId: number,
  seenTools: Set<string>,
  limit = 2,
): number {
  let count = 0;
  for (let index = 0; index < items.length && count < limit; index++) {
    if (items[index].type === "tool" && !seenTools.has(toolEntranceKey(processId, index))) {
      count++;
    }
  }
  return count;
}

/** Files named in the summary line before the rest become a count. */
const SUMMARY_FILES = 3;

/** The folded line says what was done, not how many calls it took: the files
 *  changed with their lines, the command (what it is for, when the engine says
 *  it), the files read. Unfolded it only counts, since the rest is below. */
function ProcessSummary({ items, expanded }: { items: ProcessItem[]; expanded: boolean }) {
  const { t } = useTranslation();
  const parts = useMemo(() => {
    const thinking = items.some((item) => item.type === "thinking");
    const calls = items.filter((item) => item.type === "tool" && toolLine(item).kind !== "agent");
    const out: { key: string; node: ReactNode }[] = [];
    if (thinking) out.push({ key: "thinking", node: t("chat.thinkingProcess") });
    if (expanded) {
      if (calls.length > 0) out.push({ key: "calls", node: t("chat.toolCalls", { count: calls.length }) });
      return out;
    }
    const of = (kind: ToolKind) => calls.filter((item) => toolLine(item).kind === kind);
    const files = new Map<string, EditLineStat>();
    for (const item of of("edit")) {
      const name = item.path?.split(/[\\/]/).pop() || item.text;
      const stat = toolLine(item).stat;
      const sum = files.get(name) ?? { additions: 0, deletions: 0 };
      files.set(name, {
        additions: sum.additions + (stat?.additions ?? 0),
        deletions: sum.deletions + (stat?.deletions ?? 0),
      });
    }
    for (const [name, stat] of [...files].slice(0, SUMMARY_FILES)) {
      out.push({ key: `f-${name}`, node: <span className="inline-flex gap-1.5">{name}<EditStat stat={stat} /></span> });
    }
    if (files.size > SUMMARY_FILES) {
      out.push({ key: "files", node: t("chat.thread.moreFiles", { count: files.size - SUMMARY_FILES }) });
    }
    const shell = of("shell");
    if (shell.length === 1) {
      const line = toolLine(shell[0]);
      out.push({ key: "shell", node: line.note ?? <span className="font-mono text-[13px]">{line.text || line.verb}</span> });
    } else if (shell.length > 1) {
      out.push({ key: "shell", node: t("chat.toolCalls", { count: shell.length }) });
    }
    const reads = of("read");
    const read = reads.length === 1 && reads[0].path?.split(/[\\/]/).pop();
    if (read) out.push({ key: "read", node: t("chat.thread.read", { name: read }) });
    else if (reads.length > 0) out.push({ key: "read", node: t("chat.thread.reads", { count: reads.length }) });
    const searches = of("search").length;
    if (searches > 0) out.push({ key: "search", node: t("chat.thread.searches", { count: searches }) });
    const pages = of("web").length;
    if (pages > 0) out.push({ key: "web", node: t("chat.thread.pages", { count: pages }) });
    const others = of("other");
    if (others.length === 1) out.push({ key: "other", node: others[0].text });
    else if (others.length > 1) out.push({ key: "other", node: t("chat.thread.tools", { count: others.length }) });
    return out;
  }, [items, expanded, t]);
  return (
    <span className="min-w-0 truncate">
      {parts.map(({ key, node }, i) => <span key={key}>{i > 0 && " · "}{node}</span>)}
    </span>
  );
}

/** Expanded body: thinking runs as railed sections, tool sub-runs as tree
 * rows with file/type chips and a one-time blur-in per new tool call. */
function ProcessDisclosureBody({
  items,
  expanded,
  reduceMotion,
  singleThinking,
  processId,
  seenTools,
  searchTarget,
  fileOpener,
  workspacePath,
}: {
  items: ProcessItem[];
  expanded: boolean;
  reduceMotion: boolean;
  singleThinking: boolean;
  processId: number;
  seenTools: Set<string>;
  searchTarget?: ProcessSearchTarget;
  fileOpener?: ChatFileOpener | null;
  workspacePath: string;
}) {
  const { t } = useTranslation();
  const bodyRef = useRef<HTMLDivElement>(null);
  const [selectedPage, setSelectedPage] = useState<number | null>(() => searchTarget ? Math.floor(searchTarget.itemIndex / PROCESS_PAGE_SIZE) : null);
  const [handledSearch, setHandledSearch] = useState(searchTarget?.requestKey);
  if (handledSearch !== searchTarget?.requestKey) {
    setHandledSearch(searchTarget?.requestKey);
    if (searchTarget) setSelectedPage(Math.floor(searchTarget.itemIndex / PROCESS_PAGE_SIZE));
  }
  const lastPage = Math.max(0, Math.ceil(items.length / PROCESS_PAGE_SIZE) - 1);
  const page = Math.min(selectedPage ?? lastPage, lastPage);
  const start = page * PROCESS_PAGE_SIZE;
  const end = Math.min(start + PROCESS_PAGE_SIZE, items.length);
  const sections = useMemo(
    () => groupProcessSections(items.slice(start, end), start),
    [items, start, end],
  );
  const searchItemIndex = searchTarget?.itemIndex ?? null;
  const searchRequestKey = searchTarget?.requestKey;
  useEffect(() => {
    if (!expanded || searchItemIndex === null || Math.floor(searchItemIndex / PROCESS_PAGE_SIZE) !== page) return;
    const frame = requestAnimationFrame(() => {
      const marker = bodyRef.current?.querySelector<HTMLElement>(`[data-process-item-index="${searchItemIndex}"]`);
      const target = marker?.closest("li") ?? marker;
      target?.scrollIntoView?.({ block: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [expanded, searchItemIndex, searchRequestKey, page]);
  return (
    <div ref={bodyRef} className="mt-1 flex flex-col gap-2">
      {lastPage > 0 && (
        <nav aria-label={t("chat.processHistoryPages")} className="flex flex-wrap items-center gap-1">
          <Button variant="ghost" size="xs" disabled={page === 0} onClick={() => setSelectedPage(page - 1)}>
            {t("chat.processPreviousPage")}
          </Button>
          <span className="text-caption-1-regular text-text-tertiary" aria-live="off">
            {t("chat.processPageRange", { start: start + 1, end, total: items.length })}
          </span>
          <Button variant="ghost" size="xs" disabled={page === lastPage} onClick={() => setSelectedPage(page + 1 === lastPage ? null : page + 1)}>
            {t("chat.processNextPage")}
          </Button>
          <Button variant="ghost" size="xs" disabled={selectedPage === null} onClick={() => setSelectedPage(null)}>
            {t("chat.processLatestPage")}
          </Button>
        </nav>
      )}
      {sections.map((section) =>
        section.type === "thinking" ? (
          <ThinkingSurface key={section.firstIndex} text={section.text} title={singleThinking || !sections.some((other) => other.type === "tools") ? undefined : t("chat.thinkingProcess")} live={section.live} itemIndex={section.firstIndex} />
        ) : (
          <ul key={section.firstIndex} className="flex flex-col">
            {section.calls.map((call, j) => {
              const play =
                expanded &&
                !reduceMotion &&
                !seenTools.has(toolEntranceKey(processId, call.index));
              return (
                <FrozenStepRow
                  key={call.index}
                  index={call.index}
                  play={play}
                  item={call.item}
                  first={j === 0}
                  last={j === section.calls.length - 1}
                  fileOpener={fileOpener}
                  workspacePath={workspacePath}
                />
              );
            })}
          </ul>
        ),
      )}
    </div>
  );
}

const PROCESS_COLLAPSE_MS = 300;

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined"
    && typeof window.matchMedia === "function"
    && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** A run of middle steps (thinking + tool calls) between chat bubbles: one
 * collapsed summary line ("Thought N times, M tool calls >").
 * Expanding shows every step in order — thinking as railed sections, tool
 * sub-runs as tree rows. Height clips via grid-rows (no scaleY/opacity — those
 * leave a compositor ghost over the next bubble). Historical bodies unmount
 * after the close animation so the virtualizer does not keep every SVG tree. */

export const ProcessDisclosure = memo(function ProcessDisclosure({
  items,
  autoExpand = false,
  turnLive = false,
  answered = false,
  thinkingAutoCollapse = true,
  processId,
  seenTools,
  searchTarget,
  workspacePath = "",
}: {
  items: ProcessItem[];
  autoExpand?: boolean;
  /** True while the turn is still streaming. A run folds when assistant text
   *  starts after it or, with no answer text, when this goes false. */
  turnLive?: boolean;
  /** True once assistant text exists after this process run in the same turn.
   *  That — not a thinking-settled edge at a tool boundary — is when the run
   *  may fold. */
  answered?: boolean;
  /** True (default): fold a process run, including tools only, once answer
   *  text follows it or the turn settles. False (Settings → General → Behavior): keep the
   *  run expanded; the user can still fold it by hand. */
  thinkingAutoCollapse?: boolean;
  processId: number;
  seenTools: Set<string>;
  searchTarget?: ProcessSearchTarget;
  /** Session workspace root, anchoring relative tool paths for the
   *  click-to-open chips. Empty keeps the chips inert. */
  workspacePath?: string;
}) {
  const fileOpener = useChatFileOpener(workspacePath);
  const { toolRows } = useUiPrefs();
  const hasLiveThinking = items.some((item) => item.type === "thinking" && item.live);
  const { expanded, toggleExpanded } = useProcessExpansion(
    autoExpand,
    turnLive,
    hasLiveThinking,
    answered,
    thinkingAutoCollapse,
    searchTarget?.requestKey,
    toolRows === "open" && items.some((item) => item.type !== "thinking"),
  );
  const reduceMotion = useReducedMotion() ?? false;
  const largeProcess = items.length > PROCESS_PAGE_SIZE;
  const unseenToolCount = largeProcess
    ? 0
    : countUnseenTools(items, processId, seenTools);
  const skipProcessAnimation = reduceMotion || largeProcess || unseenToolCount > 1;
  // Mark after paint, not at animation complete: a virtualizer remount
  // mid-entrance must skip the replay. New keys still play on this first
  // paint because the set is read before this effect runs.
  useLayoutEffect(() => {
    markToolKeys(seenTools, processId, items);
  }, [items, processId, seenTools]);
  // A lone thinking block is titled by the header itself: the expanded body
  // drops the inner repeat.
  const singleThinking = items.length === 1 && items[0].type === "thinking";
  const agents = useMemo(
    () => items.filter((item) => item.type === "tool" && toolLine(item).kind === "agent"),
    [items],
  );
  // With every command in sight the line that counts them has nothing to add.
  const showHeader = agents.length < items.length
    && !(toolRows === "open" && expanded && !items.some((item) => item.type === "thinking"));
  // A folded row does not keep live thinking mounted (or revealing) behind
  // the clipped grid: expanding is the user's explicit request, and a fresh
  // mount publishes everything already received.
  const showBody = expanded;
  const [bodyMounted, setBodyMounted] = useState(showBody);
  useLayoutEffect(() => {
    if (showBody) {
      setBodyMounted(true);
      return;
    }
    if (skipProcessAnimation || prefersReducedMotion()) {
      setBodyMounted(false);
      return;
    }
    const timeout = window.setTimeout(() => setBodyMounted(false), PROCESS_COLLAPSE_MS);
    return () => window.clearTimeout(timeout);
  }, [showBody, skipProcessAnimation]);
  return (
    <div className="flex flex-col">
      {showHeader && (
        <PlainButton
          aria-expanded={expanded}
          onClick={toggleExpanded}
          className={cx(QUIET_LINE, "flex max-w-full cursor-pointer items-center gap-1 self-start text-left")}
        >
          <ProcessSummary items={items} expanded={expanded} />
          <ChevronRight
            className={cx("size-3.5 shrink-0 transition-transform duration-200", expanded && "rotate-90")}
            aria-hidden
          />
        </PlainButton>
      )}
      {/* Height-only clip, not AnimatePresence / scaleY: a presence context
          with initial={false} silently cancels each StepRow's blur-in, and
          scaleY+opacity leaves a compositor ghost over the next bubble. */}
      <div
        aria-hidden={!expanded}
        className={cx(
          "grid",
          !skipProcessAnimation && "transition-[grid-template-rows] duration-300 ease-out motion-reduce:transition-none",
          expanded ? "grid-rows-[1fr]" : "grid-rows-[0fr]",
        )}
      >
        <div className="min-h-0 overflow-hidden">
          {bodyMounted ? (
            <ProcessDisclosureBody
              key={processId}
              items={items}
              expanded={expanded}
              reduceMotion={skipProcessAnimation}
              singleThinking={singleThinking}
              processId={processId}
              seenTools={seenTools}
              searchTarget={searchTarget}
              fileOpener={fileOpener}
              workspacePath={workspacePath}
            />
          ) : null}
        </div>
      </div>
      {agents.length > 0 && <AgentRows items={agents} live={turnLive} />}
    </div>
  );
});
