import { useTranslation } from "react-i18next";
import LoaderCircle from "@thock/ui/icons/loader-circle";
import { Button as KButton } from "@thock/ui/kit/primitives";
import { IS_LINUX } from "@thock/ipc/platform";
import { openLink } from "@thock/workbench/features/site/open-link";
import {
  dismissUpdateNotice,
  downloadPercent,
  installUpdate,
  useAppUpdateStore,
} from "@thock/workbench/features/update/app-update";

/**
 * Startup notice "Version X is available" (#121): a small card in the bottom
 * right corner, opened only when the one startup check finds a newer version
 * on this install's channel. It takes no focus and blocks nothing; "Update and
 * restart" is the only way a download starts, "Notes" opens the release page,
 * ✕ hides it for this run. Download progress and an install failure (with the
 * same button to retry) stay in the card. Mounted in App.tsx, desktop only.
 */
export function UpdateNotice() {
  const { t } = useTranslation();
  const open = useAppUpdateStore((s) => s.noticeOpen);
  const status = useAppUpdateStore((s) => s.status);
  if (!open) return null;

  const update =
    status.kind === "available" ||
    status.kind === "downloading" ||
    status.kind === "installing" ||
    status.kind === "error"
      ? status.update
      : null;
  if (!update) return null;

  const percent = downloadPercent(status);
  const working = status.kind === "downloading" || status.kind === "installing";
  let detail: string | null = null;
  if (status.kind === "downloading") {
    detail =
      percent === null
        ? t("appUpdate.downloadingUnknown", { version: update.version })
        : t("appUpdate.downloading", { version: update.version, percent });
  } else if (status.kind === "installing") {
    detail = t("appUpdate.installing", { version: update.version });
  }

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="update-notice"
      className="k-enter fixed right-4 bottom-10 z-40 flex w-80 max-w-[calc(100vw-32px)] flex-col gap-2 rounded-xl border border-line bg-sheet p-3 shadow-composer"
    >
      <div className="flex items-start gap-2">
        <p className="min-w-0 flex-1 text-ui text-fg-1">{t("appUpdate.notice", { version: update.version })}</p>
        {!working && (
          <KButton
            variant="ghost"
            size="sm"
            icon="close"
            aria-label={t("appUpdate.noticeDismiss")}
            title={t("appUpdate.noticeDismiss")}
            onClick={dismissUpdateNotice}
          />
        )}
      </div>
      {detail && (
        <div className="flex min-w-0 items-center gap-2 text-small text-fg-2">
          <LoaderCircle aria-hidden className="size-3.5 shrink-0 animate-spin text-fg-3" />
          <span className="min-w-0">{detail}</span>
        </div>
      )}
      {status.kind === "installing" && IS_LINUX && (
        <p className="text-small text-fg-3">{t("appUpdate.installingLinuxHint")}</p>
      )}
      {status.kind === "error" && (
        <p role="alert" className="text-small text-text-error-primary">
          {status.message}
        </p>
      )}
      {!working && (
        <div className="flex items-center gap-2">
          <KButton variant="primary" size="md" onClick={() => void installUpdate()}>
            {t("appUpdate.install")}
          </KButton>
          <KButton variant="secondary" size="md" onClick={(event) => openLink(update.notesUrl, event)}>
            {t("appUpdate.notes")}
          </KButton>
        </div>
      )}
    </div>
  );
}
