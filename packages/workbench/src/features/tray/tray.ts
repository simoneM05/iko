import { useEffect, useState } from "react";
import i18n from "@thock/i18n";
import { ipc } from "@thock/ipc";
import { isWeb } from "@thock/ipc/platform";
import { readUiPrefs, setUiPref, subscribeUiPrefs } from "@thock/ui/kit/ui-prefs";

/**
 * Kitsubi's icon in the computer's bar (src-tauri/src/tray.rs). The choice is the
 * `trayIcon` preference; the native side keeps nothing.
 */

const show = () => ipc.trayShow({ tasks: i18n.t("tray.tasks"), app: i18n.t("tray.app") });

/** Adds or removes the icon, then remembers it: a refusal changes nothing. */
export async function setTray(on: boolean): Promise<void> {
  await (on ? show() : ipc.trayHide());
  setUiPref("trayIcon", on ? "on" : "off");
}

/** Main window only: puts the icon back at launch, and follows the language and
 *  a set of preferences loaded or reset in Settings. */
export function startTray(): () => void {
  let shown = false;
  const apply = (work: () => Promise<void>) =>
    void work().catch((error) => console.warn("[tray] could not update the icon:", error));
  const follow = () => {
    const wanted = readUiPrefs().trayIcon === "on";
    if (wanted === shown) return;
    shown = wanted;
    apply(wanted ? show : ipc.trayHide);
  };
  const rename = () => {
    if (shown) apply(show);
  };
  follow();
  const stop = subscribeUiPrefs(follow);
  i18n.on("languageChanged", rename);
  return () => {
    stop();
    i18n.off("languageChanged", rename);
  };
}

/** False until it is known, and where the desktop has no place for the icon. */
export function useTrayAvailable(): boolean {
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    if (isWeb) return;
    let live = true;
    ipc
      .trayAvailable()
      .then((value) => {
        if (live) setAvailable(value);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  return available;
}
