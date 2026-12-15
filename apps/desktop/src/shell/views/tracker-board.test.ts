import { describe, expect, it } from "vitest";
import type { GithubIssue } from "@thock/ipc/ipc";
import { boardOf, columnOf } from "./tracker-board";

const issue = (number: number, over: Partial<GithubIssue> = {}): GithubIssue => ({
  number, title: `Issue ${number}`, url: "", closed: false, labels: [], assignees: [], comments: 0, updatedAt: "", ...over,
});
const label = (name: string) => ({ labels: [{ name, color: "" }] });

describe("tracker board", () => {
  it("puts an untouched open issue in todo", () => {
    expect(columnOf(issue(1, label("enhancement")))).toBe("todo");
  });
  it("puts an assigned or labelled open issue in doing", () => {
    expect(columnOf(issue(1, { assignees: ["me"] }))).toBe("doing");
    for (const name of ["in progress", "In-Progress", "in corso", "WIP", "status: in progress"]) {
      expect(columnOf(issue(1, label(name)))).toBe("doing");
    }
    expect(columnOf(issue(1, label("not in progress")))).toBe("todo");
  });
  it("puts a closed issue in done even when assigned", () => {
    expect(columnOf(issue(1, { closed: true, assignees: ["me"] }))).toBe("done");
  });
  it("keeps order and shows an issue received twice once, as closed", () => {
    const board = boardOf([issue(3), issue(1), issue(2), issue(1, { closed: true })]);
    expect(board.todo.map((i) => i.number)).toEqual([3, 2]);
    expect(board.done.map((i) => i.number)).toEqual([1]);
    expect(board.doing).toEqual([]);
  });
});
