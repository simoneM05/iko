import { useTranslation } from "react-i18next";
import { Icon, kx } from "@thock/ui/kit/primitives";
import { TRAY_BUTTON } from "../../../components/application/ai-chat/tray-styles";
import { setSingleUse, useSingleUse } from "../single-use";

/** Under the composer: a new chat can be made single use, and one that is says
 *  so and offers to be kept. An ordinary chat already started has nothing here:
 *  its menu in the sidebar has the choice. */
export function SingleUseButton({ sessionKey, started }: { sessionKey: string; started: boolean }) {
  const { t } = useTranslation();
  const on = useSingleUse(sessionKey);
  if (!sessionKey || (started && !on)) return null;
  return (
    <>
      <button
        // Another chat on screen: its hourglass is as it is, it does not turn.
        key={sessionKey}
        type="button"
        aria-pressed={on}
        title={t(on ? "chat.singleUse.onHint" : "chat.singleUse.offHint")}
        onClick={() => setSingleUse(sessionKey, !on)}
        className={kx(TRAY_BUTTON, "k-single-use shrink-0")}
      >
        <Icon name="singleUse" size="inline" />
        <span className="whitespace-nowrap">{t(on && started ? "chat.singleUse.keep" : "chat.singleUse.label")}</span>
      </button>
      {on && !started && (
        <span title={t("chat.singleUse.note")} className="k-enter min-w-0 shrink-[999] truncate text-[12.5px] leading-5 text-muted-foreground">{t("chat.singleUse.note")}</span>
      )}
    </>
  );
}
