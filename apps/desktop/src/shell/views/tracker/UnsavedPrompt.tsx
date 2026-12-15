import { useTranslation } from "react-i18next";
import { Button } from "@thock/ui/shadcn/button";

/** Takes the place of a dialog's footer when closing would lose text. */
export function UnsavedPrompt({ onDiscard, onKeep }: { onDiscard: () => void; onKeep: () => void }) {
  const { t } = useTranslation();
  return (
    <>
      <p role="alert" className="mr-auto text-sm">
        {t("views.tracker.unsaved")}
      </p>
      <Button variant="outline" size="sm" onClick={onDiscard}>
        {t("views.tracker.discard")}
      </Button>
      <Button size="sm" autoFocus onClick={onKeep}>
        {t("views.tracker.keepWriting")}
      </Button>
    </>
  );
}
