import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { panelTabRegistry, useRegistry } from "@thock/ipc/registry";
import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { PaneHeaderSlot } from "@thock/ui/kit/pane-header";
import { Icon, IconButton, kx } from "@thock/ui/kit/primitives";
import { shortcutKeys } from "@thock/workbench/features/shortcuts/keys";
import { useShortcutsStore } from "@thock/workbench/features/shortcuts/store";
import type { PaneId } from "../layout-state";
import { PANES, SIDE_PANES, type SidePaneId } from "./blocks";
import { PanelEdge } from "./PanelEdge";
import { SIZES, type Panels } from "./use-panels";

/** What the conversation keeps, however wide the panel was left. */
const CONVERSATION_MIN = 400;

interface Props {
  panels: Panels;
  workspacePath: string;
  /** Width taken by the left sidebar. */
  leftWidth: number;
}

/**
 * Changes or Files, beside the conversation and as tall as it: one at a time,
 * shown and put away by the switches in the top bar.
 */
export function SidePanel({ panels, workspacePath, leftWidth }: Props) {
  const open = panels.side !== null;
  return (
    <aside
      data-shell-pane
      hidden={!open}
      style={{ width: `max(${SIZES.width[0]}px, min(${panels.width}px, 100vw - ${leftWidth + CONVERSATION_MIN}px))` }}
      className="relative flex shrink-0 border-l border-line"
    >
      <PanelEdge size="width" value={panels.width} onResize={(width) => panels.resize("width", width)} />
      <SideContent side={panels.side} workspacePath={workspacePath} onClose={panels.hide} />
    </aside>
  );
}

/** The panel on screen. One opened before stays mounted while hidden: it is
 *  told so, does no work, and comes back as it was. */
export function SideContent({ side, workspacePath, onClose }: {
  side: SidePaneId | null;
  workspacePath: string;
  onClose: (id: PaneId) => void;
}) {
  const [seen, setSeen] = useState<readonly SidePaneId[]>([]);
  if (side && !seen.includes(side)) setSeen([...seen, side]);
  const tabs = useRegistry(panelTabRegistry);
  return (
    <div hidden={!side} className="flex min-h-0 min-w-0 flex-1 flex-col">
      {SIDE_PANES.filter((p) => seen.includes(p.id)).map((p) => {
        const Component = tabs.find((tab) => tab.id === p.id)?.component;
        return (
          <PanelFrame key={p.id} label={p.label} ownTitle={p.ownTitle} hidden={side !== p.id} onClose={() => onClose(p.id)}>
            {Component && <Component workspacePath={workspacePath} visible={side === p.id} />}
          </PanelFrame>
        );
      })}
    </div>
  );
}

/** One title row, with the panel's own actions in it, and the panel. */
function PanelFrame({ label, ownTitle, hidden, onClose, children }: { label: string; ownTitle?: boolean; hidden: boolean; onClose: () => void; children: ReactNode }) {
  const { t } = useTranslation();
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  return (
    <section aria-label={t(label)} hidden={hidden} className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex h-11 shrink-0 items-center gap-2 pr-2 pl-4">
        <h2 className={ownTitle ? "sr-only" : "shrink-0 text-ui font-medium text-fg-1"}>{t(label)}</h2>
        <div ref={setSlot} className="flex min-w-0 flex-1 items-center" />
        <IconButton icon="close" size="sm" label={t("shell.pane.close", { name: t(label) })} shortcut="Esc" onClick={onClose} />
      </div>
      <PaneHeaderSlot.Provider value={slot}>{children}</PaneHeaderSlot.Provider>
    </section>
  );
}

interface SwitchesProps {
  isShown: (id: PaneId) => boolean;
  onToggle: (id: PaneId) => void;
}

/** A switch per panel, in the top bar, pressed while it is on screen. */
export function PaneSwitches({ changeCount, ...switches }: SwitchesProps & { changeCount: number }) {
  const { t } = useTranslation();
  return (
    <div role="group" aria-label={t("shell.pane.label")} className="flex shrink-0 items-center gap-1.5">
      {PANES.map((p) => (
        <PaneSwitch key={p.id} pane={p} count={p.id === "changes" ? changeCount : 0} {...switches} />
      ))}
    </div>
  );
}

function PaneSwitch({ pane, count, isShown, onToggle }: SwitchesProps & { pane: (typeof PANES)[number]; count: number }) {
  const { t } = useTranslation();
  const values = useShortcutsStore((s) => s.values);
  const selected = isShown(pane.id);
  return (
    <PlainButton
      aria-pressed={selected}
      aria-label={count > 0 ? `${t(pane.label)} (${count})` : t(pane.label)}
      title={[t(pane.label), shortcutKeys(pane.action, values)].filter(Boolean).join(" · ")}
      onClick={() => onToggle(pane.id)}
      className={kx(
        "k-press relative inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md transition-colors duration-(--k-dur-instant)",
        selected ? "bg-selected text-fg-1" : "text-fg-3 hover:bg-hover hover:text-fg-1",
      )}
    >
      <Icon name={pane.icon} />
      {count > 0 && (
        <span className="k-tnum pointer-events-none absolute -top-0.5 -right-1 rounded-full bg-accent-soft px-1 text-[10px] leading-3.5 text-accent-text">
          {count > 99 ? "99+" : count}
        </span>
      )}
    </PlainButton>
  );
}
