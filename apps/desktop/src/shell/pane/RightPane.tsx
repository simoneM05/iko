import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useRegistry, panelTabRegistry } from "@thock/ipc/registry";
import { useTerminalStore } from "@thock/terminal/features/terminal/store";
import { TerminalView } from "@thock/terminal/features/terminal/TerminalView";
import { Icon, IconButton, kx } from "@thock/ui/kit/primitives";
import type { IconName } from "@thock/ui/kit/icons";
import type { PaneId } from "../layout-state";

/** `action`: the shortcut action that toggles the pane (its keys are read
 *  from the live bindings, never written here). */
export const PANES: { id: PaneId; icon: IconName; label: string; action: string }[] = [
  { id: "changes", icon: "changes", label: "shell.pane.changes", action: "toggleChanges" },
  { id: "terminal", icon: "terminal", label: "shell.pane.terminal", action: "toggleTerminal" },
  { id: "files", icon: "files", label: "shell.pane.files", action: "toggleSidePanel" },
];

/**
 * The one right pane (Modifiche / Terminale / File). Changes and Files are
 * the existing registered panel tabs, mounted as they are; the terminal is
 * the existing TerminalView with its tabs drawn here instead of in the dock.
 */
export function RightPane({
  pane,
  workspacePath,
  width,
}: {
  pane: PaneId;
  workspacePath: string;
  width: number | string;
  /** Kept for callers; closing lives on the top bar's tabs and Esc. */
  onClose?: () => void;
}) {
  const { t } = useTranslation();
  return (
    <aside
      aria-label={t("shell.pane.label")}
      style={{ width }}
      className="flex h-full min-h-0 shrink-0 flex-col border-l border-line bg-sheet"
    >
      {/* No header of its own: the active tab in the top bar names the pane
          and closes it, and the pane's content carries its own toolbar. */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {pane === "terminal" ? (
          <TerminalPane workspacePath={workspacePath} />
        ) : (
          <RegisteredTab id={pane} workspacePath={workspacePath} />
        )}
      </div>
    </aside>
  );
}

function RegisteredTab({ id, workspacePath }: { id: string; workspacePath: string }) {
  const tabs = useRegistry(panelTabRegistry);
  const def = tabs.find((tab) => tab.id === id);
  if (!def) return null;
  const Component = def.component;
  return <Component workspacePath={workspacePath} />;
}

function TerminalPane({ workspacePath }: { workspacePath: string }) {
  const { t } = useTranslation();
  const tabs = useTerminalStore((s) => s.tabsByWorkspace[workspacePath]);
  const activeId = useTerminalStore((s) => s.activeByWorkspace[workspacePath]);
  const newTab = useTerminalStore((s) => s.newTab);
  const selectTab = useTerminalStore((s) => s.selectTab);
  const closeTab = useTerminalStore((s) => s.closeTab);

  // The pane is the terminal's home now: opening it with no shell yet
  // starts one, like the old dock did on open.
  useEffect(() => {
    if (!tabs?.length) newTab(workspacePath);
  }, [tabs?.length, newTab, workspacePath]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div role="tablist" aria-label={t("shell.pane.terminal")} className="flex h-8 shrink-0 items-center gap-1 border-b border-line-subtle px-2">
        {(tabs ?? []).map((tab, index) => {
          const selected = tab.id === activeId;
          return (
            <div key={tab.id} className={kx("group flex h-6 items-center rounded-md", selected ? "bg-selected" : "hover:bg-hover")}>
              <button
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => selectTab(workspacePath, tab.id)}
                className={kx("flex h-full cursor-pointer items-center gap-1.5 pl-2 text-small", selected ? "text-fg-1" : "text-fg-2")}
              >
                <Icon name="toolRun" size="inline" />
                {t("shell.pane.terminalTab", { index: index + 1 })}
              </button>
              <IconButton
                icon="close"
                size="sm"
                label={t("shell.pane.closeTerminal")}
                className={kx("ml-0.5 size-5", !selected && "opacity-0 group-hover:opacity-100")}
                onClick={() => closeTab(workspacePath, tab.id)}
              />
            </div>
          );
        })}
        <IconButton icon="add" size="sm" label={t("shell.pane.newTerminal")} onClick={() => newTab(workspacePath)} />
      </div>
      {/* TerminalView grows with flex-1, so its parent must be a flex column. */}
      <div className="relative flex min-h-0 flex-1 flex-col">
        {activeId && <TerminalView key={activeId} id={activeId} cwd={workspacePath} />}
      </div>
    </div>
  );
}
