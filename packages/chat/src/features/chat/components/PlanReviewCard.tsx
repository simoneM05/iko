import { ToolButton } from "@thock/ui/components/base/buttons/tool-button";
import { Button } from "@thock/ui/components/base/buttons/button";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import Check from "lucide-react/dist/esm/icons/check";
import ClipboardList from "lucide-react/dist/esm/icons/clipboard-list";
import Copy from "lucide-react/dist/esm/icons/copy";
import X from "lucide-react/dist/esm/icons/x";
import type { Message, PlanReview, PlanReviewStatus } from "@thock/ipc";
import { useCopied } from "@thock/ipc/hooks/use-copied";
import { Dialog, DialogContent, DialogTitle } from "@thock/ui/shadcn/dialog";
import { useChatStore } from "../store";
import { useScopedSessionKey } from "../split/session-scope";
import Markdown from "./Markdown";
import { useTimelineVisible } from "./timeline-visibility";
import { planSummary } from "./plan-review-helpers";

/**
 * Plan preview card (timeline form): the typed plan_review event produced a
 * persisted, revisioned record; the decision itself lives in the dock above
 * the composer. Every status keeps view + copy; only the dock's actionable
 * record offers approve / request-changes / defer.
 */

const STATUS_KEYS: Record<PlanReviewStatus, string> = {
  draft: "chat.planStatusDraft",
  awaiting_review: "chat.planStatusAwaitingReview",
  submitting: "chat.planStatusSubmitting",
  approved: "chat.planStatusApproved",
  changes_requested: "chat.planStatusChangesRequested",
  deferred: "chat.planStatusDeferred",
  cancelled: "chat.planStatusCancelled",
  expired: "chat.planStatusExpired",
  superseded: "chat.planStatusSuperseded",
};

/** Status badge with an accessible text label for every lifecycle state. */
export function PlanStatusBadge({ status }: { status: PlanReviewStatus }) {
  const { t } = useTranslation();
  const tone =
    status === "awaiting_review" || status === "submitting"
      ? "border-button-primary/40 text-text-primary"
      : status === "approved"
        ? "border-button-primary/40 text-text-primary"
        : "border-border-secondary text-text-tertiary";
  return (
    <span
      className={`shrink-0 rounded-md border px-1.5 py-0.5 text-caption-1-regular ${tone}`}
    >
      {t(STATUS_KEYS[status])}
    </span>
  );
}

/** Copy the plan's raw markdown (verbatim — what the user approved). */
export function CopyPlanButton({ content }: { content: string }) {
  const { t } = useTranslation();
  const { copied, copy } = useCopied();
  return (
    <Button
      variant="secondary"
      size="xs"
      onClick={() => copy(content)}
    >
      {copied ? (
        <Check className="size-3.5" aria-hidden />
      ) : (
        <Copy className="size-3.5" aria-hidden />
      )}
      {copied ? t("chat.planReviewCopied") : t("chat.planReviewCopy")}
    </Button>
  );
}

export function PlanCardHeader({ record }: { record: PlanReview }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <ClipboardList
        className="size-3.5 shrink-0 text-foreground-icon-secondary"
        aria-hidden
      />
      <span className="text-caption-1-medium text-text-primary">
        {record.title.trim() || t("chat.planReviewDefaultTitle")}
      </span>
      <span className="rounded-md bg-background-tertiary-default px-1.5 py-0.5 text-caption-1-regular text-text-secondary">
        {record.engine}
      </span>
      <span className="text-caption-1-regular text-text-tertiary">
        {t("chat.planReviewRevision", { revision: record.revision })}
      </span>
      <PlanStatusBadge status={record.status} />
    </div>
  );
}

/**
 * Full-plan preview: a right-side panel on wide screens, near-fullscreen on
 * narrow ones. Renders through the existing Markdown pipeline (same
 * sanitization as chat). Closing (Esc, backdrop, button) never sends IPC.
 */
export function PlanPreviewOverlay({
  record,
  workspacePath,
  onClose,
}: {
  record: PlanReview;
  workspacePath: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        showCloseButton={false}
        aria-describedby={undefined}
        overlayClassName="items-stretch justify-end"
        className="flex max-w-none flex-col gap-0 rounded-none border-0 p-0 sm:max-w-[720px] sm:border-l"
      >
          <DialogTitle className="sr-only">{t("chat.planReviewFullTitle")}</DialogTitle>
          <div className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-border-primary px-4 py-3">
            <PlanCardHeader record={record} />
            <div className="ml-auto flex items-center gap-2">
              <CopyPlanButton content={record.content} />
              <ToolButton
                onClick={onClose}
                aria-label={t("chat.closePreview")}
                size="sm"
              >
                <X className="size-4" aria-hidden />
              </ToolButton>
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
            <Markdown text={record.content} workspacePath={workspacePath} />
          </div>
      </DialogContent>
    </Dialog>
  );
}

/** "View full plan" button + its overlay, shared by the card and the dock. */
export function PlanViewFullButton({
  record,
  workspacePath,
}: {
  record: PlanReview;
  workspacePath: string;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const timelineVisible = useTimelineVisible();
  useEffect(() => {
    if (!timelineVisible && open) setOpen(false);
  }, [timelineVisible, open]);
  return (
    <>
      <Button
        variant="secondary"
        size="xs"
        onClick={() => setOpen(true)}
      >
        {t("chat.planReviewViewFull")}
      </Button>
      {open && timelineVisible && (
        <PlanPreviewOverlay
          record={record}
          workspacePath={workspacePath}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

/** Timeline card: title, engine, revision, status, summary, view/copy. A
 *  deferred plan keeps its native wait parked, so the card offers
 *  "Resume review" to reopen the dock — defer itself already closed it. */
export function PlanReviewCard({
  message,
  workspacePath = "",
}: {
  message: Message;
  workspacePath?: string;
}) {
  const { t } = useTranslation();
  const record = message.planReview;
  const resumePlanReview = useChatStore((s) => s.resumePlanReview);
  // Session key of the owning column (in split view the global active
  // session cannot be used).
  const key = useScopedSessionKey() || null;
  if (!record) return null;
  return (
    <div className="flex max-w-[85%] flex-col gap-1.5 rounded-xl border border-border-secondary bg-background-secondary-default px-3.5 py-2.5 text-left">
      <PlanCardHeader record={record} />
      {record.content.trim() && (
        <div className="text-caption-1-regular text-text-secondary [overflow-wrap:anywhere]">
          {planSummary(record.content)}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <PlanViewFullButton
          record={record}
          workspacePath={record.workspacePath || workspacePath}
        />
        <CopyPlanButton content={record.content} />
        {record.status === "deferred" && record.complete && key && (
          <Button variant="secondary" size="xs"

            onClick={() =>
              resumePlanReview(key, `${record.planId}:${record.revision}`)
            }
          >
            {t("chat.planReviewResume")}
          </Button>
        )}
        <span className="text-caption-1-regular text-text-tertiary">
          {record.status === "draft"
            ? t("chat.planReviewDraftHint")
            : record.status === "deferred"
              ? t("chat.planReviewDeferredHint")
              : record.status === "awaiting_review" || record.status === "submitting"
                ? t("chat.planReviewAwaitingHint")
                : null}
        </span>
      </div>
    </div>
  );
}
