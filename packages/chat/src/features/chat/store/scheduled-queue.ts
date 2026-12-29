import type { QueuedMessage } from "./stream";

/** The clock of a timer can stop while the computer sleeps, and a due message
 *  may find its chat busy: look again at least this often. */
export const MAX_QUEUE_WAIT_MS = 5 * 60_000;

/** The oldest message that may leave now: one that waits for its moment does
 *  not hold back those behind it, nor does one stopped by the spending cap.
 *  One being changed does: what is behind it was written to come after. */
export function nextToSend(queue: readonly QueuedMessage[], now: number): QueuedMessage | undefined {
  const next = queue.find((item) => item.waits !== "spend" && !item.refused && (item.sendAt === undefined || item.sendAt <= now));
  return next?.editing === undefined ? next : undefined;
}

/** How long until a waiting message needs a look; null when none waits. */
export function nextQueueCheck(queues: Iterable<readonly QueuedMessage[]>, now: number): number | null {
  let wait: number | null = null;
  for (const queue of queues) {
    for (const { sendAt } of queue) {
      if (sendAt === undefined) continue;
      const left = sendAt > now ? Math.min(sendAt - now, MAX_QUEUE_WAIT_MS) : MAX_QUEUE_WAIT_MS;
      wait = wait === null ? left : Math.min(wait, left);
    }
  }
  return wait;
}
