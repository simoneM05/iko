import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { IS_LINUX, isWeb } from "@thock/ipc/platform";
import { Copy, Minus, Square, X } from "lucide-react";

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

  if (IS_LINUX) return <LinuxControls maximized={maximized} className={className} />;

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

/** GNOME-style controls for the undecorated Linux window: flat round buttons
 *  on the right, minimize, maximize/restore, close. */
function LinuxControls({ maximized, className }: { maximized: boolean; className?: string }) {
  const { t } = useTranslation();
  const button =
    "flex size-6 cursor-pointer items-center justify-center rounded-full bg-foreground/[0.06] text-foreground/80 transition-colors hover:bg-foreground/[0.12] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none";
  return (
    <div className={cx("flex items-center gap-2.5", className)} onDoubleClick={(e) => e.stopPropagation()}>
      <button type="button" aria-label={t("common.minimize")} title={t("common.minimize")} onClick={() => void getCurrentWindow().minimize()} className={button}>
        <Minus className="size-3.5" strokeWidth={2} />
      </button>
      <button
        type="button"
        aria-label={maximized ? t("common.restore") : t("common.maximize")}
        title={maximized ? t("common.restore") : t("common.maximize")}
        onClick={() => void getCurrentWindow().toggleMaximize()}
        className={button}
      >
        {maximized ? <Copy className="size-3" strokeWidth={2} /> : <Square className="size-3" strokeWidth={2} />}
      </button>
      <button type="button" aria-label={t("common.close")} title={t("common.close")} onClick={() => void getCurrentWindow().close()} className={button}>
        <X className="size-3.5" strokeWidth={2} />
      </button>
    </div>
  );
}

/** Linux: the undecorated, transparent window (lib.rs) gets rounded corners
 *  and a translucent backdrop through classes on <html>; maximized, the
 *  corners go square. Called once at startup. */
export function installWindowChrome() {
  if (!IS_LINUX || isWeb) return;
  const root = document.documentElement;
  root.classList.add("linux-chrome");
  try {
    const win = getCurrentWindow();
    const sync = () => {
      win
        .isMaximized()
        .then((max) => root.classList.toggle("window-maximized", max))
        .catch(() => {});
    };
    sync();
    void win.onResized(sync);
  } catch {
    // No window API (tests, web): keep the plain look.
  }
}
