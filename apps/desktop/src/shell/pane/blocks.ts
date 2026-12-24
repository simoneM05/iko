import type { IconName } from "@thock/ui/kit/icons";
import type { PaneId } from "../layout-state";

/** What stands around the conversation: one side panel at a time on the
 *  right, the terminal under it. `action`: the shortcut that toggles it (its
 *  keys are read from the live bindings, never written here). */
export type SidePaneId = Exclude<PaneId, "terminal">;
interface Pane<Id extends PaneId> {
  id: Id;
  icon: IconName;
  label: string;
  action: string;
  /** The panel's tabs already say what it is. */
  ownTitle?: boolean;
}
export const SIDE_PANES: Pane<SidePaneId>[] = [
  { id: "changes", icon: "changes", label: "shell.pane.changes", action: "toggleChanges", ownTitle: true },
  { id: "files", icon: "files", label: "shell.pane.files", action: "toggleSidePanel" },
];
export const PANES: Pane<PaneId>[] = [
  SIDE_PANES[0],
  { id: "terminal", icon: "terminal", label: "shell.pane.terminal", action: "toggleTerminal" },
  SIDE_PANES[1],
];
