import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { Work } from "@thock/git/features/git/panel/work";
import { sessionTitle } from "@thock/ipc/session-title";
import type { SessionMeta, Workspace } from "@thock/ipc";
import { folderKey, useLooking, type Look } from "@thock/workbench/looking";
import { useChatStore } from "./store";

const keyOf = ({ engine, sessionId }: SessionMeta) => `${engine}/${sessionId}`;
const pullNumber = (url: string | null | undefined) => Number(url?.match(/\/pull\/(\d+)/)?.[1]) || undefined;

/** The chat of each folder: one at work before the others, then the last used.
 *  A chat counts where its agent works, which may be another worktree. */
export function worksOf({ sessions, workspaces, agents, streaming, untitled }: {
  sessions: readonly SessionMeta[];
  workspaces: readonly Workspace[];
  agents: Readonly<Record<string, Look>>;
  /** Keys of the chats being answered. */
  streaming: ReadonlySet<string>;
  untitled: string;
}): Work[] {
  const known = new Map(workspaces.map(({ path, kind }) => [folderKey(path), { path, apart: kind === "worktree" }]));
  const found = new Map<string, { work: Work; at: number }>();
  for (const session of sessions) {
    const key = keyOf(session);
    const agent = agents[key];
    const place = known.get(folderKey(agent?.path ?? session.workspacePath));
    const path = agent?.path ?? place?.path ?? session.workspacePath;
    const working = streaming.has(key);
    const at = session.updatedAt ?? 0;
    const last = found.get(folderKey(path));
    if (last && (last.work.working !== working ? last.work.working : last.at >= at)) continue;
    // The folder of a project changes branch: its chats' pull requests may be of another one.
    const pull = agent || place?.apart ? pullNumber(session.pullUrl) : undefined;
    found.set(folderKey(path), { at, work: { path, title: sessionTitle(session, untitled), engine: session.engine, working, pull } });
  }
  return [...found.values()].map(({ work }) => work);
}

/** Which chat works in each folder, for the Git page. */
export function useWorks(): Work[] {
  const { t } = useTranslation();
  const sessions = useChatStore((s) => s.sessions);
  const workspaces = useChatStore((s) => s.workspaces);
  const agents = useLooking((s) => s.agents);
  // Joined to a string: the store changes at every piece of an answer.
  const streaming = useChatStore((s) => Object.entries(s.bySession).filter(([, { streaming }]) => streaming).map(([key]) => key).sort().join("\n"));
  return useMemo(
    () => worksOf({ sessions, workspaces, agents, streaming: new Set(streaming.split("\n")), untitled: t("chat.untitledSession") }),
    [sessions, workspaces, agents, streaming, t],
  );
}
