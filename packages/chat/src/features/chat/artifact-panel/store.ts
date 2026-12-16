import { create } from "zustand";
import { ipc, type Artifact } from "@thock/ipc";
import { errorText } from "@thock/ipc/errors";
import { isOutsideError } from "@thock/ipc/grant";
import { isWeb } from "@thock/ipc/platform";
import { useFilesStore } from "@thock/files/features/files/store";
import { reportActionError } from "@thock/workbench/session";

/**
 * Artifacts: HTML pages made in conversations, shown beside the chat while
 * they are written. The file in the workspace is the original; the backend
 * keeps the list and a copy of every content (thock-files/src/artifacts.rs).
 * Desktop only, like the preview protocol.
 */

const PAGE_RE = /\.html?$/i;

export function isArtifactPage(path: string): boolean {
  return !isWeb && PAGE_RE.test(path);
}

interface ArtifactsStore {
  items: Record<string, Artifact>;
  loaded: boolean;
  /** The page shown beside each conversation, by session key. Without an
   *  entry in `items` it is waiting for the user to allow its folder. */
  openByKey: Record<string, string>;
  /** Bumped when a page, or a file next to it, changes on disk. */
  reloads: Record<string, number>;
  /** Pages the user let run their scripts, until the app closes. */
  running: Record<string, true>;
  load: () => Promise<void>;
  /** Show a page beside conversation `key`. `quiet`: nobody asked for it, so
   *  a page that cannot be read (a refused write) is not an error to show,
   *  and one outside the projects opens as a request to allow its folder. */
  open: (key: string, path: string, workspace: string | null, quiet?: boolean) => Promise<void>;
  close: (key: string) => void;
  /** A new conversation got its id: what was open there stays open. */
  moveKey: (from: string, to: string) => void;
  /** Read the page again, adding a version when it changed. */
  refresh: (path: string) => Promise<void>;
  restore: (path: string, version: number) => Promise<void>;
  forget: (path: string) => Promise<void>;
  run: (path: string) => void;
}

const without = <T>(record: Record<string, T>, key: string): Record<string, T> => {
  const { [key]: _, ...rest } = record;
  return rest;
};

/** `new:` keys name a conversation that has no id yet. */
export const savedSession = (key: string) => (key.startsWith("new:") ? null : key);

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

    open: async (key, path, workspace, quiet) => {
      try {
        const read = quiet ? ipc.artifactTrack : ipc.artifactOpen;
        const item = await read(path, savedSession(key), workspace);
        put(item, true);
        set((s) => ({ openByKey: { ...s.openByKey, [key]: item.path } }));
      } catch (error) {
        if (!quiet) fail(error);
        else if (isOutsideError(error)) set((s) => ({ openByKey: { ...s.openByKey, [key]: path } }));
      }
    },

    close: (key) => set((s) => ({ openByKey: without(s.openByKey, key) })),

    moveKey: (from, to) =>
      set((s) => {
        const path = s.openByKey[from];
        if (from === to || path === undefined) return s;
        return { openByKey: { ...without(s.openByKey, from), [to]: s.openByKey[to] ?? path } };
      }),

    refresh: async (path) => {
      try {
        const before = get().items[path]?.current;
        const item = await ipc.artifactTrack(path, null, null);
        put(item, item.current === null || item.current !== before);
      } catch {
        // Deleted or moved by the turn: the panel says so.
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
  };
});

/** The pages of one conversation, newest first. */
export function artifactsOf(items: Record<string, Artifact>, key: string | null): Artifact[] {
  if (key === null) return [];
  return Object.values(items)
    .filter((item) => item.session === key && !item.missing)
    .sort((a, b) => b.updatedAt - a.updatedAt);
}
