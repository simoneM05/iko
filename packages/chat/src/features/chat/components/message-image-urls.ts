import { useEffect, useState } from "react";
import { ipc } from "@thock/ipc";

/** History pages reference stored images by content hash instead of shipping
 * base64 inline (see `src-tauri/src/history/images.rs`). */
const IMAGE_REF_PREFIX = "thock-image:";
const IMAGE_REF_UNAVAILABLE = "thock-image:unavailable";
/** An image the message had and the engine's history lost (`sentRefs`). */
const MISSING_PREFIX = "missing:";

function isStoreRef(ref: string): boolean {
  return ref.startsWith(IMAGE_REF_PREFIX) && ref !== IMAGE_REF_UNAVAILABLE;
}

/** Resolved thumbnails of store references. A reference names immutable
 * content, so a remount (virtualized timeline scroll, tab switch) paints the
 * cached thumbnail at once instead of asking the backend again. LRU-bounded
 * by count and size: an undecodable image falls back to its original. */
const THUMB_CACHE_MAX_ENTRIES = 48;
const THUMB_CACHE_MAX_CHARS = 16_000_000;
const thumbCache = new Map<string, string>();
type ThumbListener = (url: string | null) => void;
const pendingThumbs = new Map<string, Set<ThumbListener>>();
let thumbCacheChars = 0;

function cachedThumb(ref: string): string | undefined {
  const url = thumbCache.get(ref);
  if (url !== undefined) {
    thumbCache.delete(ref);
    thumbCache.set(ref, url);
  }
  return url;
}

function rememberThumb(ref: string, url: string): void {
  if (url.length > THUMB_CACHE_MAX_CHARS) return;
  const previous = thumbCache.get(ref);
  if (previous !== undefined) {
    thumbCache.delete(ref);
    thumbCacheChars -= previous.length;
  }
  thumbCache.set(ref, url);
  thumbCacheChars += url.length;
  for (const [key, value] of thumbCache) {
    if (thumbCache.size <= THUMB_CACHE_MAX_ENTRIES && thumbCacheChars <= THUMB_CACHE_MAX_CHARS) break;
    thumbCache.delete(key);
    thumbCacheChars -= value.length;
  }
}

/** Share a cold read across rows. Listeners can detach on unmount even
 * when the IPC promise never settles. Cap the tracked references too. */
function loadThumb(ref: string): Set<ThumbListener> {
  const pending = pendingThumbs.get(ref);
  if (pending) return pending;
  const listeners = new Set<ThumbListener>();
  if (pendingThumbs.size < THUMB_CACHE_MAX_ENTRIES) pendingThumbs.set(ref, listeners);
  const settle = (url: string | null) => {
    if (pendingThumbs.get(ref) === listeners) pendingThumbs.delete(ref);
    if (url !== null) rememberThumb(ref, url);
    for (const notify of listeners) notify(url);
    listeners.clear();
  };
  void ipc.loadSessionImage(ref, false).then(settle, () => settle(null));
  return listeners;
}

/** URLs known without a request: data URLs, unavailable markers, cached thumbnails. */
function knownUrls(images: readonly string[]): Record<string, string | null> {
  const known: Record<string, string | null> = {};
  for (const ref of images) {
    if (ref.startsWith("data:")) known[ref] = ref;
    else if (ref === IMAGE_REF_UNAVAILABLE || ref.startsWith(MISSING_PREFIX)) known[ref] = null;
    else if (isStoreRef(ref)) {
      const cached = cachedThumb(ref);
      if (cached !== undefined) known[ref] = cached;
    }
  }
  return known;
}

/** Thumbnails of a sent message's images: undefined while one loads, null when
 * it cannot be read. Data URLs are used as they are; stored history images
 * resolve through `load_session_image`; file paths through `read_file` (a
 * pasted image is swept at startup, so an old one may be gone). */
export function useImageUrls(images: readonly string[]): Record<string, string | null> {
  const [urls, setUrls] = useState<Record<string, string | null>>(() => knownUrls(images));
  useEffect(() => {
    let cancelled = false;
    const unsubscribe: Array<() => void> = [];
    const initial = knownUrls(images);
    setUrls(initial);
    for (const ref of images) {
      if (Object.hasOwn(initial, ref)) continue;
      const update: ThumbListener = (url) => {
        if (!cancelled) setUrls((prev) => ({ ...prev, [ref]: url }));
      };
      if (isStoreRef(ref)) {
        const listeners = loadThumb(ref);
        listeners.add(update);
        unsubscribe.push(() => listeners.delete(update));
      } else {
        void ipc.readFile(ref).then(
          (content) => update(content.kind === "image" ? content.dataUrl : null),
          () => update(null),
        );
      }
    }
    return () => {
      cancelled = true;
      for (const detach of unsubscribe) detach();
    };
  }, [images]);
  return urls;
}

/** The full image, asked for only when someone opens it. */
export function loadOriginalImage(ref: string, thumbnail: string): Promise<string> {
  return isStoreRef(ref) ? ipc.loadSessionImage(ref, true).catch(() => thumbnail) : Promise.resolve(thumbnail);
}
