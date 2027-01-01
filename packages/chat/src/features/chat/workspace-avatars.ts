import { useCallback, useEffect, useSyncExternalStore } from "react";
import { githubAvatarPixelSize } from "@thock/ipc/github-avatar";
import { ipc } from "@thock/ipc";
import {
  githubAvatarsEnabled,
  useGithubAvatarPreferenceStore,
} from "./github-avatar-preference";

/**
 * GitHub owner logins for sidebar workspace rows, resolved from each
 * workspace's `origin` remote by `git_workspace_owners`.
 *
 * The cache is module-level so remounting the sidebar (collapse, route change)
 * does not re-read every repo, and a status is remembered per path even when
 * it is "no GitHub owner" — a local-only or GitLab repo must not be re-queried
 * on every render. Rows mounting together share one IPC round trip: effects
 * enqueue their path and a 0ms flush collects the whole commit.
 *
 * Everything here is behind "Show GitHub avatars" (#69, on by default):
 * switched off, no owner is resolved, no avatar is asked for, and the hooks
 * return null so rows keep their fallback.
 */

/** path → owner login; null = resolved, nothing GitHub-shaped to show. */
const owners = new Map<string, string | null>();
const listeners = new Map<string, Set<() => void>>();
/** Paths currently in one in-flight IPC call (dedup across mounts). */
const pending = new Set<string>();
let queue: string[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;

function notify(path: string) {
  const set = listeners.get(path);
  if (!set) return;
  for (const listener of set) listener();
}

function subscribe(path: string | undefined, onChange: () => void): () => void {
  if (!path) return () => {};
  let set = listeners.get(path);
  if (!set) {
    set = new Set();
    listeners.set(path, set);
  }
  set.add(onChange);
  return () => {
    set.delete(onChange);
    if (set.size === 0) listeners.delete(path);
  };
}

async function flushOwners() {
  flushTimer = null;
  const batch = queue;
  queue = [];
  // Switched off between the request and the flush: drop the batch unresolved.
  if (batch.length === 0 || !githubAvatarsEnabled()) return;
  for (const path of batch) pending.add(path);
  try {
    const rows = await ipc.gitWorkspaceOwners(batch);
    const byPath = new Map(rows.map((row) => [row.path, row.login]));
    for (const path of batch) {
      const login = byPath.get(path) ?? null;
      if (owners.get(path) === login) continue;
      owners.set(path, login);
      notify(path);
    }
  } catch {
    // Leave the paths unresolved instead of caching a transient IPC failure
    // as "this repo has no avatar": the next mount retries.
  } finally {
    for (const path of batch) pending.delete(path);
  }
}

/** Queue paths for the next batch; known paths (including known-empty) and
 *  in-flight ones are skipped. */
export function requestWorkspaceOwners(paths: Iterable<string>) {
  if (!githubAvatarsEnabled()) return;
  for (const path of paths) {
    if (!path || owners.has(path) || pending.has(path) || queue.includes(path)) continue;
    queue.push(path);
  }
  if (queue.length > 0 && flushTimer === null) {
    flushTimer = setTimeout(() => void flushOwners(), 0);
  }
}

/** Resolved GitHub owner login for one workspace path, or null when there is
 *  none / not resolved yet. */
export function useWorkspaceOwner(path: string | undefined): string | null {
  const enabled = useGithubAvatarPreferenceStore((state) => state.enabled);
  const subscribePath = useCallback(
    (onChange: () => void) => subscribe(path, onChange),
    [path],
  );
  const readOwner = useCallback(() => (path ? owners.get(path) ?? null : null), [path]);
  const owner = useSyncExternalStore(subscribePath, readOwner, readOwner);
  useEffect(() => {
    if (enabled && path) requestWorkspaceOwners([path]);
  }, [enabled, path]);
  return enabled ? owner : null;
}

/**
 * Avatar images, keyed `login@px`. The webview never contacts GitHub: the
 * backend's `git_workspace_avatar` downloads an avatar once into the local
 * cache (~/.kitsubi/cache/avatars) and returns it as a `data:` URL, so a
 * restart reads it from disk instead of asking GitHub again (ticket #61).
 * null = resolved, no image (download failed or the account has none).
 */
const avatars = new Map<string, string | null>();
const avatarListeners = new Map<string, Set<() => void>>();
const avatarPending = new Set<string>();

function avatarKey(login: string, px: number): string {
  return `${login.toLowerCase()}@${px}`;
}

function subscribeAvatar(key: string | null, onChange: () => void): () => void {
  if (!key) return () => {};
  let set = avatarListeners.get(key);
  if (!set) {
    set = new Set();
    avatarListeners.set(key, set);
  }
  set.add(onChange);
  return () => {
    set.delete(onChange);
    if (set.size === 0) avatarListeners.delete(key);
  };
}

async function loadAvatar(login: string, px: number) {
  const key = avatarKey(login, px);
  if (!githubAvatarsEnabled() || avatars.has(key) || avatarPending.has(key)) return;
  avatarPending.add(key);
  try {
    const url = await ipc.gitWorkspaceAvatar(login, px);
    // Switched off while in flight: the backend may have answered "off", which
    // is not "this account has no avatar". Leave it unresolved for the next
    // time the switch is turned on.
    if (!githubAvatarsEnabled()) return;
    avatars.set(key, url ?? null);
    for (const listener of avatarListeners.get(key) ?? []) listener();
  } catch {
    // An IPC failure is not "no avatar": leave it unresolved so the next
    // mount retries.
  } finally {
    avatarPending.delete(key);
  }
}

/** A GitHub login's avatar (`data:` URL from the local cache) at the given CSS
 *  size; null keeps the caller's fallback, always while avatars are off. */
export function useGithubAvatarUrl(login: string | null, cssSize: number): string | null {
  const enabled = useGithubAvatarPreferenceStore((state) => state.enabled);
  const px = githubAvatarPixelSize(cssSize);
  const key = login ? avatarKey(login, px) : null;
  const subscribeKey = useCallback(
    (onChange: () => void) => subscribeAvatar(key, onChange),
    [key],
  );
  const readAvatar = useCallback(() => (key ? avatars.get(key) ?? null : null), [key]);
  const url = useSyncExternalStore(subscribeKey, readAvatar, readAvatar);
  useEffect(() => {
    if (enabled && login) void loadAvatar(login, px);
  }, [enabled, login, px]);
  return enabled ? url : null;
}

/** Avatar of a workspace row's GitHub owner. */
export function useWorkspaceAvatarUrl(path: string | undefined, cssSize: number): string | null {
  return useGithubAvatarUrl(useWorkspaceOwner(path), cssSize);
}

/** Test hook: module-level cache must not leak between cases. */
export function resetWorkspaceAvatarsForTests() {
  if (flushTimer !== null) clearTimeout(flushTimer);
  flushTimer = null;
  owners.clear();
  listeners.clear();
  pending.clear();
  queue = [];
  avatars.clear();
  avatarListeners.clear();
  avatarPending.clear();
}
