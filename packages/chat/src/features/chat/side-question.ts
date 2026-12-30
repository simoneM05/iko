import { ipc, type ContextTarget } from "@thock/ipc";
import { errorText } from "@thock/ipc/errors";
import { composePrompt, type AttachmentRef } from "./attachment-refs";
import { getContextOff } from "./context-off";
import type { PastedText } from "./pasted-text";
import { conversationText } from "./side-question-text";
import { changeSideQuestion, changeSideThread, sideThread, useSideQuestions, type SideQuestion, type SideQuestionError } from "./side-question-threads";
import { useChatStore } from "./store";
import { sessionKey, type ActiveSession } from "./store/persistence";
import { resolveLaunchModel, resolveSessionEffort, resolveSessionProvider } from "./store/stream";

/**
 * `/btw`: a question about this conversation, answered in a small panel over
 * it (SideQuestionPanel) with what the conversation already holds. It is no
 * copy of the chat and never enters it. It leaves at once, also while a reply
 * is being written, with every engine (`side_question.rs`).
 */

/** Earlier ones that ride along with a new question. */
const MAX_HISTORY = 10;

export const keyOf = (session: ActiveSession) => sessionKey(session.engine, session.sessionId, session.workspacePath);

/** Nothing was said yet: there is nothing to ask about. */
export function nothingToAskAbout(session: ActiveSession): boolean {
  const { bySession, streamingByKey } = useChatStore.getState();
  const key = keyOf(session);
  return session.sessionId === null && !streamingByKey[key] && !bySession[key]?.messages.length;
}

function errorFrom(reason: unknown): SideQuestionError {
  const text = errorText(reason);
  if (text === "no conversation to ask about") return { kind: "empty" };
  if (text === "the model took too long") return { kind: "slow" };
  if (text === "the model tried to use a tool instead of answering") return { kind: "tool" };
  return { kind: "failed", reason: text };
}

const isWaiting = (item: SideQuestion) => item.answer === null && item.error === null;

function stopWaiting(items: readonly SideQuestion[]): void {
  for (const item of items.filter(isWaiting)) {
    ipc.contextSummaryCancel(item.id).catch((error) => console.warn("[btw] not stopped", error));
  }
}

let watching = false;

/** A closed tab waits for nothing, and takes its questions with it. From the
 *  first use: the chat store may still be loading when this module does. */
function watch(): void {
  if (watching) return;
  watching = true;
  useChatStore.subscribe((state, before) => {
    // A chat that gets its session id changes key: its questions move first.
    if (state.openTabs !== before.openTabs) queueMicrotask(dropClosed);
  });
}

function dropClosed(): void {
  const { byKey } = useSideQuestions.getState();
  const open = new Set(useChatStore.getState().openTabs.map(keyOf));
  const gone = Object.keys(byKey).filter((key) => !open.has(key));
  if (gone.length === 0) return;
  for (const key of gone) stopWaiting(byKey[key].items);
  useSideQuestions.setState({ byKey: Object.fromEntries(Object.entries(byKey).filter(([key]) => open.has(key))) });
}

/** What the next message of this chat would leave with. */
function launchOf(session: ActiveSession): { target: ContextTarget; effort: string | null } {
  const { bySession, models, efforts, providers } = useChatStore.getState();
  const { engine, sessionId, workspacePath } = session;
  const key = keyOf(session);
  const state = bySession[key];
  return {
    target: {
      workspacePath,
      sessionId,
      model: resolveLaunchModel(session, state, models[engine]) || null,
      providerId: resolveSessionProvider(session, state, providers[engine]) || null,
      ...(engine === "claude" ? { contextOff: getContextOff(key) } : {}),
    },
    effort: resolveSessionEffort(session, state, efforts[engine]) || null,
  };
}

async function answer(session: ActiveSession, item: SideQuestion, before: readonly SideQuestion[]): Promise<void> {
  const { bySession, sessions } = useChatStore.getState();
  const { messages = [], nextBefore } = bySession[keyOf(session)] ?? {};
  const meta = sessions.find((s) => s.engine === session.engine && s.sessionId === session.sessionId);
  const { target, effort } = launchOf(session);
  try {
    const text = await ipc.sideQuestion(target, {
      engine: session.engine,
      effort,
      question: item.prompt,
      history: before.flatMap((one) => (one.answer === null ? [] : [{ question: one.prompt, response: one.answer }])).slice(-MAX_HISTORY),
      conversation: conversationText(messages, nextBefore == null ? undefined : meta?.preview),
    }, item.id);
    changeSideQuestion(item.id, { answer: text });
  } catch (reason) {
    changeSideQuestion(item.id, { error: errorFrom(reason) });
  }
}

/** `texts` attached to the question go with it. Files and images do not: the
 *  answer comes without tools, so nothing could open them. */
export async function askSideQuestion(session: ActiveSession, question: string, refs: readonly AttachmentRef[] = [], texts: readonly PastedText[] = []): Promise<void> {
  watch();
  const key = keyOf(session);
  const before = sideThread(key).items;
  const prompt = composePrompt(question, refs.filter((ref) => ref.kind === "text"), texts);
  const item: SideQuestion = { id: crypto.randomUUID(), question, prompt, answer: null, error: null };
  changeSideThread(key, { open: true, focus: true, items: [...before, item] });
  await answer(session, item, before);
}

export async function retrySideQuestion(session: ActiveSession, id: string): Promise<void> {
  const { items } = sideThread(keyOf(session));
  const at = items.findIndex((item) => item.id === id);
  if (at < 0) return;
  // A new id: the backend may still be ending the old request.
  const again: SideQuestion = { ...items[at], id: crypto.randomUUID(), answer: null, error: null };
  changeSideThread(keyOf(session), { focus: true, items: items.map((item) => (item.id === id ? again : item)) });
  await answer(session, again, items.slice(0, at));
}

/** `/btw` alone: the panel, with the answers got so far. */
export function reopenSideQuestions(session: ActiveSession): void {
  watch();
  changeSideThread(keyOf(session), { open: true, focus: true });
}

/** Answers stay for a later `/btw`; one still on its way is given up, and what
 *  failed goes. */
export function closeSideQuestions(key: string): void {
  const { items } = sideThread(key);
  stopWaiting(items);
  changeSideThread(key, { open: false, focus: false, items: items.filter((item) => item.answer !== null) });
}
