import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { getAppVersion, isWeb } from "@thock/ipc/platform";
import Activity from "lucide-react/dist/esm/icons/activity";
import Minus from "lucide-react/dist/esm/icons/minus";
import Plus from "lucide-react/dist/esm/icons/plus";
import RefreshCw from "lucide-react/dist/esm/icons/refresh-cw";
import { ActionFeedbackIcon, useRunningFeedback } from "@thock/ui/components/base/action-feedback";
import { ipc, type AppMetrics } from "@thock/ipc";
import { listenScanProgress, type ScanProgress } from "@thock/ipc/events";
import { useTauriEvent } from "@thock/ipc/hooks/use-tauri-event";
import { cx } from "@thock/ui/utils/cx";
import { dismissCenterSurfaces } from "@thock/workbench/features/chat/center-surfaces";
import { useReleaseNotesTabStore } from "@thock/workbench/features/update/notes-tab";
import { registerShortcutHandler } from "@thock/workbench/features/shortcuts/runtime";
import { PerformanceDiagnosticsDialog } from "@thock/settings/features/settings/PerformanceDiagnostics";

import { applyZoom, changeZoom, onZoomChange, readZoomPct, ZOOM_STEP } from "@thock/ipc/zoom";

const METRICS_POLL_MS = 3000;

function formatMb(bytes: number): number {
  return Math.round(bytes / (1024 * 1024));
}

/**
 * App-wide bottom chrome: performance, zoom, history-sync status, version.
 */
export function AppStatusBar() {
  const { t } = useTranslation();
  const [metrics, setMetrics] = useState<AppMetrics | null>(null);
  const [zoomPct, setZoomPct] = useState(readZoomPct);
  const [sync, setSync] = useState<ScanProgress | null>(null);
  const [version, setVersion] = useState<string | null>(null);
  const [showDiagnostics, setShowDiagnostics] = useState(false);

  // Re-apply the persisted zoom on startup; Tauri does not restore it.
  useEffect(() => applyZoom(readZoomPct()), []);

  // Follow zoom changes from every entry point (shortcuts below, Settings →
  // General → Appearance → Interface zoom) so the percent label never goes stale.
  useEffect(() => onZoomChange(setZoomPct), []);
  // Zoom keys live in the shortcut runtime (defaults ⌘= / ⌘- / ⌘0,
  // configurable in Settings → Shortcuts). Web mode skips registration:
  // browsers own ⌘± natively. readZoomPct() keeps handlers stale-free.
  useEffect(() => {
    if (isWeb) return;
    const unIn = registerShortcutHandler("zoomIn", () => changeZoom(readZoomPct() + ZOOM_STEP));
    const unOut = registerShortcutHandler("zoomOut", () => changeZoom(readZoomPct() - ZOOM_STEP));
    const unReset = registerShortcutHandler("zoomReset", () => changeZoom(100));
    return () => {
      unIn();
      unOut();
      unReset();
    };
  }, []);

  useEffect(() => {
    void getAppVersion().then((v) => {
      if (v) setVersion(v);
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    let polling = false;
    const poll = () => {
      // Skip ticks while the window is hidden (background tab / minimized):
      // the numbers are invisible anyway, so polling then is pure waste.
      if (document.hidden || polling) return;
      polling = true;
      ipc
        .appMetrics()
        .then((m) => {
          if (!cancelled) setMetrics(m);
        })
        .catch(() => { if (!cancelled) setMetrics(null); })
        .finally(() => { polling = false; });
    };
    void poll();
    const timer = setInterval(poll, METRICS_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  useTauriEvent(() => listenScanProgress(setSync));

  const syncPct = sync && sync.total > 0 ? Math.round((sync.done / sync.total) * 100) : 0;
  const syncing = !!sync && !sync.finished;
  // Spin while the rescan runs, check when it reports finished (same feedback
  // as the git panel's refresh).
  const syncFeedback = useRunningFeedback(syncing);
  const triggerSync = useCallback(() => {
    void ipc.rescanSessions().catch(() => {});
  }, []);
  const iconButton =
    "flex size-5 cursor-pointer items-center justify-center rounded text-foreground-icon-tertiary transition-colors hover:bg-background-tertiary-hover hover:text-foreground-icon-secondary";

  return (
    <div
      className="flex h-7 shrink-0 items-center justify-end border-t border-separator-border bg-background-primary-default px-3 text-caption-1-medium text-text-tertiary select-none max-md:hidden"
    >
      <div className="flex min-w-0 items-center gap-3">
        <button
          type="button"
          onClick={() => setShowDiagnostics(true)}
          aria-label={t("diagnostics.open")}
          className="flex cursor-pointer items-center gap-1 rounded transition-colors hover:bg-background-tertiary-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-border-focus-ring"
          title={
            metrics
              ? t("statusbar.perfDetail", {
                  mb: formatMb(metrics.memoryBytes),
                  cpu: metrics.cpuPercent.toFixed(1),
                })
              : undefined
          }
        >
          <Activity className="size-3.5 shrink-0 text-foreground-icon-tertiary" aria-hidden />
          <span className="whitespace-nowrap">
            {t("statusbar.performance")}
            {metrics ? ` ${formatMb(metrics.memoryBytes)} MB` : ""}
          </span>
        </button>

        <span className="text-text-disabled">·</span>

        {/* Zoom drives the native webview; browsers zoom natively. */}
        {!isWeb && (
        <span className="flex items-center gap-1">
          <button
            type="button"
            aria-label={t("statusbar.zoomOut")}
            title={t("statusbar.zoomOut")}
            className={iconButton}
            onClick={() => changeZoom(zoomPct - ZOOM_STEP)}
          >
            <Minus className="size-3.5" aria-hidden />
          </button>
          <button
            type="button"
            aria-label={t("statusbar.resetZoom")}
            title={t("statusbar.resetZoom")}
            className="min-w-9 cursor-pointer rounded text-center transition-colors hover:text-text-secondary"
            onClick={() => changeZoom(100)}
          >
            {zoomPct}%
          </button>
          <button
            type="button"
            aria-label={t("statusbar.zoomIn")}
            title={t("statusbar.zoomIn")}
            className={iconButton}
            onClick={() => changeZoom(zoomPct + ZOOM_STEP)}
          >
            <Plus className="size-3.5" aria-hidden />
          </button>
        </span>
        )}

        <span className="text-text-disabled">·</span>

        <button
          type="button"
          aria-label={t("statusbar.syncNow")}
          title={t("statusbar.syncNow")}
          disabled={syncing}
          className={cx(iconButton, syncing && "cursor-default opacity-60")}
          onClick={triggerSync}
        >
          <ActionFeedbackIcon
            icon={RefreshCw}
            feedback={syncFeedback}
            spin
            iconClassName="size-3.5"
          />
        </button>

        {sync && (
          <>
            <span className="text-text-disabled">·</span>
            <span
              className={cx(
                "whitespace-nowrap",
                sync.finished ? "text-text-tertiary" : "text-notification-success-foreground",
              )}
            >
              {sync.finished
                ? t("statusbar.synced")
                : t("statusbar.syncing", { pct: syncPct, done: sync.done, total: sync.total })}
            </span>
          </>
        )}
        {version && (
          <>
            <span className="text-text-disabled">·</span>
            <button
              type="button"
              aria-label={t("changelog.title")}
              title={t("commands.openReleaseNotes")}
              className="shrink-0 cursor-pointer rounded px-1 transition-colors hover:bg-background-tertiary-hover hover:text-text-secondary"
              // The version number opens the release-notes tab: first clear the other center surfaces, then open/
              // focus the release-notes tab (the version-history paging entry was retired with the dialog, see
              // ReleaseNotesPane）。
              onClick={() => {
                dismissCenterSurfaces();
                useReleaseNotesTabStore.getState().openTab();
              }}
            >
              v{version}
            </button>
          </>
        )}
        {showDiagnostics && <PerformanceDiagnosticsDialog onClose={() => setShowDiagnostics(false)} />}
      </div>
    </div>
  );
}
