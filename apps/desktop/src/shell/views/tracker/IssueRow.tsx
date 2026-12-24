import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { useTranslation } from "react-i18next";
import ListTree from "lucide-react/dist/esm/icons/list-tree";
import MessageSquare from "lucide-react/dist/esm/icons/message-square";
import type { GithubIssue } from "@thock/ipc/ipc";
import { cn } from "@thock/ui/shadcn/utils";
import { areaOf, statusOf } from "./kind";
import { openBlockers, type IssueIndex } from "./map";
import { IssueRef, KindTag, People, StatusTag } from "./parts";

/**
 * One issue on one line: number and title first, what it waits on in words,
 * then the facts in fixed columns. When narrow the facts leave from the least
 * important one. The title is the button; its hit area is the whole line.
 */
export function IssueRow(props: {
  issue: GithubIssue;
  index: IssueIndex;
  /** Off where the group heading already says it. */
  showStatus: boolean;
  onOpen: (n: number) => void;
}) {
  const { t, i18n } = useTranslation();
  const { issue, index } = props;
  const area = areaOf(issue);
  const waits = openBlockers(issue, index);
  return (
    <li data-issue={issue.number} className="relative flex min-h-9 items-center gap-3 px-3 py-1 text-xs text-muted-foreground transition-colors duration-100 hover:bg-accent/50 has-[>div>button:focus-visible]:bg-accent/50">
      {props.showStatus && <StatusTag status={statusOf(issue, index)} className="w-[88px] shrink-0" />}
      <span className="w-9 shrink-0 tabular-nums">#{issue.number}</span>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3">
        <PlainButton
          aria-label={`#${issue.number} ${issue.title}`}
          onClick={() => props.onOpen(issue.number)}
          className={cn(
            "max-w-full min-w-0 cursor-pointer truncate text-left text-sm font-medium text-foreground outline-none after:absolute after:inset-0 focus-visible:underline focus-visible:ring-0",
            issue.closed && "font-normal text-muted-foreground",
          )}
        >
          {issue.title}
        </PlainButton>
        {issue.subTotal > 0 && (
          <span className="inline-flex shrink-0 items-center gap-1 tabular-nums">
            <ListTree aria-hidden className="size-3.5" />
            {t("views.tracker.subShort", { done: issue.subDone, total: issue.subTotal })}
          </span>
        )}
        {waits.length > 0 && (
          // On the right, so titles stay a clean column; wraps under the title when narrow.
          <span className="ml-auto inline-flex shrink-0 items-center">
            {t("views.tracker.waitsOn")}
            {waits.slice(0, 3).map((n) => (
              <IssueRef key={n} number={n} issue={index.byNumber.get(n)} onOpen={props.onOpen} />
            ))}
            {waits.length > 3 && <span>+{waits.length - 3}</span>}
          </span>
        )}
      </div>
      <span className="hidden w-8 shrink-0 items-center gap-1 tabular-nums @3xl:flex">
        {issue.comments > 0 && (
          <>
            <MessageSquare aria-hidden className="size-3.5" />
            <span aria-hidden>{issue.comments}</span>
            <span className="sr-only">{t("views.tracker.commentsTitle", { count: issue.comments })}</span>
          </>
        )}
      </span>
      <span className="hidden w-28 shrink-0 @xl:flex">
        <KindTag issue={issue} />
      </span>
      <span className="hidden w-36 shrink-0 truncate @4xl:block">{area}</span>
      <span className="hidden w-28 shrink-0 @2xl:flex">
        <People logins={issue.assignees} />
      </span>
      <time className="hidden w-12 shrink-0 text-right tabular-nums @5xl:block" dateTime={issue.updatedAt} title={t("views.tracker.table.updated")}>
        {issue.updatedAt && new Date(issue.updatedAt).toLocaleDateString(i18n.language, { day: "numeric", month: "short" })}
      </time>
    </li>
  );
}
