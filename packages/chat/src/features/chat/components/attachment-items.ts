import type { TFunction } from "i18next";
import type { AttachmentRef } from "../attachment-refs";
import { lineCount, type PastedText } from "../pasted-text";
import type { AttachmentPreview } from "../store/attachments";
import { citedChatHint, citedChatUnread } from "../handoff/cited-chat";
import type { AttachmentItem } from "./AttachmentPile";

/** Folder of a file, from the project down when it is inside it. */
function folderOf(path: string, workspacePath: string): string {
  const slashed = path.replace(/\\/g, "/").replace(/\/+$/, "");
  const root = workspacePath.replace(/\\/g, "/").replace(/\/+$/, "");
  const inside = root !== "" && slashed.startsWith(`${root}/`);
  const shown = inside ? slashed.slice(root.length + 1) : slashed;
  return shown.slice(0, Math.max(0, shown.lastIndexOf("/")));
}

/** What the pile, the preview and the `@` picker say about each attachment. */
export function describeRefs(
  refs: readonly AttachmentRef[],
  { texts, workspacePath, t, urlOf, previewOf, sent = false }: {
    texts: readonly PastedText[];
    workspacePath: string;
    t: TFunction;
    /** Thumbnail: undefined while it loads, null when there is none. */
    urlOf: (id: string) => string | null | undefined;
    previewOf?: (id: string) => AttachmentPreview | undefined;
    /** Of a message already gone, not of one being written. */
    sent?: boolean;
  },
): AttachmentItem[] {
  return refs.map((ref) => {
    if (ref.kind === "file") return { ...ref, detail: folderOf(ref.id, workspacePath) };
    if (ref.kind === "text") {
      const pasted = texts.find((text) => text.id === ref.id);
      const text = pasted?.text ?? "";
      if (ref.chat) {
        const unread = citedChatUnread(text, sent, t);
        return { ...ref, detail: "", hint: citedChatHint(ref.chat, ref.name, unread, t), ...(unread ? { unread } : {}) };
      }
      const summary = pasted?.summary === true;
      return { ...ref, text, summary, detail: summary ? "" : t("chat.pastedLines", { count: lineCount(text) }) };
    }
    const preview = previewOf?.(ref.id);
    return {
      ...ref,
      url: urlOf(ref.id),
      detail: preview?.width && preview.height ? `${preview.width} × ${preview.height}` : "",
    };
  });
}
