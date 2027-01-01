// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@thock/i18n";
import type { Task, TaskInput } from "@thock/ipc/tasks";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@thock/ipc/transport", async (original) => ({ ...(await original<object>()), invoke }));
import { localDay } from "./due";
import { useTasks } from "./store";
import { TaskList } from "./TaskList";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;
let db: Task[];
let refuse: string | null;
const task = (id: number, over: Partial<Task> = {}): Task =>
  ({ id, text: `Task ${id}`, notes: "", dueDay: null, dueTime: null, remindBefore: null, issue: null, createdAt: 0, doneAt: null, notifiedAt: null, ...over });

async function backend(command: string, args: { id: number; done: boolean; input: TaskInput }) {
  if (command === "tasks_list") return [...db];
  if (refuse) throw refuse;
  if (command === "tasks_add") db.push(task(db.length + 1, args.input));
  if (command === "tasks_update") db = db.map((t) => (t.id === args.id ? { ...t, ...args.input } : t));
  if (command === "tasks_set_done") db = db.map((t) => (t.id === args.id ? { ...t, doneAt: args.done ? 1 : null } : t));
  if (command === "tasks_remove") db = db.filter((t) => t.id !== args.id);
}
const find = <T extends HTMLElement>(selector: string, within: ParentNode = document.body) => within.querySelector<T>(selector)!;
const byText = (name: string) => [...document.body.querySelectorAll<HTMLElement>("button")].filter((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name).at(-1)!;
const click = (el: HTMLElement) => act(async () => el.click());
const type = (label: string, value: string, form: ParentNode = document.body) =>
  act(async () => {
    const input = find<HTMLInputElement>(`input[aria-label="${label}"]`, form);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
const lastInput = () => invoke.mock.calls.filter(([c]) => c !== "tasks_list").at(-1)![1];

beforeEach(async () => {
  await i18n.changeLanguage("en");
  db = [];
  refuse = null;
  invoke.mockReset().mockImplementation(backend);
  useTasks.setState({ items: null, error: null });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});
const render = () => act(async () => root.render(<TaskList />));

describe("TaskList", () => {
  it("adds a task for tomorrow and empties the form", async () => {
    await render();
    expect(host.textContent).toContain("Nothing to do");
    await type("Text", "Buy milk");
    await click(byText("Tomorrow"));
    await click(byText("Add"));
    expect(lastInput()).toEqual({ input: { text: "Buy milk", dueDay: localDay(new Date(), 1), dueTime: null, remindBefore: null } });
    expect(host.textContent).toContain("Buy milkTomorrow");
    expect(find<HTMLInputElement>('input[aria-label="Text"]').value).toBe("");
  });

  it("asks for day and time only once something is written", async () => {
    await render();
    const folded = () => find('input[type="date"]').closest("[inert]") !== null;
    expect(folded()).toBe(true);
    await type("Text", "Call");
    expect(folded()).toBe(false);
    await type("Text", "");
    expect(folded()).toBe(true);
  });

  it("goes back to the text after a choice, so that Enter saves", async () => {
    await render();
    await type("Text", "Call");
    for (const name of ["Tomorrow", "Reminder"]) {
      byText(name).focus();
      await click(byText(name));
      expect(document.activeElement).toBe(find('input[aria-label="Text"]'));
    }
  });

  it("folds the done ones, open to be undone", async () => {
    db = [task(1), task(2, { doneAt: 1 })];
    await render();
    expect(host.textContent).not.toContain("Task 2");
    await click([...host.querySelectorAll<HTMLElement>("button[aria-expanded]")].at(-1)!);
    await click(find('[aria-label="Done: Task 2"]'));
    expect(db[1]!.doneAt).toBeNull();
  });

  it("turns a reminder back into a task", async () => {
    await render();
    await type("Text", "Call");
    await click(byText("Reminder"));
    await click(byText("Reminder"));
    await click(byText("Add"));
    expect(lastInput().input).toMatchObject({ remindBefore: null, dueTime: null });
  });

  it("keeps the minutes before of a reminder it only renames", async () => {
    db = [task(1, { notes: "Bring the card", dueDay: "2999-01-01", dueTime: "09:00", remindBefore: 10 })];
    await render();
    await click(find('[aria-label="Edit"]'));
    await type("Text", "Changed", find('form[aria-label="Edit"]'));
    await click(byText("Save"));
    expect(db[0]).toMatchObject({ text: "Changed", remindBefore: 10, notes: "Bring the card" });
  });

  it("names an empty day field, so that nothing looks chosen", async () => {
    await render();
    await type("Text", "Call");
    const field = () => find('input[type="date"]').closest(".group")!.textContent;
    expect(field()).toBe("Other day");
    await type("Other day", localDay(new Date(), 30));
    expect(field()).toBe("");
    await click(byText("Today"));
    expect(field()).toBe("Other day");
  });

  it("saves a time typed the short way", async () => {
    await render();
    await type("Text", "Call");
    await click(byText("Reminder"));
    await type("Time", "930");
    await click(byText("Add"));
    expect(lastInput().input.dueTime).toBe("09:30");
  });

  it("gives a reminder a day and a time, and does not save without them", async () => {
    await render();
    await type("Text", "Call");
    await click(byText("Reminder"));
    expect(find<HTMLInputElement>('input[aria-label="Time"]').value).toMatch(/^\d\d:00$/);
    await type("Time", "");
    expect((byText("Add") as HTMLButtonElement).disabled).toBe(true);
  });

  it("keeps what was typed and says why when it is refused", async () => {
    refuse = "TASK_REMINDER_PAST";
    await render();
    await type("Text", "Call");
    await click(byText("Reminder"));
    await click(byText("Add"));
    expect(find('[role="alert"]').textContent).toBe("This day and time have already passed.");
    expect(find<HTMLInputElement>('input[aria-label="Text"]').value).toBe("Call");
  });

  it("marks done, edits, and deletes only after confirming", async () => {
    db = [task(1), task(2)];
    await render();
    await click(find('[aria-label="Done: Task 1"]'));
    expect(db[0]!.doneAt).toBe(1);
    await click(find('[aria-label="Edit"]'));
    const form = find('form[aria-label="Edit"]');
    await type("Text", "Changed", form);
    await click(byText("Save"));
    expect(db[1]!.text).toBe("Changed");
    await click(find('[aria-label="Delete"]'));
    expect(db).toHaveLength(2);
    expect(document.body.textContent).toContain('Delete "Changed"?');
    await click(byText("Delete"));
    expect(db.map((t) => t.id)).toEqual([1]);
  });

  it("reads again on focus: another window may have added one", async () => {
    await render();
    db = [task(9, { text: "From another window" })];
    await act(async () => window.dispatchEvent(new Event("focus")));
    expect(host.textContent).toContain("From another window");
  });
});
