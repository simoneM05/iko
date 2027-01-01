import type { SessionMeta, Workspace } from "@thock/ipc";
import type { AiChatRepo, AiChatThread } from "../../components/application/ai-chat/sidebar-types";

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

/** A chat of the sidebar's one list, with the project or worktree it is in. */
export interface ListedChat {
  thread: AiChatThread;
  repo: AiChatRepo;
  /** The project `repo` is a worktree of. */
  parent?: AiChatRepo;
}

/** The chats of these projects, worktrees after their project. */
export function chatsOf(repos: readonly AiChatRepo[], parent?: AiChatRepo): ListedChat[] {
  return repos.flatMap((repo) => [
    ...repo.threads.map((thread) => ({ thread, repo, parent })),
    ...chatsOf(repo.worktrees ?? [], repo),
  ]);
}

/** What a chat is doing for the user, most urgent first. */
export const CHAT_STATES = ["waiting", "working", "unread", "idle"] as const;
export type ChatState = (typeof CHAT_STATES)[number];

export function chatState(thread: AiChatThread, waitingIds: ReadonlySet<string>): ChatState {
  if (thread.id != null && waitingIds.has(thread.id)) return "waiting";
  if (thread.streaming || thread.retrying) return "working";
  return thread.unseen ? "unread" : "idle";
}

/** The parts of the list: by day of the last message, after the chats not sent
 *  yet and the pinned ones. A chat's state never moves it. */
export const CHAT_PARTS = ["draft", "pinned", "today", "yesterday", "week", "older"] as const;
export type ChatPart = (typeof CHAT_PARTS)[number];

/** The midnight that starts the day `days` before the one of `now`. */
function dayStart(now: number, days = 0): number {
  const day = new Date(now);
  // Set as a date, not in milliseconds: a day can last 23 or 25 hours.
  day.setHours(0, 0, 0, 0);
  day.setDate(day.getDate() - days);
  return day.getTime();
}

export function chatPart(thread: AiChatThread, now: number): ChatPart {
  if (thread.isDraft) return "draft";
  if (thread.pinned) return "pinned";
  const at = thread.updatedAt ?? 0;
  if (at >= dayStart(now)) return "today";
  if (at >= dayStart(now, 1)) return "yesterday";
  return at >= dayStart(now, 6) ? "week" : "older";
}

/** By last message, newest first; ties keep the order they came in. */
export function newestFirst(chats: readonly ListedChat[]): ListedChat[] {
  return [...chats].sort((a, b) => (b.thread.updatedAt ?? 0) - (a.thread.updatedAt ?? 0));
}

/**
 * The chats before "show more". Always there: those `keep` asks for, the ones
 * not sent yet or pinned, and those of today and yesterday. Of the older ones,
 * the last `perProject` of each project, so a busy one does not bury the
 * others, with a message in the last `days` (0 = any age). `extra` more are
 * taken from the rest, newest first. The order never changes.
 */
export function shownChats(
  chats: readonly ListedChat[],
  options: { perProject: (repo: AiChatRepo) => number; days: number; now: number; keep: (thread: AiChatThread) => boolean; extra: number },
): ListedChat[] {
  const since = options.days > 0 ? options.now - options.days * DAY_MS : 0;
  const recent = dayStart(options.now, 1);
  const taken = new Map<AiChatRepo, number>();
  let extra = options.extra;
  return chats.filter(({ thread, repo }) => {
    // It takes no place: starting a chat must not hide another.
    if (thread.isDraft) return true;
    const at = thread.updatedAt;
    const count = taken.get(repo) ?? 0;
    if ((!at || at >= since) && count < options.perProject(repo)) {
      taken.set(repo, count + 1);
      return true;
    }
    if (thread.pinned || (at !== undefined && at >= recent) || options.keep(thread)) return true;
    return extra-- > 0;
  });
}
