import type { AiChatRepo, AiChatRepoSection } from "@thock/chat/components/application/ai-chat/sidebar-types";
import { chatsOf, type ListedChat } from "@thock/chat/features/chat/sidebar-order";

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

export function chatsInScope(sections: readonly AiChatRepoSection[], scope: string): ListedChat[] {
  const inside = scopedRepo(sections, scope);
  return inside ? chatsOf([inside.repo], inside.parent) : chatsOf(sections.flatMap((section) => section.repos));
}

/** The project a new chat has to start in because the sidebar is inside it and
 *  the open chat is elsewhere; null = where the open chat is. */
export function newChatProject(sections: readonly AiChatRepoSection[], scope: string, openId: string | null): string | null {
  const id = scopedRepo(sections, scope)?.repo.id ?? null;
  if (id === null) return null;
  return openId !== null && chatsInScope(sections, scope).some(({ thread }) => thread.id === openId) ? null : id;
}
