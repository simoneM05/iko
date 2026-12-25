import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TFunction } from "i18next";
import type { CompanionSettings, Message, PlanReview } from "@thock/ipc";
import i18n from "@thock/i18n";
import { useChatStore } from "@thock/chat/features/chat/store";
import { EMPTY_SESSION, type SessionState } from "@thock/chat/features/chat/store/stream";
import {
  ActivityTracker,
  DONE_MS,
  SEEN_MS,
  workingOn,
  type ChatActivity,
} from "@thock/pet/features/companion/activity";
import { DEFAULT_PREFS } from "@thock/pet/features/companion/companion-store";
import { companionOf } from "@thock/pet/features/companion/format";
import { modelById } from "@thock/pet/features/companion/models";
import { buildView, type ViewInput } from "@thock/pet/features/companion/overlay-view";
import { answerPermission, permissionAsk } from "@thock/pet/features/companion/permission";

const t = i18n.t as TFunction;
type Question = NonNullable<Message["question"]>;

const row = (over: Partial<Message>): Message => ({ seq: 1, role: "assistant", text: "", ts: null, ...over });
const asks = (question: Partial<Question>): Message =>
  row({
    seq: 5,
    role: "question",
    question: { requestId: "req", runId: "run", questions: [], status: "pending", ...question },
  });
const claude = (input: Record<string, unknown>, toolName = "Bash"): Message =>
  asks({ permission: { toolName, input } });
/** What an ACP engine asks: choices with a meaning each. */
const acp = (kinds: Record<string, string>, question = "Run npm test?"): Message =>
  asks({
    kind: "permission",
    kinds,
    questions: [{ question, header: "", options: Object.keys(kinds).map((label) => ({ label })) }],
  });

const chat = (sessions: Record<string, Partial<SessionState>>, streaming: string[] = [], plans: string[] = []) => ({
  bySession: Object.fromEntries(Object.entries(sessions).map(([key, over]) => [key, { ...EMPTY_SESSION, ...over }])),
  streamingByKey: Object.fromEntries(streaming.map((key) => [key, true as const])),
  pendingPlanReviewsByKey: Object.fromEntries(plans.map((key) => [key, [{} as PlanReview]])),
});
const nobody = () => false;
const seen = () => true;
const kinds = (list: ChatActivity[]) => list.map(({ key, kind }) => `${key}:${kind}`);

describe("what the chats have to tell", () => {
  it("tells work, then its result, and forgets it when it is old", () => {
    const tracker = new ActivityTracker();
    expect(kinds(tracker.update(chat({ a: { streaming: true } }, ["a"]), 1000, nobody))).toEqual(["a:working"]);
    expect(tracker.nextChange()).toBeNull();
    expect(tracker.update(chat({ a: {} }), 2000, nobody)).toEqual([{ key: "a", kind: "done", since: 2000 }]);
    expect(tracker.nextChange()).toBe(2000 + DONE_MS);
    expect(tracker.update(chat({ a: {} }), 2000 + DONE_MS, nobody)).toEqual([]);
    expect(tracker.nextChange()).toBeNull();
  });

  it("keeps an error until it is seen", () => {
    const tracker = new ActivityTracker();
    tracker.update(chat({ a: { streaming: true } }), 0, nobody);
    const failed = chat({ a: { error: "Connection lost" } });
    expect(kinds(tracker.update(failed, 10, nobody))).toEqual(["a:error"]);
    expect(kinds(tracker.update(failed, 10 * DONE_MS, nobody))).toEqual(["a:error"]);
    expect(kinds(tracker.update(failed, 10 * DONE_MS + 1, seen))).toEqual(["a:error"]);
    expect(tracker.nextChange()).toBe(10 * DONE_MS + 1 + SEEN_MS);
    expect(tracker.update(failed, 10 * DONE_MS + 1 + SEEN_MS, seen)).toEqual([]);
  });

  it("counts the time in front of the chat from the start again when the user looks away", () => {
    const tracker = new ActivityTracker();
    const done = chat({ a: {} });
    tracker.update(chat({ a: { streaming: true } }), 0, nobody);
    tracker.update(done, 100, seen);
    tracker.update(done, 200, nobody);
    expect(tracker.update(done, 100 + SEEN_MS, seen)).toHaveLength(1);
    expect(tracker.update(done, 100 + 2 * SEEN_MS, seen)).toHaveLength(0);
  });

  it("says nothing of a turn the user stopped, nor of a new chat that got its real key", () => {
    const tracker = new ActivityTracker();
    tracker.update(chat({ a: { streaming: true }, draft: { streaming: true } }), 0, nobody);
    expect(kinds(tracker.update(chat({ a: { interrupted: true }, real: { streaming: true } }), 10, nobody))).toEqual([
      "real:working",
    ]);
  });

  it("drops the old result when the chat works again, is opened or is gone", () => {
    const tracker = new ActivityTracker();
    const finish = () => {
      tracker.update(chat({ a: { streaming: true } }), 0, nobody);
      return tracker.update(chat({ a: {} }), 10, nobody);
    };
    expect(finish()).toHaveLength(1);
    expect(kinds(tracker.update(chat({ a: { streaming: true } }), 20, nobody))).toEqual(["a:working"]);
    finish();
    tracker.acknowledge("a");
    expect(tracker.update(chat({ a: {} }), 30, nobody)).toEqual([]);
    finish();
    expect(tracker.update(chat({}), 40, nobody)).toEqual([]);
  });

  it("puts who waits first, then errors, then the most recent", () => {
    const tracker = new ActivityTracker();
    tracker.update(chat({ err: { streaming: true }, done: { streaming: true } }), 0, nobody);
    const list = tracker.update(
      chat({ err: { error: "x" }, done: {}, ask: { messages: [claude({ command: "ls" })] } }, [], ["plan"]),
      10,
      nobody,
    );
    expect(kinds(list)).toEqual(["ask:asking", "plan:asking", "err:error", "done:done"]);
    const later = tracker.update(chat({ err: { error: "x" }, done: {}, work: { streaming: true } }), 20, nobody);
    expect(kinds(later)).toEqual(["err:error", "work:working", "done:done"]);
  });

  it("does not take a permission in the middle of a turn for the end of it", () => {
    const tracker = new ActivityTracker();
    tracker.update(chat({ a: { streaming: true } }, ["a"]), 0, nobody);
    expect(kinds(tracker.update(chat({ a: { messages: [claude({ command: "ls" })] } }), 10, nobody))).toEqual(["a:asking"]);
    expect(kinds(tracker.update(chat({ a: { streaming: true } }, ["a"]), 20, nobody))).toEqual(["a:working"]);
  });
});

describe("what a chat is doing", () => {
  const todos = (status: "active" | "complete", replace = true) => ({
    items: [{ content: "Write the tests", status }],
    replace,
  });

  it("prefers the task in progress, then the file, then the tool", () => {
    const tool = row({ role: "tool", text: "Edit", path: "/work/app/cart.ts" });
    expect(workingOn([row({ role: "tool", todos: todos("active") }), tool])).toEqual({ kind: "task", text: "Write the tests" });
    expect(workingOn([row({ role: "tool", todos: todos("complete") }), tool])).toEqual({ kind: "file", name: "cart.ts" });
    expect(workingOn([row({ role: "tool", text: "Bash" })])).toEqual({ kind: "tool", name: "Bash" });
    expect(workingOn([])).toEqual({ kind: "thinking" });
  });

  it("does not look into the turn before", () => {
    expect(workingOn([row({ role: "tool", todos: todos("active") }), row({ role: "user", text: "go on" })])).toEqual({
      kind: "thinking",
    });
  });
});

describe("a permission on the card", () => {
  it("shows the whole command of a Claude request, with allow and no", () => {
    expect(permissionAsk("a", [claude({ command: "npm test", description: "Runs the tests", timeout: 5 })])).toEqual({
      id: JSON.stringify(["a", "run", "req"]),
      text: "Bash: npm test",
      decisions: ["allow", "deny"],
    });
  });

  it("shows fields that change what is allowed", () => {
    const ask = permissionAsk("a", [claude({ command: "rm x", run_in_background: true })]);
    expect(ask?.text).toBe('Bash: rm x\n{"run_in_background":true}');
  });

  it("offers nothing when the request does not fit: it must be read in the chat", () => {
    expect(permissionAsk("a", [claude({ command: `echo ${"a".repeat(300)}` })])).toBeNull();
    expect(permissionAsk("a", [claude({ command: "a\n".repeat(8) })])).toBeNull();
    expect(permissionAsk("a", [claude({ file_path: "/a", content: "x".repeat(300) }, "Write")])).toBeNull();
  });

  it("makes direction marks visible", () => {
    expect(permissionAsk("a", [claude({ command: "ls \u202etxt" })])?.text).toBe("Bash: ls \\u202etxt");
  });

  it("offers 'always' only when the engine does", () => {
    const all = acp({ Allow: "allow_once", Always: "allow_always", Reject: "reject_once" });
    expect(permissionAsk("a", [all])).toMatchObject({ text: "Run npm test?", decisions: ["allow", "always", "deny"] });
    expect(permissionAsk("a", [acp({ Allow: "allow_once" })])?.decisions).toEqual(["allow", "deny"]);
    expect(permissionAsk("a", [acp({ Always: "allow_always" })])).toBeNull();
    expect(permissionAsk("a", [acp({ Allow: "something new" })])).toBeNull();
  });

  it("leaves questions, settled requests and other prompts to the chat", () => {
    const question = asks({ questions: [{ question: "Which file?", header: "", options: [{ label: "a" }] }] });
    expect(permissionAsk("a", [question])).toBeNull();
    expect(permissionAsk("a", [asks({ status: "answered", permission: { toolName: "Bash", input: { command: "ls" } } })])).toBeNull();
    expect(permissionAsk("a", [])).toBeNull();
  });
});

describe("answering from the card", () => {
  const respondToQuestion = vi.fn(async () => {});
  const original = useChatStore.getState().respondToQuestion;
  const waiting = (message: Message) =>
    useChatStore.setState({ bySession: { a: { ...EMPTY_SESSION, messages: [message] } }, respondToQuestion });
  const id = JSON.stringify(["a", "run", "req"]);

  beforeEach(() => {
    vi.useFakeTimers();
    respondToQuestion.mockClear();
  });
  afterEach(() => {
    vi.advanceTimersByTime(5000);
    vi.useRealTimers();
    useChatStore.setState({ bySession: {}, respondToQuestion: original });
  });

  it("sends what the chat's own card would send", async () => {
    waiting(claude({ command: "ls" }));
    await answerPermission(id, "allow");
    expect(respondToQuestion).toHaveBeenLastCalledWith("a", 5, { decision: "allow" });
    vi.advanceTimersByTime(5000);
    await answerPermission(id, "deny");
    expect(respondToQuestion).toHaveBeenLastCalledWith("a", 5, null);
    vi.advanceTimersByTime(5000);
    waiting(acp({ Yes: "allow_once", Forever: "allow_always", No: "reject_once" }));
    await answerPermission(id, "always");
    expect(respondToQuestion).toHaveBeenLastCalledWith("a", 5, { "Run npm test?": "Forever" });
  });

  it("answers once, however many times it is clicked", async () => {
    waiting(claude({ command: "ls" }));
    await Promise.all([answerPermission(id, "allow"), answerPermission(id, "deny")]);
    await answerPermission(id, "allow");
    expect(respondToQuestion).toHaveBeenCalledTimes(1);
  });

  it("answers nobody when the request has changed or gone", async () => {
    waiting(asks({ requestId: "other", permission: { toolName: "Bash", input: { command: "rm -rf x" } } }));
    await answerPermission(id, "allow");
    waiting(asks({ status: "answered", permission: { toolName: "Bash", input: { command: "ls" } } }));
    await answerPermission(id, "allow");
    useChatStore.setState({ bySession: {} });
    await answerPermission(id, "allow");
    await answerPermission("not json", "allow");
    await answerPermission("{}", "allow");
    expect(respondToQuestion).not.toHaveBeenCalled();
  });

  it("refuses a decision the request does not offer", async () => {
    waiting(claude({ command: "ls" }));
    await answerPermission(id, "always");
    expect(respondToQuestion).not.toHaveBeenCalled();
  });
});

describe("what the window shows", () => {
  const view = (prefs: Partial<CompanionSettings>, activities: ChatActivity[], over: Partial<ViewInput> = {}) =>
    buildView({
      prefs: { ...DEFAULT_PREFS, enabled: true, ...prefs },
      companion: companionOf(modelById("core"), ""),
      activities,
      titleOf: (key) => `Chat ${key}`,
      messagesOf: () => [],
      errorOf: () => null,
      askOf: () => null,
      t,
      ...over,
    });
  const working: ChatActivity = { key: "w", kind: "working", since: 2 };
  const asking: ChatActivity = { key: "q", kind: "asking", since: 1 };
  const ask = { id: "1", text: "Bash: ls", decisions: ["allow" as const, "deny" as const] };

  it("shows itself when the setting says so", () => {
    expect(view({ when: "needed" }, [])).toMatchObject({ shown: false, state: "resting", card: null });
    expect(view({ when: "needed" }, [working])).toMatchObject({ shown: false, card: null });
    expect(view({ when: "needed" }, [asking, working])).toMatchObject({ shown: true, card: { chat: "q", more: null } });
    expect(view({ when: "working" }, [working])).toMatchObject({ shown: true, state: "working" });
    expect(view({ when: "working" }, [])).toMatchObject({ shown: false });
    expect(view({ when: "always" }, [])).toMatchObject({ shown: true, state: "resting", card: null });
    expect(view({ when: "always", enabled: false }, [working]).shown).toBe(false);
  });

  it("counts the other chats", () => {
    expect(view({}, [asking, working]).card).toMatchObject({ title: "Chat q", more: "+1" });
    expect(view({}, [working]).card?.more).toBeNull();
  });

  it("puts the buttons on the card only when answering from it is on", () => {
    const askOf = () => ask;
    expect(view({ answer: true }, [asking], { askOf }).card).toMatchObject({
      line: "Bash: ls",
      ask: { id: "1", labels: { allow: t("companion.card.allow") } },
    });
    expect(view({ answer: false }, [asking], { askOf }).card).toMatchObject({ ask: null, line: t("companion.card.asking") });
  });

  it("keeps an error to one short line", () => {
    const error: ChatActivity = { key: "e", kind: "error", since: 1 };
    const line = view({}, [error], { errorOf: () => `Connection\n  lost ${"x".repeat(200)}` }).card!.line;
    expect(line.startsWith("Connection lost x")).toBe(true);
    expect(line.length).toBeLessThanOrEqual(90);
    expect(view({}, [error]).card?.line).toBe(t("companion.card.error"));
  });
});
