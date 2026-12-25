import type { HandoffItem } from "@thock/workbench/handoff";
import i18n from "@thock/i18n";
import { attachmentLabels, attachmentRefs, mentionToken } from "../attachment-refs";
import { newPastedText } from "../pasted-text";
import { useChatStore } from "../store";
import { EMPTY_ATTACHMENTS } from "../store/attachments";

/** A chip is written `[name]` on one line, in a quoted attribute. */
const chipName = (name: string) => name.replace(/[[\]"\s]+/g, " ").trim();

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
    const base = chipName(item.name);
    let name = base;
    for (let n = 2; taken.has(name); n += 1) name = `${base} (${n})`;
    token = `[${name}]`;
    setComposerAttachments(key, { ...current, texts: [...(current.texts ?? []), { ...newPastedText(item.text), name }] });
  }
  const draft = drafts[key] ?? "";
  setDraft(key, `${draft}${draft === "" || /\s$/.test(draft) ? "" : " "}${token} `);
}
