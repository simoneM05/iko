import { act } from "react";
import { EditorView } from "@codemirror/view";
import { vi } from "vitest";
import type { DirEntry, FileContent, GitStatus, NameHit, TextSearch } from "@thock/ipc";
import { fileTreeWorkspaceKey, useFilesStore } from "@thock/files/features/files/store";

/** The backend of the Files panel tests: a small project on disk. */
export function fakeBackend() {
  const disk = new Map<string, string>();
  const entry = (name: string, isDir = false): DirEntry => ({ name, isDir, size: 0, mtimeMs: 0 });
  const ipc = {
    disk,
    listDir: vi.fn(async (dir: string): Promise<DirEntry[]> => {
      const names = new Map<string, boolean>();
      for (const path of disk.keys()) {
        if (!path.startsWith(`${dir}/`)) continue;
        const [name, ...rest] = path.slice(dir.length + 1).split("/");
        names.set(name, rest.length > 0);
      }
      return [...names].map(([name, isDir]) => entry(name, isDir));
    }),
    readFile: vi.fn(async (path: string): Promise<FileContent> => {
      const text = disk.get(path);
      if (text === undefined) throw new Error(`no such file: ${path}`);
      return { kind: "text", text, dataUrl: null, truncated: false };
    }),
    writeFile: vi.fn(async (path: string, text: string): Promise<string | null> => {
      disk.set(path, text);
      return null;
    }),
    gitTreeStatus: vi.fn(async () => ({
      repositories: [{ path: "/repo", branch: "main", changed: 1, untracked: 0 }],
      fileColors: {},
    })),
    gitStatus: vi.fn(async (): Promise<GitStatus> => ({ branch: "main", staged: [], unstaged: [], untracked: [] }) as unknown as GitStatus),
    searchNames: vi.fn(async (_root: string, _query: string): Promise<NameHit[]> => []),
    searchText: vi.fn(async (_root: string, _query: string, _client: string, _turn: number): Promise<TextSearch> => ({ hits: [], more: false })),
    clipboardFileSnapshot: vi.fn(async () => ({ paths: [], changeCount: 1 })),
  };
  return ipc;
}

export function resetFiles() {
  localStorage.removeItem(fileTreeWorkspaceKey("/repo"));
  useFilesStore.setState({
    root: "", children: {}, expanded: {}, loadingDirs: {}, dirErrors: {}, repositories: {}, fileColors: {}, refreshing: false,
    selectedPath: null, openFiles: [], fileStates: {}, activeFilePath: null, lineLocation: null,
    drafts: {}, dirtyPaths: {}, glassFile: null,
  });
}

/** jsdom has no layout: the tree draws only the rows that fit its box. */
export function giveElementsASize() {
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get: () => 32 });
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", { configurable: true, get: () => 360 });
}

export const editorIn = (host: Element) => {
  const dom = host.querySelector<HTMLElement>(".cm-editor");
  return dom && EditorView.findFromDOM(dom);
};
export const rewrite = (view: EditorView, text: string) =>
  act(async () => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } }));

/** Waits for `check` to stop throwing, with React's updates let through. */
export async function until<T>(check: () => T): Promise<T> {
  for (let tries = 0; ; tries += 1) {
    try {
      return check();
    } catch (error) {
      if (tries === 150) throw error;
      await act(async () => void await new Promise((resolve) => setTimeout(resolve, 20)));
    }
  }
}
