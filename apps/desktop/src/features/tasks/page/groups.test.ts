// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { Task } from "@thock/ipc/tasks";
import { firstLine, hourChoices, moveTo, pageGroups, placeOf, rowWhen, withDate, withReminder, withTime } from "./groups";

/** A Thursday. */
const now = new Date(2026, 11, 31, 10, 5);
const task = (id: number, over: Partial<Task> = {}): Task =>
  ({ id, text: `t${id}`, notes: "", dueDay: null, dueTime: null, remindBefore: null, issue: null, createdAt: 0, doneAt: null, notifiedAt: null, ...over });
const when = (over: Partial<Task>) => rowWhen(task(1, over), now, "en", "From yesterday");

describe("groups of the Tasks page", () => {
  it("keeps overdue tasks in Today, across the end of the year, in the order given", () => {
    const groups = pageGroups(
      [
        task(1, { dueDay: "2026-12-30" }),
        task(2, { dueDay: "2026-12-31", dueTime: "09:00" }),
        task(3, { dueDay: "2026-12-31" }),
        task(4, { dueDay: "2027-01-01" }),
        task(5, { dueDay: "2027-01-02" }),
        task(6),
        task(7, { dueDay: "2026-12-31", doneAt: 1 }),
      ],
      now,
    );
    const ids = Object.fromEntries(Object.entries(groups).map(([name, tasks]) => [name, tasks.map((t) => t.id)]));
    expect(ids).toEqual({ today: [1, 2, 3], tomorrow: [4], later: [5, 6], done: [7] });
  });

  it("says only what the group does not", () => {
    expect(when({ dueDay: "2026-12-30", dueTime: "09:00" })).toBe("From yesterday");
    expect(when({ dueDay: "2026-12-28" })).toContain("28");
    expect(when({ dueDay: "2026-12-31", dueTime: "09:00" })).toBe("09:00");
    expect(when({ dueDay: "2027-01-01" })).toBe("");
    expect(when({ dueDay: "2027-01-07", dueTime: "09:30" })).toMatch(/7.*, 09:30$/);
    expect(when({})).toBe("");
    expect(when({ dueDay: "2026-12-31", dueTime: "09:00", doneAt: 1 })).toBe("");
  });

  it("changes nothing but the day between Today and Tomorrow", () => {
    const plan = { dueDay: "2026-12-31", dueTime: "15:00", remindBefore: 10 } as const;
    const tomorrow = moveTo(plan, "tomorrow", now);
    expect(tomorrow).toEqual({ ...plan, dueDay: "2027-01-01" });
    expect(moveTo(tomorrow, "today", now)).toEqual(plan);
  });

  it("clears hour and reminder in Later", () => {
    expect(moveTo({ dueDay: "2026-12-31", dueTime: "15:00", remindBefore: 10 }, "later", now)).toEqual({ dueDay: null, dueTime: null, remindBefore: null });
  });

  it("drops only a reminder that could no longer call", () => {
    const at = (dueTime: string) => ({ dueDay: "2027-01-01", dueTime, remindBefore: 10 }) as const;
    expect(moveTo(at("10:14"), "today", now)).toEqual({ dueDay: "2026-12-31", dueTime: "10:14", remindBefore: null });
    // The running minute still calls.
    expect(moveTo(at("10:15"), "today", now).remindBefore).toBe(10);
  });

  it("keeps the hour with a date, and gives an overdue task its hour today", () => {
    const plan = { dueDay: "2027-01-07", dueTime: "09:00", remindBefore: 0 } as const;
    expect(withDate(plan, "2027-01-08", now)).toEqual({ ...plan, dueDay: "2027-01-08" });
    expect(withDate(plan, null, now)).toEqual({ dueDay: null, dueTime: null, remindBefore: null });
    const old = { dueDay: "2026-12-30", dueTime: null, remindBefore: null };
    expect(withTime(old, "15:00", now)).toEqual({ dueDay: "2026-12-31", dueTime: "15:00", remindBefore: null });
    expect(withTime(plan, null, now)).toEqual({ dueDay: "2027-01-07", dueTime: null, remindBefore: null });
    expect(withReminder({ ...old, dueTime: "15:00" }, 60, now)).toEqual({ dueDay: "2026-12-31", dueTime: "15:00", remindBefore: 60 });
  });

  it("counts the day by the calendar", () => {
    expect(placeOf({ dueDay: "2027-01-01" }, new Date(2026, 11, 31, 23, 59))).toBe("tomorrow");
    expect(placeOf({ dueDay: "2027-01-01" }, new Date(2027, 0, 1, 0, 0))).toBe("today");
  });

  it("reads the first line of the notes without its mark", () => {
    expect(firstLine("\n- [ ] Buy the card\nmore")).toBe("Buy the card");
    expect(firstLine("## Plan")).toBe("Plan");
    expect(firstLine("#71 is the one")).toBe("#71 is the one");
    expect(firstLine("  \n")).toBe("");
  });

  it("offers every half hour and the odd one it has", () => {
    expect(hourChoices(null)).toHaveLength(48);
    const odd = hourChoices("09:10");
    expect(odd.slice(odd.indexOf("09:00"), odd.indexOf("09:30") + 1)).toEqual(["09:00", "09:10", "09:30"]);
  });
});
