import { create } from "zustand";
import { ipc } from "@thock/ipc";

/**
 * "Show GitHub avatars" (Settings → General → Behavior, #69), persisted as
 * `AppSettings.githubAvatars`. On by default (a missing value counts as on);
 * once the user turns it off, no workspace owner is resolved and
 * `git_workspace_avatar` is never asked, so the app does not contact
 * github.com for avatars. The backend checks the
 * same saved switch before any download, so this store only decides what the
 * rows ask for; it is not the only guard.
 */
interface GithubAvatarPreferenceState {
  /** true by default; false = folder icon / initials, no avatar requests. */
  enabled: boolean;
  hydrate: (enabled: boolean | null | undefined) => void;
  setEnabled: (enabled: boolean) => Promise<void>;
}

/** Bumped by every write: only the newest write may roll the switch back or
 *  apply its value, and a settings read that began before it must not
 *  overwrite it. */
let writeGeneration = 0;
/** Writes in flight: until they land, a settings read may predate them. */
let pendingWrites = 0;
/** Writes run one after another, so the last click is the value that ends up
 *  on disk (two concurrent read-modify-writes could land in either order). */
let writeChain: Promise<void> = Promise.resolve();

async function persist(enabled: boolean): Promise<void> {
  const settings = await ipc.getAppSettings();
  await ipc.updateAppSettings({ ...settings, githubAvatars: enabled });
}

export const useGithubAvatarPreferenceStore = create<GithubAvatarPreferenceState>((set, get) => ({
  enabled: true,
  hydrate: (enabled) => set({ enabled: enabled !== false }),
  setEnabled: async (enabled) => {
    const previous = get().enabled;
    writeGeneration += 1;
    const generation = writeGeneration;
    pendingWrites += 1;
    // Turning off applies at once, so no new request starts while the write
    // is in flight. Turning on waits for the write: the backend reads the
    // saved switch, and a row asking before it lands would get no avatar.
    if (!enabled) set({ enabled: false });
    const write = writeChain.then(() => persist(enabled));
    writeChain = write.catch(() => {});
    try {
      await write;
      if (generation === writeGeneration) set({ enabled });
    } catch (error) {
      // A failed write rolls the switch back instead of faking a saved state.
      if (generation === writeGeneration) set({ enabled: previous });
      throw error;
    } finally {
      pendingWrites -= 1;
    }
  },
}));

/** Whether avatar requests may start right now (outside React). */
export function githubAvatarsEnabled(): boolean {
  return useGithubAvatarPreferenceStore.getState().enabled;
}

/** Load the persisted switch. At startup this shares the cached settings
 *  promise (ipc.ts), so it adds no IPC round-trip. */
export async function hydrateGithubAvatarPreference(): Promise<void> {
  const generation = writeGeneration;
  try {
    const settings = await ipc.getAppSettings();
    if (generation !== writeGeneration || pendingWrites > 0) return;
    useGithubAvatarPreferenceStore.getState().hydrate(settings.githubAvatars);
  } catch {
    // Keep the default. The backend treats an unreadable settings file as
    // off, so a row asking now just gets no avatar.
  }
}

/** Test hook: the module-level write bookkeeping must not leak between cases. */
export function resetGithubAvatarPreferenceForTests() {
  writeGeneration = 0;
  pendingWrites = 0;
  writeChain = Promise.resolve();
  useGithubAvatarPreferenceStore.setState({ enabled: true });
}
