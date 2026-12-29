import type { Message } from "@thock/ipc";
import { ipc } from "@thock/ipc";
import { stripAgentBlock } from "@thock/agents/features/bots/agent-block";
import { arrivalOpensTurn } from "../arrivals";
import { readPrompt, shownText } from "../attachment-refs";
import { buildRows } from "./timeline-rows";
import { toolCommand, toolLine } from "./tool-line";

/** What the user wrote, as the bubble shows it: without the agent's own
 *  instructions, with the pasted texts and only the name of cited chats. */
export function questionText(message: Message): string {
  return shownText(readPrompt(stripAgentBlock(message.text).text));
}

/** The turn a reply closes: its question, or what came in from outside, and
 *  everything after it. */
function turnOf(messages: readonly Message[], reply: Message): Message[] {
  const end = messages.findIndex((message) => message.seq === reply.seq);
  if (end < 0) return [];
  let start = end;
  while (start > 0 && messages[start].role !== "user" && !arrivalOpensTurn((at) => messages[at]?.role, start)) start--;
  return messages.slice(start, end + 1);
}

/** The text that closes a turn: every segment after its last tool. */
export function answerText(messages: readonly Message[], reply: Message): string {
  const turn = turnOf(messages, reply);
  const lastTool = turn.findLastIndex((message) => message.role === "tool");
  const parts = turn.slice(lastTool + 1).filter((message) => message.role === "assistant").map((message) => message.text.trim());
  return parts.filter(Boolean).join("\n\n") || reply.text;
}

export function questionAndAnswer(messages: readonly Message[], reply: Message): string {
  const [question] = turnOf(messages, reply);
  const answer = answerText(messages, reply);
  return question?.role === "user" ? `${questionText(question)}\n\n${answer}` : answer;
}

/** The shell commands of the turn, one per line, ready to be run again. */
export function turnCommands(messages: readonly Message[], reply: Message): string {
  return buildRows(turnOf(messages, reply))
    .flatMap((row) => row.kind === "process" ? row.items : [])
    .filter((item) => item.type === "tool" && toolLine(item).kind === "shell")
    .map(toolCommand)
    .join("\n");
}

/** Questions and answers of the whole chat, in Markdown. */
export function chatText(messages: readonly Message[], you: string, engine: string): string {
  const out: string[] = [];
  let speaker = "";
  for (const row of buildRows([...messages])) {
    if (row.kind !== "msg") continue;
    const { role, text } = row.message;
    if (role !== "user" && role !== "assistant") continue;
    const name = role === "user" ? readPrompt(stripAgentBlock(text).text).from?.name ?? you : engine;
    if (name !== speaker) out.push(`**${name}**`);
    speaker = name;
    out.push(role === "user" ? questionText(row.message) : text.trim());
  }
  return out.join("\n\n");
}

/** Messages of the pages the timeline has not loaded yet, oldest first. */
export async function earlierMessages(engine: string, sessionId: string, before: number): Promise<Message[]> {
  const pages: Message[][] = [];
  let cursor: number | null = before;
  while (cursor) {
    const page: { messages: Message[]; nextBefore: number | null } = await ipc.loadSessionPage(engine, sessionId, 500, cursor);
    pages.unshift(page.messages);
    // A page that does not go back any further would be asked for forever.
    cursor = page.nextBefore && page.nextBefore < cursor ? page.nextBefore : null;
  }
  return pages.flat();
}
