import type { SessionMeta } from "@thock/ipc";
import type { ActiveSession } from "./persistence";

const DAY_MS = 24 * 3600 * 1000;

/** Chats to archive by themselves: nothing said for `days`, not pinned, not
 *  open in a tab, not running. A chat without a date is left alone. */
export function idleChats(
  sessions: readonly SessionMeta[],
  days: number,
  busy: { openTabs: readonly ActiveSession[]; isRunning: (session: SessionMeta) => boolean },
  nowMs: number,
): SessionMeta[] {
  if (days <= 0) return [];
  const before = nowMs - days * DAY_MS;
  const open = new Set(busy.openTabs.map((tab) => `${tab.engine}/${tab.sessionId}`));
  return sessions.filter((session) => {
    const last = session.updatedAt ?? session.createdAt;
    return (
      last !== null &&
      last < before &&
      !session.pinned &&
      !open.has(`${session.engine}/${session.sessionId}`) &&
      !busy.isRunning(session)
    );
  });
}
