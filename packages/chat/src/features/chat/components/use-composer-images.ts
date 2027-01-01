import { useCallback, useLayoutEffect, useMemo, useRef, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { ipc } from "@thock/ipc";
import { fileName } from "@thock/files/features/files/store";
import { dataUrlBytes, imageDimensions } from "@thock/ui/utils/image-meta";
import { useChatStore } from "../store";
import type { ComposerInputHandle } from "../../../components/application/ai-chat/ai-chat-composer";
import {
  attachmentLabels,
  attachmentRefs,
  freeName,
  mentionToken,
  splitReferences,
  withoutReference,
  type AttachmentLabels,
  type AttachmentRef,
} from "../attachment-refs";
import { readUiPrefs } from "@thock/ui/kit/ui-prefs";
import { isLongPaste, newPastedText, type PastedText } from "../pasted-text";
import {
  EMPTY_ATTACHMENTS,
  isEmptyAttachments,
  resolveAttachmentKey,
  type AttachmentPreview,
  type ComposerAttachments,
} from "../store/attachments";

/** Extensions routed through the path-based image pipeline; anything else a
 *  user picks is attached by its path and read in place. */
export const IMAGE_EXTENSIONS = ["png", "jpg", "jpeg", "gif", "webp"];

export type { AttachmentPreview };

/** Composer attachments: images with their thumbnails, long pastes, files,
 *  and the clipboard-paste handling. Whatever is attached is also cited in
 *  the sentence, at the caret; removing it removes what cites it.
 *
 * The state lives in the chat store, keyed by sessionKey — NOT in local
 * useState. One ChatConversation instance serves every session the tab strip
 * and the split panes show (switching tabs only swaps its `active` prop), so
 * instance state would hand session A's pictures to session B. Text drafts
 * are per-key for the same reason; attachments must match. With no tab open
 * the key is "" (the unbound key, like the unbound draft): the composer stays
 * editable, and startNewChat hands that slice to the chat it opens.
 *
 * Thumbnail URLs are data URLs from the backend's readFile — the asset
 * protocol scope denies ~/.kitsubi (app home holds secrets), so asset://
 * thumbnails of pasted images would be blocked. Same pipeline as the
 * file paths of a sent message.
 *
 * Clipboard images are blobs without a path: persist them via the backend
 * so they flow through the same path-based pipeline every engine consumes
 * (codex -i, kimi path injection, pi/omp @file, claude/grok base64). */
export interface ComposerImages {
  images: string[];
  /** path → { preview-url, display name } for the thumbnails. */
  previews: Record<string, AttachmentPreview>;
  imageError: string | null;
  removeImage: (path: string) => void;
  clearImages: () => void;
  pasteImages: (files: File[]) => void;
  importImageFiles: (paths: string[], supported: boolean) => void;
  dismissImageError: () => void;
  /** Long pastes and the summary of another chat. */
  texts: readonly PastedText[];
  /** Attaches a long paste; false = short enough for the field. */
  pasteText: (text: string) => boolean;
  /** An empty text removes it. */
  changeText: (id: string, text: string) => void;
  files: readonly string[];
  /** Attach files and folders by path. */
  addFiles: (paths: string[]) => void;
  /** Everything attached, named, in the order of the pile. */
  refs: readonly AttachmentRef[];
  removeAttachment: (ref: AttachmentRef) => void;
  /** The user changed the text: an attachment lives as long as the text that
   *  cites it, and comes back with it (undo, cut and paste). */
  followText: (before: string, after: string) => void;
}

/** An attachment taken away, kept while its text can still come back. */
type SetAside = Pick<ComposerAttachments, "images" | "texts" | "files" | "names" | "previews">;
const setAside = new Map<string, Map<string, SetAside>>();
const MAX_SET_ASIDE = 30;

/** One attachment out of the others; what it was, to put it back. */
function without(current: ComposerAttachments, ref: AttachmentRef): { rest: ComposerAttachments; taken: SetAside } {
  const taken: SetAside = { images: [], previews: {} };
  if (ref.kind === "text") {
    taken.texts = (current.texts ?? []).filter((text) => text.id === ref.id).map((text) => ({ ...text, name: ref.name }));
    return { rest: { ...current, texts: (current.texts ?? []).filter((text) => text.id !== ref.id) }, taken };
  }
  if (ref.kind === "file") {
    taken.files = [ref.id];
    return { rest: { ...current, files: (current.files ?? []).filter((path) => path !== ref.id) }, taken };
  }
  const { [ref.id]: preview, ...previews } = current.previews;
  const { [ref.id]: _name, ...names } = current.names ?? {};
  taken.images = [ref.id];
  taken.names = { [ref.id]: ref.name };
  if (preview) taken.previews = { [ref.id]: preview };
  return { rest: { ...current, images: current.images.filter((path) => path !== ref.id), previews, names }, taken };
}

const cites = (text: string, ref: AttachmentRef) => splitReferences(text, [ref]).some((piece) => piece.ref);

const NO_TEXTS: readonly PastedText[] = [];
const NO_FILES: readonly string[] = [];

function refsOf(value: ComposerAttachments, labels: AttachmentLabels): AttachmentRef[] {
  return attachmentRefs(
    {
      images: value.images,
      names: value.images.map((path) => value.names?.[path]),
      texts: value.texts ?? NO_TEXTS,
      files: value.files ?? NO_FILES,
    },
    labels,
  );
}

/** An attachment dropped in from a file dialog or the OS is only a path until
 *  its thumbnail lands; the reader fills these in afterwards. */
function withImages(
  current: ComposerAttachments,
  paths: string[],
  label: (n: number) => string,
): ComposerAttachments {
  if (paths.length === 0) return current;
  const images = new Set([...current.images, ...paths]);
  if (images.size === current.images.length && current.error === null) return current;
  const names = { ...current.names };
  for (const path of images) {
    names[path] ??= freeName(label, new Set(Object.values(names)), current.images.length);
  }
  return { ...current, images: [...images], names, error: null };
}

export function useComposerImages(
  sessionKey: string,
  /** The field on screen for this key: references go in at its caret. */
  inputRef?: RefObject<ComposerInputHandle | null>,
): ComposerImages {
  const { t } = useTranslation();
  const labels = useMemo(() => attachmentLabels(t), [t]);
  const attachments = useChatStore(
    (s) => s.composerAttachments[sessionKey] ?? EMPTY_ATTACHMENTS,
  );
  const setComposerAttachments = useChatStore((s) => s.setComposerAttachments);
  /** Move-log position read in the same render as `sessionKey`: the pair says
   *  "this key, as of this move". Uploads replay only later moves. Reading
   *  the position at call time instead would skip a move made between the
   *  render and the call — "Add → Files" awaits the native dialog, and a
   *  clipboard paste awaits the file snapshot, with the click-time callbacks.
   *  Moves are rare, so re-creating the callbacks on each one is cheap. */
  const keySeq = useChatStore((s) => s.composerAttachmentMoves.seq);

  // A stale dialog can call even the synchronous error path. Resolve every
  // callback against its own render and stop before further IPC on removal.
  const target = useCallback(() => {
    const state = useChatStore.getState();
    const key = resolveAttachmentKey(state.composerAttachmentMoves, sessionKey, keySeq);
    return key !== null && !state.archivedSessionKeys[key] ? key : null;
  }, [sessionKey, keySeq]);

  const update = useCallback(
    (fn: (current: ComposerAttachments) => ComposerAttachments) => {
      const key = target();
      if (key === null) return false;
      const current = useChatStore.getState().composerAttachments[key] ?? EMPTY_ATTACHMENTS;
      const next = fn(current);
      if (next !== current) setComposerAttachments(key, next);
      return true;
    },
    [target, setComposerAttachments],
  );

  const shownKey = useRef(sessionKey);
  useLayoutEffect(() => {
    shownKey.current = sessionKey;
  }, [sessionKey]);
  /** Cite what was just attached. An upload can land when its conversation is
   *  no longer on screen: then the reference joins the end of its draft. */
  const cite = useCallback(
    (tokens: string[]) => {
      const key = target();
      if (key === null || tokens.length === 0) return;
      if (shownKey.current === key && inputRef?.current?.insertReferences(tokens)) return;
      const { drafts, setDraft } = useChatStore.getState();
      const draft = drafts[key] ?? "";
      setDraft(key, `${draft}${draft === "" || /\s$/.test(draft) ? "" : " "}${tokens.join(" ")} `);
    },
    [target, inputRef],
  );
  const uncite = useCallback(
    (ref: AttachmentRef | undefined) => {
      const key = target();
      if (key === null || !ref) return;
      const { drafts, setDraft } = useChatStore.getState();
      const draft = drafts[key] ?? "";
      const next = withoutReference(draft, ref);
      if (next !== draft) setDraft(key, next);
    },
    [target],
  );
  const currentRefs = useCallback(() => {
    const key = target();
    return key === null ? [] : refsOf(useChatStore.getState().composerAttachments[key] ?? EMPTY_ATTACHMENTS, labels);
  }, [target, labels]);

  const attachImages = useCallback(
    (paths: string[]) => {
      const before = new Set(currentRefs().map((ref) => ref.id));
      if (!update((current) => withImages(current, paths, labels.image))) return false;
      cite(currentRefs().filter((ref) => ref.kind === "image" && !before.has(ref.id)).map((ref) => ref.token));
      return true;
    },
    [currentRefs, update, labels, cite],
  );

  /** Take one attachment away, keeping it aside for an undo. */
  const detach = useCallback(
    (ref: AttachmentRef) => {
      const key = target();
      if (key === null) return;
      update((current) => {
        const { rest, taken } = without(current, ref);
        const aside = setAside.get(key) ?? new Map<string, SetAside>();
        aside.set(ref.token, taken);
        if (aside.size > MAX_SET_ASIDE) aside.delete(aside.keys().next().value!);
        setAside.set(key, aside);
        return rest;
      });
    },
    [target, update],
  );

  const removeAttachment = useCallback(
    (ref: AttachmentRef) => {
      uncite(ref);
      detach(ref);
    },
    [uncite, detach],
  );

  const removeImage = useCallback(
    (path: string) => {
      const ref = currentRefs().find((other) => other.kind === "image" && other.id === path);
      if (ref) removeAttachment(ref);
    },
    [currentRefs, removeAttachment],
  );

  /** Clear all attachments (on submit). */
  const clearImages = useCallback(() => {
    const key = target();
    if (key !== null) setAside.delete(key);
    update((current) => (isEmptyAttachments(current) ? current : EMPTY_ATTACHMENTS));
  }, [target, update]);

  /** Dismiss the paste-error banner without clearing attachments. */
  const dismissImageError = useCallback(() => {
    update((current) => (current.error === null ? current : { ...current, error: null }));
  }, [update]);

  /** Resolve one attachment's thumbnail through readFile (data URL),
   * then fill in size (from the data URL payload) and pixel dimensions (from
   * decoding the image). Unreadable/oversized files simply get no thumbnail —
   * the sheet falls back to an icon. */
  const loadPreview = useCallback((path: string, name: string) => {
    ipc
      .readFile(path)
      .then(async (content) => {
        if (content.kind !== "image" || !content.dataUrl) return;
        const url = content.dataUrl;
        const dims = (await imageDimensions(url)) ?? undefined;
        update(
          (current) =>
            // The attachment may have been removed (or the session cleared)
            // while the read was in flight: a preview for a gone path would
            // resurrect it in the map and keep it alive in the lightbox.
            current.images.includes(path)
              ? {
                  ...current,
                  previews: {
                    ...current.previews,
                    [path]: {
                      url,
                      name,
                      width: dims?.width,
                      height: dims?.height,
                      size: dataUrlBytes(url) ?? undefined,
                    },
                  },
                }
              : current,
        );
      })
      .catch(() => {});
  }, [update]);

  const pasteImages = useCallback(
    (files: File[]) => {
      if (!update((current) => (current.error === null ? current : { ...current, error: null }))) return;
      for (const file of files) {
        const ext = file.type.split("/")[1]?.toLowerCase() ?? "png";
        if (!IMAGE_EXTENSIONS.includes(ext)) continue;
        const name = file.name || `pasted-image.${ext}`;
        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = typeof reader.result === "string" ? reader.result : "";
          const base64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
          if (!base64 || target() === null) return;
          ipc
            .savePastedImage(base64, ext)
            .then((path) => {
              if (attachImages([path])) loadPreview(path, name);
            })
            .catch((err) =>
              update(
                (current) => ({
                  ...current,
                  error: t("chat.imagePasteFailed", { message: String(err) }),
                }),
              ),
            );
        };
        reader.readAsDataURL(file);
      }
    },
    [target, t, update, attachImages, loadPreview],
  );

  /** Import user-picked image files: copy them into the app sandbox (picked
   * paths live outside it, so the engines' path-based pipeline cannot read
   * them in place), then attach with thumbnails. `supported` gates engines
   * without image input. */
  const importImageFiles = useCallback(
    (paths: string[], supported: boolean) => {
      if (!supported) {
        update((current) => ({
          ...current,
          error: t("chat.imagesUnsupported"),
        }));
        return;
      }
      if (target() === null) return;
      ipc
        .importAttachments([...new Set(paths)])
        .then((imported) => {
          if (!attachImages(imported)) return;
          for (const path of new Set(imported)) {
            loadPreview(path, fileName(path));
          }
        })
        .catch((err) =>
          update(
            (current) => ({
              ...current,
              error: t("chat.imageImportFailed", { message: String(err) }),
            }),
          ),
        );
    },
    [target, t, update, attachImages, loadPreview],
  );

  const pasteText = useCallback(
    (text: string) => {
      if (!readUiPrefs().foldPastedText || !isLongPaste(text)) return false;
      const taken = new Set(currentRefs().map((ref) => ref.name));
      const count = currentRefs().filter((ref) => ref.kind === "text").length;
      const pasted: PastedText = { ...newPastedText(text), name: freeName(labels.text, taken, count) };
      if (!update((current) => ({ ...current, texts: [...(current.texts ?? []), pasted] }))) return false;
      cite([`[${pasted.name}]`]);
      return true;
    },
    [currentRefs, labels, update, cite],
  );

  const changeText = useCallback(
    (id: string, text: string) => {
      if (!text.trim()) {
        const ref = currentRefs().find((other) => other.kind === "text" && other.id === id);
        if (ref) removeAttachment(ref);
        return;
      }
      update((current) => ({
        ...current,
        texts: (current.texts ?? []).map((entry) => (entry.id === id ? { ...entry, text } : entry)),
      }));
    },
    [update, removeAttachment, currentRefs],
  );

  const addFiles = useCallback(
    (paths: string[]) => {
      const before = new Set(currentRefs().map((ref) => ref.id));
      // The prompt names one file per line.
      const added = [...new Set(paths)].filter((path) => !before.has(path) && !/[\r\n]/.test(path));
      if (added.length === 0) return;
      if (!update((current) => ({ ...current, files: [...(current.files ?? []), ...added] }))) return;
      cite(added.map(mentionToken));
    },
    [currentRefs, update, cite],
  );

  const followText = useCallback(
    (before: string, after: string) => {
      const key = target();
      if (key === null) return;
      const attached = currentRefs();
      for (const ref of attached) {
        if (cites(before, ref) && !cites(after, ref)) detach(ref);
      }
      const aside = setAside.get(key);
      if (!aside) return;
      for (const [token, taken] of aside) {
        if (!after.includes(token)) continue;
        aside.delete(token);
        // Something new may have taken its name.
        if (currentRefs().some((ref) => ref.token === token)) continue;
        update((current) => ({
          ...current,
          images: [...current.images, ...taken.images],
          previews: { ...current.previews, ...taken.previews },
          names: { ...current.names, ...taken.names },
          texts: [...(current.texts ?? []), ...(taken.texts ?? [])],
          files: [...(current.files ?? []), ...(taken.files ?? [])],
        }));
        for (const path of taken.images) if (!taken.previews[path]) loadPreview(path, fileName(path));
      }
    },
    [target, currentRefs, detach, update, loadPreview],
  );

  const refs = useMemo(() => refsOf(attachments, labels), [attachments, labels]);

  return useMemo(
    () => ({
      images: attachments.images,
      previews: attachments.previews,
      imageError: attachments.error,
      removeImage,
      clearImages,
      pasteImages,
      importImageFiles,
      dismissImageError,
      texts: attachments.texts ?? NO_TEXTS,
      pasteText,
      changeText,
      files: attachments.files ?? NO_FILES,
      addFiles,
      refs,
      removeAttachment,
      followText,
    }),
    [
      attachments,
      removeImage,
      clearImages,
      pasteImages,
      importImageFiles,
      dismissImageError,
      pasteText,
      changeText,
      addFiles,
      refs,
      removeAttachment,
      followText,
    ],
  );
}
