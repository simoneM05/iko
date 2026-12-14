import { create } from "zustand";
import { registerCenterSurface } from "../chat/center-surfaces";

/**
 * Center tab for release notes (native single instance, can be opened/closed and activated).
 * The first launch after an upgrade (`upgrade-announcement.ts`) opens it and leaves an unread marker; the status-bar version
 * can also open it manually.
 */

export const RELEASE_NOTES_TAB_KEY = "release-notes:latest";

interface ReleaseNotesTabState {
  /** The tab exists (stays mounted; visibility is decided by active). */
  open: boolean;
  /** Whether this tab is the current center surface. */
  active: boolean;
  /**
   * Unread release notes (a version number): written by `announceNewVersion` on the first launch after an upgrade;
   * while unread the tab shows an accent-colour dot and the header shows "New version"; closing the tab marks it read.
   */
  unreadVersion?: string;
  /** Open or focus the notes tab (no unread marker). */
  openTab: () => void;
  /** Announce a new version on the first launch after an upgrade: open the tab and mark it unread. */
  announceNewVersion: (version: string) => void;
  activate: () => void;
  deactivate: () => void;
  /** Close the tab: the unread marker is cleared too (once seen, no more reminders). */
  close: () => void;
}

export const useReleaseNotesTabStore = create<ReleaseNotesTabState>()((set, get) => ({
  open: false,
  active: false,

  openTab: () => set({ open: true, active: true }),
  announceNewVersion: (version) => set({ open: true, active: true, unreadVersion: version }),
  activate: () => set({ active: true }),
  deactivate: () => {
    if (!get().active) return;
    set({ active: false });
  },
  close: () => set({ open: false, active: false, unreadVersion: undefined }),
}));

// La release notes sono una superficie del centro: dismissCenterSurfaces la chiude.
registerCenterSurface("release-notes", () => useReleaseNotesTabStore.getState().deactivate());
