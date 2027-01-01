import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  isWeb: false,
  check: vi.fn(),
  info: vi.fn(),
  install: vi.fn(),
  getAppSettings: vi.fn(),
  updateAppSettings: vi.fn(),
}));

vi.mock("@thock/ipc/platform", () => ({
  get isWeb() {
    return mocks.isWeb;
  },
}));

vi.mock("@thock/ipc/app-update", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@thock/ipc/app-update")>()),
  appUpdate: {
    check: (startup: boolean) => mocks.check(startup),
    info: () => mocks.info(),
    install: (onProgress: unknown) => mocks.install(onProgress),
  },
}));

vi.mock("@thock/ipc", () => ({
  ipc: {
    getAppSettings: () => mocks.getAppSettings(),
    updateAppSettings: (settings: unknown) => mocks.updateAppSettings(settings),
  },
}));

import "@thock/i18n";
import i18n from "@thock/i18n";
import type { AppUpdateCheck, AppUpdateProgress } from "@thock/ipc/app-update";
import {
  checkForUpdates,
  downloadPercent,
  installUpdate,
  resetAppUpdateForTests,
  runStartupUpdateCheck,
  setUpdateChannel,
  useAppUpdateStore,
} from "@thock/workbench/features/update/app-update";

const NEWER = { version: "0.2.0-rc.5", notes: "Fixes", notesUrl: "https://github.com/kitsubi-dev/kitsubi/releases/tag/v0.2.0-rc.5" };

function checkResult(patch: Partial<AppUpdateCheck> = {}): AppUpdateCheck {
  return {
    currentVersion: "0.2.0-rc.4",
    channel: "prerelease",
    supported: true,
    available: null,
    skipped: false,
    ...patch,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  mocks.isWeb = false;
  mocks.check.mockReset();
  mocks.info.mockReset();
  mocks.install.mockReset();
  mocks.getAppSettings.mockReset();
  mocks.updateAppSettings.mockReset();
  resetAppUpdateForTests();
});

describe("startup check", () => {
  it("opens the notice only when a newer version exists", async () => {
    mocks.check.mockResolvedValue(checkResult({ available: NEWER }));
    await runStartupUpdateCheck();
    expect(mocks.check).toHaveBeenCalledWith(true);
    const state = useAppUpdateStore.getState();
    expect(state.status).toEqual({ kind: "available", update: NEWER });
    expect(state.noticeOpen).toBe(true);
    expect(mocks.install).not.toHaveBeenCalled();
  });

  it("stays quiet when up to date", async () => {
    mocks.check.mockResolvedValue(checkResult());
    await runStartupUpdateCheck();
    expect(useAppUpdateStore.getState().noticeOpen).toBe(false);
    expect(useAppUpdateStore.getState().status).toEqual({ kind: "upToDate" });
  });

  it("swallows a network error: nothing thrown, nothing shown", async () => {
    mocks.check.mockRejectedValue("APP_UPDATE_CHECK_FAILED: error sending request for url");
    await expect(runStartupUpdateCheck()).resolves.toBeUndefined();
    const state = useAppUpdateStore.getState();
    expect(state.status).toEqual({ kind: "idle" });
    expect(state.noticeOpen).toBe(false);
  });

  it("asks once per page, and never on the web client", async () => {
    mocks.check.mockResolvedValue(checkResult());
    await runStartupUpdateCheck();
    await runStartupUpdateCheck();
    expect(mocks.check).toHaveBeenCalledTimes(1);

    resetAppUpdateForTests();
    mocks.check.mockClear();
    mocks.isWeb = true;
    await runStartupUpdateCheck();
    expect(mocks.check).not.toHaveBeenCalled();
  });

  it("keeps the notice closed when the backend skipped the check", async () => {
    mocks.check.mockResolvedValue(checkResult({ supported: false, skipped: true }));
    await runStartupUpdateCheck();
    const state = useAppUpdateStore.getState();
    expect(state.noticeOpen).toBe(false);
    expect(state.status).toEqual({ kind: "idle" });
    expect(state.info?.supported).toBe(false);
  });

  it("does not overwrite a manual check that started later", async () => {
    const startup = deferred<AppUpdateCheck>();
    mocks.check.mockImplementation((isStartup: boolean) =>
      isStartup ? startup.promise : Promise.resolve(checkResult()),
    );
    const pending = runStartupUpdateCheck();
    await checkForUpdates();
    startup.resolve(checkResult({ available: NEWER }));
    await pending;
    expect(useAppUpdateStore.getState().status).toEqual({ kind: "upToDate" });
    expect(useAppUpdateStore.getState().noticeOpen).toBe(false);
  });
});

describe("check for updates", () => {
  it("records a failure and rejects, so the button shows no check mark", async () => {
    mocks.check.mockRejectedValue("APP_UPDATE_CHECK_FAILED: 404 Not Found");
    await expect(checkForUpdates()).rejects.toBe("APP_UPDATE_CHECK_FAILED: 404 Not Found");
    const status = useAppUpdateStore.getState().status;
    expect(status.kind).toBe("error");
    if (status.kind !== "error") return;
    expect(status.message).toBe(`${i18n.t("appUpdate.errorCheck")} (404 Not Found)`);
    expect(status.update).toBeNull();
  });

  it("shows the newer version without downloading it", async () => {
    mocks.check.mockResolvedValue(checkResult({ available: NEWER }));
    await checkForUpdates();
    expect(mocks.check).toHaveBeenCalledWith(false);
    expect(useAppUpdateStore.getState().status).toEqual({ kind: "available", update: NEWER });
    expect(useAppUpdateStore.getState().noticeOpen).toBe(false);
    expect(mocks.install).not.toHaveBeenCalled();
  });
});

describe("update and restart", () => {
  it("reports download progress, then installing", async () => {
    mocks.check.mockResolvedValue(checkResult({ available: NEWER }));
    await checkForUpdates();
    const seen: unknown[] = [];
    const gate = deferred<void>();
    mocks.install.mockImplementation(async (onProgress: (p: AppUpdateProgress) => void) => {
      onProgress({ event: "started", data: { contentLength: 200 } });
      onProgress({ event: "progress", data: { downloaded: 50, contentLength: 200 } });
      seen.push(downloadPercent(useAppUpdateStore.getState().status));
      onProgress({ event: "progress", data: { downloaded: 200, contentLength: 200 } });
      seen.push(downloadPercent(useAppUpdateStore.getState().status));
      onProgress({ event: "installing" });
      seen.push(useAppUpdateStore.getState().status.kind);
      // The restart ends the process; the promise never settles in real life.
      await gate.promise;
    });
    void installUpdate();
    await Promise.resolve();
    expect(seen).toEqual([25, 100, "installing"]);
  });

  it("keeps the app running after a failed install and offers it again", async () => {
    mocks.check.mockResolvedValue(checkResult({ available: NEWER }));
    await checkForUpdates();
    mocks.install.mockRejectedValueOnce("APP_UPDATE_INSTALL_FAILED: Authentication failed or was cancelled");
    await installUpdate();
    const status = useAppUpdateStore.getState().status;
    expect(status).toEqual({
      kind: "error",
      message: `${i18n.t("appUpdate.errorInstall")} (Authentication failed or was cancelled)`,
      update: NEWER,
    });
    mocks.install.mockResolvedValueOnce(undefined);
    await installUpdate();
    expect(mocks.install).toHaveBeenCalledTimes(2);
  });

  it("does nothing without a found update", async () => {
    await installUpdate();
    expect(mocks.install).not.toHaveBeenCalled();
  });
});

describe("update channel", () => {
  it("saves the choice and forgets the other channel's result", async () => {
    mocks.check.mockResolvedValue(checkResult({ available: NEWER }));
    await checkForUpdates();
    useAppUpdateStore.setState({ info: { currentVersion: "0.2.0-rc.4", channel: "prerelease", supported: true } });
    mocks.getAppSettings.mockResolvedValue({ theme: "system" });
    mocks.updateAppSettings.mockResolvedValue(undefined);
    await setUpdateChannel("stable");
    expect(mocks.updateAppSettings).toHaveBeenCalledWith({ theme: "system", updateChannel: "stable" });
    const state = useAppUpdateStore.getState();
    expect(state.info?.channel).toBe("stable");
    expect(state.status).toEqual({ kind: "idle" });
    expect(mocks.check).toHaveBeenCalledTimes(1);
  });

  it("drops the answer of a check that asked the old channel", async () => {
    const pending = deferred<AppUpdateCheck>();
    mocks.check.mockReturnValue(pending.promise);
    mocks.getAppSettings.mockResolvedValue({});
    mocks.updateAppSettings.mockResolvedValue(undefined);
    const check = checkForUpdates();
    await setUpdateChannel("stable");
    pending.resolve(checkResult({ available: NEWER }));
    await check;
    expect(useAppUpdateStore.getState().status).toEqual({ kind: "idle" });
  });

  it("shows a failed write and keeps the channel", async () => {
    useAppUpdateStore.setState({ info: { currentVersion: "0.2.0-rc.4", channel: "prerelease", supported: true } });
    mocks.getAppSettings.mockResolvedValue({});
    mocks.updateAppSettings.mockRejectedValue("disk full");
    await setUpdateChannel("stable");
    const state = useAppUpdateStore.getState();
    expect(state.info?.channel).toBe("prerelease");
    expect(state.channelError).toBe("disk full");
  });
});
