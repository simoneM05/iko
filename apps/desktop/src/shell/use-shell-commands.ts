import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { commandRegistry, type CommandDef } from "@thock/ipc/registry";
import type { AiChatRepo, AiChatRepoSection } from "@thock/chat/components/application/ai-chat/sidebar-types";
import { keywords } from "@thock/chat/features/commands/builtins";
import { registerMessageSearch } from "@thock/chat/features/commands/message-search";
import { ownerOf } from "@thock/chat/features/chat/session-owner";
import { requestTimelineJump } from "@thock/chat/features/chat/timeline-jump";
import type { MessageSearchHit, SearchNear } from "@thock/ipc";
import { isWeb } from "@thock/ipc/platform";
import { icons, type IconName } from "@thock/ui/kit/icons";
import { openPanelPage, type PanelPageId } from "@thock/workbench/panel-page";
import { panesFor } from "./pane/blocks";
import { setUiMode, type PaneId } from "./layout-state";
import { shortcutKeys } from "@thock/workbench/features/shortcuts/keys";
import { useShortcutsStore } from "@thock/workbench/features/shortcuts/store";

/** Palette label key for each pane command. */
const PANE_TITLE: Record<PaneId, string> = {
  changes: "commands.openChanges",
  terminal: "commands.openTerminal",
  files: "commands.openFiles",
  artifacts: "commands.openArtifacts",
  site: "commands.openSite",
};

/** The pages of the left panel, as the strip draws them. */
const PAGES: { page: PanelPageId; title: string; icon: IconName }[] = [
  { page: "tasks", title: "commands.openTasks", icon: "tasks" },
  { page: "tracker", title: "commands.openIssues", icon: "tracker" },
  { page: "skills", title: "commands.openSkills", icon: "skill" },
  { page: "mcp", title: "commands.openMcp", icon: "mcp" },
];

/** Every conversation in sidebar order, with the project it belongs to. */
export function conversationCommands(
  sections: AiChatRepoSection[],
  onSelect: (id: string) => void,
): CommandDef[] {
  const out: CommandDef[] = [];
  const visit = (repo: AiChatRepo) => {
    for (const thread of repo.threads) {
      const id = thread.id;
      if (!id) continue;
      out.push({
        id: `shell:conversation:${id}`,
        title: () => thread.label,
        keywords: () => (thread.folder ? [repo.label, thread.folder] : [repo.label]),
        hint: () => (thread.folder ? `${repo.label} · ${thread.folder}` : repo.label),
        icon: icons.conversation,
        group: "conversation",
        run: () => onSelect(id),
      });
    }
    repo.worktrees?.forEach(visit);
  };
  sections.forEach((section) => section.repos.forEach(visit));
  return out;
}

interface OpenPlace {
  engine: string;
  sessionId: string | null;
  workspacePath: string;
}

const projectsOf = (sections: AiChatRepoSection[]) =>
  sections.flatMap((section) => section.repos.flatMap((repo) => [repo, ...(repo.worktrees ?? [])]));

/** Where the user is, for the message search: the open conversation, and the
 *  folders of its project (the main one and its worktrees). */
export function searchNear(active: OpenPlace | null, sections: AiChatRepoSection[]): SearchNear {
  if (!active) return { paths: [] };
  const owner = ownerOf(active.workspacePath, projectsOf(sections))?.project;
  const repo = sections
    .flatMap((section) => section.repos)
    .find((r) => r === owner || r.worktrees?.some((w) => w === owner));
  const paths = repo ? [repo, ...(repo.worktrees ?? [])].flatMap((r) => r.path ?? []) : [active.workspacePath];
  return { engine: active.engine, sessionId: active.sessionId ?? undefined, paths };
}

/** The project as the sidebar names it. A hit in a project the sidebar does
 *  not list (archived) keeps that project's name. */
export function hitPlace(hit: MessageSearchHit, sections: AiChatRepoSection[]): string {
  const owner = ownerOf(hit.workspacePath, projectsOf(sections));
  if (!owner || (owner.folder && hit.workspaceName)) return hit.workspaceName ?? hit.workspacePath;
  return owner.folder ? `${owner.project.label} · ${owner.folder}` : owner.project.label;
}

/**
 * Commands the new shell adds to the palette (Ctrl K), which the sidebar
 * presents as "search or run": shell actions with their shortcut drawn as keycaps,
 * plus one entry per conversation so typing a title jumps to it.
 */
export function useShellCommands(input: {
  /** The open conversation or draft. */
  active: OpenPlace | null;
  sections: AiChatRepoSection[];
  onNewConversation: () => void;
  onAddProject: () => void;
  onOpenPane: (id: PaneId) => void;
  onLookAtWorktree: () => void;
  onSelectConversation: (id: string) => void;
  onOpenHit: (hit: MessageSearchHit) => void;
}) {
  const { t } = useTranslation();
  const { sections } = input;
  const hasProject = input.active !== null;
  // Callbacks from the sidebar hooks change identity on most renders; read
  // the latest through a ref so the registry is not rewritten each time.
  const latest = useRef(input);
  latest.current = input;
  // Keycaps follow Settings › Shortcuts.
  const shortcutValues = useShortcutsStore((s) => s.values);

  useEffect(() => {
    const defs: CommandDef[] = [
      {
        id: "shell:newConversation",
        title: () => t("commands.newConversation"),
        icon: icons.newConversation,
        shortcut: shortcutKeys("newSession", shortcutValues) ?? undefined,
        run: () => latest.current.onNewConversation(),
      },
      {
        id: "shell:addProject",
        title: () => t("commands.addProject"),
        icon: icons.project,
        run: () => latest.current.onAddProject(),
      },
      ...PAGES.map(({ page, title, icon }): CommandDef => ({
        id: `shell:page:${page}`,
        title: () => t(title),
        icon: icons[icon],
        run: () => openPanelPage(page),
      })),
      ...panesFor(hasProject).map((pane): CommandDef => ({
        id: `shell:pane:${pane.id}`,
        title: () => t(PANE_TITLE[pane.id]),
        icon: icons[pane.icon],
        shortcut: (pane.action && shortcutKeys(pane.action, shortcutValues)) || undefined,
        run: () => latest.current.onOpenPane(pane.id),
      })),
      // A browser cannot open a folder that is not a project.
      ...(hasProject && !isWeb ? [{
        id: "shell:lookAtWorktree",
        title: () => t("commands.lookAtWorktree"),
        keywords: keywords("commands.lookAtWorktreeKeywords"),
        icon: icons.branch,
        run: () => latest.current.onLookAtWorktree(),
      } satisfies CommandDef] : []),
      {
        id: "shell:classicUi",
        title: () => t("commands.classicUi"),
        keywords: keywords("commands.classicUiKeywords"),
        icon: icons.restore,
        run: () => setUiMode("classic"),
      },
    ];
    const disposers = defs.map((def) => commandRegistry.register(def));
    return () => disposers.forEach((dispose) => dispose());
  }, [t, hasProject, shortcutValues]);

  useEffect(() => {
    const select = (id: string) => latest.current.onSelectConversation(id);
    const disposers = conversationCommands(sections, select).map((def) => commandRegistry.register(def));
    return () => disposers.forEach((dispose) => dispose());
  }, [sections]);

  useEffect(
    () =>
      registerMessageSearch({
        near: () => searchNear(latest.current.active, latest.current.sections),
        placeOf: (hit) => hitPlace(hit, latest.current.sections),
        onOpen: (hit, query) => {
          requestTimelineJump(`${hit.engine}/${hit.sessionId}`, query, hit.snippet);
          latest.current.onOpenHit(hit);
        },
      }),
    [],
  );
}
