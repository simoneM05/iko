import { create } from "zustand";

/**
 * The `/btw` questions of each conversation and their answers, in memory. They
 * are no part of the conversation: no message, no transcript, no sidebar row.
 * No store imports, so the chat store can move them with the chat.
 */

/** `empty`: nothing to ask about yet. `tool`: the model wanted to do something
 *  instead of answering, and was stopped. */
export type SideQuestionError = { kind: "empty" | "slow" | "tool" } | { kind: "failed"; reason: string };

export interface SideQuestion {
  id: string;
  /** What the user typed. */
  question: string;
  /** The same with the texts attached to it, for the model. */
  prompt: string;
  /** Null while the answer is on its way, and when it failed. */
  answer: string | null;
  error: SideQuestionError | null;
}

export interface SideThread {
  open: boolean;
  items: SideQuestion[];
  /** The next question, while it is written. */
  draft: string;
  /** The cursor has to go to its field. */
  focus: boolean;
  /** Distance from the top right corner, once moved. */
  at?: { right: number; top: number };
}

const NONE: SideThread = { open: false, items: [], draft: "", focus: false };

export const useSideQuestions = create<{ byKey: Record<string, SideThread> }>(() => ({ byKey: {} }));

export const sideThread = (key: string): SideThread => useSideQuestions.getState().byKey[key] ?? NONE;

export function changeSideThread(key: string, patch: Partial<SideThread>): void {
  useSideQuestions.setState((s) => ({ byKey: { ...s.byKey, [key]: { ...(s.byKey[key] ?? NONE), ...patch } } }));
}

/** Under whatever key its chat has by now; nothing when it is gone. */
export function changeSideQuestion(id: string, patch: Partial<SideQuestion>): void {
  const found = Object.entries(useSideQuestions.getState().byKey).find(([, thread]) => thread.items.some((item) => item.id === id));
  if (!found) return;
  const [key, thread] = found;
  changeSideThread(key, { items: thread.items.map((item) => (item.id === id ? { ...item, ...patch } : item)) });
}

/** A new chat got its session id: its questions follow it. */
export function migrateSideQuestions(fromKey: string, toKey: string): void {
  const { [fromKey]: thread, ...others } = useSideQuestions.getState().byKey;
  if (!toKey || fromKey === toKey || !thread) return;
  useSideQuestions.setState({ byKey: { ...others, [toKey]: others[toKey] ?? thread } });
}
