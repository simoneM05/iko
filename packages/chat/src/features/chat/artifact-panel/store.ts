import { create } from "zustand";
import { ipc, type Artifact } from "@thock/ipc";
import { errorText } from "@thock/ipc/errors";
import { isOutsideError } from "@thock/ipc/grant";
import { isWeb } from "@thock/ipc/platform";
import { useFilesStore } from "@thock/files/features/files/store";
import { reportActionError } from "@thock/workbench/session";

/**
 * Artifacts: HTML pages made in conversations. They live in the answers that
 * made them (page-places.ts, PageBlock.tsx) and grow to fill the conversation.
 * The file in the workspace is the original; the backend keeps the list and a
 * copy of every content (thock-files/src/artifacts.rs). Desktop only, like the
 * preview protocol.
 */

const PAGE_RE = /\.html?$/i;

export function isArtifactPage(path: string): boolean {
  return !isWeb && PAGE_RE.test(path);
}

/** Past this a page being written is no longer drawn as it grows: it shows
 *  when it is done. */
export const DRAFT_LIMIT = 1024 * 1024;

/** A page the AI is still writing. */
export interface Draft {
  path: string;
  /** The text so far, from its start. */
  text: string;
  /** Characters received in all. */
  size: number;
}

interface ArtifactsStore {
  items: Record<string, Artifact>;
  loaded: boolean;
  /** The page that fills each conversation, by session key. */
  openByKey: Record<string, string>;
  /** Bumped when a page, or a file next to it, changes on disk. */
  reloads: Record<string, number>;
  /** Pages the user let run their scripts, until the app closes. */
  running: Record<string, true>;
  /** The page being written in each conversation, by session key. */
  drafts: Record<string, Draft>;
  /** Pages of a conversation that has no id yet, by session key. */
  unsaved: Record<string, string[]>;
  /** A page written outside the projects, waiting for the user to allow its
   *  folder, by session key. */
  blocked: Record<string, string>;
  /** Whether a page is on screen in its answer; unknown until it is drawn. */
  inView: Record<string, boolean>;
  /** Asks the conversation to scroll to a page, or to its end; a new object
   *  every time. */
  reveal: { key: string; path: string | null } | null;
  /** The page that filled a conversation when its last message left, and how
   *  many times it had changed by then. */
  asked: Record<string, { path: string; reloads: number }>;
  load: () => Promise<void>;
  /** The next piece of a new page being written in conversation `key`. A page
   *  already in the list stays as it is: it reloads when the write ends. */
  draft: (key: string, path: string, text: string) => void;
  /** The write is over, or the turn is. */
  endDraft: (key: string) => void;
  /** Add a page to the list. `made`: an agent wrote all of it. */
  track: (key: string, path: string, workspace: string | null, made?: boolean) => Promise<void>;
  /** Let a page fill conversation `key`, adding it to the list if needed. */
  open: (key: string, path: string, workspace: string | null) => Promise<void>;
  close: (key: string) => void;
  /** Allow the folder of the page waiting in conversation `key`. */
  allow: (key: string, workspace: string | null) => Promise<void>;
  /** A new conversation got its id: its pages follow it. */
  moveKey: (from: string, to: string) => void;
  /** Read the page again, adding a version when it changed. */
  refresh: (path: string, made?: boolean) => Promise<void>;
  restore: (path: string, version: number) => Promise<void>;
  forget: (path: string) => Promise<void>;
  run: (path: string) => void;
  setInView: (path: string, inView: boolean) => void;
  show: (key: string, path: string) => void;
  /** A message leaves conversation `key`. */
  ask: (key: string) => void;
  /** The answer is not about the page: back to the conversation, at its end,
   *  if the page still is as it was when the message left. */
  answerInChat: (key: string) => void;
}

const without = <T>(record: Record<string, T>, key: string): Record<string, T> => {
  const { [key]: _, ...rest } = record;
  return rest;
};

/** `new:` keys name a conversation that has no id yet. */
export const savedSession = (key: string) => (key.startsWith("new:") ? null : key);

/** A page of a conversation without an id is noted until it gets one. */
function withUnsaved(unsaved: Record<string, string[]>, key: string, { path, session }: Artifact): Record<string, string[]> {
  if (savedSession(key) !== null || session || unsaved[key]?.includes(path)) return unsaved;
  return { ...unsaved, [key]: [...(unsaved[key] ?? []), path] };
}

let loading: Promise<void> | null = null;

export const useArtifacts = create<ArtifactsStore>((set, get) => {
  const put = (item: Artifact, changed: boolean) =>
    set((s) => ({
      items: { ...s.items, [item.path]: item },
      ...(changed && { reloads: { ...s.reloads, [item.path]: (s.reloads[item.path] ?? 0) + 1 } }),
    }));
  const fail = (error: unknown) => reportActionError(errorText(error));

  return {
    items: {},
    loaded: false,
    openByKey: {},
    reloads: {},
    running: {},
    drafts: {},
    unsaved: {},
    blocked: {},
    inView: {},
    reveal: null,
    asked: {},

    load: () => {
      if (isWeb) return Promise.resolve();
      loading ??= ipc
        .artifactList()
        .then((list) => {
          // Entries already here were read from the file after this request.
          set((s) => ({
            items: { ...Object.fromEntries(list.map((item) => [item.path, item])), ...s.items },
            loaded: true,
          }));
        })
        .catch((error) => {
          loading = null;
          fail(error);
        });
      return loading;
    },

    open: async (key, path, workspace) => {
      try {
        const item = get().items[path] ?? (await ipc.artifactOpen(path, savedSession(key), workspace));
        if (!get().items[item.path]) put(item, true);
        set((s) => ({ openByKey: { ...s.openByKey, [key]: item.path }, unsaved: withUnsaved(s.unsaved, key, item) }));
        // What the list knows of it may be from another day.
        void get().refresh(item.path);
      } catch (error) {
        fail(error);
      }
    },

    draft: (key, path, text) =>
      set((s) => {
        if (s.items[path]) return s;
        const prev = s.drafts[key]?.path === path ? s.drafts[key] : { text: "", size: 0 };
        const size = prev.size + text.length;
        return { drafts: { ...s.drafts, [key]: { path, size, text: size > DRAFT_LIMIT ? prev.text : prev.text + text } } };
      }),

    endDraft: (key) => set((s) => (s.drafts[key] ? { drafts: without(s.drafts, key) } : s)),

    track: async (key, path, workspace, made) => {
      try {
        const item = await ipc.artifactTrack(path, savedSession(key), workspace, made);
        put(item, true);
        set((s) => ({
          ...((s.drafts[key]?.path === path || s.drafts[key]?.path === item.path) && { drafts: without(s.drafts, key) }),
          unsaved: withUnsaved(s.unsaved, key, item),
        }));
      } catch (error) {
        // Outside the projects it asks; gone or refused, there is no page.
        if (made && isOutsideError(error)) set((s) => ({ blocked: { ...s.blocked, [key]: path } }));
      }
    },

    allow: async (key, workspace) => {
      const path = get().blocked[key];
      if (!path) return;
      try {
        put(await ipc.artifactOpen(path, savedSession(key), workspace), true);
        await get().track(key, path, workspace, true);
        set((s) => ({ blocked: without(s.blocked, key) }));
      } catch (error) {
        fail(error);
      }
    },

    close: (key) => set((s) => (s.openByKey[key] ? { openByKey: without(s.openByKey, key) } : s)),

    moveKey: (from, to) => {
      if (from === to) return;
      const pages = get().unsaved[from] ?? [];
      set((s) => {
        const move = <T,>(record: Record<string, T>): Record<string, T> =>
          record[from] === undefined ? record : { ...without(record, from), [to]: record[to] ?? record[from] };
        return {
          openByKey: move(s.openByKey), asked: move(s.asked), drafts: move(s.drafts), blocked: move(s.blocked), unsaved: without(s.unsaved, from),
          // Theirs from now on: the backend is told below.
          items: pages.length === 0 ? s.items : {
            ...s.items,
            ...Object.fromEntries(pages.flatMap((path) => (s.items[path] ? [[path, { ...s.items[path], session: s.items[path].session ?? to }]] : []))),
          },
        };
      });
      for (const path of pages) void get().track(to, path, null);
    },

    refresh: async (path, made) => {
      try {
        const before = get().items[path]?.current;
        const item = await ipc.artifactTrack(path, null, null, made);
        put(item, item.current === null || item.current !== before);
      } catch {
        // Deleted or moved by the turn: the page says so.
        set((s) => {
          const item = s.items[path];
          return item ? { items: { ...s.items, [path]: { ...item, missing: true } } } : s;
        });
      }
    },

    restore: async (path, version) => {
      try {
        put(await ipc.artifactRestore(path, version), true);
        // An editor with no unsaved changes follows the file.
        const files = useFilesStore.getState();
        if (files.fileStates[path] && !files.dirtyPaths[path]) void files.reloadFile(path);
      } catch (error) {
        fail(error);
      }
    },

    forget: async (path) => {
      try {
        await ipc.artifactForget(path);
        set((s) => ({
          items: without(s.items, path),
          openByKey: Object.fromEntries(
            Object.entries(s.openByKey).filter(([, open]) => open !== path),
          ),
        }));
      } catch (error) {
        fail(error);
      }
    },

    run: (path) => set((s) => ({ running: { ...s.running, [path]: true } })),

    setInView: (path, inView) => set((s) => (s.inView[path] === inView ? s : { inView: { ...s.inView, [path]: inView } })),

    show: (key, path) => set({ reveal: { key, path } }),

    ask: (key) =>
      set((s) => {
        const path = s.openByKey[key];
        return { asked: path ? { ...s.asked, [key]: { path, reloads: s.reloads[path] ?? 0 } } : without(s.asked, key) };
      }),

    answerInChat: (key) =>
      set((s) => {
        const asked = s.asked[key];
        if (!asked || s.openByKey[key] !== asked.path || (s.reloads[asked.path] ?? 0) !== asked.reloads) return s;
        return { openByKey: without(s.openByKey, key), asked: without(s.asked, key), reveal: { key, path: null } };
      }),
  };
});

/** The pages of one conversation, the one changed last first. */
export function artifactsOf(
  { items, unsaved }: Pick<ArtifactsStore, "items" | "unsaved">,
  key: string | null,
): Artifact[] {
  if (key === null) return [];
  return Object.values(items)
    .filter((item) => item.session === key || unsaved[key]?.includes(item.path))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}
