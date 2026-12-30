import { useTranslation } from "react-i18next";
import { Icon, kx } from "@thock/ui/kit/primitives";
import { TRAY_BUTTON } from "../../../components/application/ai-chat/tray-styles";
import { setSingleUse, useSingleUse } from "../single-use";

/** Under the composer: a new chat can be made single use, and back. Once it has
 *  started this says that it is, with the way to keep it beside: what it is and
 *  what can be done are never the same button. An ordinary chat already started
 *  has nothing here: its menu in the sidebar has the choice. */
export function SingleUseButton({ sessionKey, started }: { sessionKey: string; started: boolean }) {
  const { t } = useTranslation();
  const on = useSingleUse(sessionKey);
  if (!sessionKey || (started && !on)) return null;
  // Another chat on screen: its mark is as it is, it does not come in.
  const mark = <Icon key={sessionKey} name="singleUse" size="inline" className={kx(on && "k-single-use-mark")} />;
  if (started) {
    return (
      <span className="flex shrink-0 items-center gap-0.5 text-[12.5px] leading-5 text-muted-foreground">
        <span title={t("chat.singleUse.note")} className="flex items-center gap-1.5 pl-1.5 whitespace-nowrap">
          {mark}
          {t("chat.singleUse.label")}
        </span>
        <button type="button" title={t("chat.singleUse.keepHint")} onClick={() => setSingleUse(sessionKey, false)} className={kx(TRAY_BUTTON, "text-foreground underline decoration-dotted underline-offset-3")}>
          {t("chat.singleUse.keepShort")}
        </button>
      </span>
    );
  }
  return (
    <button
      type="button"
      aria-pressed={on}
      title={t(on ? "chat.singleUse.onHint" : "chat.singleUse.offHint")}
      onClick={() => setSingleUse(sessionKey, !on)}
      className={kx(TRAY_BUTTON, "shrink-0", on && "bg-(--k-tray-hover) text-foreground")}
    >
      {mark}
      <span className="whitespace-nowrap">{t("chat.singleUse.label")}</span>
    </button>
  );
}
