// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@thock/i18n";
import type { Task, TaskInput } from "@thock/ipc/tasks";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@thock/ipc/transport", async (original) => ({ ...(await original<object>()), invoke }));
import { localDay } from "../due";
import { useTasks } from "../store";
// Loaded here, so the dialog does not wait for it.
import "./NotesField";
import { TasksPage } from "./TasksPage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;
let db: Task[];
let refuse: string | null;
const onOpenIssue = vi.fn();
const day = (add: number) => localDay(new Date(), add);
const task = (id: number, over: Partial<Task> = {}): Task =>
  ({ id, text: `Task ${id}`, notes: "", dueDay: day(0), dueTime: null, remindBefore: null, issue: null, createdAt: 0, doneAt: null, notifiedAt: null, ...over });

async function backend(command: string, args: { id: number; done: boolean; input: TaskInput; task: Task }) {
  if (command === "tasks_list") return [...db];
  if (refuse) throw refuse;
  if (command === "tasks_add") db.push(task(db.length + 1, args.input));
  if (command === "tasks_update") db = db.map((t) => (t.id === args.id ? { ...t, ...args.input } : t));
  if (command === "tasks_set_done") db = db.map((t) => (t.id === args.id ? { ...t, doneAt: args.done ? 1 : null } : t));
  if (command === "tasks_remove") db = db.filter((t) => t.id !== args.id);
  if (command === "tasks_restore") db.push(args.task);
}

const labelled = <T extends HTMLElement>(label: string, within: ParentNode = document.body) => within.querySelector<T>(`[aria-label="${label}"]`)!;
const button = (name: string, within: ParentNode = document.body) => [...within.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.trim() === name)!;
const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 0))));
const click = async (el: HTMLElement) => {
  await act(async () => el.click());
  await settle();
};
const key = (el: Element, name: string) =>
  act(async () => void el.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })));
const write = (el: HTMLInputElement | HTMLTextAreaElement, value: string) =>
  act(async () => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
    Object.getOwnPropertyDescriptor(proto.prototype, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
const group = (name: string) => host.querySelector<HTMLElement>(`section[aria-label="${name}"]`)!;
const titles = (name: string) => [...group(name).querySelectorAll("[data-task-open]")].map((b) => b.textContent);
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
/** The control of a property: its name is "Day, Today". */
const property = (label: string) => dialog()!.querySelector<HTMLElement>(`[role="combobox"][aria-label^="${label}, "]`);
async function choose(label: string, option: string) {
  await key(property(label)!, "Enter");
  await settle();
  const item = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent === option)!;
  await act(async () => item.focus());
  await key(item, "Enter");
  await settle();
}

async function render() {
  await act(async () => root.render(<TasksPage onClose={() => {}} onOpenIssue={onOpenIssue} />));
  await settle();
}
async function open(text: string) {
  await click(button(text, host));
  await settle();
}

beforeEach(async () => {
  await i18n.changeLanguage("en");
  db = [];
  refuse = null;
  onOpenIssue.mockReset();
  invoke.mockReset().mockImplementation(backend);
  useTasks.setState({ items: null, error: null });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

describe("TasksPage", () => {
  it("shows the three days and what was done", async () => {
    db = [
      task(1, { dueDay: day(-1) }),
      task(2, { dueTime: "23:59", remindBefore: 0, notes: "- Bring the card" }),
      task(3, { dueDay: day(1) }),
      task(4, { dueDay: null, issue: { workspacePath: "/home/me/shop", number: 71, title: "Colours" } }),
      task(5, { doneAt: 1 }),
    ];
    await render();
    expect(titles("Today")).toEqual(["Task 1", "Task 2", "Task 5"]);
    expect(titles("Done")).toEqual(["Task 5"]);
    expect(titles("Tomorrow")).toEqual(["Task 3"]);
    expect(titles("Later")).toEqual(["Task 4"]);
    expect(group("Today").textContent).toContain("From yesterday");
    expect(group("Today").textContent).toContain("Bring the card");
    expect(group("Today").querySelectorAll('[role="img"][aria-label="Reminder"]')).toHaveLength(1);
    expect(group("Later").textContent).toContain("shop#71");
  });

  it("says when there is nothing for today", async () => {
    await render();
    expect(group("Today").textContent).toContain("Nothing for today.");
  });

  it("adds several in a row with Enter, and Esc closes the field", async () => {
    await render();
    await click(labelled("Add, Tomorrow"));
    const field = () => labelled<HTMLInputElement>("New task, Tomorrow");
    for (const text of ["One", "Two"]) {
      await write(field(), text);
      await act(async () => field().form!.requestSubmit());
      await settle();
      expect(field().value).toBe("");
    }
    expect(titles("Tomorrow")).toEqual(["One", "Two"]);
    expect(db[0]).toMatchObject({ dueDay: day(1), dueTime: null, remindBefore: null });
    await key(field(), "Escape");
    expect(field()).toBeNull();
    expect(labelled("Add, Tomorrow")).not.toBeNull();
  });

  it("gives the text back when it cannot be added", async () => {
    await render();
    await click(labelled("Add, Today"));
    const field = () => labelled<HTMLInputElement>("New task, Today");
    await write(field(), "Call");
    refuse = "disk full";
    await act(async () => field().form!.requestSubmit());
    await settle();
    expect(field().value).toBe("Call");
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
  });

  it("checks a task and undoes it", async () => {
    db = [task(1)];
    await render();
    await click(labelled("Done: Task 1"));
    expect(titles("Done")).toEqual(["Task 1"]);
    expect(host.querySelector('[role="status"]')!.textContent).toContain("Task done.");
    await click(button("Undo"));
    expect(group("Done")).toBeNull();
    expect(db[0]!.doneAt).toBeNull();
    expect(host.querySelector('[role="status"]')!.textContent).toBe("");
  });

  it("deletes from the dialog and brings everything back", async () => {
    const whole = task(1, { notes: "Bring the card", dueTime: "23:59", remindBefore: 10, issue: { workspacePath: "/a/shop", number: 7, title: "Colours" }, notifiedAt: 5 });
    db = [whole];
    await render();
    await open("Task 1");
    await click(labelled("Delete", dialog()!));
    expect(db).toEqual([]);
    expect(dialog()).toBeNull();
    await click(button("Undo"));
    expect(db).toEqual([whole]);
    expect(titles("Today")).toEqual(["Task 1"]);
  });

  it("saves title and notes without a button", async () => {
    db = [task(1)];
    await render();
    await open("Task 1");
    const title = labelled<HTMLTextAreaElement>("Title", dialog()!);
    await write(title, "Renew the domain");
    const editor = EditorView.findFromDOM(dialog()!.querySelector<HTMLElement>(".cm-editor")!)!;
    await act(async () => editor.dispatch({ changes: { from: 0, insert: "- Update the card" } }));
    await click(labelled("Close", dialog()!));
    expect(dialog()).toBeNull();
    expect(db[0]).toMatchObject({ text: "Renew the domain", notes: "- Update the card", dueDay: day(0) });
  });

  it("keeps the text on the page when saving fails on close", async () => {
    db = [task(1)];
    await render();
    await open("Task 1");
    await write(labelled<HTMLTextAreaElement>("Title", dialog()!), "Changed");
    refuse = "disk full";
    await click(labelled("Close", dialog()!));
    expect(labelled<HTMLTextAreaElement>("Title", dialog()!).value).toBe("Changed");
    expect(dialog()!.querySelector('[role="alert"]')).not.toBeNull();
    refuse = null;
    await click(labelled("Close", dialog()!));
    expect(dialog()).toBeNull();
    expect(db[0]!.text).toBe("Changed");
  });

  it("saves what is written when the page goes away", async () => {
    db = [task(1)];
    await render();
    await open("Task 1");
    await write(labelled<HTMLTextAreaElement>("Title", dialog()!), "Changed");
    await act(async () => root.render(null));
    await settle();
    expect(db[0]!.text).toBe("Changed");
  });

  it("keeps the old title when it is emptied", async () => {
    db = [task(1)];
    await render();
    await open("Task 1");
    await write(labelled<HTMLTextAreaElement>("Title", dialog()!), "");
    await click(labelled("Close", dialog()!));
    expect(db[0]!.text).toBe("Task 1");
  });

  it("offers a reminder only with an hour", async () => {
    db = [task(1, { dueDay: day(1) })];
    await render();
    await open("Task 1");
    expect(property("Reminder")).toBeNull();
    await choose("Time", "09:30");
    expect(db[0]).toMatchObject({ dueTime: "09:30", remindBefore: null });
    await choose("Reminder", "10 minutes before");
    expect(db[0]).toMatchObject({ dueTime: "09:30", remindBefore: 10 });
    await choose("Time", "None");
    expect(db[0]).toMatchObject({ dueDay: day(1), dueTime: null, remindBefore: null });
    expect(property("Reminder")).toBeNull();
  });

  it("clears hour and reminder when it moves to Later", async () => {
    db = [task(1, { dueDay: day(1), dueTime: "09:30", remindBefore: 10, notes: "Keep me" })];
    await render();
    await open("Task 1");
    expect(labelled("Date", dialog()!)).toBeNull();
    await choose("Day", "Later");
    expect(db[0]).toMatchObject({ dueDay: null, dueTime: null, remindBefore: null, notes: "Keep me" });
    expect(property("Time")).toBeNull();
    const date = labelled<HTMLInputElement>("Date", dialog()!);
    await write(date, day(9));
    await key(date, "Enter");
    await settle();
    expect(db[0]!.dueDay).toBe(day(9));
    expect(property("Time")).not.toBeNull();
  });

  it("marks done from the dialog, and to do again without closing it", async () => {
    db = [task(1)];
    await render();
    await open("Task 1");
    await click(button("Done", dialog()!));
    expect(dialog()).toBeNull();
    expect(db[0]!.doneAt).toBe(1);
    await open("Task 1");
    expect(property("Day")).toBeNull();
    await click(button("Not done", dialog()!));
    expect(db[0]!.doneAt).toBeNull();
    expect(property("Day")).not.toBeNull();
  });

  it("opens the linked issue", async () => {
    db = [task(1, { issue: { workspacePath: "/a/shop", number: 7, title: "Colours" } })];
    await render();
    await open("Task 1");
    await click([...dialog()!.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.includes("Colours"))!);
    expect(onOpenIssue).toHaveBeenCalledWith({ workspacePath: "/a/shop", number: 7 });
    expect(dialog()).toBeNull();
  });

  it("moves a task dragged to another day, and Esc gives up", async () => {
    db = [task(1, { dueTime: "23:59", remindBefore: 10 })];
    await render();
    const pointer = (target: EventTarget, type: string, x: number) =>
      act(async () => void target.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: 0 })));
    document.elementFromPoint = () => group("Tomorrow");
    try {
      const row = () => host.querySelector('[data-task-row="1"]')!;
      await pointer(row(), "pointerdown", 0);
      await pointer(window, "pointermove", 40);
      await key(document.body, "Escape");
      await pointer(window, "pointerup", 40);
      expect(db[0]!.dueDay).toBe(day(0));
      await pointer(row(), "pointerdown", 0);
      await pointer(window, "pointermove", 40);
      expect(group("Tomorrow").className).toContain("bg-hover");
      await pointer(window, "pointerup", 40);
      await settle();
      expect(titles("Tomorrow")).toEqual(["Task 1"]);
      expect(db[0]).toMatchObject({ dueDay: day(1), dueTime: "23:59", remindBefore: 10 });
    } finally {
      Reflect.deleteProperty(document, "elementFromPoint");
    }
  });
});
