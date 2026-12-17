import { create } from "zustand";
import { ipc } from "@thock/ipc";
import {
  appUpdate,
  appUpdateErrorText,
  type AppUpdateCheck,
  type AppUpdateInfo,
  type AvailableUpdate,
  type UpdateChannel,
} from "@thock/ipc/app-update";
import { isWeb } from "@thock/ipc/platform";

/**
 * App update state (#121), shared by the startup notice (apps/desktop
 * UpdateNotice) and Settings → About. Nothing here runs on mount, focus or a
 * timer: the network is asked by `runStartupUpdateCheck` (called once from
 * bootstrap) and by "Check for updates"; downloading starts only from
 * `install`, i.e. a click on "Update and restart".
 */

export type AppUpdateStatus =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "upToDate" }
  | { kind: "available"; update: AvailableUpdate }
  | { kind: "downloading"; update: AvailableUpdate; downloaded: number; total: number | null }
  | { kind: "installing"; update: AvailableUpdate }
  /** `update` is set when the failure was the install: it can be retried. */
  | { kind: "error"; message: string; update: AvailableUpdate | null };

interface AppUpdateState {
  /** Version, channel and support, read locally; null until loaded. */
  info: AppUpdateInfo | null;
  status: AppUpdateStatus;
  /** The startup notice: opened only by the startup check finding a newer
   *  version, closed by its ✕ for this run. */
  noticeOpen: boolean;
  /** Settings row error for the channel write. */
  channelError: string | null;
}

const initialState: AppUpdateState = {
  info: null,
  status: { kind: "idle" },
  noticeOpen: false,
  channelError: null,
};

export const useAppUpdateStore = create<AppUpdateState>()(() => ({ ...initialState }));

const set = (patch: Partial<AppUpdateState>) => useAppUpdateStore.setState(patch);
const get = () => useAppUpdateStore.getState();

/** Bumped by every check and channel change: only the newest one may write
 *  its result (a slow startup check must not overwrite a later manual one). */
let generation = 0;
let startupStarted = false;

function infoOf(result: AppUpdateCheck): AppUpdateInfo {
  return { currentVersion: result.currentVersion, channel: result.channel, supported: result.supported };
}

function applyCheck(result: AppUpdateCheck) {
  set({
    info: infoOf(result),
    status: result.available ? { kind: "available", update: result.available } : { kind: "upToDate" },
  });
}

/** The one launch check. Never throws, never blocks: a failure (offline,
 *  GitHub down) is logged by the backend and leaves the app as it was. */
export async function runStartupUpdateCheck(): Promise<void> {
  if (isWeb || startupStarted) return;
  startupStarted = true;
  const mine = ++generation;
  try {
    const result = await appUpdate.check(true);
    if (mine !== generation || get().status.kind !== "idle") return;
    if (result.skipped) {
      set({ info: infoOf(result) });
      return;
    }
    applyCheck(result);
    if (result.available) set({ noticeOpen: true });
  } catch {
    // Silent on purpose (#121): the backend logged it without user data.
  }
}

/** Read version/channel/support for the settings row. Local, no network. */
export async function loadAppUpdateInfo(): Promise<void> {
  if (isWeb) return;
  try {
    const info = await appUpdate.info();
    set({ info });
  } catch {
    // The row keeps "—"; checking still works and brings the info back.
  }
}

/** "Check for updates". Rejects on failure (after recording the error), so
 *  the button's feedback shows no check mark. */
export async function checkForUpdates(): Promise<void> {
  const busy = get().status.kind;
  if (busy === "checking" || busy === "downloading" || busy === "installing") return;
  const mine = ++generation;
  set({ status: { kind: "checking" } });
  try {
    const result = await appUpdate.check(false);
    if (mine === generation) applyCheck(result);
  } catch (error) {
    if (mine === generation) {
      set({ status: { kind: "error", message: appUpdateErrorText(error), update: null } });
    }
    throw error;
  }
}

/** "Update and restart": download with progress, install, restart. A
 *  failure (network, bad signature, pkexec cancelled) keeps the app running
 *  and offers the same button again. */
export async function installUpdate(): Promise<void> {
  const status = get().status;
  const update =
    status.kind === "available" ? status.update : status.kind === "error" ? status.update : null;
  if (!update) return;
  set({ status: { kind: "downloading", update, downloaded: 0, total: null } });
  try {
    await appUpdate.install((progress) => {
      const current = get().status;
      if (progress.event === "installing") {
        set({ status: { kind: "installing", update } });
        return;
      }
      if (current.kind !== "downloading") return;
      if (progress.event === "started") {
        set({ status: { ...current, total: progress.data.contentLength } });
      } else {
        set({
          status: {
            ...current,
            downloaded: progress.data.downloaded,
            total: progress.data.contentLength ?? current.total,
          },
        });
      }
    });
  } catch (error) {
    set({ status: { kind: "error", message: appUpdateErrorText(error), update } });
  }
}

export function dismissUpdateNotice(): void {
  set({ noticeOpen: false });
}

/** "Stable only / Pre-releases too". A result found on the other channel no
 *  longer applies, so the status goes back to idle until the next check. */
export async function setUpdateChannel(channel: UpdateChannel): Promise<void> {
  const busy = get().status.kind;
  if (busy === "downloading" || busy === "installing") return;
  try {
    const settings = await ipc.getAppSettings();
    await ipc.updateAppSettings({ ...settings, updateChannel: channel });
    // A check still in flight asked the old channel: drop its answer.
    generation += 1;
    const info = get().info;
    set({
      info: info ? { ...info, channel } : info,
      status: { kind: "idle" },
      noticeOpen: false,
      channelError: null,
    });
  } catch (error) {
    set({ channelError: appUpdateErrorText(error) });
  }
}

/** Download progress in percent, null while the size is unknown. */
export function downloadPercent(status: AppUpdateStatus): number | null {
  if (status.kind !== "downloading" || !status.total) return null;
  return Math.min(100, Math.floor((status.downloaded / status.total) * 100));
}

/** Test hook: module bookkeeping must not leak between cases. */
export function resetAppUpdateForTests(): void {
  generation = 0;
  startupStarted = false;
  useAppUpdateStore.setState({ ...initialState });
}
