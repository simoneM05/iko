import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { useTranslation } from "react-i18next";
import type { AiChatRepoSection } from "@thock/chat/components/application/ai-chat/sidebar-types";
import type { IconName } from "@thock/ui/kit/icons";
import { Icon, IconButton, kx } from "@thock/ui/kit/primitives";
import { ProjectIcon } from "@thock/ui/kit/project-icons";
import { useShortcutKeys } from "@thock/workbench/features/shortcuts/keys";
import { VIEWS, type ShellView } from "./SidebarGroups";

/** 8px, a 32px button, 8px and the card's border. */
export const RAIL_WIDTH = 50;

/**
 * The sidebar when it is closed on a wide window: its icons, in the same
 * order and at the same point, without their labels. A project opens the
 * sidebar; the one of the open conversation is marked, and a dot says that
 * one of its conversations waits for an answer.
 */
export function ShellRail(props: {
  sections: AiChatRepoSection[];
  /** Conversation ids waiting for an answer: their project gets a dot. */
  waitingIds: ReadonlySet<string>;
  activeThreadId: string | null;
  view: ShellView;
  onExpand: () => void;
  onOpenView: (view: ShellView) => void;
  onNewConversation: () => void;
  onOpenSettings: () => void;
}) {
  const { t } = useTranslation();
  const newKeys = useShortcutKeys("newSession");
  const settingsKeys = useShortcutKeys("openSettings");
  const projects = props.sections.flatMap((section) => section.repos).filter((repo) => repo.id);
  return (
    <nav aria-label={t("shell.rail")} className="k-sidebar flex h-full min-h-0 w-full flex-col items-center">
      <div className="flex shrink-0 flex-col items-center gap-4 pt-2 pb-3">
        <RailButton icon="newConversation" label={t("shell.newConversation")} shortcut={newKeys} strong onClick={props.onNewConversation} />
        <ul role="list" aria-label={t("shell.views")} className="flex flex-col gap-0.5">
          {VIEWS.map(([view, icon, label]) => (
            <li key={view}>
              <RailButton icon={icon} label={t(label)} active={props.view === view} onClick={() => props.onOpenView(view)} />
            </li>
          ))}
        </ul>
      </div>
      {/* As tall as the sidebar's "Projects" title, so the icons below match. */}
      <div aria-hidden className="flex h-8 shrink-0 items-center">
        <div className="h-px w-5 bg-line" />
      </div>
      <ul role="list" aria-label={t("shell.projects")} className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto [scrollbar-width:none]">
        {projects.map((repo) => {
          const active = props.view === "conversation" && holds(repo, (id) => id === props.activeThreadId);
          return (
            <li key={repo.id} className="relative">
              <PlainButton
                title={repo.label}
                aria-label={repo.label}
                aria-current={active || undefined}
                onClick={props.onExpand}
                className={kx(
                  "flex size-8 cursor-pointer items-center justify-center rounded-md transition-colors duration-(--k-dur-instant)",
                  active ? "bg-selected text-fg-1" : "text-fg-3 hover:bg-hover hover:text-fg-1",
                )}
              >
                {repo.icon && !repo.worktree ? <ProjectIcon icon={repo.icon} /> : <Icon name={repo.worktree ? "worktree" : "project"} />}
              </PlainButton>
              {holds(repo, (id) => props.waitingIds.has(id)) && (
                <span
                  aria-label={t("shell.waitingForYou")}
                  className="absolute top-0.5 right-0.5 size-2 rounded-full bg-waiting-solid ring-2 ring-sheet"
                />
              )}
            </li>
          );
        })}
      </ul>
      <div className="flex w-full shrink-0 justify-center border-t border-line-subtle py-2">
        <RailButton icon="settings" label={t("shell.settings")} shortcut={settingsKeys} onClick={props.onOpenSettings} />
      </div>
    </nav>
  );
}

function RailButton(props: { icon: IconName; label: string; shortcut?: string | null; active?: boolean; strong?: boolean; onClick: () => void }) {
  return (
    <IconButton
      icon={props.icon}
      label={props.label}
      shortcut={props.shortcut ?? undefined}
      aria-current={props.active ? "page" : undefined}
      onClick={props.onClick}
      className={kx("size-8", props.active ? "bg-selected text-fg-1" : !props.strong && "text-fg-3 hover:text-fg-1")}
    />
  );
}

/** Whether one of the project's conversations, worktrees included, matches. */
function holds(repo: AiChatRepoSection["repos"][number], match: (threadId: string) => boolean): boolean {
  return repo.threads.some((thread) => thread.id != null && match(thread.id)) || (repo.worktrees ?? []).some((wt) => holds(wt, match));
}
