import { useTranslation } from "react-i18next";
import { ConfirmDialog } from "@thock/ui/components/dialogs";
import type { CommitPlan } from "./use-changes";

/** Discard and commit-plan confirmations: conditions stay together so the
 *  panel body's JSX does not grow another two conditional blocks. */
export function ChangesConfirmDialogs({
  visible,
  discardTarget,
  pendingCommitPlan,
  onConfirmDiscard,
  onCancelDiscard,
  onConfirmPlan,
  onCancelPlan,
}: {
  visible: boolean;
  discardTarget: string[] | null;
  pendingCommitPlan: CommitPlan | null;
  onConfirmDiscard: () => void;
  onCancelDiscard: () => void;
  onConfirmPlan: () => void;
  onCancelPlan: () => void;
}) {
  const { t } = useTranslation();
  if (!visible) return null;
  return (
    <>
      {discardTarget !== null && (
        <ConfirmDialog
          danger
          message={
            discardTarget.length === 1
              ? t("git.discardConfirm", { path: discardTarget[0] })
              : t("git.discardAllConfirm", { count: discardTarget.length })
          }
          onConfirm={onConfirmDiscard}
          onCancel={onCancelDiscard}
        />
      )}
      {pendingCommitPlan !== null && (
        <ConfirmDialog
          message={t("git.commitUnstageConfirm", {
            count: pendingCommitPlan.toUnstage.length,
          })}
          onConfirm={onConfirmPlan}
          onCancel={onCancelPlan}
        />
      )}
    </>
  );
}
