import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import { sessionTitle } from "@thock/ipc/session-title";
import { Icon } from "@thock/ui/kit/primitives";
import { ConfirmDialog } from "@thock/ui/components/dialogs";
import { useChatStore } from "../store";
import { useSplitStore } from "./store";

/** The tab of a single-use chat was closed: it is about to be lost. */
export function SingleUseCloseDialog() {
  const { t } = useTranslation();
  const keys = useSplitStore((s) => s.discardAsk);
  const answer = useSplitStore((s) => s.answerDiscard);
  const titles = useChatStore(
    useShallow((s) =>
      keys.map((key) => {
        const meta = s.sessions.find((row) => `${row.engine}/${row.sessionId}` === key);
        return meta ? sessionTitle(meta, t("chat.untitledSession")) : t("chat.newChat");
      }),
    ),
  );
  if (keys.length === 0) return null;
  return (
    <ConfirmDialog
      danger
      // Enter must not delete: the question can open while the user is typing.
      initialFocus="none"
      message={t("chat.singleUse.closing", { count: keys.length })}
      confirmLabel={t("chat.singleUse.lose", { count: keys.length })}
      alternative={{ label: t("chat.singleUse.keepAndClose", { count: keys.length }), onSelect: () => void answer("keep") }}
      onConfirm={() => void answer("delete")}
      onCancel={() => void answer("cancel")}
    >
      <ul className="mt-2 flex flex-col gap-0.5 text-small text-fg-2">
        {titles.map((title, index) => (
          <li key={keys[index]} className="flex items-center gap-1.5">
            <Icon name="singleUse" size="inline" className="k-single-use-mark shrink-0" />
            <span className="min-w-0 truncate">{title}</span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-small text-fg-3">{t("chat.singleUse.filesStay")}</p>
    </ConfirmDialog>
  );
}
