import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { useTranslation } from "react-i18next";
import type { AiChatRepoSection } from "@thock/chat/components/application/ai-chat/sidebar-types";
import { IconButton, ThockMark, kx } from "@thock/ui/kit/primitives";
import { useShortcutKeys } from "@thock/workbench/features/shortcuts/keys";

export const RAIL_WIDTH = 52;

/**
 * The sidebar when it is closed on a wide window: a column of icons instead
 * of nothing, so new conversation, search, home, the projects and settings
 * stay one click away. A project button opens the sidebar on that project;
 * a dot marks conversations waiting for an answer.
 */
export function ShellRail(props: {
  sections: AiChatRepoSection[];
  /** Conversation ids waiting for an answer: their project gets a dot. */
  waitingIds: ReadonlySet<string>;
  homeActive: boolean;
  onExpand: () => void;
  onHome: () => void;
  onNewConversation: () => void;
  onOpenPalette: () => void;
  onOpenSettings: () => void;
}) {
  const { t } = useTranslation();
  const keys = {
    sidebar: useShortcutKeys("toggleSidebar"),
    newConversation: useShortcutKeys("newSession"),
    palette: useShortcutKeys("commandPalette"),
    settings: useShortcutKeys("openSettings"),
  };
  const projects = props.sections.flatMap((section) => section.repos).filter((repo) => repo.id);
  return (
    <nav aria-label={t("shell.rail")} style={{ width: RAIL_WIDTH }} className="flex h-full shrink-0 flex-col items-center gap-1 pt-2 pb-2">
      <div className="flex h-8 items-center" data-tauri-drag-region>
        <ThockMark size={22} />
      </div>
      <IconButton icon="sidebarOpen" label={t("shell.expandSidebar")} shortcut={keys.sidebar ?? undefined} onClick={props.onExpand} />
      <IconButton
        icon="home"
        label={t("shell.home")}
        onClick={props.onHome}
        className={kx(props.homeActive && "bg-selected text-fg-1")}
      />
      <IconButton icon="newConversation" label={t("shell.newConversation")} shortcut={keys.newConversation ?? undefined} onClick={props.onNewConversation} />
      <IconButton icon="search" label={t("shell.search")} shortcut={keys.palette ?? undefined} onClick={props.onOpenPalette} />
      <div className="my-1 h-px w-6 bg-line" aria-hidden />
      <ul role="list" className="flex min-h-0 flex-1 flex-col items-center gap-1 overflow-y-auto">
        {projects.map((repo) => (
          <li key={repo.id} className="relative">
            <PlainButton
              title={repo.label}
              aria-label={repo.label}
              onClick={props.onExpand}
              className="flex size-8 cursor-pointer items-center justify-center rounded-md border border-line bg-sheet text-small font-medium text-fg-2 uppercase transition-colors duration-(--k-dur-instant) hover:border-line-strong hover:text-fg-1"
            >
              {repo.label.slice(0, 2)}
            </PlainButton>
            {hasWaiting(repo, props.waitingIds) && (
              <span
                aria-label={t("shell.waitingForYou")}
                className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-waiting-solid ring-2 ring-sheet"
              />
            )}
          </li>
        ))}
      </ul>
      <IconButton icon="settings" label={t("shell.settings")} shortcut={keys.settings ?? undefined} onClick={props.onOpenSettings} />
    </nav>
  );
}

function hasWaiting(repo: AiChatRepoSection["repos"][number], waitingIds: ReadonlySet<string>): boolean {
  return (
    repo.threads.some((thread) => thread.id != null && waitingIds.has(thread.id)) ||
    (repo.worktrees ?? []).some((wt) => hasWaiting(wt, waitingIds))
  );
}
