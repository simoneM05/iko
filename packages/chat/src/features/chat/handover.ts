/**
 * What a new chat takes from the one it goes on from ("Start again"): made
 * here from the messages, so it costs no request to any model. The model of
 * the new chat reads it with the first message.
 */
import type { ContextTarget, Message } from "@thock/ipc";
import { deriveEditedFiles } from "./components/agent-task-steps";
import { readPrompt } from "./attachment-refs";
import { isCompactCommandRow, isCompactSummaryRow, isResumeNudgeRow } from "./internal-rows";

type HandoverKind = "summary" | "earlier" | "asked" | "reply" | "files";

export interface HandoverPart {
  kind: HandoverKind;
  items: string[];
}

/** Kept beside the attachment while it is not sent. */
export interface Handover {
  parts: HandoverPart[];
  /** Asked for a summary instead, Claude reads the whole old chat. */
  source: ContextTarget | null;
  /** Tokens it would read. */
  sourceTokens: number;
}

const MAX_ASKED = 6;
const ASKED_CHARS = 600;
const LONG_CHARS = 4000;
const MAX_FILES = 30;

/** Read by a model, whatever the language of the interface. */
const HEADINGS: Record<HandoverKind, string> = {
  summary: "## Summary",
  earlier: "## Before that",
  asked: "## What the user asked",
  reply: "## Last answer",
  files: "## Files changed",
};
const INTRO = "Handover from an earlier chat of this project, which you cannot see:";

function cut(text: string, max: number): string {
  // By code point: an emoji is never cut in two.
  const points = Array.from(text.trim());
  return points.length <= max ? points.join("") : `${points.slice(0, max).join("").trimEnd()}…`;
}

function insideProject(path: string, workspacePath: string): string {
  const slashed = path.replace(/\\/g, "/");
  const root = workspacePath.replace(/\\/g, "/").replace(/\/+$/, "");
  return root && slashed.startsWith(`${root}/`) ? slashed.slice(root.length + 1) : slashed;
}

/** `firstRequest`: how the chat began, for when its start is not loaded. */
export function handoverParts(
  messages: readonly Message[],
  { workspacePath, firstRequest }: { workspacePath: string; firstRequest?: string },
): HandoverPart[] {
  let earlier = "";
  let reply = "";
  let asked: string[] = [];
  for (const message of messages) {
    if (isCompactSummaryRow(message)) {
      earlier = message.text;
      continue;
    }
    if (message.role === "assistant") {
      if (message.text.trim()) reply = message.text;
      continue;
    }
    if (message.role !== "user" || isCompactCommandRow(message) || isResumeNudgeRow(message)) continue;
    const { text, texts, from } = readPrompt(message.text);
    // Not something the user asked for.
    if (from) continue;
    // This chat began from another one itself: the thread is not lost.
    const before = texts.find((pasted) => pasted.summary);
    if (before) earlier = before.text;
    if (text.trim()) asked.push(cut(text, ASKED_CHARS));
  }
  const start = firstRequest?.trim() ? cut(readPrompt(firstRequest).text, ASKED_CHARS) : "";
  if (start && !asked.includes(start)) asked = [start, ...asked];
  // The first one says what the work is, the last ones where it got.
  if (asked.length > MAX_ASKED) asked = [asked[0], ...asked.slice(1 - MAX_ASKED)];
  const files = deriveEditedFiles([...messages]).slice(-MAX_FILES).map((path) => insideProject(path, workspacePath));
  const parts: HandoverPart[] = [
    { kind: "earlier", items: earlier.trim() ? [cut(earlier, LONG_CHARS)] : [] },
    { kind: "asked", items: asked },
    { kind: "reply", items: reply ? [cut(reply, LONG_CHARS)] : [] },
    { kind: "files", items: files },
  ];
  return parts.filter((part) => part.items.length > 0);
}

/** What the model reads; empty when nothing is left. */
export function handoverText(parts: readonly HandoverPart[], intro = INTRO): string {
  if (parts.length === 0) return "";
  const sections = parts.map(({ kind, items }) => {
    const list = kind === "asked" || kind === "files";
    // Lines of a longer item stay inside their bullet.
    const body = list ? items.map((item) => `- ${item.replace(/\n/g, "\n  ")}`).join("\n") : items.join("\n\n");
    return `${HEADINGS[kind]}\n${body}`;
  });
  return [intro, ...sections].join("\n\n");
}

/** Close enough to say "1.2k". */
export function roughTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/** The title of the old chat as the name of an attachment: it goes in a tag
 *  and in a `[reference]`. */
export function handoverName(title: string): string {
  return cut(title.replace(/["[\]<>]/g, "").replace(/\s+/g, " "), 40);
}
