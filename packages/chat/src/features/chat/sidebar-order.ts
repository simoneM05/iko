import type { SessionMeta, Workspace } from "@thock/ipc";
import type { AiChatThread } from "../../components/application/ai-chat/sidebar-types";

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
    const kept =
      thread.isDraft || thread.pinned || thread.streaming || thread.retrying || thread.unseen || options.keep(thread);
    const recent = !thread.updatedAt || thread.updatedAt >= since;
    if (!kept && (!recent || room <= 0)) return false;
    room -= 1;
    return true;
  });
}
