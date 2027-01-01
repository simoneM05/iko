import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { useMemo, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import MessageSquare from "@thock/ui/icons/message-square";
import type { GithubIssue } from "@thock/ipc/ipc";
import { cn } from "@thock/ui/shadcn/utils";
import { customType, kindOf, STATUSES, statusOf, type Status } from "./kind";
import { openBlockers, type IssueIndex } from "./map";
import { KindGlyph, People, StatusIcon } from "./parts";
import { useCardDrag } from "./use-card-drag";

const CARD: Record<"open" | "done", string> = {
  open: "bg-panel-card hover:bg-[color-mix(in_oklab,var(--k-panel-card),var(--k-fg-1)_4%)]",
  done: "bg-[color-mix(in_oklab,var(--k-panel-card),var(--k-panel-well))] hover:bg-panel-card",
};

/** What a blocked card waits for: a click opens it. */
function WaitsStrip({ blockers, index, onOpen }: { blockers: number[]; index: IssueIndex; onOpen: (n: number) => void }) {
  const { t } = useTranslation();
  const first = index.byNumber.get(blockers[0]);
  if (!first) return null;
  const status = statusOf(first, index);
  return (
    <PlainButton
      aria-label={t("views.tracker.waitsStripLabel", { number: first.number, title: first.title, status: t(`views.tracker.status.${status}`) })}
      onClick={() => onOpen(first.number)}
      className="relative z-1 flex h-[34px] w-full min-w-0 cursor-pointer items-center gap-2 rounded-lg bg-black/5 px-2.5 text-left text-[13px] text-fg-2 outline-none hover:text-fg-1 focus-visible:ring-2 focus-visible:ring-ring dark:bg-black/20"
    >
      <StatusIcon status={status} className="size-[13px]" />
      <span className="truncate">{t("views.tracker.waitsStrip", { title: first.title })}</span>
      {blockers.length > 1 && <span className="ml-auto shrink-0 text-panel-dim tabular-nums">+{blockers.length - 1}</span>}
    </PlainButton>
  );
}

function IssueCard(props: { issue: GithubIssue; status: Status; index: IssueIndex; faded: boolean; onOpen: (n: number) => void }) {
  const { t } = useTranslation();
  const { issue, status, index, onOpen } = props;
  const kind = kindOf(issue);
  const kindName = customType(issue) ?? (kind === "other" ? null : t(`views.tracker.kind.${kind}`));
  return (
    <li
      data-issue={issue.number}
      className={cn(
        "relative flex flex-col gap-[7px] rounded-[11px] px-3 py-[11px] transition-colors duration-100 motion-reduce:transition-none",
        CARD[issue.closed ? "done" : "open"],
        props.faded && "opacity-40",
      )}
    >
      <PlainButton
        aria-label={`#${issue.number} ${issue.title}`}
        onClick={() => onOpen(issue.number)}
        className="flex cursor-pointer items-start gap-2 text-left outline-none after:absolute after:inset-0 after:rounded-[11px] focus-visible:ring-0 focus-visible:after:ring-2 focus-visible:after:ring-ring"
      >
        <KindGlyph kind={kind} className={cn("mt-1", issue.closed && "opacity-60")} />
        <span
          className={cn(
            "line-clamp-3 min-w-0 text-[14px] leading-[21px] [overflow-wrap:anywhere]",
            issue.closed ? "text-panel-dim" : cn("font-medium", status === "blocked" ? "text-fg-2" : "text-fg-1"),
          )}
        >
          {issue.title}
        </span>
      </PlainButton>
      <div className="flex min-h-5 min-w-0 items-center gap-2.5 pl-[21px] text-[13px] text-panel-dim">
        {kindName && <span className="sr-only">{kindName}</span>}
        <span className="shrink-0 tabular-nums">#{issue.number}</span>
        {issue.comments > 0 && (
          <span className="flex shrink-0 items-center gap-1 tabular-nums">
            <MessageSquare aria-hidden className="size-[13px]" />
            <span aria-hidden>{issue.comments}</span>
            <span className="sr-only">{t("views.tracker.commentsTitle", { count: issue.comments })}</span>
          </span>
        )}
        <People logins={issue.assignees} faceOnly className="ml-auto" />
      </div>
      {status === "blocked" && <WaitsStrip blockers={openBlockers(issue, index)} index={index} onOpen={onOpen} />}
    </li>
  );
}

/** One column per status, side by side and each scrolling alone; two by two
 *  or stacked, and scrolling together, where there is no room. */
export function BoardView(props: {
  issues: GithubIssue[];
  index: IssueIndex;
  hidden: Status[];
  onOpen: (n: number) => void;
  /** Closes or reopens by dragging; absent when nothing can be written. */
  onState?: (issue: GithubIssue, closed: boolean) => void;
}) {
  const { t } = useTranslation();
  const { issues, index, hidden, onOpen, onState } = props;
  const columns = useMemo(() => {
    const out: Record<Status, GithubIssue[]> = { ready: [], doing: [], blocked: [], done: [] };
    for (const issue of issues) out[statusOf(issue, index)].push(issue);
    return out;
  }, [issues, index]);
  const shown = STATUSES.filter((s) => !hidden.includes(s));
  const { drag, onPointerDown } = useCardDrag({
    enabled: !!onState,
    // An open card can only be closed; a closed one goes back where its
    // people, labels and blockers put it.
    target: (number) => {
      const issue = index.byNumber.get(number);
      if (!issue) return null;
      const to = issue.closed ? statusOf({ ...issue, closed: false }, index) : "done";
      return shown.includes(to) ? to : null;
    },
    onDrop: (number) => {
      const issue = index.byNumber.get(number);
      if (issue) onState?.(issue, !issue.closed);
    },
  });
  return (
    <div className="@container flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto @4xl:overflow-hidden">
        <div
          onPointerDown={onPointerDown}
          style={{ "--cols": shown.length, "--cols-mid": Math.min(shown.length, 2) } as CSSProperties}
          className="grid grid-cols-1 gap-2.5 @xl:grid-cols-[repeat(var(--cols-mid),minmax(0,1fr))] @4xl:h-full @4xl:grid-cols-[repeat(var(--cols),minmax(0,1fr))] @4xl:grid-rows-[minmax(0,1fr)]"
        >
          {shown.map((status) => (
            <section
              key={status}
              data-column={status}
              aria-labelledby={`tracker-column-${status}`}
              className={cn(
                "min-w-0 rounded-[14px] bg-panel-well px-1.5 pb-1.5 @4xl:overflow-y-auto",
                drag?.to === status && "ring-1 ring-inset",
                drag?.to === status && (drag.over ? "ring-ring" : "ring-ring/40"),
              )}
            >
              <h2 id={`tracker-column-${status}`} className="sticky top-0 z-2 flex items-center gap-2 bg-inherit px-2.5 pt-2.5 pb-2 text-[13px] leading-5 font-medium text-fg-2">
                {t(`views.tracker.status.${status}`)}
                <span className="font-normal text-panel-dim tabular-nums">{columns[status].length}</span>
              </h2>
              {columns[status].length === 0 ? (
                <p className="px-2.5 pb-2 text-[13px] text-panel-dim">{t("views.tracker.columnEmpty")}</p>
              ) : (
                <ul role="list" className="flex flex-col gap-1.5">
                  {columns[status].map((issue) => (
                    <IssueCard key={issue.number} issue={issue} status={status} index={index} faded={drag?.number === issue.number} onOpen={onOpen} />
                  ))}
                </ul>
              )}
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
