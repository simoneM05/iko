import { useChatStore } from "@thock/chat/features/chat/store";
import { pendingInteractions } from "@thock/chat/features/chat/pending-interactions";
import type { Message } from "@thock/ipc";

/**
 * Permissions answered from the companion's card. The card may be looked at
 * for a second and clicked without the rest of the chat in view, so it only
 * offers the buttons when it can show the whole request, and an answer goes to
 * the request that was on it or to nobody.
 */

export type Decision = "allow" | "always" | "deny";

export interface PermissionAsk {
  /** Names this one request: chat, run and request id. */
  id: string;
  /** Everything the user would allow, in full. */
  text: string;
  decisions: Decision[];
}

/** What fits on the card. Longer requests are answered in the chat. */
const MAX_TEXT = 240;
const MAX_LINES = 6;

/** Input fields that change nothing about what is allowed. */
const REMARKS = new Set(["description", "timeout"]);
/** The field that says what a tool does, shown without its name. */
const SUBJECTS = ["command", "file_path", "path", "url", "query", "pattern"];

/** Direction marks could make a command read as another one. */
const visible = (text: string) =>
  text.replace(/\p{Bidi_Control}/gu, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);

function toolText(toolName: string, input: Record<string, unknown>): string {
  const fields = Object.entries(input).filter(([key]) => !REMARKS.has(key));
  const subject = SUBJECTS.find((key) => typeof input[key] === "string");
  const rest = fields.filter(([key]) => key !== subject);
  return [
    subject ? `${toolName}: ${String(input[subject])}` : toolName,
    ...(rest.length > 0 ? [JSON.stringify(Object.fromEntries(rest))] : []),
  ].join("\n");
}

type Question = NonNullable<Message["question"]>;

/** The answer each decision stands for, as the chat's own card would send it. */
function answersOf(question: Question): Partial<Record<Decision, Record<string, string> | null>> {
  if (question.permission) return { allow: { decision: "allow" }, deny: null };
  const spec = question.questions.length === 1 ? question.questions[0]! : null;
  if (question.kind !== "permission" || !spec) return {};
  const pick = (kind: string) => {
    const option = spec.options.find(({ label }) => question.kinds?.[label] === kind);
    return option && { [spec.answerKey ?? spec.question]: option.label };
  };
  const allow = pick("allow_once");
  if (!allow) return {};
  const always = pick("allow_always");
  return { allow, ...(always && { always }), deny: pick("reject_once") ?? null };
}

/** The request waiting in a chat, if it can be answered from the card. */
export function permissionAsk(key: string, messages: Message[]): PermissionAsk | null {
  const question = pendingInteractions(messages).question?.message.question;
  if (!question) return null;
  const answers = answersOf(question);
  if (!answers.allow) return null;
  const text = visible(
    question.permission
      ? toolText(question.permission.toolName, question.permission.input ?? {})
      : question.questions[0]!.question,
  ).trim();
  if (!text || text.length > MAX_TEXT || text.split("\n").length > MAX_LINES) return null;
  return {
    id: JSON.stringify([key, question.runId, question.requestId]),
    text,
    decisions: (["allow", "always", "deny"] as const).filter((decision) => answers[decision] !== undefined),
  };
}

const answering = new Set<string>();
/** The chat hears about the outcome a moment after the answer left: until
 *  then the request still looks open, and must not be answered twice. */
const SETTLE_MS = 3_000;

/** Sends the answer through the chat's own path. Does nothing for a request
 *  that is not waiting any more, or that was answered a moment ago. */
export async function answerPermission(id: string, decision: Decision): Promise<void> {
  if (answering.has(id)) return;
  let key: unknown;
  try {
    [key] = JSON.parse(id) as unknown[];
  } catch {
    return;
  }
  if (typeof key !== "string") return;
  const { bySession, respondToQuestion } = useChatStore.getState();
  const messages = bySession[key]?.messages ?? [];
  // The same check that put the buttons there, on the chat as it is now.
  const ask = permissionAsk(key, messages);
  if (ask?.id !== id || !ask.decisions.includes(decision)) return;
  const message = pendingInteractions(messages).question!.message;
  answering.add(id);
  try {
    await respondToQuestion(key, message.actionSeq ?? message.seq, answersOf(message.question!)[decision] ?? null);
  } finally {
    window.setTimeout(() => answering.delete(id), SETTLE_MS);
  }
}
