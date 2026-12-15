import type { GithubIssue } from "@thock/ipc/ipc";

/** A plain open issue for tests, with what the test cares about on top. */
export const issue = (number: number, over: Partial<GithubIssue> = {}): GithubIssue => ({
  number,
  title: `Issue ${number}`,
  url: `https://github.com/o/r/issues/${number}`,
  closed: false,
  labels: [],
  assignees: [],
  comments: 0,
  updatedAt: "2026-12-14T10:00:00Z",
  parent: null,
  blockedBy: [],
  subTotal: 0,
  subDone: 0,
  issueType: null,
  createdAt: "2026-12-01T10:00:00Z",
  ...over,
});
export const labels = (...names: string[]) => ({ labels: names.map((name) => ({ name, color: "" })) });
