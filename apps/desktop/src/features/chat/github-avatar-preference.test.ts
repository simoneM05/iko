import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getAppSettings: vi.fn(),
  updateAppSettings: vi.fn(),
}));
vi.mock("@thock/ipc", () => ({ ipc: mocks }));

import {
  githubAvatarsEnabled,
  hydrateGithubAvatarPreference,
  resetGithubAvatarPreferenceForTests,
  useGithubAvatarPreferenceStore,
} from "@thock/chat/features/chat/github-avatar-preference";

const store = () => useGithubAvatarPreferenceStore.getState();

describe("GitHub avatar preference (#69)", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    resetGithubAvatarPreferenceForTests();
  });

  it("is on when settings carry no value (every settings file from before the switch)", async () => {
    useGithubAvatarPreferenceStore.setState({ enabled: false });
    mocks.getAppSettings.mockResolvedValue({ theme: "system" });
    await hydrateGithubAvatarPreference();
    expect(store().enabled).toBe(true);
    expect(githubAvatarsEnabled()).toBe(true);
  });

  it("hydrates a persisted switch-off", async () => {
    mocks.getAppSettings.mockResolvedValue({ githubAvatars: false });
    await hydrateGithubAvatarPreference();
    expect(store().enabled).toBe(false);
    expect(githubAvatarsEnabled()).toBe(false);
  });

  it("keeps the default when the settings read fails (the backend then answers no avatar)", async () => {
    mocks.getAppSettings.mockRejectedValue(new Error("unreadable"));
    await hydrateGithubAvatarPreference();
    expect(store().enabled).toBe(true);
  });

  it("turning on applies only once the switch is saved, onto a fresh settings read", async () => {
    useGithubAvatarPreferenceStore.setState({ enabled: false });
    mocks.getAppSettings.mockResolvedValue({ theme: "dark" });
    let finish!: () => void;
    mocks.updateAppSettings.mockReturnValue(new Promise<void>((resolve) => { finish = resolve; }));

    const pending = store().setEnabled(true);
    await vi.waitFor(() => expect(mocks.updateAppSettings).toHaveBeenCalled());
    // The backend checks the saved switch: asking before it lands would get nothing.
    expect(store().enabled).toBe(false);
    finish();
    await pending;

    expect(mocks.updateAppSettings).toHaveBeenCalledWith({ theme: "dark", githubAvatars: true });
    expect(store().enabled).toBe(true);
  });

  it("turning off applies at once, before the write lands", async () => {
    useGithubAvatarPreferenceStore.setState({ enabled: true });
    mocks.getAppSettings.mockResolvedValue({ githubAvatars: true });
    let finish!: () => void;
    mocks.updateAppSettings.mockReturnValue(new Promise<void>((resolve) => { finish = resolve; }));

    const pending = store().setEnabled(false);
    expect(store().enabled).toBe(false);
    finish();
    await pending;
    expect(mocks.updateAppSettings).toHaveBeenCalledWith({ githubAvatars: false });
    expect(store().enabled).toBe(false);
  });

  it("a failed write rolls the switch back instead of faking a saved state", async () => {
    useGithubAvatarPreferenceStore.setState({ enabled: false });
    mocks.getAppSettings.mockResolvedValue({});
    mocks.updateAppSettings.mockRejectedValue(new Error("disk full"));
    await expect(store().setEnabled(true)).rejects.toThrow("disk full");
    expect(store().enabled).toBe(false);

    useGithubAvatarPreferenceStore.setState({ enabled: true });
    await expect(store().setEnabled(false)).rejects.toThrow("disk full");
    expect(store().enabled).toBe(true);
  });

  it("a settings read racing an in-flight write does not overwrite the choice", async () => {
    useGithubAvatarPreferenceStore.setState({ enabled: true });
    mocks.getAppSettings.mockResolvedValue({ githubAvatars: true });
    let finish!: () => void;
    mocks.updateAppSettings.mockReturnValue(new Promise<void>((resolve) => { finish = resolve; }));
    const write = store().setEnabled(false);
    await vi.waitFor(() => expect(mocks.updateAppSettings).toHaveBeenCalled());

    await hydrateGithubAvatarPreference();
    expect(store().enabled).toBe(false);
    finish();
    await write;
    expect(store().enabled).toBe(false);
  });

  it("writes land in click order, so the last click is what ends up saved", async () => {
    // A settings store that a write really changes, so a stale read-modify-write would show.
    let saved: Record<string, unknown> = {};
    mocks.getAppSettings.mockImplementation(async () => ({ ...saved }));
    const finishers: Array<() => void> = [];
    mocks.updateAppSettings.mockImplementation(
      (next: Record<string, unknown>) =>
        new Promise<void>((resolve) => {
          finishers.push(() => {
            saved = next;
            resolve();
          });
        }),
    );

    const on = store().setEnabled(true);
    const off = store().setEnabled(false);
    expect(store().enabled).toBe(false);
    await vi.waitFor(() => expect(mocks.updateAppSettings).toHaveBeenCalledTimes(1));
    // The second write has not started while the first is in flight.
    expect(mocks.getAppSettings).toHaveBeenCalledTimes(1);
    finishers[0]!();
    await on;
    // Superseded: the first write does not switch avatars back on.
    expect(store().enabled).toBe(false);
    await vi.waitFor(() => expect(mocks.updateAppSettings).toHaveBeenCalledTimes(2));
    finishers[1]!();
    await off;

    expect(saved).toEqual({ githubAvatars: false });
    expect(store().enabled).toBe(false);
  });
});
