import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { sessionTitle } from "@thock/ipc/session-title";
import { folderKey, useLooking } from "@thock/workbench/looking";
import { projectPlaces, type ProjectPlace } from "@thock/workbench/project-places";
import { useChatStore } from "./store";

/** Every open project, each with its worktrees under it and the last chat that
 *  works in each. */
export function useProjectPlaces(): ProjectPlace[] {
  const { t } = useTranslation();
  const workspaces = useChatStore((s) => s.workspaces);
  const sessions = useChatStore((s) => s.sessions);
  const lists = useLooking((s) => s.lists);
  const agents = useLooking((s) => s.agents);
  return useMemo(() => {
    const chats = new Map<string, string>();
    const untitled = t("chat.untitledSession");
    const byKey = new Map(sessions.map((session) => [`${session.engine}/${session.sessionId}`, session]));
    for (const session of [...sessions].sort((a, b) => (a.updatedAt ?? 0) - (b.updatedAt ?? 0))) chats.set(folderKey(session.workspacePath), sessionTitle(session, untitled));
    for (const [key, { path }] of Object.entries(agents)) {
      const session = byKey.get(key);
      if (session) chats.set(folderKey(path), sessionTitle(session, untitled));
    }
    return projectPlaces(workspaces, lists).map((place) => (place.worktree ? { ...place, chat: chats.get(folderKey(place.path)) } : place));
  }, [workspaces, lists, agents, sessions, t]);
}
