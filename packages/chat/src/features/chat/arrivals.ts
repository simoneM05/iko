import type { Message } from "@thock/ipc";
import type { ArrivalPayload } from "@thock/ipc/events";

/** What came in from outside while the model was working: a message of another
 *  chat, the end of an agent or of a background command. Nobody typed it, so
 *  it is neither a question nor an answer. Same string as `ARRIVAL_ROLE` in
 *  `crates/thock-engine-api/src/arrivals.rs`. */
export const ARRIVAL_ROLE = "__arrival__";

/** What the row's `args` hold. */
export type Arrival = Omit<ArrivalPayload, "text" | "ts" | "kind"> & {
  /** "kitsubi": the user allowed what the agent asked for. The page finds it in a
   *  prompt (`agent-message.ts`), no engine sends it. */
  kind: ArrivalPayload["kind"] | "kitsubi";
};

export function isArrival(message: Pick<Message, "role">): boolean {
  return message.role === ARRIVAL_ROLE;
}

export function arrivalOf(message: Pick<Message, "args">): Arrival {
  const args = message.args as Arrival | null | undefined;
  return args?.kind ? args : { kind: "other" };
}

/** Something that came in when the answer was over opens a turn; what comes in
 *  while the work goes on is part of it. `roleAt`: the role of a message, by
 *  its place in the conversation. */
export function arrivalOpensTurn(roleAt: (index: number) => string | undefined, index: number): boolean {
  if (roleAt(index) !== ARRIVAL_ROLE) return false;
  let before = index - 1;
  while (roleAt(before) === ARRIVAL_ROLE) before--;
  return roleAt(before) === "assistant";
}

/** How far back the other half of an end can be: the two come seconds apart. */
const HALF_ROWS = 200;

/** The conversation with one more arrival. An agent that hands its work back
 *  is announced twice, by its report and by its end: they make one row, in the
 *  place of the first. */
export function withArrival(messages: Message[], { text, ts, ...arrival }: ArrivalPayload): Message[] {
  if (arrival.half && arrival.id) {
    for (let i = messages.length - 1; i >= Math.max(0, messages.length - HALF_ROWS); i--) {
      if (!isArrival(messages[i])) continue;
      const { half, ...first } = arrivalOf(messages[i]);
      if (first.id !== arrival.id || !half || half === arrival.half) continue;
      const end = half === "end" ? first : arrival;
      const whole: Message = {
        ...messages[i],
        text: messages[i].text || text,
        args: { ...first, name: first.name ?? arrival.name, status: end.status ?? first.status } satisfies Arrival,
      };
      return [...messages.slice(0, i), whole, ...messages.slice(i + 1)];
    }
  }
  return [...messages, {
    role: ARRIVAL_ROLE,
    text,
    ts: ts ?? new Date().toISOString(),
    args: arrival,
    seq: (messages.at(-1)?.seq ?? 0) + 1,
  }];
}

/** One line of the whole message: the first of what somebody wrote, the last
 *  of what a command printed. */
export function arrivalPreview(arrival: Arrival, text: string): string {
  const lines = text.split("\n").map((line) => line.trim()).filter((line) => /[\p{L}\p{N}]/u.test(line));
  const printed = arrival.kind === "command" || arrival.kind === "monitor";
  const line = (printed ? lines.at(-1) : lines[0]) ?? "";
  // Only the marks of Markdown that would show as they are.
  return printed ? line : line.replace(/^(?:#{1,6}|[-*>]|\d+\.)\s+/, "").replace(/\*\*|`/g, "");
}
