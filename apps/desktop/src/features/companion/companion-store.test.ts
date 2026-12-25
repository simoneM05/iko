import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ipc = vi.hoisted(() => ({
  getAppSettings: vi.fn(),
  listCompanions: vi.fn(),
  updateCompanion: vi.fn(),
  saveCompanion: vi.fn(),
  deleteCompanion: vi.fn(),
}));
vi.mock("@thock/ipc", () => ({ ipc }));

import { companionOf, companionText } from "@thock/pet/features/companion/format";
import { modelById } from "@thock/pet/features/companion/models";

type Store = typeof import("@thock/pet/features/companion/companion-store");
let store: Store;

const MINE = companionOf(modelById("robot"), "Mine");

beforeEach(async () => {
  vi.useFakeTimers();
  for (const mock of Object.values(ipc)) mock.mockReset().mockResolvedValue(undefined);
  ipc.getAppSettings.mockResolvedValue({ companion: { enabled: true, selected: "c-1" } });
  ipc.listCompanions.mockResolvedValue([{ id: "c-1", text: companionText(MINE) }]);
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
  it("fills what the settings do not say and lists the models first", () => {
    const state = store.companionState();
    expect(state.prefs).toEqual({ ...store.DEFAULT_PREFS, enabled: true, selected: "c-1" });
    const entries = store.entriesOf(state);
    expect(entries.at(-1)).toEqual({ id: "c-1", model: null, companion: MINE });
    expect(entries[0]!.model).toBe("iko");
  });

  it("is off until the user turns it on", () => {
    expect(store.DEFAULT_PREFS.enabled).toBe(false);
  });

  it("leaves a broken file alone, and shows the default for a choice that is gone", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    ipc.listCompanions.mockResolvedValue([{ id: "c-1", text: "{" }]);
    vi.resetModules();
    store = await import("@thock/pet/features/companion/companion-store");
    await store.loadCompanions();
    const state = store.companionState();
    expect(state.files.size).toBe(0);
    expect(store.entryOf(state, state.prefs.selected).id).toBe("core");
    expect(ipc.deleteCompanion).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledOnce();
  });

  it("can be tried again after a failure", async () => {
    ipc.listCompanions.mockRejectedValueOnce(new Error("disk"));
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

describe("files", () => {
  it("writes once after a run of changes, with the last one", async () => {
    for (const width of [1.1, 1.2, 1.3]) store.editCompanion("c-1", { ...MINE, shape: { ...MINE.shape, width } });
    expect(store.companionState().files.get("c-1")!.shape.width).toBe(1.3);
    expect(ipc.saveCompanion).not.toHaveBeenCalled();
    await settle();
    expect(ipc.saveCompanion).toHaveBeenCalledOnce();
    expect(ipc.saveCompanion).toHaveBeenCalledWith("c-1", expect.stringContaining('"width": 1.3'));
  });

  it("does not lose the last change when the page closes", async () => {
    store.editCompanion("c-1", { ...MINE, name: "Last" });
    store.flushCompanions();
    await vi.advanceTimersByTimeAsync(0);
    expect(ipc.saveCompanion).toHaveBeenCalledOnce();
    await settle();
    expect(ipc.saveCompanion).toHaveBeenCalledOnce();
  });

  it("does not bring back a deleted companion with a late write", async () => {
    store.editCompanion("c-1", { ...MINE, name: "Late" });
    store.deleteCompanion("c-1");
    await settle();
    expect(ipc.saveCompanion).not.toHaveBeenCalled();
    expect(ipc.deleteCompanion).toHaveBeenCalledWith("c-1");
    expect(store.companionState().files.size).toBe(0);
    // Its own was chosen: the model it looked like takes its place.
    expect(store.companionState().prefs.selected).toBe("robot");
  });

  it("puts it back when the disk refuses to delete it", async () => {
    ipc.deleteCompanion.mockRejectedValue(new Error("busy"));
    store.deleteCompanion("c-1");
    await settle();
    expect(store.companionState().files.has("c-1")).toBe(true);
    expect(store.companionState().error).toBe("Error: busy");
  });

  it("creates up to the limit and chooses the new one", async () => {
    const id = store.createCompanion(MINE);
    expect(id).toMatch(/^c-[a-z0-9]+-[a-z0-9]+$/);
    expect(store.companionState().prefs.selected).toBe(id);
    while (store.customCount(store.companionState()) < store.MAX_CUSTOM) store.createCompanion(MINE);
    expect(store.createCompanion(MINE)).toBeNull();
    await settle();
    expect(ipc.saveCompanion).toHaveBeenCalledTimes(store.MAX_CUSTOM - 1);
  });

  it("resets a model by removing its file, and an own one to the model of its body", async () => {
    store.editCompanion("pixel", { ...store.originalOf("pixel"), name: "Changed" });
    await settle();
    store.resetCompanion("pixel");
    await settle();
    expect(ipc.deleteCompanion).toHaveBeenCalledWith("pixel");
    expect(store.entryOf(store.companionState(), "pixel").companion).toBe(store.originalOf("pixel"));

    store.editCompanion("c-1", { ...MINE, colors: { ...MINE.colors, body: "#000000" } });
    store.resetCompanion("c-1");
    expect(store.companionState().files.get("c-1")).toEqual(MINE);
  });

  it("never deletes a model", () => {
    store.deleteCompanion("core");
    expect(ipc.deleteCompanion).not.toHaveBeenCalled();
  });
});
