import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";
import RefreshCw from "lucide-react/dist/esm/icons/refresh-cw";
import { ActionFeedbackIcon, useActionFeedback } from "@thock/ui/components/base/action-feedback";
import { Select, SelectItem } from "@thock/ui/components/base/select/select";
import { SettingsRow } from "@thock/ui/components/application/settings/settings-rows";
import { Button as KButton } from "@thock/ui/kit/primitives";
import { IS_LINUX, isWeb, openExternal } from "@thock/ipc/platform";
import type { UpdateChannel } from "@thock/ipc/app-update";
import {
  checkForUpdates,
  downloadPercent,
  installUpdate,
  loadAppUpdateInfo,
  setUpdateChannel,
  useAppUpdateStore,
  type AppUpdateStatus,
} from "@thock/workbench/features/update/app-update";

/** Settings → About: update channel and "Check for updates" (#121). Desktop
 *  only. Opening the page reads version and channel locally; the network is
 *  asked only by the button. */
export function AppUpdateRows() {
  if (isWeb) return null;
  return <AppUpdateRowsDesktop />;
}

function AppUpdateRowsDesktop() {
  const { t } = useTranslation();
  const info = useAppUpdateStore((s) => s.info);
  const status = useAppUpdateStore((s) => s.status);
  const channelError = useAppUpdateStore((s) => s.channelError);
  const checkFeedback = useActionFeedback({ spin: true });

  useEffect(() => {
    void loadAppUpdateInfo();
  }, []);

  const busy = status.kind === "checking" || status.kind === "downloading" || status.kind === "installing";

  return (
    <>
      <SettingsRow anchor="updateChannel" label={t("appUpdate.channel")} description={t("appUpdate.channelDesc")}>
        <div className="flex shrink-0 items-center gap-2">
          {channelError && (
            <span
              role="alert"
              className="max-w-48 truncate text-caption-1-regular text-text-error-primary"
              title={channelError}
            >
              {t("appUpdate.channelSaveFailed")}
            </span>
          )}
          <Select
            aria-label={t("appUpdate.channel")}
            selectedKey={info?.channel ?? null}
            onSelectionChange={(key) => void setUpdateChannel(key as UpdateChannel)}
            isDisabled={!info || status.kind === "downloading" || status.kind === "installing"}
            variant="row"
            triggerClassName="w-auto"
          >
            <SelectItem id="stable">{t("appUpdate.channelStable")}</SelectItem>
            <SelectItem id="prerelease">{t("appUpdate.channelPrerelease")}</SelectItem>
          </Select>
        </div>
      </SettingsRow>
      <SettingsRow anchor="appUpdates" label={t("appUpdate.status")}>
        <div className="flex min-w-0 shrink-0 items-center gap-2">
          <KButton
            variant="secondary"
            size="md"
            disabled={busy}
            onClick={() => void checkFeedback.start(checkForUpdates).catch(() => {})}
          >
            <ActionFeedbackIcon icon={RefreshCw} feedback={checkFeedback.feedback} spin iconClassName="size-3.5" />
            {t("appUpdate.check")}
          </KButton>
        </div>
      </SettingsRow>
      <AppUpdateStatusLine status={status} supported={info?.supported ?? true} currentVersion={info?.currentVersion} />
    </>
  );
}

/** What the last check or install said, with the actions that follow from it. */
function AppUpdateStatusLine({
  status,
  supported,
  currentVersion,
}: {
  status: AppUpdateStatus;
  supported: boolean;
  currentVersion?: string;
}) {
  const { t } = useTranslation();
  let text = "";
  let tone: "muted" | "error" = "muted";
  let progress = false;
  switch (status.kind) {
    case "idle":
      text = t("appUpdate.idle");
      break;
    case "checking":
      text = t("appUpdate.checking");
      progress = true;
      break;
    case "upToDate":
      text = t("appUpdate.upToDate", { version: currentVersion ?? "" });
      break;
    case "available":
      text = supported ? t("appUpdate.available", { version: status.update.version }) : t("appUpdate.unsupported");
      break;
    case "downloading": {
      const percent = downloadPercent(status);
      text =
        percent === null
          ? t("appUpdate.downloadingUnknown", { version: status.update.version })
          : t("appUpdate.downloading", { version: status.update.version, percent });
      progress = true;
      break;
    }
    case "installing":
      text = t("appUpdate.installing", { version: status.update.version });
      progress = true;
      break;
    case "error":
      text = status.message;
      tone = "error";
      break;
  }
  const update =
    status.kind === "available" || (status.kind === "error" && status.update)
      ? status.update
      : null;

  return (
    <div className="flex w-full flex-col gap-2 px-4 py-2.5" aria-live="polite">
      <div className="flex min-w-0 items-center gap-2">
        {progress && <Loader2 aria-hidden className="size-3.5 shrink-0 animate-spin text-fg-3" />}
        <span
          role={tone === "error" ? "alert" : undefined}
          className={
            tone === "error"
              ? "min-w-0 text-small text-text-error-primary"
              : "min-w-0 text-small text-fg-2"
          }
        >
          {text}
        </span>
      </div>
      {status.kind === "installing" && IS_LINUX && (
        <span className="text-small text-fg-3">{t("appUpdate.installingLinuxHint")}</span>
      )}
      {update && (
        <div className="flex flex-wrap items-center gap-2">
          {supported ? (
            <KButton variant="primary" size="md" onClick={() => void installUpdate()}>
              {t("appUpdate.install")}
            </KButton>
          ) : (
            <KButton variant="primary" size="md" onClick={() => openExternal(update.notesUrl)}>
              {t("appUpdate.downloadPage")}
            </KButton>
          )}
          <KButton variant="secondary" size="md" onClick={() => openExternal(update.notesUrl)}>
            {t("appUpdate.notes")}
          </KButton>
        </div>
      )}
    </div>
  );
}
