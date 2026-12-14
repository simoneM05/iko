import { getAppVersion, isWeb } from "@thock/ipc/platform";
import { writeStored } from "@thock/ipc/storage";
import { changelogEntryFor } from "@thock/ipc/version/changelog";
import { useReleaseNotesTabStore } from "@thock/workbench/features/update/notes-tab";

/**
 * Release-notes announcement on the first launch after an upgrade: when the app restarts after an auto-upgrade (or a
 * manually installed new package), this release's notes open as a center tab marked "New version", so the user sees
 * right away what the update brought without digging through the status-bar version. Each version is announced once.
 */

/** The app version recorded by the previous run; it is the evidence for "did we just upgrade". */
export const LAST_SEEN_VERSION_KEY = "thock.lastSeenAppVersion:v1";

function normalizeVersion(version: string): string {
  return version.trim().replace(/^v/i, "");
}

/** Returns null when unreadable (fresh install, storage disabled); the caller treats it as a fresh install. */
function readLastSeenVersion(): string | null {
  try {
    return localStorage.getItem(LAST_SEEN_VERSION_KEY);
  } catch {
    return null;
  }
}

/**
 * Version comparison: positive if `a` is newer than `b`, negative if older, 0 if equal. Segments compare numerically,
 * missing segments count as 0; any non-numeric segment (pre-release suffix and the like) is "unrecognized" and compares equal —
 * better to skip an announcement than call a downgrade or an unrecognized version "new".
 */
export function compareVersions(a: string, b: string): number {
  const segments = (version: string) =>
    normalizeVersion(version)
      .split(".")
      .map((part) => (/^\d+$/.test(part) ? Number(part) : Number.NaN));
  const left = segments(a);
  const right = segments(b);
  if (left.some(Number.isNaN) || right.some(Number.isNaN)) return 0;
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

/**
 * First launch after an upgrade: if the version really moved forward and the local changelog has notes for it, open them
 * as a center tab marked unread (tab dot + "New version" in the header; closing the tab counts as read).
 *
 * What it does not do: a fresh install only records the baseline (no older version to compare, so no "update"); an unchanged
 * version, a downgrade or an unrecognized version only update the baseline; with no local entry for this version no empty tab
 * opens (adding the CHANGELOG_DATA entry at release time is enough); the remote web client has no local shell version and skips this, like the update check.
 */
export async function announceReleaseAfterUpgrade(): Promise<void> {
  if (isWeb) return;

  const current = normalizeVersion((await getAppVersion()) ?? "");
  if (!current) return;

  const lastSeen = readLastSeenVersion();
  // Write the baseline first: a failed announcement (e.g. no notes entry) should not repeat on the next launch.
  writeStored(LAST_SEEN_VERSION_KEY, current);

  if (!lastSeen) return;
  if (compareVersions(current, lastSeen) <= 0) return;
  if (!changelogEntryFor(current)) return;

  useReleaseNotesTabStore.getState().announceNewVersion(current);
}
