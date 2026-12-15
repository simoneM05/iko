import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  appVersion: "1.0.6" as string | null,
  isWeb: false,
}));

vi.mock("@thock/ipc/platform", () => ({
  get isWeb() {
    return mocks.isWeb;
  },
  getAppVersion: async () => mocks.appVersion,
}));

import { CHANGELOG_DATA } from "@thock/ipc/version/changelog";
import { useReleaseNotesTabStore } from "@thock/workbench/features/update/notes-tab";
import {
  LAST_SEEN_VERSION_KEY,
  announceReleaseAfterUpgrade,
  compareVersions,
} from "./upgrade-announcement";

/** A version the local changelog has an entry for — the announcement needs
 *  one to open the tab with. */
const CURRENT = CHANGELOG_DATA[0].version;
/** A version guaranteed to be older than CURRENT in these tests. */
const OLDER = "0.0.1";
/** A version with no local entry (asserts the empty-tab guard). */
const UNKNOWN = "9.9.9";

function reset() {
  mocks.appVersion = CURRENT;
  mocks.isWeb = false;
  localStorage.clear();
  useReleaseNotesTabStore.setState({ open: false, active: false, unreadVersion: undefined });
}

describe("announceReleaseAfterUpgrade", () => {
  beforeEach(reset);

  it("records the baseline silently on a fresh install", async () => {
    await announceReleaseAfterUpgrade();

    // A fresh install has no previous version to compare, so it is not an
    // "update": record the baseline only, show no notes.
    expect(localStorage.getItem(LAST_SEEN_VERSION_KEY)).toBe(CURRENT);
    expect(useReleaseNotesTabStore.getState()).toMatchObject({
      open: false,
      unreadVersion: undefined,
    });
  });

  it("opens the release notes and marks them unread when the version moved forward", async () => {
    localStorage.setItem(LAST_SEEN_VERSION_KEY, OLDER);

    await announceReleaseAfterUpgrade();

    expect(useReleaseNotesTabStore.getState()).toMatchObject({
      open: true,
      active: true,
      unreadVersion: CURRENT,
    });
    expect(localStorage.getItem(LAST_SEEN_VERSION_KEY)).toBe(CURRENT);
  });

  it("stays silent when the running version did not change", async () => {
    localStorage.setItem(LAST_SEEN_VERSION_KEY, CURRENT);

    await announceReleaseAfterUpgrade();

    expect(useReleaseNotesTabStore.getState().open).toBe(false);
  });

  it("normalizes the v prefix on both sides", async () => {
    localStorage.setItem(LAST_SEEN_VERSION_KEY, `v${OLDER}`);
    mocks.appVersion = `v${CURRENT}`;

    await announceReleaseAfterUpgrade();

    expect(useReleaseNotesTabStore.getState().open).toBe(true);
  });

  it("does not announce a downgrade and re-baselines it", async () => {
    localStorage.setItem(LAST_SEEN_VERSION_KEY, CURRENT);
    mocks.appVersion = OLDER;

    await announceReleaseAfterUpgrade();

    expect(useReleaseNotesTabStore.getState().open).toBe(false);
    expect(localStorage.getItem(LAST_SEEN_VERSION_KEY)).toBe(OLDER);
  });

  it("does not announce a version the local changelog has no entry for", async () => {
    localStorage.setItem(LAST_SEEN_VERSION_KEY, OLDER);
    mocks.appVersion = UNKNOWN;

    await announceReleaseAfterUpgrade();

    // No local notes for this version: don't open an empty tab; the baseline
    // still advances so the next launch doesn't try again.
    expect(useReleaseNotesTabStore.getState().open).toBe(false);
    expect(localStorage.getItem(LAST_SEEN_VERSION_KEY)).toBe(UNKNOWN);
  });

  it("does nothing in the remote web frontend (no local shell version)", async () => {
    mocks.isWeb = true;
    localStorage.setItem(LAST_SEEN_VERSION_KEY, OLDER);

    await announceReleaseAfterUpgrade();

    expect(useReleaseNotesTabStore.getState().open).toBe(false);
    expect(localStorage.getItem(LAST_SEEN_VERSION_KEY)).toBe(OLDER);
  });

  it("does nothing when the app version is unavailable", async () => {
    mocks.appVersion = null;
    localStorage.setItem(LAST_SEEN_VERSION_KEY, OLDER);

    await announceReleaseAfterUpgrade();

    expect(useReleaseNotesTabStore.getState().open).toBe(false);
    expect(localStorage.getItem(LAST_SEEN_VERSION_KEY)).toBe(OLDER);
  });
});

describe("compareVersions", () => {
  it("orders numeric segments and pads missing ones", () => {
    expect(compareVersions("1.0.10", "1.0.9")).toBeGreaterThan(0);
    expect(compareVersions("1.0.9", "1.0.10")).toBeLessThan(0);
    expect(compareVersions("1.1", "1.0.9")).toBeGreaterThan(0);
    expect(compareVersions("v1.0.9", "1.0.9")).toBe(0);
  });

  it("treats unparsable versions as equal instead of announcing them", () => {
    // A core that is not X.Y.Z numbers: better to skip one announcement.
    expect(compareVersions("1.x.0", "1.0.9")).toBe(0);
    // Pre-releases are SemVer now (Thock ships -rc.N): ordered, not skipped.
    expect(compareVersions("1.1.0-beta.1", "1.0.9")).toBe(1);
    expect(compareVersions("1.0.9-beta.1", "1.0.9")).toBe(-1);
  });
});

describe("compareVersions with pre-releases (SemVer)", () => {
  it("orders release candidates and releases", async () => {
    const { compareVersions } = await import("./upgrade-announcement");
    expect(compareVersions("0.2.0-rc.1", "0.1.0")).toBe(1);
    expect(compareVersions("0.2.0", "0.2.0-rc.1")).toBe(1);
    expect(compareVersions("0.2.0-rc.2", "0.2.0-rc.1")).toBe(1);
    expect(compareVersions("0.2.0-rc.10", "0.2.0-rc.9")).toBe(1);
    expect(compareVersions("0.2.0-alpha", "0.2.0-beta")).toBe(-1);
    expect(compareVersions("0.2.0-rc.1", "0.2.0-rc.1")).toBe(0);
    expect(compareVersions("v0.2.0-rc.1+build.5", "0.2.0-rc.1")).toBe(0);
    expect(compareVersions("0.2.x", "0.1.0")).toBe(0);
  });
});

