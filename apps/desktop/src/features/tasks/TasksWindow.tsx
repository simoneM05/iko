import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { ipc } from "@thock/ipc";
import { IS_WINDOWS } from "@thock/ipc/platform";
import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { GlassPanel } from "@thock/ui/kit/glass-panel";
import { useTransparentPage } from "@thock/ui/hooks/use-transparent-page";
import { TrayMark } from "./TrayMark";
import { TaskList } from "./TaskList";

const hide = () => void ipc.tasksWindowHide().catch((error) => console.warn("[tasks] hide failed:", error));

/** The day field opens a calendar of the system, which takes the focus. */
const choosingDay = () => document.activeElement instanceof HTMLInputElement && document.activeElement.type === "date";

/** The page of the small window opened from the computer's bar (tray.rs). The
 *  window is larger than the panel and see-through: a press beside it, a press
 *  in another program and Esc all put it away. */
export function TasksWindow() {
  useTransparentPage();
  const { t } = useTranslation();
  const page = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onBlur = () => {
      if (!choosingDay()) hide();
    };
    const onFocus = () => page.current?.querySelector<HTMLInputElement>("form input")?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) hide();
    };
    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("keydown", onKey);
    };
  }, []);
  return (
    <div
      ref={page}
      // The bar of Windows is at the bottom: the panel touches that side.
      className={IS_WINDOWS ? "flex h-dvh flex-col justify-end p-2" : "flex h-dvh flex-col p-2"}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) hide();
      }}
    >
      {/* Nothing of the app is behind it to blur: a plain ground. */}
      <GlassPanel width={388} className="bg-(--k-glass-solid)">
        <TaskList />
        <PlainButton
          onClick={() => {
            hide();
            void ipc.mainWindowShow().catch((error) => console.warn("[tasks] open the app failed:", error));
          }}
          className="flex h-11 shrink-0 items-center gap-2.5 border-t border-(--k-glass-line) px-4.5 text-left hover:bg-(--k-glass-hover)"
        >
          <TrayMark />
          {t("tray.app")}
        </PlainButton>
      </GlassPanel>
    </div>
  );
}
