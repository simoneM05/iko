import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { commandRegistry, type CommandDef } from "@thock/ipc/registry";
import type { AiChatRepo, AiChatRepoSection } from "@thock/chat/components/application/ai-chat/sidebar-types";
import { keywords } from "@thock/chat/features/commands/builtins";
import { icons } from "@thock/ui/kit/icons";
import { PANES } from "./pane/RightPane";
import { setUiMode, type PaneId } from "./layout-state";
import { shortcutKeys } from "@thock/workbench/features/shortcuts/keys";
import { useShortcutsStore } from "@thock/workbench/features/shortcuts/store";

/** Palette label key for each pane command. */
const PANE_TITLE: Record<PaneId, string> = {
  changes: "commands.openChanges",
  terminal: "commands.openTerminal",
  files: "commands.openFiles",
};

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

/**
 * Commands the new shell adds to the palette (Ctrl K), which the sidebar
 * presents as "search or run": shell actions with their shortcut drawn as keycaps,
 * plus one entry per conversation so typing a title jumps to it.
 */
export function useShellCommands(input: {
  hasProject: boolean;
  sections: AiChatRepoSection[];
  onNewConversation: () => void;
  onAddProject: () => void;
  onOpenPane: (id: PaneId) => void;
  onSelectConversation: (id: string) => void;
}) {
  const { t } = useTranslation();
  const { hasProject, sections } = input;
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
      ...(hasProject
        ? PANES.map((pane): CommandDef => ({
            id: `shell:pane:${pane.id}`,
            title: () => t(PANE_TITLE[pane.id]),
            icon: icons[pane.icon],
            shortcut: shortcutKeys(pane.action, shortcutValues) ?? undefined,
            run: () => latest.current.onOpenPane(pane.id),
          }))
        : []),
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
}
