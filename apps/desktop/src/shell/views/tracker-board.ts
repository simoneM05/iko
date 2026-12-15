import type { GithubIssue } from "@thock/ipc/ipc";

export const BOARD_COLUMNS = ["todo", "doing", "done"] as const;
export type BoardColumn = (typeof BOARD_COLUMNS)[number];

const DOING_LABEL = /^(status: ?)?(in[ -]progress|in corso|wip|doing)$/i;

/** GitHub issues have no "in progress" state, and a Projects board cannot be
 *  read without signing in: an open issue counts as in progress once someone
 *  is assigned or it carries an "in progress" label. */
export function columnOf(issue: GithubIssue): BoardColumn {
  if (issue.closed) return "done";
  return issue.assignees.length > 0 || issue.labels.some((l) => DOING_LABEL.test(l.name.trim())) ? "doing" : "todo";
}

/** Every issue lands in exactly one column, in the order received. An issue
 *  closed between the open and closed requests arrives twice: the later copy
 *  (closed) wins. */
export function boardOf(issues: GithubIssue[]): Record<BoardColumn, GithubIssue[]> {
  const board: Record<BoardColumn, GithubIssue[]> = { todo: [], doing: [], done: [] };
  for (const issue of new Map(issues.map((i) => [i.number, i])).values()) board[columnOf(issue)].push(issue);
  return board;
}
