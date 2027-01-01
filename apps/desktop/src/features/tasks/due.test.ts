// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { Task } from "@thock/ipc/tasks";
import { groupTasks, localDay, nextHour, parseTime, whenText } from "./due";

const task = (id: number, over: Partial<Task> = {}): Task =>
  ({ id, text: `t${id}`, notes: "", dueDay: null, dueTime: null, remindBefore: null, issue: null, createdAt: 0, doneAt: null, notifiedAt: null, ...over });
const now = new Date(2026, 11, 31, 23, 30);
const words = { today: "Today", tomorrow: "Tomorrow" };

describe("task days", () => {
  it("crosses the year with the calendar", () => {
    expect(localDay(now, 1)).toBe("2027-01-01");
    expect(nextHour(now)).toEqual({ day: "2027-01-01", time: "00:00" });
  });

  it("reads times as people write them", () => {
    for (const [text, time] of [["9", "09:00"], ["930", "09:30"], ["9:30", "09:30"], ["9.30", "09:30"], [" 23:59 ", "23:59"], ["", ""]])
      expect(parseTime(text!)).toBe(time);
    for (const text of ["24", "9:60", "9:3", "nine", "12345"]) expect(parseTime(text)).toBeNull();
  });

  it("puts every task in exactly one group, in the order given", () => {
    const groups = groupTasks([
      task(1, { dueDay: "2026-12-30" }),
      task(2, { dueDay: "2026-12-31", dueTime: "23:29" }),
      task(3, { dueDay: "2026-12-31", dueTime: "23:30" }),
      task(4, { dueDay: "2026-12-31" }),
      task(5, { dueDay: "2027-01-01" }),
      task(6),
      task(7, { dueDay: "2026-01-01", doneAt: 1 }),
    ], now);
    expect(Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, v.map((t) => t.id)]))).toEqual({
      overdue: [1, 2], today: [3, 4], upcoming: [5], noDay: [6], done: [7],
    });
  });

  it("names near days and dates the others", () => {
    expect(whenText({ dueDay: "2026-12-31", dueTime: "09:00" }, now, "en", words)).toBe("Today 09:00");
    expect(whenText({ dueDay: "2027-01-01", dueTime: null }, now, "en", words)).toBe("Tomorrow");
    expect(whenText({ dueDay: "2027-02-03", dueTime: null }, now, "en", words)).toBe("Feb 3, 2027");
    expect(whenText({ dueDay: null, dueTime: null }, now, "en", words)).toBe("");
  });
});
