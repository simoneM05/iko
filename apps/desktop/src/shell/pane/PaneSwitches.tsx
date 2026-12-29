import { useTranslation } from "react-i18next";
import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { Icon, kx } from "@thock/ui/kit/primitives";
import { shortcutKeys } from "@thock/workbench/features/shortcuts/keys";
import { useShortcutsStore } from "@thock/workbench/features/shortcuts/store";
import type { PaneId } from "../layout-state";
import { panesFor, type Pane } from "./blocks";

export interface ChangeSum {
  files: number;
  additions: number;
  deletions: number;
}

interface SwitchesProps {
  isShown: (id: PaneId) => boolean;
  onToggle: (id: PaneId) => void;
}

/** A switch per panel, in the top bar, pressed while it is on screen. */
export function PaneSwitches({ hasProject, changes, running, newPage = false, ...switches }: SwitchesProps & { hasProject: boolean; changes: ChangeSum; running: boolean; newPage?: boolean }) {
  const { t } = useTranslation();
  return (
    <div role="group" aria-label={t("shell.pane.label")} className="flex shrink-0 items-center gap-1.5">
      {panesFor(hasProject).map((p) => (
        <PaneSwitch key={p.id} pane={p} changes={p.id === "changes" ? changes : null} running={p.id === "terminal" && running} newPage={p.id === "site" && newPage} {...switches} />
      ))}
    </div>
  );
}

function PaneSwitch({ pane, changes, running, newPage, isShown, onToggle }: SwitchesProps & { pane: Pane; changes: ChangeSum | null; running: boolean; newPage: boolean }) {
  const { t } = useTranslation();
  const values = useShortcutsStore((s) => s.values);
  const selected = isShown(pane.id);
  // Open, its tabs say which one is new.
  const news = newPage && !selected;
  const state = running ? t("shell.pane.running") : news ? t("shell.pane.newPage") : null;
  const count = changes?.files ?? 0;
  const lines = changes !== null && changes.additions + changes.deletions > 0;
  return (
    <PlainButton
      data-pane-switch={pane.id}
      aria-pressed={selected}
      aria-label={count > 0 ? `${t(pane.label)} (${count})` : state ? `${t(pane.label)} (${state})` : t(pane.label)}
      title={[t(pane.label), pane.action && shortcutKeys(pane.action, values)].filter(Boolean).join(" · ")}
      onClick={() => onToggle(pane.id)}
      className={kx(
        "k-press inline-flex h-7 min-w-7 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-md px-1.5 text-small transition-colors duration-(--k-dur-instant)",
        selected ? "bg-selected text-fg-1" : "text-fg-1 hover:bg-hover",
      )}
    >
      <Icon name={pane.icon} />
      {selected && <span className="font-medium">{t(pane.label)}</span>}
      {/* The label takes the place of the numbers: the panel says them. */}
      {!selected && count > 0 && (
        <span className="k-tnum flex gap-1.5">
          {lines ? (
            <>
              {changes!.additions > 0 && <span className="text-diff-add-mark">+{changes!.additions}</span>}
              {changes!.deletions > 0 && <span className="text-diff-del-mark">−{changes!.deletions}</span>}
            </>
          ) : count}
        </span>
      )}
      {running && <span aria-hidden className="size-1.5 rounded-full bg-diff-add-mark" />}
      {news && <span aria-hidden className="k-enter size-1.5 rounded-full bg-accent-solid" />}
    </PlainButton>
  );
}
