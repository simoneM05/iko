import { create } from "zustand";
import { ipc, type GithubMine } from "@thock/ipc/ipc";

interface Mine {
  /** Stays while a refresh runs or fails, so the panels never blank. */
  data: GithubMine | null;
  loading: boolean;
  /** `github.err.*`, or whatever the call failed with. */
  error: string | null;
  /** Resolves to whether GitHub answered. Asked twice, it reads once. */
  read: () => Promise<boolean>;
  /** The login is no longer allowed: what was read with it goes too. */
  forget: () => void;
}

let running: Promise<boolean> | null = null;
/** Goes up when what is being read is no longer wanted. */
let round = 0;

/** The user's open pull requests and issues: one read for both panels, kept
 *  while the sidebar is away. Never on a timer (GitHub cannot notify a desktop
 *  app without a server between). */
export const useMine = create<Mine>((set) => ({
  data: null,
  loading: false,
  error: null,
  read: () => {
    if (running) return running;
    const mine = ++round;
    set({ loading: true, error: null });
    const reading = ipc.gitGithubMine().then(
      (data) => {
        if (mine === round) set({ data, loading: false });
        return true;
      },
      (e: unknown) => {
        const error = String(e);
        // Without the login nothing of the account stays on screen.
        if (mine === round) set((s) => ({ data: error === NEEDS_GH ? null : s.data, loading: false, error }));
        return false;
      },
    );
    const done = reading.finally(() => {
      if (running === done) running = null;
    });
    running = done;
    return done;
  },
  forget: () => {
    round += 1;
    running = null;
    set({ data: null, loading: false, error: null });
  },
}));

export const NEEDS_GH = "github.err.needs_gh";
