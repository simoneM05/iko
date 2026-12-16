import { useEffect, useState } from "react";

import { ipc } from "@thock/ipc";
import { IS_LINUX, IS_WINDOWS, isWeb } from "@thock/ipc/platform";

export type TitlebarStyle = "native" | "mac";

/**
 * Current titlebar style (Windows): "native" = the system titlebar, "mac" = a custom mac-style
 * titlebar (undecorated window + three-colour buttons). macOS always uses the native traffic lights, so this is only ever
 * "native" there (semantically: macOS needs no custom buttons). Changing the setting needs a restart; this hook only
 * reads the persisted style, so the first render shows native and is corrected once afterwards.
 */
export function useTitlebarStyle(): TitlebarStyle {
  const [style, setStyle] = useState<TitlebarStyle>("native");
  useEffect(() => {
    // Web access mode (a Windows browser) has no window API and must not show custom buttons either.
    if (!IS_WINDOWS || isWeb) return;
    let alive = true;
    ipc
      .getAppSettings()
      .then((settings) => {
        if (alive && settings.titlebar === "mac") setStyle("mac");
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  return style;
}

/**
 * Whether to render the custom three-colour window buttons (Windows desktop + mac-style titlebar only).
 * Shared by the tab strip, the sidebar strip and the hairline check, so all three use the same rule.
 */
export function needsWindowControls(style: TitlebarStyle): boolean {
  // Linux windows are undecorated (lib.rs): the controls are always ours.
  if (IS_LINUX && !isWeb) return true;
  return IS_WINDOWS && !isWeb && style === "mac";
}
