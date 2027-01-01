import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ipc = vi.hoisted(() => ({
  getAppSettings: vi.fn(),
  updateCompanion: vi.fn(),
}));
vi.mock("@thock/ipc", () => ({ ipc }));

type Store = typeof import("@thock/pet/features/companion/companion-store");
let store: Store;

beforeEach(async () => {
  vi.useFakeTimers();
  for (const mock of Object.values(ipc)) mock.mockReset().mockResolvedValue(undefined);
  ipc.getAppSettings.mockResolvedValue({ companion: { enabled: true, selected: "kitsubi-blue" } });
  // The store lives in its module: a new one for each test.
  vi.resetModules();
  store = await import("@thock/pet/features/companion/companion-store");
  await store.loadCompanions();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const settle = () => vi.advanceTimersByTimeAsync(1000);

describe("loading", () => {
  it("fills what the settings do not say", () => {
    const state = store.companionState();
    expect(state.prefs).toEqual({ ...store.DEFAULT_PREFS, enabled: true, selected: "kitsubi-blue" });
  });

  it("is off until the user turns it on", () => {
    expect(store.DEFAULT_PREFS.enabled).toBe(false);
  });

  it("can be tried again after a failure", async () => {
    ipc.getAppSettings.mockRejectedValueOnce(new Error("disk"));
    vi.resetModules();
    store = await import("@thock/pet/features/companion/companion-store");
    await store.loadCompanions();
    expect(store.companionState()).toMatchObject({ loaded: false, error: "Error: disk" });
    await store.loadCompanions();
    expect(store.companionState()).toMatchObject({ loaded: true, error: null });
  });
});

describe("behaviour", () => {
  it("applies at once and takes back only what failed", async () => {
    let fail = (_: Error) => {};
    ipc.updateCompanion.mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)));
    const first = store.updatePrefs({ size: "large" });
    expect(store.companionState().prefs.size).toBe("large");
    const second = store.updatePrefs({ motion: "calm" });
    await settle();
    // One write at a time: the second waits for the first.
    expect(ipc.updateCompanion).toHaveBeenCalledTimes(1);
    fail(new Error("disk"));
    await Promise.all([first, second]);
    expect(store.companionState().prefs).toMatchObject({ size: "medium", motion: "calm" });
    expect(store.companionState().error).toBe("Error: disk");
  });
});
