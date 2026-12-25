// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  invoke: vi.fn(),
  prefs: vi.fn(),
  permission: vi.fn(),
  send: vi.fn(),
}));
vi.mock("@thock/ipc/transport", () => ({ invoke: m.invoke, isWeb: false }));
vi.mock("@thock/chat/features/chat/notifications", () => ({
  getNotificationPreferences: m.prefs,
  ensureNotificationPermission: m.permission,
  sendOSNotification: m.send,
}));
import { REMINDER_CHECK_MS, ringDueReminders, startReminders } from "./reminders";
import { useTasks } from "./store";

const due = [{ id: 7, kind: "reminder", text: "Call the bank" }];
const calls = (name: string) => m.invoke.mock.calls.filter(([command]) => command === name).length;

beforeEach(() => {
  vi.resetAllMocks();
  m.prefs.mockResolvedValue({ enabled: true });
  m.permission.mockResolvedValue(true);
  m.send.mockResolvedValue(true);
  m.invoke.mockImplementation(async (command: string) => (command === "tasks_claim_due" ? due : []));
});
afterEach(() => vi.useRealTimers());

describe("reminders", () => {
  it("shows a due reminder, whose click opens the page", async () => {
    await ringDueReminders();
    expect(m.send).toHaveBeenCalledTimes(1);
    expect(m.send.mock.calls[0]![0]).toMatchObject({ body: "Call the bank", tag: "task-7" });
    const before = useTasks.getState().openRequests;
    m.send.mock.calls[0]![0].onClick();
    expect(useTasks.getState().openRequests).toBe(before + 1);
  });

  it("claims nothing it could not show", async () => {
    m.prefs.mockResolvedValueOnce({ enabled: false });
    await ringDueReminders();
    m.permission.mockResolvedValueOnce(false);
    await ringDueReminders();
    expect(calls("tasks_claim_due")).toBe(0);
  });

  it("never overlaps two checks, survives a failure, stops when asked", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    let fail!: (e: Error) => void;
    m.invoke.mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)));
    const stop = startReminders();
    await vi.advanceTimersByTimeAsync(REMINDER_CHECK_MS * 3);
    expect(calls("tasks_claim_due")).toBe(1);
    fail(new Error("locked"));
    await vi.advanceTimersByTimeAsync(REMINDER_CHECK_MS);
    expect(calls("tasks_claim_due")).toBe(2);
    stop();
    await vi.advanceTimersByTimeAsync(REMINDER_CHECK_MS * 3);
    expect(calls("tasks_claim_due")).toBe(2);
  });
});
