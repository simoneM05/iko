import { useTranslation } from "react-i18next";
import X from "@thock/ui/icons/x";
import { forgetCleared, useClearedChats } from "../cleared-chats";
import { useSplitStore } from "../split/store";
import { sessionKey, type ActiveSession } from "../store/persistence";

const BUTTON =
  "h-7 shrink-0 cursor-pointer rounded-lg px-2 outline-none hover:bg-(--k-glass-hover) hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60";

/** After a `/clear`, until the first message: where the conversation went, and the way back. */
export function ClearedNotice({ session }: { session: ActiveSession | null }) {
  const { t } = useTranslation();
  const key = session ? sessionKey(session.engine, session.sessionId, session.workspacePath) : "";
  const previous = useClearedChats((s) => s.previous[key]);
  if (!session || !previous) return null;
  return (
    <div role="status" className="mb-1 flex items-center gap-1 px-2 text-[13px] leading-5 text-muted-foreground">
      <span className="min-w-0 truncate">{t("chat.clear.done")}</span>
      <button type="button" onClick={() => useSplitStore.getState().swapTab(session, previous)} className={`${BUTTON} text-foreground`}>
        {t("chat.clear.reopen")}
      </button>
      <button type="button" aria-label={t("chat.clear.dismiss")} onClick={() => forgetCleared(key)} className={`${BUTTON} flex w-7 items-center justify-center px-0`}>
        <X className="size-3.5" aria-hidden />
      </button>
    </div>
  );
}
