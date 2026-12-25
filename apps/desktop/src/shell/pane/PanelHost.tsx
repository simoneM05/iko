import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { PaneId } from "../layout-state";
import { panesFor } from "./blocks";
import type { Panels } from "./use-panels";

/** What a press outside the glass must not close: the buttons that open the
 *  panels, and whatever opened from one of them. */
const KEEP = "[data-panel-glass],[data-pane-switch],[data-glass-keep],[role=dialog],[role=alertdialog],[role=menu]";

/** Whether a press on `target` is a press away from the open panel. Menus and
 *  dialogs are drawn at the end of the page, outside the window's own root. */
export function pressedAway(target: EventTarget | null, root: Element | null): boolean {
  return target instanceof Element && root !== null && root.contains(target) && !target.closest(KEEP);
}

/**
 * The top-right panels (Tasks, Git, Terminal, Files): glass over the conversation,
 * under their buttons, one at a time. A press anywhere else puts them away.
 * One opened before stays mounted while hidden: it is told so and does no work,
 * so a running terminal or a half-written commit message is still there.
 */
export function PanelHost({ panels, workspacePath }: { panels: Panels; workspacePath: string | null }) {
  const { t } = useTranslation();
  const { open, hide } = panels;
  const host = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState<readonly PaneId[]>([]);
  if (open && !seen.includes(open)) setSeen([...seen, open]);

  useEffect(() => {
    if (!open) return;
    const root = host.current?.closest(".k-root") ?? null;
    const onPress = (event: PointerEvent) => {
      if (pressedAway(event.target, root)) hide(open);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const focused = document.activeElement;
      // Not while writing elsewhere, or in a menu or dialog of its own.
      if (focused && focused !== document.body && !focused.closest("[data-panel-glass],[data-pane-switch]")) return;
      event.preventDefault();
      hide(open);
    };
    document.addEventListener("pointerdown", onPress, true);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPress, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, hide]);

  return (
    <div ref={host} className="contents">
      {panesFor(workspacePath !== null).filter((pane) => seen.includes(pane.id)).map((pane) => {
        const Panel = pane.component;
        const visible = open === pane.id;
        return (
          <div
            key={pane.id}
            role="region"
            aria-label={t(pane.label)}
            hidden={!visible}
            data-shell-panel={pane.id}
            className={visible ? "pointer-events-none fixed top-[52px] right-4 bottom-4 left-4 z-30 flex flex-row-reverse items-start gap-2" : undefined}
          >
            <Panel workspacePath={workspacePath ?? ""} visible={visible} onClose={() => hide(pane.id)} />
          </div>
        );
      })}
    </div>
  );
}
