import { create } from "zustand";
import { taskErrorText, tasksIpc, type Task } from "@thock/ipc/tasks";

interface TasksState {
  /** null until the first read. */
  items: Task[] | null;
  /** The last read or action that failed, already localized. */
  error: string | null;
  /** Grows when a reminder's notification is clicked: the shell opens the page. */
  openRequests: number;
  load: () => Promise<void>;
  /** Run a change, then read the list again. false: it failed, see `error`. */
  run: (change: () => Promise<unknown>) => Promise<boolean>;
  requestOpen: () => void;
}

/** Only the newest read may land: an older answer would undo a change. */
let reads = 0;

export const useTasks = create<TasksState>((set, get) => ({
  items: null,
  error: null,
  openRequests: 0,
  async load() {
    const read = ++reads;
    try {
      const items = await tasksIpc.list();
      if (read === reads) set({ items, error: null });
    } catch (error) {
      if (read === reads) set({ error: taskErrorText(error) });
    }
  },
  async run(change) {
    try {
      await change();
    } catch (error) {
      // Read again first (the row may be gone, changed from the bar), and
      // keep this message rather than the read's success.
      await get().load();
      set({ error: taskErrorText(error) });
      return false;
    }
    await get().load();
    return true;
  },
  requestOpen: () => set((s) => ({ openRequests: s.openRequests + 1 })),
}));
