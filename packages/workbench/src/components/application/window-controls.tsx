import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isWeb } from "@thock/ipc/platform";

import { cx } from "@thock/ui/utils/cx";

/**
 * Mac-style three-colour window buttons (for the custom Windows titlebar; macOS uses the native traffic lights).
 * Hovering a dot shows its action symbol; the green dot switches between + and restore with the maximized state.
 * The buttons themselves are excluded from each titlebar strip's drag detection (buttons are not in the drag region).
 */
export function WindowControls({ className }: { className?: string }) {
  const { t } = useTranslation();
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (isWeb) return;
    let win: ReturnType<typeof getCurrentWindow>;
    try {
      win = getCurrentWindow();
    } catch {
      return;
    }
    let alive = true;
    const refresh = () => {
      win
        .isMaximized()
        .then((max) => {
          if (alive) setMaximized(max);
        })
        .catch(() => {});
    };
    refresh();
    const unlisten = win.onResized(refresh);
    return () => {
      alive = false;
      unlisten.then((fn) => fn()).catch(() => {});
    };
  }, []);

  const buttonClass =
    "group flex h-4 w-4 items-center justify-center rounded-full transition-[filter] hover:brightness-95";
  const glyphClass =
    "pointer-events-none text-[9px] font-bold leading-none text-black/50 opacity-0 transition-opacity group-hover:opacity-100";

  return (
    <div
      className={cx("flex items-center gap-2", className)}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        aria-label={t("common.close")}
        title={t("common.close")}
        onClick={() => void getCurrentWindow().close()}
        className={cx(buttonClass, "bg-[#ff5f57]")}
      >
        <span className={glyphClass}>×</span>
      </button>
      <button
        type="button"
        aria-label={t("common.minimize")}
        title={t("common.minimize")}
        onClick={() => void getCurrentWindow().minimize()}
        className={cx(buttonClass, "bg-[#febc2e]")}
      >
        <span className={glyphClass}>−</span>
      </button>
      <button
        type="button"
        aria-label={maximized ? t("common.restore") : t("common.maximize")}
        title={maximized ? t("common.restore") : t("common.maximize")}
        onClick={() => void getCurrentWindow().toggleMaximize()}
        className={cx(buttonClass, "bg-[#28c840]")}
      >
        <span className={glyphClass}>{maximized ? "❐" : "+"}</span>
      </button>
    </div>
  );
}
