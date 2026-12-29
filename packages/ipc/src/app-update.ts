import { Channel } from "@tauri-apps/api/core";
import i18n from "i18next";
import { invoke, isWeb } from "./transport";

/**
 * App updates (#121), desktop only: the commands live in
 * src-tauri/src/app_update.rs and are not on the web bridge. `check` asks the
 * channel's fixed manifest on GitHub (one GET, no credentials); `install`
 * downloads, verifies, installs and restarts, and runs only from a click.
 */

export type UpdateChannel = "stable" | "prerelease";

export interface AppUpdateInfo {
  currentVersion: string;
  channel: UpdateChannel;
  /** false: this install (development build, macOS, …) cannot replace itself;
   *  a newer version is shown with a link to its release page instead. */
  supported: boolean;
}

export interface AvailableUpdate {
  version: string;
  notes: string | null;
  /** GitHub release page of that version. */
  notesUrl: string;
}

export interface AppUpdateCheck extends AppUpdateInfo {
  /** null: no newer version on this channel. */
  available: AvailableUpdate | null;
  /** The startup call did not ask the network. */
  skipped: boolean;
}

/** Mirrors `UpdateProgress` in app_update.rs. */
export type AppUpdateProgress =
  | { event: "started"; data: { contentLength: number | null } }
  | { event: "progress"; data: { downloaded: number; contentLength: number | null } }
  | { event: "installing" };

const ERROR_KEYS: [code: string, key: string][] = [
  ["APP_UPDATE_UNSUPPORTED", "appUpdate.errorUnsupported"],
  ["APP_UPDATE_NOTHING_PENDING", "appUpdate.errorNothingPending"],
  ["APP_UPDATE_BUSY", "appUpdate.errorBusy"],
  ["APP_UPDATE_CHECK_FAILED", "appUpdate.errorCheck"],
  ["APP_UPDATE_INSTALL_FAILED", "appUpdate.errorInstall"],
];

/** Localized text of an app_update_* failure; the backend detail (status,
 *  TLS, signature, pkexec) follows in parentheses. */
export function appUpdateErrorText(error: unknown): string {
  const text = typeof error === "string" ? error : error instanceof Error ? error.message : String(error);
  for (const [code, key] of ERROR_KEYS) {
    if (!text.startsWith(code)) continue;
    const detail = text.slice(code.length).replace(/^:\s*/, "").trim();
    const message = i18n.t(key);
    return detail ? `${message} (${detail})` : message;
  }
  return text;
}

function desktopOnly(): Error | null {
  return isWeb ? new Error("APP_UPDATE_UNSUPPORTED") : null;
}

export const appUpdate = {
  /** Version, effective channel, whether this install can update itself. Local. */
  info(): Promise<AppUpdateInfo> {
    const refused = desktopOnly();
    return refused ? Promise.reject(refused) : invoke<AppUpdateInfo>("app_update_info");
  },
  /** One GET of the channel manifest. `startup`: the launch check, which the
   *  backend runs at most once per process. */
  check(startup: boolean): Promise<AppUpdateCheck> {
    const refused = desktopOnly();
    return refused ? Promise.reject(refused) : invoke<AppUpdateCheck>("app_update_check", { startup });
  },
  /** Download, verify, install and restart. Resolves only if the restart
   *  did not happen (it normally never resolves). */
  install(onProgress: (progress: AppUpdateProgress) => void): Promise<void> {
    const refused = desktopOnly();
    if (refused) return Promise.reject(refused);
    const channel = new Channel<AppUpdateProgress>();
    channel.onmessage = onProgress;
    return invoke<void>("app_update_install", { onEvent: channel });
  },
};
