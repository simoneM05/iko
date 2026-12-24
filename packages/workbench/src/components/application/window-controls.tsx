import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { IS_LINUX, isWeb } from "@thock/ipc/platform";
import Copy from "lucide-react/dist/esm/icons/copy";
import Minus from "lucide-react/dist/esm/icons/minus";
import Square from "lucide-react/dist/esm/icons/square";
import X from "lucide-react/dist/esm/icons/x";

import { cx } from "@thock/ui/utils/cx";
import { useWindowButtonLayout, type WindowButton } from "../../features/settings/window-chrome";

/**
 * Mac-style three-colour window buttons (for the custom Windows titlebar; macOS uses the native traffic lights).
 * Hovering a dot shows its action symbol; the green dot switches between + and restore with the maximized state.
 * The buttons themselves are excluded from each titlebar strip's drag detection (buttons are not in the drag region).
 *
 * On Linux they are GNOME-style and follow the desktop's button layout
 * (gtk-decoration-layout, window-chrome.ts): `side` picks the buttons the
 * desktop puts on that side of the title bar, in its order; nothing renders
 * when that side has none. Without `side` every button renders, left side
 * first. `side` means nothing on Windows (the mac-style dots).
 */
/** `variant`: "round" is GNOME's look; "tiny" is a compact row of small
 *  square buttons. `closeFirst` reverses the desktop's order, for buttons on
 *  the window's left edge (the one nearest the corner is close). */
export function WindowControls({
  className,
  side,
  variant = "round",
  closeFirst = false,
}: {
  className?: string;
  side?: "left" | "right";
  variant?: "round" | "tiny";
  closeFirst?: boolean;
}) {
  const { t } = useTranslation();
  const [maximized, setMaximized] = useState(false);
  const layout = useWindowButtonLayout();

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

  if (IS_LINUX) {
    const all = side ? layout[side] : [...layout.left, ...layout.right];
    const buttons = closeFirst ? [...all].reverse() : all;
    if (buttons.length === 0) return null;
    return <LinuxControls buttons={buttons} maximized={maximized} variant={variant} className={className} />;
  }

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

/** GNOME-style controls for the undecorated Linux window: flat round
 *  buttons, in the order the desktop's layout gives. */
function LinuxControls({
  buttons,
  maximized,
  variant,
  className,
}: {
  buttons: WindowButton[];
  maximized: boolean;
  variant: "round" | "tiny";
  className?: string;
}) {
  const { t } = useTranslation();
  const tiny = variant === "tiny";
  const button = tiny
    ? "flex size-5 cursor-pointer items-center justify-center rounded-md text-foreground/55 transition-colors hover:bg-foreground/[0.08] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
    : "flex size-6 cursor-pointer items-center justify-center rounded-full bg-foreground/[0.06] text-foreground/80 transition-colors hover:bg-foreground/[0.12] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none";
  const closeButton = tiny ? cx(button, "hover:bg-red-600/90 hover:text-white") : button;
  return (
    <div className={cx("flex items-center", tiny ? "gap-1" : "gap-2.5", className)} onDoubleClick={(e) => e.stopPropagation()}>
      {buttons.map((kind) => {
        if (kind === "minimize") {
          return (
            <button key={kind} type="button" aria-label={t("common.minimize")} title={t("common.minimize")} onClick={() => void getCurrentWindow().minimize()} className={button}>
              <Minus className="size-3.5" strokeWidth={2} />
            </button>
          );
        }
        if (kind === "maximize") {
          return (
            <button
              key={kind}
              type="button"
              aria-label={maximized ? t("common.restore") : t("common.maximize")}
              title={maximized ? t("common.restore") : t("common.maximize")}
              onClick={() => void getCurrentWindow().toggleMaximize()}
              className={button}
            >
              {maximized ? <Copy className="size-3" strokeWidth={2} /> : <Square className="size-3" strokeWidth={2} />}
            </button>
          );
        }
        return (
          <button key={kind} type="button" aria-label={t("common.close")} title={t("common.close")} onClick={() => void getCurrentWindow().close()} className={closeButton}>
            <X className="size-3.5" strokeWidth={2} />
          </button>
        );
      })}
    </div>
  );
}
