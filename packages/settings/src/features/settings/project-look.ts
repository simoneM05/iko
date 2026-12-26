/** How a project looks and what is known of it, for the projects pages: its
 *  colour, its chats, when it was last used. Reads only the chat store. */
import { useMemo } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import { useChatStore } from "@thock/chat/features/chat/store";
import { ownerWorkspacePath } from "@thock/chat/features/chat/session-owner";
import type { SessionMeta, Workspace } from "@thock/ipc";
import { sessionTitle } from "@thock/ipc/session-title";
import { isProjectIcon, type ProjectIconName } from "@thock/ui/kit/project-icons";

/** The colour comes from the icon: nothing else is stored for it. */
export const PROJECT_COLORS: Record<ProjectIconName, string> = {
  folder: "#8e98a6",
  code: "#4c8dff",
  terminal: "#3fb27f",
  rocket: "#f0703a",
  globe: "#22a7cd",
  smartphone: "#a58bf0",
  server: "#6d8bb0",
  database: "#3fb27f",
  cloud: "#5aa9f0",
  cpu: "#8e98a6",
  keyboard: "#a58bf0",
  bot: "#7a6cff",
  shield: "#3fb27f",
  wrench: "#c08a5a",
  flask: "#c65bd8",
  puzzle: "#e0608a",
  gamepad: "#7a5cff",
  music: "#f0506e",
  camera: "#22b8cd",
  palette: "#e0608a",
  book: "#d9a03a",
  "graduation-cap": "#4c8dff",
  briefcase: "#b98554",
  "shopping-cart": "#f0a53a",
  house: "#3fa9a0",
  coffee: "#b98554",
  leaf: "#5fb14a",
  heart: "#e0607a",
  star: "#e3b341",
  zap: "#e3b341",
};
export const projectColor = (icon: string | null | undefined) => PROJECT_COLORS[isProjectIcon(icon) ? icon : "folder"];

export const folderName = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;

const DAY = 86_400_000;
/** Whole days between two moments, by the calendar. */
export function daysSince(ms: number, now = Date.now()): number {
  const midnight = (time: number) => new Date(time).setHours(0, 0, 0, 0);
  return Math.max(0, Math.round((midnight(now) - midnight(ms)) / DAY));
}

/** "today", "3 days ago", "2 weeks ago", "in November", "in 2024". */
export function whenText(t: TFunction, language: string, ms: number): string {
  const days = daysSince(ms);
  if (days < 7) return new Intl.RelativeTimeFormat(language, { numeric: "auto" }).format(-days, "day");
  if (days < 14) return t("pages.projects.aWeekAgo");
  if (days < 30) return new Intl.RelativeTimeFormat(language).format(-Math.floor(days / 7), "week");
  if (days < 330) return t("pages.projects.inMonth", { month: new Intl.DateTimeFormat(language, { month: "long" }).format(ms) });
  return t("pages.projects.inYear", { year: new Date(ms).getFullYear() });
}

export interface Project {
  id: string;
  path: string;
  /** What the sidebar calls it: the given name, or the folder's. */
  name: string;
  /** The folder's own name, back when the given one is emptied. */
  folder: string;
  icon: string | null;
  color: string;
  pinned: boolean;
  /** Put aside in the sidebar. */
  archived: boolean;
  /** "" = no group (also when its group is gone). */
  groupId: string;
  /** Engine its new chats start with; "" = none of its own. */
  engine: string;
  chats: number;
  last: SessionMeta | null;
  lastOpenedAt: number | null;
  /** Its git worktrees: part of it, never projects of their own. */
  worktrees: Workspace[];
}

/** A scan can list a chat before its first message: the sidebar hides it too. */
const isEmpty = (session: SessionMeta) =>
  session.messageCount === 0 && !session.pinned && !sessionTitle(session, "") && !session.preview?.trim();

export interface Projects {
  projects: Project[];
  /** The project a folder is in: itself, a subfolder, a worktree of it. */
  projectAt: (path: string) => Project | null;
}

export function useProjects(): Projects {
  const { workspaces, workspaceGroups, workspaceAliases, archivedWorkspaces, workspaceDefaultEngines, sessions } = useChatStore(
    useShallow((s) => ({
      workspaces: s.workspaces,
      workspaceGroups: s.workspaceGroups,
      workspaceAliases: s.workspaceAliases,
      archivedWorkspaces: s.archivedWorkspaces,
      workspaceDefaultEngines: s.workspaceDefaultEngines,
      sessions: s.sessions,
    })),
  );
  return useMemo(() => {
    const ids = new Set(workspaces.map((w) => w.id));
    const groups = new Set(workspaceGroups.map((g) => g.id));
    // A worktree whose project is gone stays reachable, as in the sidebar.
    const childOf = (w: Workspace) => (w.parentId && ids.has(w.parentId) ? w.parentId : null);
    const byId = new Map<string, Project>();
    for (const w of workspaces) {
      if (childOf(w)) continue;
      byId.set(w.id, {
        id: w.id,
        path: w.path,
        name: workspaceAliases[w.id]?.trim() || w.name,
        folder: w.name,
        icon: w.icon ?? null,
        color: projectColor(w.icon),
        pinned: w.pinned ?? false,
        archived: archivedWorkspaces.includes(w.id),
        groupId: w.groupId && groups.has(w.groupId) ? w.groupId : "",
        engine: workspaceDefaultEngines[w.id] ?? "",
        chats: 0,
        last: null,
        lastOpenedAt: w.lastOpenedAt,
        worktrees: [],
      });
    }
    const byPath = new Map<string, Project>();
    for (const w of workspaces) {
      const parent = childOf(w);
      const project = byId.get(parent ?? w.id);
      if (!project) continue;
      if (parent) project.worktrees.push(w);
      byPath.set(w.path, project);
    }
    const paths = workspaces.map((w) => w.path);
    const known = new Map<string, Project | null>();
    const projectAt = (path: string) => {
      const cached = known.get(path);
      if (cached !== undefined) return cached;
      const owner = ownerWorkspacePath(path, paths);
      const found = (owner !== null && byPath.get(owner)) || null;
      known.set(path, found);
      return found;
    };
    for (const session of sessions) {
      const project = projectAt(session.workspacePath);
      if (!project || isEmpty(session)) continue;
      project.chats += 1;
      if (!project.last || (session.updatedAt ?? 0) > (project.last.updatedAt ?? 0)) project.last = session;
    }
    const projects = [...byId.values()];
    return { projects: [...projects.filter((p) => p.pinned), ...projects.filter((p) => !p.pinned)], projectAt };
  }, [workspaces, workspaceGroups, workspaceAliases, archivedWorkspaces, workspaceDefaultEngines, sessions]);
}

/** The line under a project's name. */
export function useProjectLine(): (project: Project) => string {
  const { t, i18n } = useTranslation();
  return ({ archived, chats, last, lastOpenedAt }) => {
    if (archived) return t("pages.projects.aside");
    if (chats > 0) {
      const count = t("pages.projects.chats", { count: chats });
      return last?.updatedAt ? `${count}, ${whenText(t, i18n.language, last.updatedAt)}` : count;
    }
    return lastOpenedAt
      ? t("pages.projects.opened", { when: whenText(t, i18n.language, lastOpenedAt) })
      : t("pages.projects.noChats");
  };
}
