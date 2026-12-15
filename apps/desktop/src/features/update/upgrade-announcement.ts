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
 * Version comparison per SemVer 2.0: positive if `a` is newer than `b`,
 * negative if older, 0 if equal. The X.Y.Z core compares numerically (missing
 * segments count as 0); with equal cores a release is newer than its
 * pre-releases (0.2.0 > 0.2.0-rc.2 > 0.2.0-rc.1), and pre-release identifiers
 * compare one by one (numbers numerically, below text). Build metadata (+…)
 * is ignored. A core that is not numeric is "unrecognized" and compares
 * equal: better to skip an announcement than call a downgrade "new".
 */
export function compareVersions(a: string, b: string): number {
  const parse = (version: string) => {
    const [main = "", ...rest] = normalizeVersion(version).split("+")[0].split("-");
    const core = main.split(".").map((part) => (/^\d+$/.test(part) ? Number(part) : Number.NaN));
    const pre = rest.length ? rest.join("-").split(".") : [];
    return { core, pre };
  };
  const left = parse(a);
  const right = parse(b);
  if (left.core.some(Number.isNaN) || right.core.some(Number.isNaN)) return 0;
  for (let i = 0; i < Math.max(left.core.length, right.core.length); i += 1) {
    const diff = (left.core[i] ?? 0) - (right.core[i] ?? 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  if (!left.pre.length || !right.pre.length) {
    return left.pre.length === right.pre.length ? 0 : left.pre.length ? -1 : 1;
  }
  for (let i = 0; i < Math.max(left.pre.length, right.pre.length); i += 1) {
    const x = left.pre[i];
    const y = right.pre[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;
    const xn = /^\d+$/.test(x);
    const yn = /^\d+$/.test(y);
    if (xn && yn) return Number(x) > Number(y) ? 1 : -1;
    if (xn !== yn) return xn ? -1 : 1;
    return x > y ? 1 : -1;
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
