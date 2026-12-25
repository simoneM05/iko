import type { ComponentType } from "react";
import type { IconName } from "@thock/ui/kit/icons";
import type { GlassPanelContent } from "@thock/ui/kit/glass-panel";
import { FilesGlass } from "@thock/files/features/files/panel/FilesGlass";
import { GitPanel } from "@thock/git/features/git/panel/GitPanel";
import { TerminalGlass } from "@thock/terminal/features/terminal/blocks/TerminalGlass";
import type { PaneId } from "../layout-state";

/** The top-right panels, in the order of their buttons. `action`: the shortcut
 *  that toggles it (its keys are read from the live bindings, never written
 *  here). */
export const PANES: {
  id: PaneId;
  icon: IconName;
  label: string;
  action: string;
  component: ComponentType<GlassPanelContent>;
}[] = [
  { id: "changes", icon: "branch", label: "shell.pane.changes", action: "toggleChanges", component: GitPanel },
  { id: "terminal", icon: "terminal", label: "shell.pane.terminal", action: "toggleTerminal", component: TerminalGlass },
  { id: "files", icon: "files", label: "shell.pane.files", action: "toggleSidePanel", component: FilesGlass },
];
