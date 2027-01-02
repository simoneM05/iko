import type { AiChatRepo, AiChatRepoSection } from "@thock/chat/components/application/ai-chat/sidebar-types";
import { chatsOf, type ListedChat } from "@thock/chat/features/chat/sidebar-order";
import type { Look } from "@thock/workbench/looking";
import type { ProjectPlace } from "@thock/workbench/project-places";

export type Agents = Readonly<Record<string, Look>>;

/** The project the sidebar is "inside" (`sidebarScope` in ui-prefs.ts): its
 *  chats alone are listed, its worktrees' too. Without one, all of them. */

/** null = all the projects, also when the one chosen is not there any more. */
export function scopedRepo(sections: readonly AiChatRepoSection[], scope: string): { repo: AiChatRepo; parent?: AiChatRepo } | null {
  if (!scope) return null;
  for (const { repos } of sections) {
    for (const parent of repos) {
      if (parent.id === scope) return { repo: parent };
      const repo = parent.worktrees?.find((worktree) => worktree.id === scope);
      if (repo) return { repo, parent };
    }
  }
  return null;
}

/** In a worktree also the chats that only work there: their agent went to it
 *  from the project's folder. */
export function chatsInScope(sections: readonly AiChatRepoSection[], scope: string, agents: Agents = {}): ListedChat[] {
  const inside = scopedRepo(sections, scope);
  if (!inside) return chatsOf(sections.flatMap((section) => section.repos));
  const own = chatsOf([inside.repo], inside.parent);
  if (!inside.parent) return own;
  const had = new Set(own.map(({ thread }) => thread.id));
  const visiting = chatsOf([inside.parent]).filter(({ thread }) => thread.id != null && !had.has(thread.id) && agents[thread.id]?.path === inside.repo.path);
  return [...own, ...visiting];
}

const FOUND = "worktree:";
/** A worktree Kitsubi does not list: its row has no menu, and choosing it lists it. */
export const isFound = (id: string) => id.startsWith(FOUND);
export const foundPlace = (places: readonly ProjectPlace[], id: string) => (isFound(id) ? places.find((place) => `${FOUND}${place.path}` === id) : undefined);

/** The projects with the worktrees only git knows too. */
export function withFound(sections: AiChatRepoSection[], places: readonly ProjectPlace[]): AiChatRepoSection[] {
  const found = places.filter((place) => !place.listed && !place.missing);
  if (found.length === 0) return sections;
  return sections.map((section) => ({
    ...section,
    repos: section.repos.map((repo) => {
      const its = found.filter((place) => place.project === repo.path);
      return its.length === 0 ? repo : {
        ...repo,
        worktrees: [...(repo.worktrees ?? []), ...its.map(({ path, name, branch }): AiChatRepo => ({ id: `${FOUND}${path}`, path, label: name, threads: [], worktree: { branch: branch ?? name } }))],
      };
    }),
  }));
}

/** The project a new chat has to start in because the sidebar is inside it and
 *  the open chat is elsewhere; null = where the open chat is. */
export function newChatProject(sections: readonly AiChatRepoSection[], scope: string, openId: string | null): string | null {
  const id = scopedRepo(sections, scope)?.repo.id ?? null;
  if (id === null) return null;
  return openId !== null && chatsInScope(sections, scope).some(({ thread }) => thread.id === openId) ? null : id;
}
