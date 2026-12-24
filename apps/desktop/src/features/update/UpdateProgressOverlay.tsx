import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button as KButton, ThockMark } from "@thock/ui/kit/primitives";
import { IS_LINUX } from "@thock/ipc/platform";
import { downloadPercent, useAppUpdateStore } from "@thock/workbench/features/update/app-update";

function megabytes(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(1);
}

/**
 * The update at work, over the whole window: from "Update and restart" (the
 * startup notice or Settings › About) until the app restarts. The mark's
 * accent dot breathes; the bar fills with the real download progress, or a
 * light band sweeps it while the size is unknown and during the install.
 * "Continue in background" (or Esc) hides it for this update: the notice and
 * About keep showing the progress. A failure closes it, and the notice or
 * About shows the error with the button to retry. It starts nothing itself.
 * Mounted in App.tsx, desktop only.
 */
export function UpdateProgressOverlay() {
  const { t } = useTranslation();
  const status = useAppUpdateStore((s) => s.status);
  const working = status.kind === "downloading" || status.kind === "installing";
  const version = working ? status.update.version : null;
  const [hiddenFor, setHiddenFor] = useState<string | null>(null);

  // A new download (another version, or a retry after a failure) shows again.
  useEffect(() => {
    if (!working) setHiddenFor(null);
  }, [working]);

  const visible = working && hiddenFor !== version;
  useEffect(() => {
    if (!visible) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setHiddenFor(version);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [visible, version]);

  if (!visible || !version) return null;

  const percent = downloadPercent(status);
  const installing = status.kind === "installing";
  const sweep = installing || percent === null;
  let detail: string;
  if (installing) {
    detail = t("appUpdate.overlayInstalling");
  } else if (status.kind === "downloading" && status.total) {
    detail = `${t("appUpdate.overlayDownloading")} · ${megabytes(status.downloaded)} / ${megabytes(status.total)} MB`;
  } else {
    detail = t("appUpdate.overlayDownloading");
  }

  return (
    <div
      data-testid="update-overlay"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-6 backdrop-blur-sm"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="update-overlay-title"
        className="k-enter flex w-96 max-w-full flex-col items-center gap-5 rounded-2xl border border-line bg-sheet px-8 pt-9 pb-6 text-center shadow-composer"
      >
        <span className="animate-update-breathe motion-reduce:animate-none">
          <ThockMark size={64} />
        </span>
        <h2 id="update-overlay-title" className="text-headline-medium text-fg-1">
          {t("appUpdate.overlayTitle", { version })}
        </h2>
        <div className="flex w-full flex-col gap-2">
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={installing ? 100 : (percent ?? undefined)}
            aria-label={detail}
            className="relative h-1.5 w-full overflow-hidden rounded-full bg-hover"
          >
            {!sweep && (
              <div
                className="h-full rounded-full bg-accent-solid transition-[width] duration-240 ease-[var(--k-ease)] motion-reduce:transition-none"
                style={{ width: `${percent}%` }}
              />
            )}
            {installing && <div className="absolute inset-0 rounded-full bg-accent-solid" />}
            {sweep && (
              <div
                aria-hidden
                className={
                  installing
                    ? "absolute inset-y-0 w-2/5 animate-update-sweep rounded-full bg-white/45 motion-reduce:animate-none"
                    : "absolute inset-y-0 w-2/5 animate-update-sweep rounded-full bg-accent-solid motion-reduce:animate-none"
                }
              />
            )}
          </div>
          <div aria-live="polite" className="flex min-w-0 items-center justify-between gap-3 text-small text-fg-2">
            <span className="min-w-0 truncate text-left">{detail}</span>
            {!installing && percent !== null && <span className="shrink-0 tabular-nums text-fg-1">{percent}%</span>}
          </div>
          {installing && IS_LINUX && <p className="text-small text-fg-3">{t("appUpdate.installingLinuxHint")}</p>}
        </div>
        <KButton variant="ghost" size="md" onClick={() => setHiddenFor(version)}>
          {t("appUpdate.overlayBackground")}
        </KButton>
      </div>
    </div>
  );
}
