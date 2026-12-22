import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// QML's plain JS has no exports: take its functions from the source.
const names = "dayOf parseTime reminderStart monthDays nextDays busyDays newIds isOverdue dueCount hasDueReminder msToNextCheck notificationBody words errorText WORDS";
const source = readFileSync(new URL("./Model.js", import.meta.url), "utf8");
const M = new Function(`${source}; return { ${names.split(" ").join(", ")} }`)();
const now = new Date(2026, 11, 31, 23, 30, 10);
const task = (over) => ({ kind: "task", dueDay: null, dueTime: null, doneAt: null, notifiedAt: null, ...over });

test("days cross the year; the next hour of a late evening is tomorrow", () => {
  assert.equal(M.dayOf(now, 1), "2027-01-01");
  assert.deepEqual(M.reminderStart("", now), { day: "2027-01-01", time: "00:00" });
  assert.deepEqual(M.reminderStart("2027-02-03", now), { day: "2027-02-03", time: "09:00" });
});

test("times as people write them", () => {
  for (const [text, time] of [["9", "09:00"], ["930", "09:30"], ["9.30", "09:30"], ["23:59", "23:59"], ["", ""]])
    assert.equal(M.parseTime(text), time);
  for (const text of ["24", "9:60", "9:3", "nine", "12345"]) assert.equal(M.parseTime(text), null, text);
});

test("a month always starts on Monday and holds each of its days once", () => {
  for (let month = 0; month < 24; month++) {
    const first = new Date(2026, month, 1);
    const days = M.monthDays(first.getFullYear(), first.getMonth());
    const [y, m, d] = days[0].day.split("-").map(Number);
    assert.equal(new Date(y, m - 1, d).getDay(), 1);
    assert.equal(new Set(days.map((x) => x.day)).size, 42);
    assert.equal(days.filter((x) => x.inMonth).length, new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate());
  }
});

test("what is due", () => {
  const today = "2026-12-31";
  assert.equal(M.dueCount([task(), task({ dueDay: today }), task({ dueDay: today, doneAt: 1 }), task({ dueDay: "2027-01-01" })], now), 1);
  assert.equal(M.isOverdue(task({ dueDay: today }), now), false);
  assert.equal(M.isOverdue(task({ dueDay: today, dueTime: "23:29" }), now), true);
  const reminder = (over) => task({ kind: "reminder", dueDay: today, dueTime: "23:30", ...over });
  assert.equal(M.hasDueReminder([reminder()], now), true);
  for (const over of [{ notifiedAt: 1 }, { doneAt: 1 }, { dueTime: "23:31" }]) assert.equal(M.hasDueReminder([reminder(over)], now), false);
});

test("the check lands 25 seconds into a minute", () => {
  assert.equal(M.msToNextCheck(now), 15_000);
  assert.equal(M.msToNextCheck(new Date(2026, 0, 1, 0, 0, 25)), 60_000);
});

test("the two languages hold the same words, and logs are never shown", () => {
  assert.deepEqual(Object.keys(M.WORDS.it), Object.keys(M.WORDS.en));
  assert.equal(M.errorText("warn\nTASK_REMINDER_PAST\n", M.words("it-IT")), M.WORDS.it.TASK_REMINDER_PAST);
  assert.equal(M.errorText("panic at secret text", M.words("en")), M.WORDS.en.failed);
});

test("a text that looks like an option stays text", () => {
  assert.equal(M.notificationBody("--exec"), " --exec");
  assert.equal(M.notificationBody("Buy milk"), "Buy milk");
});

test("the week starts today and crosses the year", () => {
  const days = M.nextDays(now);
  assert.equal(days.length, 7);
  assert.deepEqual([days[0], days[1], days[6]], ["2026-12-31", "2027-01-01", "2027-01-06"]);
});

test("only days with something open are marked, only new rows move in", () => {
  assert.deepEqual(M.busyDays([task({ dueDay: "2027-01-01" }), task({ dueDay: "2027-01-02", doneAt: 1 }), task()]), { "2027-01-01": true });
  assert.deepEqual(M.newIds([{ id: 1 }], [{ id: 1 }, { id: 2 }]), { 2: true });
  assert.deepEqual(M.newIds([{ id: 1 }], []), {});
});
