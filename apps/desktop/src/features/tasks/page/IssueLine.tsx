import type { TaskIssue } from "@thock/ipc/tasks";
import { folderName, useProjects } from "@thock/settings/features/settings/project-look";

/** The project of the linked issue and its number. */
export function IssueLine({ issue }: { issue: TaskIssue }) {
  const project = useProjects().projectAt(issue.workspacePath);
  return (
    <span className="flex min-w-0 items-center gap-2 text-[13px] leading-[18px] text-panel-dim">
      <span className="truncate">{project?.name ?? folderName(issue.workspacePath)}</span>
      <span className="k-tnum shrink-0">#{issue.number}</span>
    </span>
  );
}
