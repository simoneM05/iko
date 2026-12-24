import { useState } from "react";
import { useTranslation } from "react-i18next";
import { TerminalView } from "@thock/terminal/features/terminal/TerminalView";
import { useTerminalStore } from "@thock/terminal/features/terminal/store";
import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { Icon, IconButton, kx } from "@thock/ui/kit/primitives";
import { useShortcutKeys } from "@thock/workbench/features/shortcuts/keys";
import { PanelEdge } from "./PanelEdge";
import type { Panels } from "./use-panels";
import { Button } from "@thock/ui/shadcn/button";

/** Opening the terminal starts a shell when the project has none. Only the
 *  user's own actions call this: changing project must not start one. */
export function ensureShell(workspacePath: string | undefined) {
  const { tabsByWorkspace, newTab } = useTerminalStore.getState();
  if (workspacePath && !tabsByWorkspace[workspacePath]?.length) newTab(workspacePath);
}

/**
 * The terminal, under the conversation and as wide as it. Opened
 * once, it stays mounted while hidden, so its output is not replayed.
 */
export function TerminalPanel({ panels, workspacePath }: { panels: Panels; workspacePath: string }) {
  const { t } = useTranslation();
  const open = panels.terminal;
  const [used, setUsed] = useState(open);
  if (open && !used) setUsed(true);
  if (!used) return null;
  return (
    <section
      data-shell-terminal
      aria-label={t("shell.pane.terminal")}
      hidden={!open}
      // The conversation keeps its composer and a few lines.
      style={{ height: `min(${panels.height}px, 60vh)` }}
      className="relative flex shrink-0 flex-col border-t border-line"
    >
      <PanelEdge size="height" value={panels.height} onResize={(height) => panels.resize("height", height)} />
      <Shells workspacePath={workspacePath} visible={open} onClose={() => panels.hide("terminal")} />
    </section>
  );
}

/** The project's shells, one tab each, in the existing TerminalView. */
function Shells({ workspacePath, visible, onClose }: { workspacePath: string; visible: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const keys = useShortcutKeys("toggleTerminal");
  const tabs = useTerminalStore((s) => s.tabsByWorkspace[workspacePath]);
  const activeId = useTerminalStore((s) => s.activeByWorkspace[workspacePath]);
  const newTab = useTerminalStore((s) => s.newTab);
  const selectTab = useTerminalStore((s) => s.selectTab);
  const closeTab = useTerminalStore((s) => s.closeTab);
  // Mounting a view starts its shell: wait until it is on screen.
  const [seenId, setSeenId] = useState<string | undefined>(undefined);
  if (visible && activeId !== seenId) setSeenId(activeId);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-10 shrink-0 items-center gap-1 px-2">
      <div role="tablist" aria-label={t("shell.pane.terminal")} className="flex min-w-0 items-center gap-1 overflow-x-auto">
        {tabs?.map((tab, index) => {
          const selected = tab.id === activeId;
          return (
            <div key={tab.id} className={kx("group flex h-6 items-center rounded-md", selected ? "bg-selected" : "hover:bg-hover")}>
              <PlainButton
                role="tab"
                aria-selected={selected}
                onClick={() => selectTab(workspacePath, tab.id)}
                className={kx("flex h-full cursor-pointer items-center gap-1.5 pl-2 text-small", selected ? "text-fg-1" : "text-fg-2")}
              >
                {t("shell.pane.terminalTab", { index: index + 1 })}
              </PlainButton>
              <IconButton
                icon="close"
                size="sm"
                label={t("shell.pane.closeTerminal")}
                className={kx("ml-0.5 size-5", !selected && "opacity-0 group-hover:opacity-100")}
                onClick={() => {
                  closeTab(workspacePath, tab.id);
                  if (tabs.length === 1) onClose();
                }}
              />
            </div>
          );
        })}
      </div>
        <IconButton icon="add" size="sm" label={t("shell.pane.newTerminal")} onClick={() => newTab(workspacePath)} />
        <IconButton icon="close" size="sm" className="ml-auto" label={t("shell.pane.close", { name: t("shell.pane.terminal") })} shortcut={keys ?? undefined} onClick={onClose} />
      </div>
      {/* TerminalView grows with flex-1, so its parent must be a flex column. */}
      <div className="relative flex min-h-0 flex-1 flex-col">
        {!tabs?.length && (
          // Another project's terminal was open: this one starts on request.
          <div className="flex flex-1 items-center justify-center p-4">
            <Button variant="outline" size="sm" onClick={() => newTab(workspacePath)}>
              <Icon name="add" />
              {t("shell.pane.newTerminal")}
            </Button>
          </div>
        )}
        {activeId && activeId === seenId && <TerminalView key={activeId} id={activeId} cwd={workspacePath} />}
      </div>
    </div>
  );
}
