import type { SessionMeta, Workspace } from "@thock/ipc";
import type { AiChatThread } from "../../components/application/ai-chat/sidebar-types";
import type { ChatOrder } from "./chat-order";

const DAY_MS = 86_400_000;

/**
 * Projects by their most recent message, pinned ones first. One without
 * conversations counts from when it was added or last opened, so a new project
 * does not start at the bottom. Ties keep the order they came in.
 *
 * `owner` gives the project path a session is listed under; a worktree's
 * conversations count for its parent row too.
 */
export function byLastMessage(
  parents: readonly Workspace[],
  childrenByParent: ReadonlyMap<string, readonly Workspace[]>,
  sessions: readonly SessionMeta[],
  owner: (path: string) => string | null,
): Workspace[] {
  const latest = new Map<string, number>();
  for (const session of sessions) {
    const path = owner(session.workspacePath);
    if (path === null) continue;
    latest.set(path, Math.max(latest.get(path) ?? 0, session.updatedAt ?? 0));
  }
  const at = new Map<string, number>();
  for (const parent of parents) {
    const rows = [parent, ...(childrenByParent.get(parent.id) ?? [])];
    const message = Math.max(...rows.map((row) => latest.get(row.path) ?? 0));
    at.set(parent.id, message || (parent.lastOpenedAt ?? 0));
  }
  return [...parents].sort(
    (a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || at.get(b.id)! - at.get(a.id)!,
  );
}

/**
 * A project's chats in the order the user gave them; without one they stay as
 * they come, by last message. Pinned ones are always first. A chat the order
 * does not name goes on top when its last message is newer than the order,
 * else below: what was put somewhere stays there, and what is new is in sight.
 */
export function arrangeChats<T extends { id?: string; pinned?: boolean; updatedAt?: number }>(
  threads: readonly T[],
  order: ChatOrder | null | undefined,
): T[] {
  if (!order) return [...threads];
  const place = new Map(order.ids.map((id, index) => [id, index]));
  const rank = (thread: T) => place.get(thread.id ?? "") ?? ((thread.updatedAt ?? 0) > order.at ? -1 : order.ids.length);
  return [...threads].sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || rank(a) - rank(b));
}

/** `all` with `key` moved before `others[index]`, or right after the last of
 *  `others`: the rows in sight. Those hidden among them keep their place. */
export function moveAmong(all: readonly string[], key: string, others: readonly string[], index: number): string[] {
  const next = all.filter((id) => id !== key);
  const before = others[index];
  const after = others.at(-1);
  const at = before !== undefined ? next.indexOf(before) : after !== undefined ? next.indexOf(after) + 1 : -1;
  if (at < 0 || (before === undefined && at === 0)) return [...all];
  next.splice(at, 0, key);
  return next;
}

/**
 * What an order names after a move: the chats in sight as they are now, then
 * those already placed and hidden. The hidden ones it does not name keep going
 * by last message. With `limit` chats before "show more" (null = all shown),
 * the moved one never goes past it: only one that is `kept` shows there.
 */
export function orderAfterMove(
  inSight: readonly string[],
  key: string,
  others: readonly string[],
  index: number,
  options: { placed: readonly string[]; limit: number | null; kept: boolean },
): string[] {
  let next = moveAmong(inSight, key, others, index);
  if (options.limit !== null && !options.kept && next.indexOf(key) >= options.limit) {
    next = next.filter((id) => id !== key);
    next.splice(Math.max(0, options.limit - 1), 0, key);
  }
  const seen = new Set(next);
  return [...next, ...options.placed.filter((id) => !seen.has(id))];
}

/** One "show more" never hides, whatever its age or place. */
export const isKept = (thread: AiChatThread, keep: (thread: AiChatThread) => boolean): boolean =>
  Boolean(thread.isDraft || thread.pinned || thread.streaming || thread.retrying || thread.unseen || keep(thread));

/**
 * The conversations a project shows before "show more": the first `limit`
 * among those with a message in the last `days` (0 = any age). One that needs
 * the user, is at work, open, pinned or not sent yet is never left out,
 * whatever its age or place.
 */
export function shownThreads(
  threads: readonly AiChatThread[],
  options: { limit: number; days: number; now: number; keep: (thread: AiChatThread) => boolean },
): AiChatThread[] {
  const since = options.days > 0 ? options.now - options.days * DAY_MS : 0;
  let room = options.limit;
  return threads.filter((thread) => {
    const kept = isKept(thread, options.keep);
    const recent = !thread.updatedAt || thread.updatedAt >= since;
    if (!kept && (!recent || room <= 0)) return false;
    room -= 1;
    return true;
  });
}
