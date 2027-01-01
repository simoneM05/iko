import { useState } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "@thock/ipc/errors";
import { Button } from "@thock/ui/kit/primitives";
import { setUiPref, useUiPrefs } from "@thock/ui/kit/ui-prefs";
import { setTray, useTrayAvailable } from "@thock/workbench/features/tray/tray";
import { TrayMark } from "./TrayMark";

/** Offers the icon in the computer's bar, once: any answer puts it away, and
 *  Settings › General keeps the switch. */
export function TrayOffer() {
  const { t } = useTranslation();
  const available = useTrayAvailable();
  const { trayIcon } = useUiPrefs();
  const [added, setAdded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (added) {
    return <p role="status" className="shrink-0 border-t border-(--k-glass-line) px-4.5 py-3 text-muted-foreground">{t("tray.added")}</p>;
  }
  if (!available || trayIcon !== "ask") return null;
  const add = () => {
    setError(null);
    setTray(true)
      .then(() => setAdded(true))
      .catch((e: unknown) => setError(errorText(e)));
  };
  return (
    <section aria-label={t("tray.offerTitle")} className="flex shrink-0 flex-col gap-3 border-t border-(--k-glass-line) p-4">
      {/* A corner of the bar, with the icon in it. */}
      <div aria-hidden className="flex h-7 items-center justify-end gap-2 rounded-lg bg-(--k-glass-hover) px-2">
        <span className="size-1.5 rounded-full bg-muted-foreground/40" />
        <span className="size-1.5 rounded-full bg-muted-foreground/40" />
        <span className="flex h-5 w-6 items-center justify-center rounded-md bg-(--k-glass-selected)"><TrayMark /></span>
      </div>
      <div>
        <h2 className="font-medium">{t("tray.offerTitle")}</h2>
        <p className="text-muted-foreground">{t("tray.offerBody")}</p>
      </div>
      {error && <p role="alert" className="text-error">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={() => setUiPref("trayIcon", "off")}>{t("tray.notNow")}</Button>
        <Button variant="primary" onClick={add}>{t("tray.add")}</Button>
      </div>
    </section>
  );
}
