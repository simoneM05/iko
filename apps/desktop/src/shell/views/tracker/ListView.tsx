import { useMemo } from "react";
import type { GithubIssue } from "@thock/ipc/ipc";
import { GroupHeading } from "./GroupHeading";
import { IssueRow } from "./IssueRow";
import { groupIssues, type GroupBy } from "./kind";
import type { IssueIndex } from "./map";
import { Section } from "./Section";

export interface ViewProps {
  issues: GithubIssue[];
  index: IssueIndex;
  groupBy: GroupBy;
  onOpen: (n: number) => void;
}

/** List: one line per issue, a fold per group, latest updated first. */
export function ListView({ issues, index, groupBy, onOpen }: ViewProps) {
  const groups = useMemo(
    () => groupIssues([...issues].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)), groupBy, index),
    [issues, groupBy, index],
  );
  return (
    <div className="@container flex flex-col gap-3">
      {groups.map((group) => {
        const rows = (
          <ul role="list" className="divide-y divide-border/60">
            {group.issues.map((issue) => (
              <IssueRow key={issue.number} issue={issue} index={index} showStatus={groupBy !== "status"} onOpen={onOpen} />
            ))}
          </ul>
        );
        return groupBy === "none" ? (
          <div key="all" className="overflow-hidden rounded-lg border bg-card/60">
            {rows}
          </div>
        ) : (
          <Section key={`${groupBy}:${group.key}`} heading={<GroupHeading facet={groupBy} value={group.key} count={group.issues.length} />}>
            {rows}
          </Section>
        );
      })}
    </div>
  );
}
