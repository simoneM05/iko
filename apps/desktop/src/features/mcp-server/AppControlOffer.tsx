import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ipc } from "@thock/ipc";
import { errorText } from "@thock/ipc/errors";
import { ModalShell } from "@thock/ui/components/dialogs";
import { Button } from "@thock/ui/kit/primitives";
import Check from "@thock/ui/icons/check";
import X from "@thock/ui/icons/x";

/** Asks once, at the first start that has them, whether the agents may use the
 *  tools for Kitsubi's window (app-control.ts). Closing it is a no; the choice is
 *  also in Settings › General › Agents at work. */
export function AppControlOffer() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    // Unreadable settings: not asked now, so still off.
    void ipc.getAppSettings().then((settings) => setOpen(settings.appControl == null), () => {});
  }, []);
  if (!open) return null;

  const answer = async (on: boolean) => {
    try {
      await ipc.setAppControl(on);
      setOpen(false);
    } catch (e) {
      // Without an answer on disk it is off, and asked again at the next start.
      if (on) setError(errorText(e));
      else setOpen(false);
    }
  };
  const text = (key: string) => t(`prefs.work.app.${key}`);
  return (
    <ModalShell
      size="md"
      onClose={() => void answer(false)}
      // It opens by itself: a stray Enter must not turn anything on.
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        (event.target as HTMLElement).focus();
      }}
      title={
        <span className="flex flex-col items-start gap-2">
          <span className="rounded-full bg-muted px-2 py-0.5 text-small text-muted-foreground">{text("isNew")}</span>
          {text("title")}
        </span>
      }
      description={text("intro")}
      footer={
        <>
          <Button variant="secondary" size="lg" onClick={() => void answer(false)}>
            {text("no")}
          </Button>
          <Button variant="primary" size="lg" onClick={() => void answer(true)}>
            {text("yes")}
          </Button>
        </>
      }
    >
      <ul className="flex flex-col gap-2 text-ui">
        <li className="flex gap-2">
          <Check className="mt-0.5 size-4 shrink-0" aria-hidden />
          {text("can")}
        </li>
        <li className="flex gap-2">
          <X className="mt-0.5 size-4 shrink-0" aria-hidden />
          {text("cannot")}
        </li>
      </ul>
      <p className="mt-4 text-small text-muted-foreground">
        {text("engines")} {text("later")}
      </p>
      {error && <p role="alert" className="mt-3 text-small text-error">{error}</p>}
    </ModalShell>
  );
}
