import type { HandoffItem } from "@thock/workbench/handoff";
import i18n from "@thock/i18n";
import { attachmentLabels, attachmentRefs, mentionToken } from "../attachment-refs";
import { newPastedText, type CitedChat } from "../pasted-text";
import { useChatStore } from "../store";
import { EMPTY_ATTACHMENTS } from "../store/attachments";

/** A chip is written `[name]` on one line, in a quoted attribute. */
const chipName = (name: string) => name.replace(/[[\]"\s]+/g, " ").trim();

/** Attaches `text` to the message being written in the conversation `key`,
 *  under a name nothing else there has. With `chat`, it is about that one. */
export function attachText(key: string, wanted: string, text: string, chat?: CitedChat): { id: string; token: string } {
  const { composerAttachments, setComposerAttachments } = useChatStore.getState();
  const current = composerAttachments[key] ?? EMPTY_ATTACHMENTS;
  const taken = new Set(
    attachmentRefs(
      {
        images: current.images,
        names: current.images.map((path) => current.names?.[path]),
        texts: current.texts ?? [],
        files: current.files ?? [],
      },
      attachmentLabels(i18n.t),
    ).map((ref) => ref.name),
  );
  const base = chipName(wanted);
  let name = base;
  for (let n = 2; taken.has(name); n += 1) name = `${base} (${n})`;
  const attached = { ...newPastedText(text), name, ...(chat ? { chat } : {}) };
  setComposerAttachments(key, { ...current, texts: [...(current.texts ?? []), attached] });
  return { id: attached.id, token: `[${name}]` };
}

/** Attaches `item` to the message being written in the conversation `key` and
 *  cites it at the end of its text. The message is not sent. */
export function deliver(key: string, item: HandoffItem): void {
  const { composerAttachments, setComposerAttachments, drafts, setDraft } = useChatStore.getState();
  const current = composerAttachments[key] ?? EMPTY_ATTACHMENTS;
  let token: string;
  if (item.kind === "file") {
    if (/[\r\n]/.test(item.path)) return;
    token = mentionToken(item.path);
    const files = current.files ?? [];
    if (!files.includes(item.path)) setComposerAttachments(key, { ...current, files: [...files, item.path] });
  } else {
    token = attachText(key, item.name, item.text).token;
  }
  const draft = drafts[key] ?? "";
  setDraft(key, `${draft}${draft === "" || /\s$/.test(draft) ? "" : " "}${token} `);
}
