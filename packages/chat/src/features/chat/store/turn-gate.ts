import type { QueuedMessage } from "./stream";
import { nextToSend } from "./scheduled-queue";

/**
 * How many agents may work at once (Settings › General › Agents at work).
 * A message that finds every place taken stays in its chat's own queue, marked
 * `waits: "slot"`, and leaves when a turn ends anywhere in the app: the oldest
 * one first, so one busy chat cannot hold the others back.
 */

export interface WaitingChat {
  key: string;
  queue: readonly QueuedMessage[];
}

/** `running`: chats with a turn in flight or being launched. 0 = no limit. */
export function hasFreeSlot(running: number, max: number): boolean {
  return max <= 0 || running < max;
}

/** The message that has waited longest for a free place, or null. */
export function nextInLine(chats: Iterable<WaitingChat>, now: number): { key: string; item: QueuedMessage } | null {
  let first: { key: string; item: QueuedMessage } | null = null;
  for (const { key, queue } of chats) {
    if (!queue.some((item) => item.waits === "slot")) continue;
    // The chat's own order holds: what leaves is its head, marked or not.
    const item = nextToSend(queue, now);
    if (item && (!first || item.queuedAt < first.item.queuedAt)) first = { key, item };
  }
  return first;
}
