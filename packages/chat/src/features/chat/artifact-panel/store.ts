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

/** How much of a page being written is kept for the panel: its end, which
 *  is what the user watches. The page itself is on disk once written. */
export const DRAFT_TAIL = 48 * 1024;

/** A page the AI is still writing, shown as code beside its conversation. */
export interface Draft {
  path: string;
  /** The last part of the text so far (at most DRAFT_TAIL, from a line start). */
  text: string;
  /** Characters received in all. */
  size: number;
  /** The page the panel showed before, given back if the write never ends. */
  before: string | null;
}

/** The end of `text`, cut at a line start so no character is split. */
function tail(text: string): string {
  if (text.length <= DRAFT_TAIL) return text;
  const line = text.indexOf("\n", text.length - DRAFT_TAIL);
  return line < 0 ? text.slice(text.length - DRAFT_TAIL) : text.slice(line + 1);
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
  /** The page being written beside each conversation, by session key. */
  drafts: Record<string, Draft>;
  /** Pages the user closed while they were being written: not opened when
   *  the write ends. */
  declined: Record<string, true>;
  load: () => Promise<void>;
  /** The next piece of a new page being written beside conversation `key`.
   *  A page already in the list is not shown as code: it reloads when the
   *  write ends, as for any change. */
  draft: (key: string, path: string, text: string) => void;
  /** The write is over (or the turn is): a page that never got written gives
   *  the panel back to what it showed before. */
  endDraft: (key: string) => void;
  /** Add a page to the list without showing it. */
  track: (key: string, path: string, workspace: string | null) => Promise<void>;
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
    drafts: {},
    declined: {},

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
        set((s) => {
          const draft = s.drafts[key];
          const written = draft && (draft.path === path || draft.path === item.path);
          return {
            openByKey: { ...s.openByKey, [key]: item.path },
            ...(written && { drafts: without(s.drafts, key) }),
          };
        });
      } catch (error) {
        if (!quiet) fail(error);
        else if (isOutsideError(error)) set((s) => ({ openByKey: { ...s.openByKey, [key]: path } }));
      }
    },

    draft: (key, path, text) =>
      set((s) => {
        if (s.declined[path] || s.items[path]) return s;
        const prev = s.drafts[key];
        const same = prev?.path === path;
        const before = same ? prev.before : (s.openByKey[key] ?? null);
        return {
          drafts: {
            ...s.drafts,
            [key]: { path, text: tail((same ? prev.text : "") + text), size: (same ? prev.size : 0) + text.length, before },
          },
          openByKey: { ...s.openByKey, [key]: path },
        };
      }),

    endDraft: (key) =>
      set((s) => {
        const draft = s.drafts[key];
        if (!draft) return s;
        const left = s.openByKey[key] === draft.path && !s.items[draft.path];
        const back = draft.before !== null && s.items[draft.before] ? draft.before : null;
        return {
          drafts: without(s.drafts, key),
          ...(left
            ? { openByKey: back ? { ...s.openByKey, [key]: back } : without(s.openByKey, key) }
            : {}),
        };
      }),

    track: async (key, path, workspace) => {
      try {
        put(await ipc.artifactTrack(path, savedSession(key), workspace), false);
      } catch {
        // Not readable (outside the projects, gone): it is simply not listed.
      }
    },

    close: (key) =>
      set((s) => {
        const draft = s.drafts[key];
        return {
          openByKey: without(s.openByKey, key),
          ...(draft && {
            drafts: without(s.drafts, key),
            declined: { ...s.declined, [draft.path]: true as const },
          }),
        };
      }),

    moveKey: (from, to) =>
      set((s) => {
        const path = s.openByKey[from];
        const draft = s.drafts[from];
        if (from === to || (path === undefined && draft === undefined)) return s;
        return {
          openByKey: path === undefined ? s.openByKey : { ...without(s.openByKey, from), [to]: s.openByKey[to] ?? path },
          drafts: draft === undefined ? s.drafts : { ...without(s.drafts, from), [to]: s.drafts[to] ?? draft },
        };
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
