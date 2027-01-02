import { useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import type { IconName } from "@thock/ui/kit/icons";
import { IconButton, kx } from "@thock/ui/kit/primitives";
import { useShortcutKeys } from "@thock/workbench/features/shortcuts/keys";
import { runShortcutAction } from "@thock/workbench/features/shortcuts/runtime";
import { useAppUpdateStore } from "@thock/workbench/features/update/app-update";
import { isWeb } from "@thock/ipc/platform";
import type { ShellView } from "../shell-view";

const PLACES: { view: ShellView; icon: IconName; label: string; desktopOnly?: boolean }[] = [
  { view: "conversation", icon: "conversation", label: "shell.openChats" },
  { view: "tasks", icon: "tasks", label: "shell.pane.tasks" },
  { view: "tracker", icon: "tracker", label: "shell.issues" },
  { view: "git", icon: "branch", label: "shell.pane.changes" },
  // Its preview protocol is the desktop's.
  { view: "artifacts", icon: "artifact", label: "shell.artifacts", desktopOnly: true },
  { view: "skills", icon: "skill", label: "shell.skills" },
  { view: "mcp", icon: "mcp", label: "shell.mcp" },
];

const BUTTON = "relative size-9 rounded-[10px] text-panel-dim hover:text-fg-1 [&_svg]:size-[17px]";

/**
 * The thin strip on the left of the panel: what the app does, one icon each.
 * No projects and no chats here. The plate under the chosen one glides.
 */
export function Strip({ view, collapsed, waiting, onGo, onOpenSettings, onOpenAbout }: {
  view: ShellView;
  /** Only the strip shows: the list it stands for is out of sight. */
  collapsed: boolean;
  /** How many chats ask something. */
  waiting: number;
  onGo: (view: ShellView) => void;
  onOpenSettings: () => void;
  onOpenAbout: () => void;
}) {
  const { t } = useTranslation();
  const searchKeys = useShortcutKeys("commandPalette");
  const settingsKeys = useShortcutKeys("openSettings");
  const sidebarKeys = useShortcutKeys("toggleSidebar");
  const newer = useAppUpdateStore((s) => (s.status.kind === "available" ? s.status.update.version : null));
  const box = useRef<HTMLDivElement>(null);
  const plate = useRef<HTMLSpanElement>(null);
  const chosen = view === "home" ? "conversation" : view;
  useLayoutEffect(() => {
    const button = box.current?.querySelector<HTMLElement>(`[data-place="${chosen}"]`);
    if (button && plate.current) plate.current.style.transform = `translateY(${button.offsetTop}px)`;
  }, [chosen]);
  // Out of sight, the chats cannot say it themselves.
  const asks = waiting > 0 && (collapsed || chosen !== "conversation");
  return (
    <div ref={box} role="toolbar" aria-orientation="vertical" aria-label={t("shell.rail")} data-tauri-drag-region className="relative flex h-full w-12 shrink-0 flex-col items-center gap-1 bg-panel-strip py-2">
      <span ref={plate} aria-hidden className="absolute top-0 left-1.5 size-9 rounded-[10px] bg-selected shadow-[inset_0_0_0_1px_var(--k-line-subtle)] transition-transform duration-[420ms] ease-(--k-ease-glide) motion-reduce:transition-none" />
      <div className="relative mb-[9px] after:absolute after:inset-x-[-1px] after:-bottom-[7px] after:h-px after:bg-line-subtle">
        <IconButton icon="search" label={t("shell.search")} shortcut={searchKeys ?? undefined} tooltipSide="right" className={BUTTON} onClick={() => runShortcutAction("commandPalette")} />
      </div>
      {PLACES.filter((place) => !(place.desktopOnly && isWeb)).map((place) => {
        const here = place.view === chosen;
        const label = t(place.label);
        const says = place.view === "conversation" && asks ? `${label}: ${t("shell.questions", { count: waiting })}` : label;
        return (
          <IconButton
            key={place.view}
            data-place={place.view}
            icon={place.icon}
            label={says}
            shortcut={place.view === "conversation" ? (sidebarKeys ?? undefined) : undefined}
            tooltipSide="right"
            aria-current={here ? "page" : undefined}
            aria-expanded={place.view === "conversation" ? here && !collapsed : undefined}
            className={kx(
              BUTTON,
              here && "text-fg-1",
              place.view === "conversation" && asks && "after:absolute after:top-1.5 after:right-1.5 after:size-1.5 after:rounded-full after:bg-fg-1",
            )}
            onClick={() => onGo(place.view)}
          />
        );
      })}
      <IconButton
        icon="settings"
        label={newer ? t("appUpdate.sidebarUpdate", { version: newer }) : t("shell.settings")}
        shortcut={newer ? undefined : (settingsKeys ?? undefined)}
        tooltipSide="right"
        className={kx(BUTTON, "mt-auto", newer && "after:absolute after:top-1.5 after:right-1.5 after:size-1.5 after:rounded-full after:bg-accent-solid")}
        onClick={newer ? onOpenAbout : onOpenSettings}
      />
    </div>
  );
}
