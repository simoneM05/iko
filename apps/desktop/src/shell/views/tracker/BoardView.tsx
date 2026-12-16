import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { GithubIssue } from "@thock/ipc/ipc";
import { cn } from "@thock/ui/shadcn/utils";
import { GroupHeading } from "./GroupHeading";
import { areaOf, groupIssues, STATUSES, statusOf, type Status } from "./kind";
import type { ViewProps } from "./ListView";
import { KindTag, People, StatusTag } from "./parts";

/** Title first, then one line of facts. The column says the status. */
function IssueCard({ issue, onOpen }: { issue: GithubIssue; onOpen: (n: number) => void }) {
  const area = areaOf(issue);
  return (
    <li data-issue={issue.number} className="relative flex flex-col gap-1.5 rounded-lg border bg-card px-3 py-2 transition-colors duration-100 hover:border-foreground/25">
      <PlainButton
        aria-label={`#${issue.number} ${issue.title}`}
        onClick={() => onOpen(issue.number)}
        className={cn(
          "line-clamp-2 cursor-pointer text-left text-sm leading-snug font-medium outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:ring-0 focus-visible:after:ring-2 focus-visible:after:ring-ring",
          issue.closed && "font-normal text-muted-foreground",
        )}
      >
        {issue.title}
      </PlainButton>
      <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
        <span className="shrink-0 tabular-nums">#{issue.number}</span>
        <KindTag issue={issue} className="shrink-0" />
        {area && <span className="min-w-0 truncate">{area}</span>}
        <People logins={issue.assignees} className="ml-auto max-w-[45%]" />
      </div>
    </li>
  );
}

const ORDER: Status[] = ["ready", "doing", "blocked", "done"];

/** Board: one column per status; grouped, each group is a lane. */
export function BoardView({ issues, index, groupBy, onOpen }: ViewProps) {
  const { t } = useTranslation();
  // Grouping by status is what the columns already do.
  const by = groupBy === "status" ? "none" : groupBy;
  const lanes = useMemo(
    () =>
      groupIssues(issues, by, index).map((group) => {
        const columns = Object.fromEntries(STATUSES.map((s) => [s, [] as GithubIssue[]])) as Record<Status, GithubIssue[]>;
        for (const issue of group.issues) columns[statusOf(issue, index)].push(issue);
        return { ...group, columns };
      }),
    [issues, by, index],
  );
  const shown = ORDER.filter((s) => s !== "done" || issues.some((i) => i.closed));
  return (
    <div className="@container flex flex-col gap-5">
      {lanes.map((lane) => (
        <section key={lane.key} className="flex flex-col gap-2">
          {by !== "none" && <GroupHeading facet={by} value={lane.key} count={lane.issues.length} />}
          <div className={cn("grid grid-cols-1 items-start gap-3", shown.length === 4 ? "@xl:grid-cols-2 @4xl:grid-cols-4" : "@2xl:grid-cols-3")}>
            {shown.map((status) => (
              <div key={status} className="flex min-w-0 flex-col gap-1.5 rounded-xl bg-muted/50 p-1.5">
                <h3 className="flex items-center justify-between px-1.5 py-1 text-xs font-medium">
                  <StatusTag status={status} />
                  <span className="text-muted-foreground tabular-nums">{lane.columns[status].length}</span>
                </h3>
                {lane.columns[status].length === 0 ? (
                  <p className="px-1.5 pb-2 text-xs text-muted-foreground">{t("views.tracker.columnEmpty")}</p>
                ) : (
                  <ul role="list" className="flex flex-col gap-1.5">
                    {lane.columns[status].map((issue) => (
                      <IssueCard key={issue.number} issue={issue} onOpen={onOpen} />
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
