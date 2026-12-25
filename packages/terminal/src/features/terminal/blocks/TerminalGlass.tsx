import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ConfirmDialog } from "@thock/ui/components/dialogs";
import { GlassPanel, type GlassPanelContent } from "@thock/ui/kit/glass-panel";
import { Button, Icon, IconButton, kx } from "@thock/ui/kit/primitives";
import { useTerminalStore, type TerminalTab } from "../store";
import { terminalBusy, terminalSession } from "./session";
import { TerminalBlocks } from "./TerminalBlocks";
import { terminalTitle, useTerminalTitle } from "./title";

const NO_TABS: TerminalTab[] = [];

/** The Terminal panel. Hidden, there is nothing of it: the shells and their
 *  commands live in their sessions, and are all there when it opens again. */
export function TerminalGlass({ workspacePath, visible, onClose }: GlassPanelContent) {
  return visible ? <OpenTerminalGlass key={workspacePath} workspacePath={workspacePath} onClose={onClose} /> : null;
}

function OpenTerminalGlass({ workspacePath, onClose }: { workspacePath: string; onClose: () => void }) {
  const { t } = useTranslation();
  const tabs = useTerminalStore((s) => s.tabsByWorkspace[workspacePath]) ?? NO_TABS;
  const activeId = useTerminalStore((s) => s.activeByWorkspace[workspacePath]);
  const { newTab, selectTab, closeTab, moveToMain } = useTerminalStore.getState();
  const [closing, setClosing] = useState<string | null>(null);
  const shown = tabs.find((tab) => tab.id === activeId) ?? tabs[tabs.length - 1];

  const requestClose = (id: string) => {
    if (terminalBusy(id)) setClosing(id);
    else closeTab(workspacePath, id);
  };

  return (
    <GlassPanel width={720} style={{ maxHeight: "min(700px, 100%)" }}>
      <header className="flex h-12 shrink-0 items-center gap-1 pr-2 pl-2">
        <div role="tablist" aria-label={t("termPanel.tabs")} className="flex min-w-0 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]">
          {tabs.map((tab) => (
            <GlassTab
              key={tab.id}
              id={tab.id}
              workspacePath={workspacePath}
              shown={tab === shown}
              onSelect={() => selectTab(workspacePath, tab.id)}
              onClose={() => requestClose(tab.id)}
            />
          ))}
        </div>
        {shown && <IconButton icon="add" label={t("terminal.newTerminal")} onClick={() => newTab(workspacePath)} />}
        <span className="flex-1" />
        {shown && (
          <IconButton
            icon="popOut"
            label={t("termPanel.moveToMain")}
            onClick={() => {
              moveToMain(workspacePath, shown.id);
              onClose();
            }}
          />
        )}
        <IconButton icon="close" label={t("common.close")} onClick={onClose} />
      </header>
      {shown ? (
        <TerminalBlocks key={shown.id} id={shown.id} workspacePath={workspacePath} place="glass" />
      ) : (
        <div className="flex justify-center px-4 pt-6 pb-10">
          <Button icon="add" onClick={() => newTab(workspacePath)}>{t("terminal.newTerminal")}</Button>
        </div>
      )}
      {closing !== null && (
        <CloseTerminalDialog
          id={closing}
          workspacePath={workspacePath}
          onConfirm={() => {
            setClosing(null);
            closeTab(workspacePath, closing);
          }}
          onCancel={() => setClosing(null)}
        />
      )}
    </GlassPanel>
  );
}

/** Asked before a terminal goes with a command still running in it. */
export function CloseTerminalDialog({ id, workspacePath, onConfirm, onCancel }: {
  id: string;
  workspacePath: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  return (
    <ConfirmDialog
      danger
      message={t("termPanel.closeRunning", { command: terminalTitle(id, workspacePath) })}
      confirmLabel={t("termPanel.closeRunningConfirm")}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}

function GlassTab({ id, workspacePath, shown, onSelect, onClose }: {
  id: string;
  workspacePath: string;
  shown: boolean;
  onSelect: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  // A tab is a shell: also the ones not looked at yet (a launch script's).
  useState(() => terminalSession(id, workspacePath));
  const { title, busy } = useTerminalTitle(id, workspacePath);
  return (
    <div
      className={kx(
        "group/tab flex h-8 max-w-[200px] min-w-[72px] shrink items-center rounded-[10px] pr-1",
        shown ? "bg-(--k-glass-selected) font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
      )}
      onAuxClick={(event) => {
        if (event.button === 1) onClose();
      }}
    >
      <button
        type="button"
        role="tab"
        aria-selected={shown}
        title={title}
        onClick={onSelect}
        className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-[10px] pl-3 outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
      >
        {busy && <span role="img" aria-label={t("termPanel.status.running")} className="size-2 shrink-0 rounded-full bg-diff-add-mark" />}
        <span className="truncate">{title}</span>
      </button>
      <button
        type="button"
        aria-label={`${t("terminal.closeTerminal")} ${title}`}
        onClick={onClose}
        className={kx(
          "ml-1 grid size-5 shrink-0 cursor-pointer place-items-center rounded-md outline-none hover:bg-(--k-glass-hover) focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring/60",
          !shown && "opacity-0 group-hover/tab:opacity-100",
        )}
      >
        <Icon name="close" size="inline" />
      </button>
    </div>
  );
}
