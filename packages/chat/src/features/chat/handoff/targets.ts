import type { SessionMeta, Workspace } from "@thock/ipc";
import { sessionTitle } from "@thock/ipc/session-title";
import { sessionKey, type ActiveSession } from "../store/persistence";

export interface HandoffTarget {
  key: string;
  engine: string;
  sessionId: string | null;
  workspacePath: string;
  title: string;
  state: "current" | "working" | null;
}

export interface HandoffGroup {
  path: string;
  name: string;
  targets: HandoffTarget[];
}

/** Text to compare: no case, no accents. */
export const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Conversations of a project listed before the user searches. */
export const PER_PROJECT = 4;

/**
 * The conversations something can be passed to, by project: the current one
 * and its project first, then the ones at work, then the latest. A search
 * looks through all of them.
 */
export function handoffGroups(
  input: {
    active: ActiveSession | null;
    openTabs: readonly ActiveSession[];
    sessions: readonly SessionMeta[];
    workspaces: readonly Workspace[];
    archived: readonly string[];
    streaming: Readonly<Record<string, true>>;
  },
  query: string,
  labels: { untitled: string; newChat: string },
): HandoffGroup[] {
  const { active, workspaces, streaming } = input;
  const activeKey = active && sessionKey(active.engine, active.sessionId, active.workspacePath);
  const words = fold(query).split(/\s+/).filter(Boolean);
  const groups = new Map<string, HandoffGroup>();
  const nameOf = (path: string) =>
    workspaces.find((w) => w.path === path)?.name || path.split(/[/\\]/).filter(Boolean).pop() || path;
  const hidden = new Set(workspaces.filter((w) => input.archived.includes(w.id)).map((w) => w.path));
  if (active) groups.set(active.workspacePath, { path: active.workspacePath, name: nameOf(active.workspacePath), targets: [] });
  for (const { path } of workspaces) {
    if (!hidden.has(path) && !groups.has(path)) groups.set(path, { path, name: nameOf(path), targets: [] });
  }
  const add = (session: Pick<ActiveSession, "engine" | "sessionId" | "workspacePath">, title: string) => {
    const group = groups.get(session.workspacePath);
    if (!group) return;
    const key = sessionKey(session.engine, session.sessionId, session.workspacePath);
    if (group.targets.some((target) => target.key === key)) return;
    group.targets.push({
      key,
      engine: session.engine,
      sessionId: session.sessionId,
      workspacePath: session.workspacePath,
      title,
      state: key === activeKey ? "current" : streaming[key] ? "working" : null,
    });
  };
  // Chats opened and not used yet have no entry among the sessions.
  for (const tab of input.openTabs) if (!tab.sessionId) add(tab, labels.newChat);
  for (const session of [...input.sessions].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))) {
    add(session, sessionTitle(session, labels.untitled));
  }
  const rank = { current: 0, working: 1 } as const;
  return [...groups.values()].flatMap((group) => {
    const matching = group.targets
      .filter((target) => words.every((word) => fold(`${target.title} ${group.name}`).includes(word)))
      .sort((a, b) => (a.state ? rank[a.state] : 2) - (b.state ? rank[b.state] : 2));
    const targets = words.length ? matching : matching.filter((target, i) => i < PER_PROJECT || target.state !== null);
    const own = group.path === active?.workspacePath;
    return targets.length || (own && !words.length) ? [{ ...group, targets }] : [];
  });
}
