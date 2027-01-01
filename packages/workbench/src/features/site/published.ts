import { create } from "zustand";
import { readStoredJson, writeStored } from "@thock/ipc/storage";
import { isClaudeArtifact } from "./web-page";

/**
 * Pages Claude published on claude.ai that went by in Kitsubi's chats, so that they
 * can be found again. Only the address and the name are kept, on this computer:
 * nothing is asked to claude.ai.
 */
export interface Published {
  url: string;
  title: string;
  /** Unix ms of when it was last seen as new. */
  at: number;
}

export const PUBLISHED_KEY = "thock.artifacts.published";
/** Where claude.ai lists all of them. */
export const CLAUDE_GALLERY = "https://claude.ai/code/artifacts";
const MOST = 100;

/** One page, whatever follows its address. */
const address = (url: string) => {
  const { origin, pathname } = new URL(url);
  return origin + pathname.replace(/\/$/, "");
};

function read(): Published[] {
  return (
    readStoredJson(PUBLISHED_KEY, (value) =>
      Array.isArray(value)
        ? value.filter((item): item is Published => typeof item?.url === "string" && isClaudeArtifact(item.url) && typeof item.title === "string" && typeof item.at === "number")
        : null,
    ) ?? []
  );
}

interface PublishedStore {
  list: Published[];
  /** `title` empty: not known. A page already in the list keeps its place. */
  remember: (found: readonly { url: string; title: string }[]) => void;
  forget: (url: string) => void;
}

/** The last one found first. */
export const usePublished = create<PublishedStore>((set, get) => {
  const save = (list: Published[]) => {
    set({ list });
    writeStored(PUBLISHED_KEY, JSON.stringify(list));
  };
  return {
    list: read(),
    remember: (found) => {
      let list = get().list;
      for (const { url, title } of found) {
        if (!isClaudeArtifact(url)) continue;
        const at = address(url);
        const known = list.find((item) => item.url === at);
        if (!known) list = [{ url: at, title, at: Date.now() }, ...list].slice(0, MOST);
        else if (title && title !== known.title) list = list.map((item) => (item === known ? { ...item, title } : item));
      }
      if (list !== get().list) save(list);
    },
    forget: (url) => save(get().list.filter((item) => item.url !== url)),
  };
});
