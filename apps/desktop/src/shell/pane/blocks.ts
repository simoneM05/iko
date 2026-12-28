import type { ComponentType } from "react";
import type { IconName } from "@thock/ui/kit/icons";
import type { GlassPanelContent } from "@thock/ui/kit/glass-panel";
import { FilesGlass } from "@thock/files/features/files/panel/FilesGlass";
import { GitPanel } from "@thock/git/features/git/panel/GitPanel";
import { TerminalGlass } from "@thock/terminal/features/terminal/blocks/TerminalGlass";
import { TasksGlass } from "@/features/tasks/TasksGlass";
import { ArtifactsPanel } from "@/features/artifacts-panel/ArtifactsPanel";
import { SitePanel } from "@/features/site/SitePanel";
import { isWeb } from "@thock/ipc/platform";
import type { PaneId } from "../layout-state";

export interface Pane {
  id: PaneId;
  icon: IconName;
  label: string;
  /** The shortcut that toggles it, if it has one: its keys are read from the
   *  live bindings, never written here. */
  action?: string;
  /** About the open project: without one there is no such panel. */
  ofProject: boolean;
  component: ComponentType<GlassPanelContent>;
}

/** The top-right panels, in the order of their buttons. */
const PANES: Pane[] = [
  { id: "tasks", icon: "tasks", label: "shell.pane.tasks", ofProject: false, component: TasksGlass },
  { id: "changes", icon: "branch", label: "shell.pane.changes", action: "toggleChanges", ofProject: true, component: GitPanel },
  { id: "terminal", icon: "terminal", label: "shell.pane.terminal", action: "toggleTerminal", ofProject: true, component: TerminalGlass },
  { id: "files", icon: "files", label: "shell.pane.files", action: "toggleSidePanel", ofProject: true, component: FilesGlass },
  // Artifacts are drawn by a protocol of the window; from a phone, `localhost` is the phone.
  ...(isWeb ? [] : [
    { id: "artifacts", icon: "artifact", label: "shell.pane.artifacts", ofProject: true, component: ArtifactsPanel } satisfies Pane,
    { id: "site", icon: "toolWeb", label: "shell.pane.site", ofProject: true, component: SitePanel } satisfies Pane,
  ]),
];

export const panesFor = (hasProject: boolean) => PANES.filter((pane) => hasProject || !pane.ofProject);
