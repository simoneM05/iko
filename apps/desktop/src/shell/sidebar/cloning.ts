import { create } from "zustand";
import { ipc } from "@thock/ipc/ipc";
import { errorText } from "@thock/ipc/errors";
import { listen } from "@thock/ipc/transport";
import type { CloneSource } from "./clone-source";

export interface Cloning {
  id: string;
  source: CloneSource;
  percent: number;
  error?: string;
}

interface CloningStore {
  /** Where the copies go. */
  folder: string;
  all: Cloning[];
  setFolder: (folder: string) => void;
  start: (source: CloneSource, done: (path: string) => void) => Promise<void>;
  /** Stops it, or takes a failed one away. */
  drop: (id: string) => void;
}

const KEY = "thock.projects.folder";
const change = (id: string, next: Partial<Cloning>) =>
  useCloning.setState((s) => ({ all: s.all.map((each) => (each.id === id ? { ...each, ...next } : each)) }));

/** The repositories being copied to this computer. The menu closes at once:
 *  how far they are is under "New thread". */
export const useCloning = create<CloningStore>((set, get) => ({
  folder: localStorage.getItem(KEY) ?? "~/Projects",
  all: [],
  setFolder: (folder) => {
    localStorage.setItem(KEY, folder);
    set({ folder });
  },
  start: async (source, done) => {
    const id = crypto.randomUUID();
    set((s) => ({ all: [...s.all, { id, source, percent: 0 }] }));
    const stop = await listen<{ id: string; percent: number }>("project-clone://progress", ({ payload }) => {
      if (payload.id === id) change(id, { percent: payload.percent });
    });
    try {
      const path = await ipc.cloneProject(id, source.url, get().folder, source.name);
      // Stopped while it finished: nothing opens.
      if (!get().all.some((each) => each.id === id)) return;
      set((s) => ({ all: s.all.filter((each) => each.id !== id) }));
      done(path);
    } catch (error) {
      change(id, { error: errorText(error) });
    } finally {
      stop();
    }
  },
  drop: (id) => {
    const one = get().all.find((each) => each.id === id);
    set((s) => ({ all: s.all.filter((each) => each.id !== id) }));
    if (one && !one.error) void ipc.cancelCloneProject(id).catch(() => {});
  },
}));
