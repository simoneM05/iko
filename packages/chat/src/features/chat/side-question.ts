import { create } from "zustand";
import { ipc, type ContextTarget } from "@thock/ipc";
import { errorText } from "@thock/ipc/errors";
import { useChatStore } from "./store";
import { sessionKey, type ActiveSession } from "./store/persistence";

/**
 * `/btw`: questions about a conversation that never enter it. They live here,
 * in memory, one list per conversation; the panel above the composer shows
 * them (SideQuestionPanel). Only Claude Code can answer one
 * (`side_question.rs`), so only its conversations offer the command; typed in
 * another one, the panel says so and nothing is sent.
 */

export function answersSideQuestions(engine: string): boolean {
  return engine === "claude";
}

export interface SideQuestion {
  id: string;
  question: string;
  /** Null while the answer is on its way, and when it failed. */
  answer: string | null;
  error: SideQuestionError | null;
}

/** `empty`: nothing to ask about yet. `starting`: the first reply has no
 *  stored conversation yet. `engine`: this agent has no such request.
 *  `unsupported`: this CLI does not know the request. */
export type SideQuestionError =
  | { kind: "empty" | "starting" | "engine" | "unsupported" | "slow" }
  | { kind: "failed"; reason: string };

interface Thread {
  open: boolean;
  items: SideQuestion[];
}

/** Earlier ones that ride along with a new question. */
const MAX_HISTORY = 10;

export const useSideQuestions = create<{ byKey: Record<string, Thread> }>(() => ({ byKey: {} }));

const NONE: Thread = { open: false, items: [] };

function change(key: string, next: (thread: Thread) => Thread): void {
  useSideQuestions.setState((s) => ({ byKey: { ...s.byKey, [key]: next(s.byKey[key] ?? NONE) } }));
}

const isWaiting = (item: SideQuestion) => item.answer === null && item.error === null;

function settle(key: string, id: string, patch: Partial<SideQuestion>): void {
  // Closed meanwhile: nobody waits for it any more.
  if (!useSideQuestions.getState().byKey[key]?.items.some((item) => item.id === id)) return;
  change(key, (thread) => ({ ...thread, items: thread.items.map((item) => (item.id === id ? { ...item, ...patch } : item)) }));
}

function errorFrom(reason: unknown): SideQuestionError {
  const text = errorText(reason);
  if (text === "unsupported") return { kind: "unsupported" };
  if (text === "the model took too long") return { kind: "slow" };
  return { kind: "failed", reason: text };
}

let watching = false;

/** A closed tab waits for nothing, and takes its questions with it. From the
 *  first use: the chat store may still be loading when this module does. */
function watch(): void {
  if (watching) return;
  watching = true;
  useChatStore.subscribe((state, before) => {
    if (state.openTabs === before.openTabs) return;
    const { byKey } = useSideQuestions.getState();
    const open = new Set(state.openTabs.map((tab) => sessionKey(tab.engine, tab.sessionId, tab.workspacePath)));
    const gone = Object.keys(byKey).filter((key) => !open.has(key));
    if (gone.length === 0) return;
    for (const key of gone) stopWaiting(byKey[key].items);
    useSideQuestions.setState({ byKey: Object.fromEntries(Object.entries(byKey).filter(([key]) => open.has(key))) });
  });
}

/** The question starts at once, also while a reply is being written. */
export async function askSideQuestion(session: ActiveSession, how: Pick<ContextTarget, "model" | "providerId">, question: string): Promise<void> {
  watch();
  const key = sessionKey(session.engine, session.sessionId, session.workspacePath);
  const { byKey } = useSideQuestions.getState();
  const history = (byKey[key]?.items ?? [])
    .flatMap((item) => (item.answer === null ? [] : [{ question: item.question, response: item.answer }]))
    .slice(-MAX_HISTORY);
  const id = crypto.randomUUID();
  const { bySession, streamingByKey } = useChatStore.getState();
  const error: SideQuestionError | null =
    !answersSideQuestions(session.engine) ? { kind: "engine" }
    : session.sessionId !== null ? null
    : streamingByKey[key] || bySession[key]?.messages.length ? { kind: "starting" }
    : { kind: "empty" };
  change(key, (thread) => ({ open: true, items: [...thread.items, { id, question, answer: null, error }] }));
  if (error) return;
  try {
    const target = { workspacePath: session.workspacePath, sessionId: session.sessionId, ...how };
    settle(key, id, { answer: await ipc.sideQuestion(target, question, history, id) });
  } catch (reason) {
    settle(key, id, { error: errorFrom(reason) });
  }
}

/** `/btw` alone: the answers got so far, back on screen. */
export function reopenSideQuestions(session: ActiveSession): void {
  watch();
  const key = sessionKey(session.engine, session.sessionId, session.workspacePath);
  change(key, (thread) => ({ ...thread, open: true }));
}

function stopWaiting(items: readonly SideQuestion[]): void {
  for (const item of items.filter(isWaiting)) void ipc.contextSummaryCancel(item.id).catch(() => {});
}

/** Answers stay for a later `/btw`; one still on its way is given up, and what failed goes. */
export function closeSideQuestions(key: string): void {
  const thread = useSideQuestions.getState().byKey[key];
  if (!thread) return;
  stopWaiting(thread.items);
  change(key, () => ({ open: false, items: thread.items.filter((item) => item.answer !== null) }));
}
