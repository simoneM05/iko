import { useEffect, useSyncExternalStore } from "react";
import type rehypeKatexType from "rehype-katex";

/**
 * On-demand KaTeX for chat Markdown.
 *
 * `rehype-katex` (KaTeX itself plus its CSS) is loaded with a dynamic import
 * the first time a reply actually contains math, or when the app preloads it
 * once idle after startup. Until it is there, math nodes render as their
 * plain `language-math` code, and every Markdown that asked for it re-renders
 * with KaTeX in the plugin list as soon as the chunk resolves.
 */
type RehypeKatex = typeof rehypeKatexType;

let plugin: RehypeKatex | undefined;
let pending: Promise<RehypeKatex> | undefined;
const listeners = new Set<() => void>();

/** Start (or join) the load; resolves with the plugin. Retries after a failure. */
export function loadKatex(): Promise<RehypeKatex> {
  if (plugin) return Promise.resolve(plugin);
  pending ??= import("./katex-plugin").then(
    (module) => {
      plugin = module.default;
      for (const listener of listeners) listener();
      return plugin;
    },
    (error: unknown) => {
      // A failed chunk fetch must not poison every later attempt.
      pending = undefined;
      throw error;
    },
  );
  return pending;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const snapshot = () => plugin;

/** The KaTeX rehype plugin when `needed` and loaded, `undefined` otherwise.
 *  A component that needs it triggers the load and re-renders once it lands. */
export function useKatexPlugin(needed: boolean): RehypeKatex | undefined {
  const loaded = useSyncExternalStore(subscribe, snapshot, snapshot);
  useEffect(() => {
    if (needed && !loaded) {
      loadKatex().catch((error: unknown) => {
        console.error("[markdown] failed to load KaTeX", error);
      });
    }
  }, [needed, loaded]);
  return needed ? loaded : undefined;
}

/** Warm the KaTeX chunk in the background so the first reply with math
 *  usually typesets on its first render. Errors are left to the on-demand path. */
export function preloadKatex(): void {
  loadKatex().catch(() => {});
}
