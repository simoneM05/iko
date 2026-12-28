import { useTranslation } from "react-i18next";
import { ConfirmDialog } from "@thock/ui/components/dialogs";
import { isSingleUse } from "../single-use";
import { useChatStore } from "../store";
import { sessionKey } from "../store/persistence";
import { useSplitStore } from "./store";

/** `/clear` on a conversation that has something to lose: the reply being
 *  written, messages still waiting, or all of it when it is single use. */
export function ClearChatDialog() {
  const { t } = useTranslation();
  const session = useSplitStore((s) => s.clearAsk);
  const answer = useSplitStore((s) => s.answerClear);
  const key = session ? sessionKey(session.engine, session.sessionId, session.workspacePath) : "";
  const working = useChatStore((s) => s.streamingByKey[key] ?? false);
  const queued = useChatStore((s) => s.bySession[key]?.queue.length ?? 0);
  if (!session) return null;
  const singleUse = isSingleUse(key);
  return (
    <ConfirmDialog
      danger={singleUse}
      // Enter sent the command: held down, it must not answer too.
      initialFocus="none"
      message={singleUse ? t("chat.singleUse.closing", { count: 1 }) : t("chat.clear.ask")}
      confirmLabel={singleUse ? t("chat.clear.lose") : t("chat.clear.confirm")}
      alternative={singleUse ? { label: t("chat.clear.keep"), onSelect: () => void answer("clear") } : undefined}
      onConfirm={() => void answer(singleUse ? "delete" : "clear")}
      onCancel={() => void answer("cancel")}
    >
      <ul className="mt-2 flex flex-col gap-0.5 text-small text-fg-2">
        {working && <li>{t("chat.clear.stops")}</li>}
        {queued > 0 && <li>{t("chat.clear.queued", { count: queued })}</li>}
        <li>{singleUse ? t("chat.singleUse.filesStay") : t("chat.clear.stays")}</li>
      </ul>
    </ConfirmDialog>
  );
}
