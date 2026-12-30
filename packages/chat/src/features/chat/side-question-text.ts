import type { Message } from "@thock/ipc";
import { readPrompt } from "./attachment-refs";
import { compactSummaryText, isCompactCommandRow, isCompactSummaryRow, isResumeNudgeRow } from "./internal-rows";

/**
 * A conversation in words, for a model that cannot read the stored one: `/btw`
 * answers from it with every engine, also about the reply being written.
 */

/** Characters in all. The backend has a limit of its own, in bytes. */
export const CONVERSATION_CHARS = 90_000;
const ARGS_CHARS = 600;
const RESULT_CHARS = 1_500;
const ATTACHED_CHARS = 4_000;
const FIRST_CHARS = 1_000;

function cut(text: string, max: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= max) return trimmed;
  // Never half an emoji.
  return `${trimmed.slice(0, max).replace(/[\uD800-\uDBFF]$/, "").trimEnd()}…`;
}

const words = (value: unknown): string => (value == null ? "" : typeof value === "string" ? value : JSON.stringify(value));

function userText(prompt: string): string {
  const { text, texts, files, names } = readPrompt(prompt);
  return [
    text.trim(),
    ...texts.map((pasted) => `[Attached${pasted.name ? ` "${pasted.name}"` : ""}]\n${cut(pasted.text, ATTACHED_CHARS)}`),
    ...files.map((path) => `[Attached file ${path}]`),
    ...names.map((name) => `[Attached image${name ? ` "${name}"` : ""}]`),
  ].filter(Boolean).join("\n");
}

function rowText(row: Message): string {
  if (isCompactSummaryRow(row)) return `Summary of what came before:\n${compactSummaryText(row.text)}`;
  if (isCompactCommandRow(row) || isResumeNudgeRow(row)) return "";
  if (row.role === "tool") {
    const args = cut(words(row.args) || (row.path ?? ""), ARGS_CHARS);
    const result = cut(words(row.result), RESULT_CHARS);
    return `Tool ${row.text}${args ? `: ${args}` : ""}${result ? `\nResult: ${result}` : ""}`;
  }
  const said = row.role === "user" ? userText(row.text) : row.role === "assistant" ? row.text.trim() : "";
  return said && `${row.role === "user" ? "User" : "Assistant"}: ${said}`;
}

/** `firstRequest`: how the chat began, for when its start is not loaded. */
export function conversationText(messages: readonly Message[], firstRequest?: string, budget = CONVERSATION_CHARS): string {
  const kept: string[] = [];
  let left = budget;
  let whole = true;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const text = rowText(messages[i]);
    if (!text) continue;
    if (text.length > left) {
      // One huge last message still says how it ends.
      if (kept.length === 0) kept.push(`…${text.slice(-left).replace(/^[\uDC00-\uDFFF]/, "")}`);
      whole = false;
      break;
    }
    kept.push(text);
    left -= text.length + 2;
  }
  kept.reverse();
  if (kept.length === 0) return "";
  const loadedFirst = whole ? undefined : messages.find((row) => row.role === "user")?.text;
  const first = firstRequest ?? loadedFirst;
  if (first?.trim()) kept.unshift(`The chat began with this request, and what followed is left out here:\n${cut(readPrompt(first).text, FIRST_CHARS)}`);
  return kept.join("\n\n");
}
