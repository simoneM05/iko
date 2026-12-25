import { selectActiveMonitorStatuses } from "@thock/chat/features/chat/active-monitor";
import type { ChatStore } from "@thock/chat/features/chat/store/types";
import type { Message } from "@thock/ipc";

/** What the companion has to tell about the chats, from the same state the
 *  sidebar reads. No timers here: the caller asks `update` and `nextChange`. */

export type ActivityKind = "asking" | "error" | "done" | "working";

export interface ChatActivity {
  key: string;
  kind: ActivityKind;
  /** Epoch ms since when it is so. */
  since: number;
}

type ChatState = Pick<ChatStore, "bySession" | "pendingPlanReviewsByKey" | "streamingByKey">;

/** A result stays this long once the user is looking at that chat. */
export const SEEN_MS = 6_000;
/** An unseen "done" is old news after this; an error waits to be seen. */
export const DONE_MS = 10 * 60_000;

const PRIORITY: Record<ActivityKind, number> = { asking: 0, error: 1, done: 2, working: 2 };

interface Settled {
  kind: "done" | "error";
  at: number;
  seenAt: number | null;
}

export class ActivityTracker {
  private running = new Set<string>();
  private live = new Map<string, ChatActivity>();
  private readonly settled = new Map<string, Settled>();

  /** Chats that have something to tell, the most pressing first. */
  update(chat: ChatState, now: number, watching: (key: string) => boolean): ChatActivity[] {
    const running = new Set(Object.keys(chat.streamingByKey));
    for (const [key, session] of Object.entries(chat.bySession)) if (session.streaming) running.add(key);

    const live = new Map<string, ChatActivity>();
    for (const [key, status] of Object.entries(selectActiveMonitorStatuses(chat))) {
      const kind = status === "running" ? "working" : "asking";
      const before = this.live.get(key);
      live.set(key, before?.kind === kind ? before : { key, kind, since: now });
      this.settled.delete(key);
    }

    for (const key of this.running) {
      if (running.has(key) || live.has(key)) continue;
      const session = chat.bySession[key];
      // Gone: a new chat whose key became the real session id. Interrupted: the
      // user stopped it and knows.
      if (!session || session.interrupted) continue;
      this.settled.set(key, { kind: session.error ? "error" : "done", at: now, seenAt: null });
    }
    this.running = running;
    this.live = live;

    for (const [key, entry] of this.settled) {
      entry.seenAt = watching(key) ? (entry.seenAt ?? now) : null;
      const seen = entry.seenAt !== null && now - entry.seenAt >= SEEN_MS;
      if (seen || !chat.bySession[key] || (entry.kind === "done" && now - entry.at >= DONE_MS)) this.settled.delete(key);
    }

    const all = [...live.values(), ...[...this.settled].map(([key, { kind, at }]) => ({ key, kind, since: at }))];
    return all.sort((a, b) => PRIORITY[a.kind] - PRIORITY[b.kind] || b.since - a.since || a.key.localeCompare(b.key));
  }

  /** The user opened that chat: its result is no longer news. */
  acknowledge(key: string): void {
    this.settled.delete(key);
  }

  /** When a result expires with nothing else happening; null = never. */
  nextChange(): number | null {
    let next: number | null = null;
    for (const entry of this.settled.values()) {
      const times = [
        ...(entry.seenAt === null ? [] : [entry.seenAt + SEEN_MS]),
        ...(entry.kind === "done" ? [entry.at + DONE_MS] : []),
      ];
      for (const time of times) next = next === null ? time : Math.min(next, time);
    }
    return next;
  }
}

/** What a working chat is doing right now, for one short line. */
export type WorkingOn =
  | { kind: "task"; text: string }
  | { kind: "file"; name: string }
  | { kind: "tool"; name: string }
  | { kind: "thinking" };

/** Rows looked at: the state of a turn is always near its end. */
const LOOK_BACK = 80;

export function workingOn(messages: readonly Message[]): WorkingOn {
  let last: WorkingOn | null = null;
  for (let i = messages.length - 1; i >= Math.max(0, messages.length - LOOK_BACK); i--) {
    const message = messages[i]!;
    if (message.role === "user") break;
    const task = message.todos?.items.find((item) => item.status === "active")?.content.trim();
    if (task) return { kind: "task", text: task };
    // The newest list says nothing is in progress: older ones are out of date.
    if (message.todos?.replace) break;
    if (last === null && message.role === "tool") {
      const name = message.path?.split(/[\\/]/).filter(Boolean).at(-1);
      last = name ? { kind: "file", name } : { kind: "tool", name: message.text.trim() };
    } else if (last === null && message.role === "thinking") last = { kind: "thinking" };
  }
  return last ?? { kind: "thinking" };
}
