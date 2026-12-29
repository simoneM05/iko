import { create, type StoreApi, type UseBoundStore } from "zustand";
import { errorText } from "@thock/ipc/errors";
import { ipc, type SessionAction, type SessionMeta } from "@thock/ipc";

/** Conversations handled per request: small enough to show progress, to stop
 *  soon and to leave the history free for the others in between. */
export const GROUP = 8;

export const selectionId = (session: Pick<SessionMeta, "engine" | "sessionId">) => `${session.engine}/${session.sessionId}`;

export interface NotDone {
  id: string;
  name: string;
  reason: string;
}

export interface Selection {
  /** Rows are being chosen: a click picks instead of opening. */
  on: boolean;
  picked: ReadonlySet<string>;
  /** Where a Shift+click starts from: the row last picked by hand. */
  anchor: string | null;
  run: { action: SessionAction; done: number; total: number; stopping: boolean } | null;
  result: { action: SessionAction; done: number; notDone: NotDone[]; stopped: boolean } | null;
  start: (id?: string) => void;
  toggle: (id: string) => void;
  /** Everything between the anchor and `id`, in the order on screen, becomes
   *  like the anchor: one just taken out stays out, with those after it. */
  extend: (order: readonly string[], id: string) => void;
  set: (ids: readonly string[], picked: boolean) => void;
  leave: () => void;
  dismiss: () => void;
  stop: () => void;
  carryOut: (job: SelectionJob) => Promise<void>;
}

export interface SelectionJob {
  action: SessionAction;
  /** Exactly these: one that arrives later is not touched. */
  sessions: readonly SessionMeta[];
  name: (session: SessionMeta) => string;
  /** Asked just before each one is sent: why it must be left alone, if so. */
  refuse?: (session: SessionMeta) => string | null;
  onDone: (session: SessionMeta) => void;
}

const idle = { on: false, picked: new Set<string>(), anchor: null };

function createSelection(): UseBoundStore<StoreApi<Selection>> {
  return create<Selection>((set, get) => ({
    ...idle,
    run: null,
    result: null,
    start: (id) => {
      if (get().run) return;
      set((s) => ({ on: true, picked: id ? new Set([...s.picked, id]) : s.picked, anchor: id ?? s.anchor, result: null }));
    },
    toggle: (id) => {
      if (get().run) return;
      const picked = new Set(get().picked);
      if (!picked.delete(id)) picked.add(id);
      set({ picked, anchor: id });
    },
    extend: (order, id) => {
      if (get().run) return;
      const from = order.indexOf(get().anchor ?? id);
      const to = order.indexOf(id);
      if (from < 0 || to < 0) return get().toggle(id);
      const pick = get().anchor === null || get().picked.has(order[from]);
      get().set(order.slice(Math.min(from, to), Math.max(from, to) + 1), pick);
      set({ anchor: id });
    },
    set: (ids, on) => {
      if (get().run) return;
      const picked = new Set(get().picked);
      for (const id of ids) {
        if (on) picked.add(id);
        else picked.delete(id);
      }
      set({ picked });
    },
    leave: () => {
      if (!get().run) set(idle);
    },
    dismiss: () => set({ result: null }),
    stop: () => set((s) => (s.run ? { run: { ...s.run, stopping: true } } : s)),
    carryOut: async ({ action, sessions, name, refuse, onDone }) => {
      if (get().run || sessions.length === 0) return;
      set({ run: { action, done: 0, total: sessions.length, stopping: false }, result: null });
      const notDone: NotDone[] = [];
      let done = 0;
      let seen = 0;
      const keep = (session: SessionMeta, error: unknown) =>
        notDone.push({ id: selectionId(session), name: name(session), reason: errorText(error) });
      for (; seen < sessions.length && !get().run?.stopping; seen += GROUP) {
        const group: SessionMeta[] = [];
        for (const session of sessions.slice(seen, seen + GROUP)) {
          const reason = refuse?.(session) ?? null;
          if (reason === null) group.push(session);
          else keep(session, reason);
        }
        if (group.length > 0) {
          const outcomes = await ipc.applyToSessions(action, group, false).catch((error: unknown) =>
            group.map(({ engine, sessionId }) => ({ engine, sessionId, error: errorText(error) })),
          );
          const byId = new Map(outcomes.map((outcome) => [selectionId(outcome), outcome]));
          for (const session of group) {
            const error = byId.get(selectionId(session))?.error;
            if (error !== undefined) {
              keep(session, error);
              continue;
            }
            done += 1;
            onDone(session);
          }
        }
        set((s) => (s.run ? { run: { ...s.run, done: Math.min(sessions.length, seen + GROUP) } } : s));
      }
      const stopped = seen < sessions.length;
      // What was not done stays chosen, to try again or to look at.
      const picked = new Set([...notDone.map((item) => item.id), ...sessions.slice(seen).map(selectionId)]);
      set({ run: null, result: { action, done, notDone, stopped }, picked, anchor: null, on: picked.size > 0 });
      // One refresh of the lists for the whole job, whatever its size.
      await ipc.applyToSessions(action, [], true).catch((error: unknown) => {
        console.warn("the lists were not read again:", errorText(error));
      });
    },
  }));
}

/** The project list and the archive choose on their own. */
export const useChatSelection = createSelection();
export const useArchiveSelection = createSelection();
